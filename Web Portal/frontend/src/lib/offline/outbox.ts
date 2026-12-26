import type { OfflineStore } from './db';
import type { SendResult, Sender } from './send';

/**
 * Offline app, outbox v2 (design §5–6): the changes made in the installed app without a connection, kept in
 * the person's IndexedDB and sent when it returns — exactly once (one Idempotency-Key per change, kept across a
 * crash), in order (first in, first out; a change waits behind an earlier held one for the same thing), with
 * clashes held for the person to decide (Keep mine / Keep theirs; meeting notes also Keep both).
 */

export type OutboxKind =
  | 'task.update'
  | 'task.move'
  | 'task.create'
  | 'checklist.add'
  | 'checklist.update'
  | 'checklist.remove'
  | 'comment.add'
  | 'comment.edit'
  | 'assignees.merge'
  | 'tags.merge'
  | 'categories.merge'
  /** Only read (an earlier build queued it): sent through the merge with base null. */
  | 'categories.set'
  /** Custom task fields (15 Dec 2026): a task's field values (payload.values: field id → value, null clears; base: the values as seen). */
  | 'fields.set'
  | 'note.add'
  | 'note.edit'
  | 'actionItem.add'
  | 'actionItem.update'
  | 'attendance.set'
  | 'file.upload'
  /** Files on meetings (12 Dec 2026): a file on a meeting note (target: the note; payload.meetingId routes it). */
  | 'noteFile.upload';

export type OutboxTargetType = 'task' | 'meeting' | 'note' | 'actionItem' | 'checklistItem' | 'comment';

/** A field someone else changed meanwhile (server modules/offline/clash.ts). */
export interface FieldClash {
  field: string;
  mine: unknown;
  theirs: unknown;
  changedBy: { id: string; name: string } | null;
  changedAt: string | null;
}

/** An assignee (user id) or tag (name) changed the other way meanwhile (server modules/offline/merge-set.ts). */
export interface SetClash {
  id: string;
  mine: 'add' | 'remove';
  theirs: 'add' | 'remove';
  changedBy?: { id: string; name: string } | null;
  changedAt?: string | null;
}

export type Clash = FieldClash | SetClash;

export const isSetClash = (c: Clash): c is SetClash => !('field' in c) && 'id' in c;

export type OutboxState = 'pending' | 'sending' | 'failed' | 'clash';

export interface OutboxItem {
  id: string;
  kind: OutboxKind;
  target: { type: OutboxTargetType; id: string };
  payload: unknown;
  base?: unknown;
  /** When the change was made on the device (sent as X-Made-At). */
  madeAt: string;
  syncToken: string | null;
  idempotencyKey: string;
  clientId?: string;
  blobIds?: string[];
  queuedAt: number;
  attempts: number;
  state: OutboxState;
  lastError?: string;
  clash?: { clashes: Clash[]; applied: string[] };
  label: string;
  /** Server errors (5xx) in a row; five → failed. */
  serverErrors?: number;
  /** Discarded while it was being sent: its answer is dropped, and it is removed. */
  discardRequested?: boolean;
  /**
   * Queued after the page's own try failed for want of a connection: that try may have reached the server (its
   * answer lost), so nothing is folded into this change (amend) — a repeat would answer what the try sent.
   */
  triedOnline?: boolean;
  /** How many later saves were folded into it (amend): the sync kicks a flush when this grows, as for a new change. */
  folds?: number;
}

/** What a page hands to `add`: the rest is filled in (id, key, time made, sync token, queue place, state). */
export type NewOutboxItem = Pick<OutboxItem, 'kind' | 'target' | 'payload' | 'label'> &
  Partial<Pick<OutboxItem, 'base' | 'clientId' | 'blobIds' | 'madeAt' | 'syncToken' | 'idempotencyKey' | 'triedOnline'>>;

/** Why a flush stopped with changes still waiting (nothing is lost; the next flush goes on). */
export type PauseReason = 'offline' | 'signed-out' | 'rate-limited' | 'server-busy' | 'still-sending' | 'other-window';

export interface FlushResult {
  sent: number;
  /** Items newly marked failed during this flush. */
  failed: number;
  /** Items newly held as clashes during this flush. */
  clashes: number;
  /** Items still waiting to be sent afterwards. */
  remaining: number;
  paused: PauseReason | null;
}

export type SettleHow = 'sent' | 'failed' | 'discarded' | 'resolved' | 'retried';
export type SettleListener = (item: OutboxItem, how: SettleHow, answer?: unknown) => void;

/** What a fold makes of the change it folds into. */
export interface AmendResult {
  payload: unknown;
  base?: unknown;
  label?: string;
}

