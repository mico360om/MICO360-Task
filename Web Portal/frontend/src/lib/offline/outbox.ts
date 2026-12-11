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
  | 'note.add'
  | 'note.edit'
  | 'actionItem.add'
  | 'actionItem.update'
  | 'attendance.set'
  | 'file.upload';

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
}

/** What a page hands to `add`: the rest is filled in (id, key, time made, sync token, queue place, state). */
export type NewOutboxItem = Pick<OutboxItem, 'kind' | 'target' | 'payload' | 'label'> &
  Partial<Pick<OutboxItem, 'base' | 'clientId' | 'blobIds' | 'madeAt' | 'syncToken' | 'idempotencyKey'>>;

/** Why a flush stopped with changes still waiting (nothing is lost; the next flush goes on). */
export type PauseReason = 'offline' | 'signed-out' | 'rate-limited' | 'server-busy' | 'still-sending';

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
}

export interface OutboxOptions {
  now?: () => number;
  newId?: () => string;
  /** Run before each flush: the old localStorage queue (offline-replay) goes first. */
  before?: () => Promise<unknown>;
}

const MAX_SERVER_ERRORS = 5;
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
  if (s === 503) return { kind: 'pause', reason: 'server-busy' };
  if (s === 409) {
    if (e.code === 'IDEMPOTENCY_IN_PROGRESS') return { kind: 'pause', reason: 'still-sending' };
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

export function createOutbox(store: OfflineStore, send: Sender, opts: OutboxOptions = {}): Outbox {
  const now = opts.now ?? Date.now;
  const newId = opts.newId ?? defaultId;
  let items: Map<string, OutboxItem> | null = null;
  let loading: Promise<Map<string, OutboxItem>> | null = null;
  /** clientId → real id (null: looked up, none). The 'meta' store is the record; this saves lookups. */
  const idmap = new Map<string, string | null>();
  const listeners = new Set<(items: OutboxItem[]) => void>();
  let flushing: Promise<FlushResult> | null = null;

  async function load(): Promise<Map<string, OutboxItem>> {
    if (items) return items;
    loading ??= (async () => {
      const m = new Map<string, OutboxItem>();
      for (const saved of await store.all<OutboxItem>('outbox')) {
        const it = copy(saved);
        // Left mid-send by a crash or a closed app: it goes again, with the same key.
        if (it.state === 'sending') {
          it.state = 'pending';
          await store.put('outbox', it.id, copy(it));
        }
        m.set(it.id, it);
      }
      items = m;
      return m;
    })();
    return loading;
  }

  const sorted = (m: Map<string, OutboxItem>) => [...m.values()].sort((a, b) => a.queuedAt - b.queuedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  function notify(): void {
    if (!items || !listeners.size) return;
    const list = sorted(items).map(copy);
    for (const fn of listeners) {
      try {
        fn(list);
      } catch {
        // A listener's trouble never stops the outbox.
      }
    }
  }

  async function save(it: OutboxItem): Promise<void> {
    await store.put('outbox', it.id, copy(it));
  }

  async function remove(m: Map<string, OutboxItem>, id: string): Promise<void> {
    m.delete(id);
    await store.del('outbox', id);
  }

  async function lookup(id: string): Promise<string | null> {
    if (idmap.has(id)) return idmap.get(id)!;
    const real = (await store.get<string>('meta', IDMAP(id))) ?? null;
    idmap.set(id, typeof real === 'string' && real ? real : null);
    return idmap.get(id)!;
  }

  /** Point an item at real ids where it still names a client id the server has answered for. */
  async function rewrite(it: OutboxItem): Promise<boolean> {
    const found = strings(it.base, strings(it.payload, new Set([it.target.id])));
    const map = new Map<string, string | null>();
    for (const s of found) {
      // An item's own client id is never rewritten in its own payload (a repeat must send the same one).
      if (s === it.clientId) continue;
      const real = await lookup(s);
      if (real) map.set(s, real);
    }
    if (!map.size) return false;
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
    if (changed) await save(it);
    return changed;
  }

  async function add(input: NewOutboxItem): Promise<OutboxItem> {
    const m = await load();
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
      queuedAt: Math.max(at, last + 1),
      attempts: 0,
      state: 'pending',
      label: input.label,
    };
    await save(item);
    m.set(item.id, item);
    notify();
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
  async function mapCreated(m: Map<string, OutboxItem>, clientId: string, realId: string): Promise<void> {
    await store.put('meta', IDMAP(clientId), realId);
    idmap.set(clientId, realId);
    for (const other of m.values()) await rewrite(other);
  }

  async function sendOne(m: Map<string, OutboxItem>, it: OutboxItem): Promise<Outcome> {
    // Saved as sending (and the attempt counted) before it leaves: a crash after this re-sends with the same key.
    it.state = 'sending';
    it.attempts += 1;
    await save(it);
    notify();
    let res: SendResult;
    try {
      res = await send(copy(it));
    } catch (error) {
      res = { status: 0, network: true, body: null, headers: {}, error };
    }
    let outcome = classify(it, res);
    switch (outcome.kind) {
      case 'sent': {
        if (it.clientId) {
          const real = createdId(res.body);
          if (real && real !== it.clientId) await mapCreated(m, it.clientId, real);
        }
        await remove(m, it.id);
        break;
      }
      case 'pause':
        it.state = 'pending';
        await save(it);
        break;
      case 'failed':
        it.state = 'failed';
        it.lastError = outcome.words;
        it.serverErrors = 0;
        await save(it);
        break;
      case 'clash':
        it.state = 'clash';
        it.clash = { clashes: outcome.clashes, applied: outcome.applied };
        it.lastError = undefined;
        it.serverErrors = 0;
        await save(it);
        break;
      case 'server-error': {
        it.serverErrors = (it.serverErrors ?? 0) + 1;
        if (it.serverErrors >= MAX_SERVER_ERRORS) {
          it.state = 'failed';
          it.lastError = WORDS.serverError;
          await save(it);
          outcome = { kind: 'failed', words: WORDS.serverError };
          break;
        }
        it.state = 'pending';
        await save(it);
        break;
      }
    }
    notify();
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
    const m = await load();
    const result: FlushResult = { sent: 0, failed: 0, clashes: 0, remaining: 0, paused: null };
    /** Items that met a server error in this flush: tried again next flush, not now. */
    const later = new Set<string>();
    for (;;) {
      const blocked = new Set<string>();
      let next: OutboxItem | null = null;
      for (const it of sorted(m)) {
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
      const outcome = await sendOne(m, next);
      if (outcome.kind === 'sent') result.sent++;
      else if (outcome.kind === 'failed') result.failed++;
      else if (outcome.kind === 'clash') result.clashes++;
      else if (outcome.kind === 'server-error') later.add(next.id);
      else {
        result.paused = outcome.reason;
        break;
      }
    }
    result.remaining = [...m.values()].filter((i) => i.state === 'pending').length;
    return result;
  }

  function flush(): Promise<FlushResult> {
    flushing ??= run().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  async function retry(id: string): Promise<void> {
    const m = await load();
    const it = m.get(id);
    if (!it || (it.state !== 'failed' && it.state !== 'clash')) return;
    it.state = 'pending';
    it.lastError = undefined;
    it.clash = undefined;
    it.serverErrors = 0;
    // The refusal is stored under the old key (Task 1 keeps 4xx answers): a fresh one lets the server look again.
    it.idempotencyKey = newId();
    await save(it);
    notify();
  }

  async function discard(id: string): Promise<void> {
    const m = await load();
    if (!m.has(id)) return;
    await remove(m, id);
    notify();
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
    // Fields already saved are not sent again.
    for (const f of applied) {
      delete p[f];
      delete base[f];
    }
    for (const c of clashes) {
      if (pick(c.field) === 'theirs') {
        delete p[c.field];
        delete base[c.field];
      } else {
        base[c.field] = c.theirs;
      }
    }
    it.payload = p;
    it.base = base;
  }

  async function resolve(id: string, choice: ResolveChoice): Promise<void> {
    const m = await load();
    const it = m.get(id);
    if (!it || it.state !== 'clash' || !it.clash) throw new Error('Nothing to settle for this change.');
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
      const clientId = newId();
      const note: OutboxItem = {
        id: newId(),
        kind: 'note.add',
        target: { type: 'meeting', id: meetingId },
        payload: keep,
        madeAt: it.madeAt,
        syncToken: it.syncToken,
        idempotencyKey: newId(),
        clientId,
        queuedAt: it.queuedAt,
        attempts: 0,
        state: 'pending',
        label: it.label,
      };
      await save(note);
      m.set(note.id, note);
      await remove(m, it.id);
      notify();
      return;
    }

    const pick = (key: string): 'mine' | 'theirs' => (typeof choice === 'string' ? (choice as 'mine' | 'theirs') : (choice[key] ?? 'theirs'));
    const keys = clashes.map((c) => (isSetClash(c) ? c.id : c.field));
    if (!keys.some((k) => pick(k) === 'mine')) {
      // Keep theirs everywhere: what was saved stays saved; the rest of mine is dropped.
      await discard(id);
      return;
    }
    const sets = clashes.filter(isSetClash);
    const fields = clashes.filter((c): c is FieldClash => !isSetClash(c));
    if (it.kind === 'assignees.merge' || it.kind === 'tags.merge') resolveSet(it, sets, pick, applied);
    else resolveFields(it, fields, pick, applied);
    it.state = 'pending';
    it.clash = undefined;
    it.lastError = undefined;
    it.serverErrors = 0;
    // A new key: the clash answer is stored under the old one.
    it.idempotencyKey = newId();
    await save(it);
    notify();
  }

  async function list(): Promise<OutboxItem[]> {
    return sorted(await load()).map(copy);
  }

  function subscribe(fn: (items: OutboxItem[]) => void): () => void {
    listeners.add(fn);
    void load().then(() => {
      if (listeners.has(fn)) notify();
    });
    return () => {
      listeners.delete(fn);
    };
  }

  return { add, list, flush, retry, discard, resolve, subscribe };
}
