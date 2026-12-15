import { apiClient } from '../../api/client';
import { SessionChangedError, type RawRequester, type RawRequestOptions } from '../api-client';
import { flushOfflineQueue } from '../offline-replay';
import type { OfflineStore } from './db';
import { createOutbox, type Outbox, type OutboxItem } from './outbox';

/**
 * Offline app (design §5): how one queued change goes to the server. Every request goes through the app's
 * API client (sign-in, company pick, 401 renewal) and carries the offline headers; the answer comes back as
 * it came — status, parsed body, headers — or as a network failure. What each answer means is the outbox's call.
 */

/** An answer (any status), or `network: true` (status 0) when it never reached the server. */
export interface SendResult {
  status: number;
  body: unknown;
  headers: Record<string, string>;
  network?: true;
  error?: unknown;
}

export type Sender = (item: OutboxItem) => Promise<SendResult>;

/** The headers every queued change carries (Task 1 idempotency, Task 3 offline time). */
export function offlineHeaders(item: OutboxItem): Record<string, string> {
  const h: Record<string, string> = {
    'Idempotency-Key': item.idempotencyKey,
    'X-Offline-Change': '1',
    'X-Made-At': item.madeAt,
  };
  if (item.syncToken) h['X-Sync-Token'] = item.syncToken;
  if (item.clientId) h['X-Client-Id'] = item.clientId;
  return h;
}

export interface OutboxRequest {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** A file upload: the body is a form made from the item's saved file. */
  upload?: true;
}

/** Ids the payload carries only to say where the request goes (or to be rewritten); never sent in the body. */
const ROUTING_KEYS = ['taskId', 'meetingId', 'attendeeId'] as const;

const seg = (id: string) => encodeURIComponent(id);

function payloadOf(item: OutboxItem): Record<string, unknown> {
  const p = item.payload;
  return p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
}

/** The body: the payload without routing ids, plus `base` when the change has one. */
function bodyOf(item: OutboxItem): Record<string, unknown> {
  const body: Record<string, unknown> = { ...payloadOf(item) };
  for (const k of ROUTING_KEYS) delete body[k];
  if (item.base !== undefined) body.base = item.base;
  return body;
}

function routeId(item: OutboxItem, key: (typeof ROUTING_KEYS)[number]): string {
  const v = payloadOf(item)[key];
  if (typeof v !== 'string' || !v) throw new Error(`${item.kind} needs payload.${key}`);
  return v;
}

/**
 * Where each kind goes. Conventions for the callers (Tasks 11–13): a create's `target.id` is its parent (task or
 * meeting), or for `task.create` the task's own client id; `note.edit` carries `payload.meetingId` and
 * `attendance.set` `payload.attendeeId`; `assignees.merge`/`tags.merge` send `{ add, remove }` with `base` = the
 * list as the person saw it; `file.upload` (and `noteFile.upload`, with `payload.meetingId`) sends `payload.name`
 * and the saved file in `blobIds[0]`.
 */