export type ResolveChoice = 'mine' | 'theirs' | 'both' | Record<string, 'mine' | 'theirs'>;

export interface Outbox {
  add(item: NewOutboxItem): Promise<OutboxItem>;
  list(): Promise<OutboxItem[]>;
  flush(): Promise<FlushResult>;
  retry(id: string): Promise<void>;
  discard(id: string): Promise<void>;
  /** Settle a clash: one choice for all, or field by field (assignee/tag id by id). 'both' = meeting notes only. */
  resolve(id: string, choice: ResolveChoice): Promise<void>;
  subscribe(fn: (items: OutboxItem[]) => void): () => void;
  /**
   * Hear what happened to one change in this window: sent (with the server's answer), failed, discarded (also a
   * Keep theirs everywhere), resolved (back to waiting with less in it) or retried. The page's copy follows it.
   */
  onSettle(fn: SettleListener): () => void;
  /** Run `fn` holding the person's outbox lock (one window at a time); null, not run, when another window holds it. */
  exclusive<T>(fn: () => Promise<T>): Promise<T | null>;
  /**
   * Fold a change into the last change `match` finds, while that one has never left this device (pending, never
   * tried, not queued after a failed online try): its payload, base and label become what `merge` gives; its id,
   * Idempotency-Key and place in the queue stay (an edit's time becomes now; a create keeps its own). Null when there
   * is none to fold into, or a flush is running here or in another window (the caller adds a new change).
   */
  amend(match: (item: OutboxItem) => boolean, merge: (item: OutboxItem) => AmendResult): Promise<OutboxItem | null>;
}

export interface OutboxOptions {
  now?: () => number;
  newId?: () => string;
  /** Run before each flush: the old localStorage queue (offline-replay) goes first. */
  before?: () => Promise<unknown>;
  /** The lock that lets one window send at a time (default navigator.locks; null = this window only). */
  locks?: LockManagerLike | null;
  /** The lock's name: one per person (`mico360-outbox:<userId>`). */
  lockName?: string;
}

const MAX_SERVER_ERRORS = 5;

/** A sent change, and the kind of the same thing's next change it re-bases (rebaseAfter). */
const REBASED: Partial<Record<OutboxKind, OutboxKind>> = {
  'note.edit': 'note.edit',
  'note.add': 'note.edit',
  'actionItem.update': 'actionItem.update',
  'actionItem.add': 'actionItem.update',
};
const IDMAP = (clientId: string) => `idmap:${clientId}`;

const WORDS = {
  serverError: 'The server couldn’t save this. Try again later.',
  refused: (message: string) => `This change couldn’t be saved: ${message}`,
  noAccess: (noun: string) => `You no longer have access to this ${noun}`,
  deleted: (noun: string) => `This ${noun} was deleted`,
  merged: (key: string | null) => (key ? `Merged into ${key}` : 'Merged into another task'),
};

const NOUN: Record<OutboxTargetType, string> = {
  task: 'task',
  meeting: 'meeting',
  note: 'note',
  actionItem: 'action item',
  checklistItem: 'checklist item',
  comment: 'comment',
};

/** What a create makes (a repeat of it may say that thing is gone). */
const CREATED: Partial<Record<OutboxKind, string>> = {
  'task.create': 'task',
  'checklist.add': 'checklist item',
  'comment.add': 'comment',
  'note.add': 'note',
  'actionItem.add': 'action item',
  'file.upload': 'file',
  'noteFile.upload': 'file',
};

function defaultId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

const copy = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Every string in a value (payload/base), for the id map. */
function strings(v: unknown, out: Set<string>, depth = 0): Set<string> {
  if (depth > 6) return out;
  if (typeof v === 'string') {
    if (v.length > 0 && v.length <= 128) out.add(v);
  } else if (Array.isArray(v)) {
    for (const x of v) strings(x, out, depth + 1);
  } else if (isRecord(v)) {
    for (const x of Object.values(v)) strings(x, out, depth + 1);
  }
  return out;
}

/** The value with every string found in `map` replaced; `changed` says whether anything was. */
function replaced(v: unknown, map: Map<string, string | null>, depth = 0): { value: unknown; changed: boolean } {
  if (depth > 6) return { value: v, changed: false };
  if (typeof v === 'string') {
    const to = map.get(v);
    return to ? { value: to, changed: true } : { value: v, changed: false };
  }
  if (Array.isArray(v)) {
    let changed = false;
    const value = v.map((x) => {
      const r = replaced(x, map, depth + 1);
      changed ||= r.changed;
      return r.value;
    });
    return changed ? { value, changed } : { value: v, changed: false };
  }
  if (isRecord(v)) {
    let changed = false;
    const value: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      const r = replaced(x, map, depth + 1);
      changed ||= r.changed;
      value[k] = r.value;
    }
    return changed ? { value, changed } : { value: v, changed: false };
  }
  return { value: v, changed: false };
}