export function requestFor(item: OutboxItem): OutboxRequest {
  const id = seg(item.target.id);
  switch (item.kind) {
    case 'task.create':
      return { method: 'POST', path: '/tasks', body: bodyOf(item) };
    case 'task.update':
      return { method: 'PUT', path: `/tasks/${id}`, body: bodyOf(item) };
    case 'task.move':
      return { method: 'PATCH', path: `/tasks/${id}/move`, body: bodyOf(item) };
    case 'checklist.add':
      return { method: 'POST', path: `/tasks/${id}/checklist`, body: bodyOf(item) };
    case 'checklist.update':
      return { method: 'PUT', path: `/checklist/${id}`, body: bodyOf(item) };
    case 'checklist.remove':
      return { method: 'DELETE', path: `/checklist/${id}` };
    case 'comment.add':
      return { method: 'POST', path: `/tasks/${id}/comments`, body: bodyOf(item) };
    case 'comment.edit':
      return { method: 'PUT', path: `/comments/${id}`, body: bodyOf(item) };
    case 'assignees.merge':
      return { method: 'POST', path: `/tasks/${id}/assignees/merge`, body: bodyOf(item) };
    case 'tags.merge':
      return { method: 'POST', path: `/tasks/${id}/tags/merge`, body: bodyOf(item) };
    case 'categories.merge':
      return { method: 'POST', path: `/tasks/${id}/categories/merge`, body: bodyOf(item) };
    case 'categories.set': {
      // An earlier build's whole set (no base): merged with base null — no clash check.
      const ids = payloadOf(item).categoryIds;
      return { method: 'POST', path: `/tasks/${id}/categories/merge`, body: { add: Array.isArray(ids) ? ids : [], remove: [], base: null } };
    }
    case 'fields.set':
      return { method: 'PUT', path: `/tasks/${id}/fields`, body: bodyOf(item) };
    case 'note.add':
      return { method: 'POST', path: `/meetings/${id}/notes`, body: bodyOf(item) };
    case 'note.edit':
      return { method: 'PATCH', path: `/meetings/${seg(routeId(item, 'meetingId'))}/notes/${id}`, body: bodyOf(item) };
    case 'actionItem.add':
      return { method: 'POST', path: `/meetings/${id}/action-items`, body: bodyOf(item) };
    case 'actionItem.update':
      return { method: 'PATCH', path: `/action-items/${id}`, body: bodyOf(item) };
    case 'attendance.set':
      return { method: 'PATCH', path: `/meetings/${id}/attendees/${seg(routeId(item, 'attendeeId'))}`, body: bodyOf(item) };
    case 'file.upload':
      return { method: 'POST', path: `/tasks/${id}/attachments`, upload: true };
    case 'noteFile.upload':
      return { method: 'POST', path: `/meetings/${seg(routeId(item, 'meetingId'))}/notes/${id}/files`, upload: true };
    default:
      throw new Error(`Unknown change type ${String((item as { kind: unknown }).kind)}`);
  }
}

/** A refusal made here, without sending (the change can't be sent as it is): the outbox marks it failed. */
const refused = (code: string, message: string): SendResult => ({ status: 422, body: { error: { code, message } }, headers: {} });

/** The saved file of a `file.upload` (Task 13 saves a Blob/File, or `{ blob, name }`). */
async function formOf(item: OutboxItem, blobs: OfflineStore | undefined): Promise<FormData | null> {
  const key = item.blobIds?.[0];
  if (!key || !blobs) return null;
  const saved = await blobs.get<Blob | { blob: Blob; name?: string }>('blobs', key);
  if (!saved) return null;
  const blob = saved instanceof Blob ? saved : saved.blob;
  if (!(blob instanceof Blob)) return null;
  const named = payloadOf(item).name;
  let name = 'file';
  if (typeof named === 'string' && named) name = named;
  else if (saved instanceof File && saved.name) name = saved.name;
  else if (!(saved instanceof Blob) && saved.name) name = saved.name;
  const form = new FormData();
  form.append('file', blob, name);
  return form;
}

function parse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function createSender(client: RawRequester, opts: { blobs?: OfflineStore } = {}): Sender {
  return async (item) => {
    let req: OutboxRequest;
    try {
      req = requestFor(item);
    } catch (e) {
      return refused('BAD_CHANGE', e instanceof Error ? e.message : 'This change is incomplete.');
    }
    const reqOpts: RawRequestOptions = { headers: offlineHeaders(item) };
    if (req.upload) {
      const form = await formOf(item, opts.blobs).catch(() => null);
      if (!form) return refused('FILE_MISSING', 'The file is no longer on this device.');
      reqOpts.form = form;
    } else if (req.body !== undefined) {
      reqOpts.body = req.body;
    }
    try {
      const answer = await client.raw(req.method, req.path, reqOpts);
      return { status: answer.status, body: parse(answer.text), headers: answer.headers };
    } catch (error) {
      // Someone else is signed in now: kept for its person, as a sign-out is (the outbox pauses on 401).
      if (error instanceof SessionChangedError) {
        return { status: 401, body: { error: { code: error.code, message: error.message } }, headers: {} };
      }
      return { status: 0, network: true, body: null, headers: {}, error };
    }
  };
}

/** The app's sender for one person: their requests only (forUser), their saved files. */
export function appSender(userId: string, store: OfflineStore): Sender {
  return createSender(apiClient.forUser(userId), { blobs: store });
}

/** One person's outbox as the app uses it: their sender, and the old localStorage queue flushed first. */
export function createAppOutbox(store: OfflineStore, userId: string): Outbox {
  return createOutbox(store, appSender(userId, store), {
    // One window sends at a time, per person (navigator.locks where the browser has it).
    lockName: `mico360-outbox:${userId}`,
    before: async () => {
      await flushOfflineQueue();
    },
  });
}