type ErrorBody = { code?: string; message?: string; details?: unknown; clashes?: unknown; applied?: unknown };

function errorOf(body: unknown): ErrorBody {
  if (isRecord(body) && isRecord(body.error)) return body.error as ErrorBody;
  return {};
}

/** The id a create's answer names (`{ data: { id } }`). */
function createdId(body: unknown): string | null {
  const data = isRecord(body) && isRecord(body.data) ? body.data : isRecord(body) ? body : null;
  return data && typeof data.id === 'string' && data.id ? data.id : null;
}

type Outcome =
  | { kind: 'sent' }
  | { kind: 'pause'; reason: PauseReason }
  | { kind: 'failed'; words: string }
  | { kind: 'clash'; clashes: Clash[]; applied: string[] }
  | { kind: 'server-error' };

function classify(item: OutboxItem, res: SendResult): Outcome {
  if (res.network || res.status === 0) return { kind: 'pause', reason: 'offline' };
  const s = res.status;
  if (s >= 200 && s < 300) return { kind: 'sent' };
  const e = errorOf(res.body);
  const noun = NOUN[item.target.type] ?? 'item';
  const createdNoun = CREATED[item.kind];
  if (s === 401) return { kind: 'pause', reason: 'signed-out' };
  if (s === 429) return { kind: 'pause', reason: 'rate-limited' };
  // The server (or the proxy in front of it) is away for a moment: wait, nothing counted.
  if (s === 502 || s === 503 || s === 504) return { kind: 'pause', reason: 'server-busy' };
  if (s === 409) {
    if (e.code === 'IDEMPOTENCY_IN_PROGRESS') return { kind: 'pause', reason: 'still-sending' };
    // Someone saved between the server's read and write (a lost race there): tried again, counting toward five.
    if (e.code === 'VERSION_CONFLICT') return { kind: 'server-error' };
    if (e.code === 'EDIT_CONFLICT') {
      const clashes = Array.isArray(e.clashes) ? (e.clashes as Clash[]) : [];
      const applied = Array.isArray(e.applied) ? e.applied.filter((x): x is string => typeof x === 'string') : [];
      return { kind: 'clash', clashes, applied };
    }
    if (e.code === 'TASK_MERGED') {
      const key = isRecord(e.details) && typeof e.details.mainKey === 'string' ? e.details.mainKey : null;
      return { kind: 'failed', words: WORDS.merged(key) };
    }
    // A repeated create whose original was deleted meanwhile (a removed note's id).
    if (e.code === 'CLIENT_ID_IN_USE') return { kind: 'failed', words: WORDS.deleted(createdNoun ?? noun) };
  }
  // A rule refused it, not access (Super Urgent is for managers, v1.36.0): the server's own words.
  if (s === 403 && /Super Urgent/.test(e.message ?? '')) return { kind: 'failed', words: WORDS.refused(e.message!) };
  if (s === 403) return { kind: 'failed', words: WORDS.noAccess(noun) };
  if (s === 404) {
    if (e.code === 'TASK_DELETED') return { kind: 'failed', words: WORDS.deleted('task') };
    // A create sent before (its answer lost) that now answers 404: what it made was deleted since.
    if (createdNoun && item.clientId && item.attempts > 1) return { kind: 'failed', words: WORDS.deleted(createdNoun) };
    return { kind: 'failed', words: WORDS.deleted(noun) };
  }
  if (s >= 500) return { kind: 'server-error' };
  const message = e.message || (typeof res.body === 'string' && res.body.length < 200 ? res.body : '') || `the server said no (${s})`;
  return { kind: 'failed', words: WORDS.refused(message) };
}

/** navigator.locks as the outbox uses it (the old queue uses the same API: offline-replay withQueueLock). */
export interface LockManagerLike {
  request<T>(name: string, opts: { ifAvailable?: boolean }, cb: (lock: unknown) => Promise<T>): Promise<T>;
}

function browserLocks(): LockManagerLike | null {
  try {
    const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManagerLike }).locks : undefined;
    return locks && typeof locks.request === 'function' ? locks : null;
  } catch {
    return null;
  }
}

const sorted = (items: Iterable<OutboxItem>) => [...items].sort((a, b) => a.queuedAt - b.queuedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * The store is the only record: the installed app may have two windows on one outbox, so every call reads the
 * items afresh and writes each change straight back. Only one window sends at a time (a per-person lock); a write
 * after a wait first checks the item is still the one it read (not sent, retried or discarded elsewhere).
 */
export function createOutbox(store: OfflineStore, send: Sender, opts: OutboxOptions = {}): Outbox {
  const now = opts.now ?? Date.now;
  const newId = opts.newId ?? defaultId;
  const locks = opts.locks !== undefined ? opts.locks : browserLocks();
  const lockName = opts.lockName ?? 'mico360-outbox';
  /** clientId → real id, once known (a miss is looked up again: another window may have learnt it). */
  const idmap = new Map<string, string>();
  const listeners = new Set<(items: OutboxItem[]) => void>();
  const settled = new Set<SettleListener>();
  const emit = (item: OutboxItem, how: SettleHow, answer?: unknown) => {
    for (const fn of settled) {
      try {
        fn(copy(item), how, answer);
      } catch {
        // A listener's trouble never stops the outbox.
      }
    }
  };
  let flushing: Promise<FlushResult> | null = null;
  let ready: Promise<void> | null = null;
  /** The person's lock while this window (this outbox) holds it: each settles once it is let go. */
  const heldHere = new Set<{ done?: Promise<void> }>();

  async function readAll(): Promise<Map<string, OutboxItem>> {
    const m = new Map<string, OutboxItem>();
    for (const saved of await store.all<OutboxItem>('outbox')) m.set(saved.id, copy(saved));
    return m;
  }

  async function readOne(id: string): Promise<OutboxItem | undefined> {
    const saved = await store.get<OutboxItem>('outbox', id);
    return saved ? copy(saved) : undefined;
  }

  const save = (it: OutboxItem) => store.put('outbox', it.id, copy(it));

  /**
   * A change is gone for good (sent, or discarded): the files it kept on this device go with it (Task 13). Only then —
   * a file the server hasn't confirmed stays for a Retry. Best effort: a leftover copy is wiped with the person's data.
   */
  async function dropBlobs(it: Pick<OutboxItem, 'blobIds'> | undefined): Promise<void> {
    for (const id of it?.blobIds ?? []) await store.del('blobs', id).catch(() => {});
  }

  /** Remove a change from the store, and its kept files with it. */
  async function remove(it: OutboxItem): Promise<void> {
    await store.del('outbox', it.id);
    await dropBlobs(it);
  }

  /**
   * Write `it` only while the stored copy is still the one it was read as (same state and key): a change
   * sent, retried, settled or discarded meanwhile (another window) is never written over. A discard asked for
   * while it was sending wins: the item is removed instead.
   */
  async function saveIfCurrent(it: OutboxItem, was: { state: OutboxState; idempotencyKey: string }): Promise<'saved' | 'gone' | 'discarded'> {
    const stored = await readOne(it.id);
    if (!stored || stored.state !== was.state || stored.idempotencyKey !== was.idempotencyKey) return 'gone';
    if (stored.discardRequested) {
      await remove(stored);
      return 'discarded';
    }
    await save(it);
    return 'saved';
  }

  async function notify(): Promise<void> {
    if (!listeners.size) return;
    let list: OutboxItem[];
    try {
      list = sorted((await readAll()).values());
    } catch {
      return;
    }
    for (const fn of listeners) {
      try {
        fn(list.map(copy));
      } catch {
        // A listener's trouble never stops the outbox.
      }
    }
  }

  /** Run `fn` holding the person's outbox lock; `busy` when another window holds it. No lock API: just run. */
  function withLock<T>(fn: () => Promise<T>, busy: () => Promise<T>): Promise<T> {
    if (!locks) return fn();
    const hold: { done?: Promise<void> } = {};
    const p = locks.request(lockName, { ifAvailable: true }, async (lock) => {
      if (!lock) return busy();
      heldHere.add(hold);
      return fn();
    });
    // Settles once the lock is let go again (the lock API releases before its promise settles).
    hold.done = p.then(
      () => {},
      () => {},
    );
    void hold.done.then(() => heldHere.delete(hold));
    return p;
  }

  /**
   * e2e fix 1: as withLock, but a hold of THIS window's own (its start-up check, an amend, a sync) is waited for and
   * the lock asked for again: only another window holding it counts as busy. (The first flush after a sign-in used
   * to meet its own start-up check and skip the first sync.)
   */
  function withLockHere<T>(fn: () => Promise<T>, busy: () => Promise<T>, tries = 0): Promise<T> {
    return withLock(fn, async () => {
      const mine = [...heldHere].map((h) => h.done);
      if (!mine.length || tries >= 20) return busy();
      await Promise.all(mine);
      return withLockHere(fn, busy, tries + 1);
    });
  }

  /**
   * Items left 'sending' by a crash or a closed app go again with the same key; one whose discard was asked
   * for meanwhile is removed. Only while holding the lock (another window may really be sending them).
   */
  async function recoverStale(): Promise<void> {
    for (const it of (await readAll()).values()) {
      if (it.state !== 'sending') continue;
      if (it.discardRequested) {
        await remove(it);
        continue;
      }
      it.state = 'pending';
      await save(it);
    }
  }

  function ensureReady(): Promise<void> {
    ready ??= withLock(recoverStale, async () => {}).catch((e: unknown) => {
      ready = null; // read again next time
      throw e;
    });
    return ready;
  }

  async function lookup(id: string): Promise<string | null> {
    const known = idmap.get(id);
    if (known) return known;
    const real = await store.get<string>('meta', IDMAP(id));
    if (typeof real === 'string' && real) {
      idmap.set(id, real);
      return real;
    }
    return null;
  }

  /** Point an item at real ids where it still names a client id the server has answered for (saved if current). */
  async function rewrite(it: OutboxItem): Promise<void> {
    const found = strings(it.base, strings(it.payload, new Set([it.target.id])));
    const map = new Map<string, string | null>();
    for (const s of found) {
      // An item's own client id is never rewritten in its own payload (a repeat must send the same one).
      if (s === it.clientId) continue;
      const real = await lookup(s);
      if (real) map.set(s, real);
    }
    if (!map.size) return;
    let changed = false;
    const target = map.get(it.target.id);
    if (target) {
      it.target = { ...it.target, id: target };
      changed = true;
    }
    const p = replaced(it.payload, map);
    if (p.changed) {
      it.payload = p.value;
      changed = true;
    }
    const b = replaced(it.base, map);
    if (b.changed) {
      it.base = b.value;
      changed = true;
    }
    if (changed) await saveIfCurrent(it, it);
  }

  async function add(input: NewOutboxItem): Promise<OutboxItem> {
    if (CREATED[input.kind] && input.kind !== 'file.upload' && !input.clientId) throw new Error(`${input.kind} needs a clientId`);
    await ensureReady();
    const m = await readAll();
    const at = now();
    const last = Math.max(0, ...[...m.values()].map((i) => i.queuedAt));
    const syncToken = input.syncToken !== undefined ? input.syncToken : ((await store.get<string>('meta', 'syncToken')) ?? null);
    const item: OutboxItem = {
      id: newId(),
      kind: input.kind,
      target: { ...input.target },
      payload: copy(input.payload),
      ...(input.base !== undefined ? { base: copy(input.base) } : {}),
      madeAt: input.madeAt ?? new Date(at).toISOString(),
      syncToken: typeof syncToken === 'string' && syncToken ? syncToken : null,
      idempotencyKey: input.idempotencyKey ?? newId(),
      ...(input.clientId ? { clientId: input.clientId } : {}),
      ...(input.blobIds?.length ? { blobIds: [...input.blobIds] } : {}),
      ...(input.triedOnline ? { triedOnline: true } : {}),
      queuedAt: Math.max(at, last + 1),
      attempts: 0,
      state: 'pending',
      label: input.label,
    };
    await save(item);
    await notify();
    return copy(item);
  }

  /** The ids an item holds up behind it while it waits or is held (its thing, and what it creates). */
  function hold(blocked: Set<string>, it: OutboxItem): void {
    blocked.add(it.target.id);
    if (it.clientId) blocked.add(it.clientId);
  }

  function waits(it: OutboxItem, blocked: Set<string>): boolean {
    if (blocked.has(it.target.id)) return true;
    // A change naming something an earlier held change creates (a checklist item under a task made offline).
    for (const s of strings(it.payload, new Set())) if (s !== it.clientId && blocked.has(s)) return true;
    return false;
  }

  /** A create was answered: remember the real id, and point every later change at it. */
  async function mapCreated(clientId: string, realId: string): Promise<void> {
    await store.put('meta', IDMAP(clientId), realId);
    idmap.set(clientId, realId);
    for (const other of (await readAll()).values()) if (other.state !== 'sending') await rewrite(other);
  }

  type SendOutcome = Outcome | { kind: 'gone' };

  async function sendOne(candidate: OutboxItem): Promise<SendOutcome> {
    // Read again just before: sent, retried or discarded in another window meanwhile → not this one's to send.
    const it = await readOne(candidate.id);
    if (!it || it.state !== 'pending' || it.idempotencyKey !== candidate.idempotencyKey) return { kind: 'gone' };
    // As stored now (a change folded in since the pass read it goes too), pointed at real ids.
    await rewrite(it);
    // Saved as sending (and the attempt counted) before it leaves: a crash after this re-sends with the same key.
    it.state = 'sending';
    it.attempts += 1;
    await save(it);
    await notify();
    let res: SendResult;
    try {
      res = await send(copy(it));
    } catch (error) {
      res = { status: 0, network: true, body: null, headers: {}, error };
    }
    let outcome: SendOutcome = classify(it, res);
    const sending = { state: 'sending' as const, idempotencyKey: it.idempotencyKey };
    if (outcome.kind === 'sent') {
      // What a create made exists whatever happens to the item: later changes still point at it.
      if (it.clientId) {
        const real = createdId(res.body);
        if (real && real !== it.clientId) await mapCreated(it.clientId, real);
      }
      await rebaseAfter(it, res.body);
      // The server has it (a file: its copy here is no longer needed).
      await remove(it);
      emit(it, 'sent', res.body);
    } else {
      switch (outcome.kind) {
        case 'pause':
          it.state = 'pending';
          it.serverErrors = 0;
          break;
        case 'failed':
          it.state = 'failed';
          it.lastError = outcome.words;
          it.serverErrors = 0;
          break;
        case 'clash':
          it.state = 'clash';
          it.clash = { clashes: outcome.clashes, applied: outcome.applied };
          it.lastError = undefined;
          it.serverErrors = 0;
          break;
        case 'server-error':
          it.serverErrors = (it.serverErrors ?? 0) + 1;
          if (it.serverErrors >= MAX_SERVER_ERRORS) {
            it.state = 'failed';
            it.lastError = WORDS.serverError;
            outcome = { kind: 'failed', words: WORDS.serverError };
          } else {
            it.state = 'pending';
          }
          break;
      }
      // Discarded while it was on its way: the answer is dropped, the item stays gone.
      const written = await saveIfCurrent(it, sending);
      if (written !== 'saved' && outcome.kind !== 'pause') outcome = { kind: 'gone' };
      if (written === 'saved' && outcome.kind === 'failed') emit(it, 'failed');
    }
    await notify();
    return outcome;
  }

  async function run(): Promise<FlushResult> {
    if (opts.before) {
      try {
        await opts.before();
      } catch {
        // The old queue's trouble never stops the new one.
      }
    }
    await recoverStale();
    ready ??= Promise.resolve();
    const result: FlushResult = { sent: 0, failed: 0, clashes: 0, remaining: 0, paused: null };
    /** Items that met a server error in this flush: tried again next flush, not now. */
    const later = new Set<string>();
    // Each pass reads the store again (another window may have added, retried or discarded); the guard only
    // stops a runaway loop (an item another window keeps changing under this one).
    for (let guard = 0; guard < 10_000; guard++) {
      const blocked = new Set<string>();
      let next: OutboxItem | null = null;
      for (const it of sorted((await readAll()).values())) {
        if (it.state === 'failed' || it.state === 'clash') {
          hold(blocked, it);
          continue;
        }
        if (it.state !== 'pending') continue;
        await rewrite(it);
        if (later.has(it.id) || waits(it, blocked)) {
          hold(blocked, it);
          continue;
        }
        next = it;
        break;
      }
      if (!next) break;
      const outcome = await sendOne(next);
      if (outcome.kind === 'sent') result.sent++;
      else if (outcome.kind === 'failed') result.failed++;
      else if (outcome.kind === 'clash') result.clashes++;
      else if (outcome.kind === 'server-error') later.add(next.id);
      else if (outcome.kind === 'pause') {
        result.paused = outcome.reason;
        break;
      }
    }
    result.remaining = await pendingCount();
    return result;
  }

  async function pendingCount(): Promise<number> {
    return [...(await readAll()).values()].filter((i) => i.state === 'pending' || i.state === 'sending').length;
  }

  function flush(): Promise<FlushResult> {
    flushing ??= withLockHere(run, async () => ({ sent: 0, failed: 0, clashes: 0, remaining: await pendingCount(), paused: 'other-window' as const })).finally(() => {
      flushing = null;
    });
    return flushing;
  }

  async function retry(id: string): Promise<void> {
    await ensureReady();
    const it = await readOne(id);
    // A clash is settled with resolve (Keep mine / Keep theirs), not sent again as it was.
    if (!it || it.state !== 'failed') return;
    const was = { state: it.state, idempotencyKey: it.idempotencyKey };
    it.state = 'pending';
    it.lastError = undefined;
    it.serverErrors = 0;
    // The refusal is stored under the old key (Task 1 keeps 4xx answers): a fresh one lets the server look again.
    it.idempotencyKey = newId();
    if ((await saveIfCurrent(it, was)) === 'saved') emit(it, 'retried');
    await notify();
  }

  async function discard(id: string): Promise<void> {
    await ensureReady();
    const it = await readOne(id);
    if (!it) return;
    if (it.state === 'sending') {
      // On its way now: the answer is dropped when it comes (or the item is removed on the next start).
      await save({ ...it, discardRequested: true });
    } else {
      await remove(it);
    }
    emit(it, 'discarded');
    await notify();
  }

  /** Assignee ids compare as they are; tag names case-insensitively (as the server matches them). */
  const sameId = (kind: OutboxKind) => (a: string, b: string) => (kind === 'tags.merge' ? a.toLowerCase() === b.toLowerCase() : a === b);

  function resolveSet(it: OutboxItem, clashes: SetClash[], pick: (key: string) => 'mine' | 'theirs', applied: string[]): void {
    const eq = sameId(it.kind);
    const p = isRecord(it.payload) ? { ...it.payload } : {};
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    let add = strs(p.add).filter((x) => !applied.some((a) => eq(a, x)));
    let rem = strs(p.remove).filter((x) => !applied.some((a) => eq(a, x)));
    let base = strs(it.base);
    for (const c of clashes) {
      if (pick(c.id) === 'theirs') {
        add = add.filter((x) => !eq(x, c.id));
        rem = rem.filter((x) => !eq(x, c.id));
      } else if (c.theirs === 'remove') {
        // They took it off: the list as it is now doesn't have it, so mine adds it back.
        base = base.filter((x) => !eq(x, c.id));
      } else if (!base.some((x) => eq(x, c.id))) {
        // They put it on: the list as it is now has it, so mine takes it off.
        base = [...base, c.id];
      }
    }
    it.payload = { ...p, add, remove: rem };
    it.base = base;
  }

  function resolveFields(it: OutboxItem, clashes: FieldClash[], pick: (key: string) => 'mine' | 'theirs', applied: string[]): void {
    const p = isRecord(it.payload) ? { ...it.payload } : {};
    const base = isRecord(it.base) ? { ...it.base } : {};
    const drop = (f: string) => {
      delete p[f];
      delete base[f];
      // A note's format belongs to its body: kept or dropped with it.
      if (f === 'body' && (it.kind === 'note.edit' || it.kind === 'comment.edit')) {
        delete p.format;
        delete base.format;
      }
    };
    // Fields already saved are not sent again.
    for (const f of applied) drop(f);
    for (const c of clashes) {
      if (pick(c.field) === 'theirs') drop(c.field);
      else base[c.field] = c.theirs;
    }
    it.payload = p;
    it.base = base;
  }

  async function resolve(id: string, choice: ResolveChoice): Promise<void> {
    await ensureReady();
    const it = await readOne(id);
    if (!it || it.state !== 'clash' || !it.clash) throw new Error('Nothing to settle for this change.');
    const was = { state: it.state, idempotencyKey: it.idempotencyKey };
    const clashes = it.clash.clashes;
    const applied = it.clash.applied;

    if (choice === 'both') {
      if (it.kind !== 'note.edit') throw new Error('Keep both is for meeting notes only.');
      const p = isRecord(it.payload) ? it.payload : {};
      const meetingId = typeof p.meetingId === 'string' ? p.meetingId : null;
      if (!meetingId || typeof p.body !== 'string' || !p.body) throw new Error('This note change has no text to keep.');
      // Mine becomes a new note of the same meeting, added after theirs; theirs stays as it is.
      const keep: Record<string, unknown> = { meetingId, body: p.body };
      for (const k of ['format', 'type', 'agendaItemId', 'highlighted'] as const) if (p[k] !== undefined) keep[k] = p[k];
      // Only a decision says who decided it, so the note it came from was one.
      if (Array.isArray(p.decidedBy) && p.decidedBy.length) {
        keep.decidedBy = p.decidedBy;
        keep.type ??= 'DECISION';
      }
      const note: OutboxItem = {
        id: newId(),
        kind: 'note.add',
        target: { type: 'meeting', id: meetingId },
        payload: keep,
        madeAt: it.madeAt,
        syncToken: it.syncToken,
        idempotencyKey: newId(),
        clientId: newId(),
        queuedAt: it.queuedAt,
        attempts: 0,
        state: 'pending',
        label: it.label,
      };
      const stored = await readOne(id);
      if (!stored || stored.state !== 'clash' || stored.idempotencyKey !== was.idempotencyKey) return;
      await save(note);
      await store.del('outbox', id);
      await notify();
      return;
    }

    const pick = (key: string): 'mine' | 'theirs' => (typeof choice === 'string' ? choice : (choice[key] ?? 'theirs'));
    const keys = clashes.map((c) => (isSetClash(c) ? c.id : c.field));
    if (!keys.some((k) => pick(k) === 'mine')) {
      // Keep theirs everywhere: what was saved stays saved; the rest of mine is dropped.
      await discard(id);
      return;
    }
    if (it.kind === 'assignees.merge' || it.kind === 'tags.merge' || it.kind === 'categories.merge') resolveSet(it, clashes.filter(isSetClash), pick, applied);
    else resolveFields(it, clashes.filter((c): c is FieldClash => !isSetClash(c)), pick, applied);
    it.state = 'pending';
    it.clash = undefined;
    it.lastError = undefined;
    it.serverErrors = 0;
    // A new key: the clash answer is stored under the old one.
    it.idempotencyKey = newId();
    if ((await saveIfCurrent(it, was)) === 'saved') emit(it, 'resolved');
    await notify();
  }

  async function list(): Promise<OutboxItem[]> {
    await ensureReady();
    return sorted((await readAll()).values());
  }

  function subscribe(fn: (items: OutboxItem[]) => void): () => void {
    listeners.add(fn);
    void (async () => {
      try {
        await ensureReady();
        const items = sorted((await readAll()).values());
        if (listeners.has(fn)) fn(items);
      } catch {
        // Heard again on the next change.
      }
    })();
    return () => {
      listeners.delete(fn);
    };
  }

  function onSettle(fn: SettleListener): () => void {
    settled.add(fn);
    return () => {
      settled.delete(fn);
    };
  }

  function exclusive<T>(fn: () => Promise<T>): Promise<T | null> {
    return withLockHere<T | null>(fn, async () => null);
  }

  /**
   * The same thing's next change, after one was sent: made against what I saw before my own save, it is made
   * against the server's answer instead: each base field that was what I sent (the server
   * cleans a note's HTML, so my words as sent are not what it kept). Otherwise my next save clashes with my last.
   */
  async function rebaseAfter(sent: OutboxItem, body: unknown): Promise<void> {
    const next = REBASED[sent.kind];
    const data = isRecord(body) && isRecord(body.data) ? body.data : null;
    if (!next || !data) return;
    const ids = new Set([sent.target.id]);
    if (CREATED[sent.kind]) {
      ids.clear();
      if (sent.clientId) ids.add(sent.clientId);
      if (typeof data.id === 'string') ids.add(data.id);
    }
    const sentFields = isRecord(sent.payload) ? sent.payload : {};
    const answer = (f: string) => (f === 'format' ? data.bodyFormat : data[f]);
    for (const other of sorted((await readAll()).values())) {
      if (other.id === sent.id || other.state !== 'pending' || other.kind !== next || !ids.has(other.target.id)) continue;
      const base = isRecord(other.base) ? { ...other.base } : null;
      let changed = false;
      if (base) {
        for (const [f, v] of Object.entries(base)) {
          if (!(f in sentFields) || answer(f) === undefined) continue;
          if (JSON.stringify(v) === JSON.stringify(sentFields[f])) {
            base[f] = answer(f);
            changed = true;
          }
        }
      }
      // Its version stays the one I saw: a field I did not just send is still checked against what the server has
      // now (a colleague's change in between is a clash, never overwritten).
      if (!changed) continue;
      await saveIfCurrent({ ...other, ...(base ? { base } : {}) }, other);
    }
  }

  async function amend(match: (item: OutboxItem) => boolean, merge: (item: OutboxItem) => AmendResult): Promise<OutboxItem | null> {
    await ensureReady();
    // A flush running (here, or holding the person's lock in another window) may be about to send it: no fold.
    if (flushing) return null;
    return withLock<OutboxItem | null>(async () => {
      const last = sorted((await readAll()).values())
        .filter((i) => !i.discardRequested && match(copy(i)))
        .at(-1);
      // Only one that never left this device: one tried (its first send may have reached the server and its
      // answer would be replayed), queued after a failed online try, on its way, held or failed gets a new change after it.
      if (!last || last.state !== 'pending' || last.attempts > 0 || last.triedOnline) return null;
      const was = { state: last.state, idempotencyKey: last.idempotencyKey };
      const next = merge(copy(last));
      const it: OutboxItem = { ...last, payload: copy(next.payload), ...(next.label ? { label: next.label } : {}), folds: (last.folds ?? 0) + 1 };
      if (next.base !== undefined) it.base = copy(next.base);
      else delete it.base;
      // An edit is as of its latest save; a create keeps the time it was made.
      if (!CREATED[last.kind]) it.madeAt = new Date(now()).toISOString();
      if ((await saveIfCurrent(it, was)) !== 'saved') return null;
      await notify();
      return copy(it);
    }, async () => null);
  }

  return { add, list, flush, retry, discard, resolve, subscribe, onSettle, exclusive, amend };
}
