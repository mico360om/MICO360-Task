import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { SnapshotPage } from '../../api/offline';
import type { ApiTask } from '../../api/tasks';
import { ApiError } from '../api-client';
import type { OfflineStore } from './db';
import { filterTasksOffline } from './filters';
import { followOutbox } from './follow';
import { reapplyPending } from './optimistic';
import type { FlushResult, Outbox, OutboxItem } from './outbox';
import { invalidateTaskQueries } from '../task-cache';
import { noteSent, resetOfflineSyncState, useOfflineSyncState } from './sync-state';
import { saveOfflineCopyNow } from './persist';

/**
 * The installed app's background copy of everything the person can see (GET /offline/snapshot), written into
 * the same React Query keys the pages read — so pages open offline without changing. Installed app only and
 * only while an administrator allows offline use; a normal tab never runs any of this.
 *
 * A key someone is looking at right now (it has an observer) is left alone: its page reads it live.
 */

export interface SyncApi {
  snapshot(since?: string, page?: string): Promise<SnapshotPage>;
}

export interface SyncOptions {
  /** The signed-in person (My Tasks are theirs). */
  meId?: string;
  now?: () => number;
  /** How the wait after "too many requests" is done (tests skip it). */
  wait?: (ms: number) => Promise<void>;
  /**
   * Task 14: is this run still for the person signed in now? Checked after every wait on the server and before
   * anything is written: false = the run is abandoned quietly (resolves null), so a sign-out or another person
   * signing in mid-sync never gets the previous person's data in the shared cache or in their database.
   */
  isCurrent?: () => boolean;
}

export const SYNC_INTERVAL_MS = 10 * 60_000;
const RATE_LIMIT_WAIT_MS = 15_000;
const RATE_LIMIT_TRIES = 4;
/** The longest wait the app takes on the server's word (Retry-After). */
const RATE_LIMIT_MAX_WAIT_MS = 120_000;

const TASK_PARTS = ['task', 'comments', 'checklist', 'attachments', 'assignees'] as const;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** How long the server asked to wait (its Retry-After, also in the answer's details); null when it didn't say. */
function retryAfterMs(err: ApiError): number | null {
  const seconds = Number((err.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, RATE_LIMIT_MAX_WAIT_MS) : null;
}

/**
 * The server is already reading a snapshot for this person (another window or device): this run stops, quietly — the
 * one running fills the copy, and the next trigger here tries again. (Waiting would only spend the run limit.)
 */
export class SyncBusyError extends Error {
  /** The server's wait (its Retry-After: 2 s for this person's own sync, 15–30 s when the server is full), or null. */
  readonly retryAfterMs: number | null;
  constructor(retryAfterMs: number | null = null) {
    super('Another window is syncing.');
    this.name = 'SyncBusyError';
    this.retryAfterMs = retryAfterMs;
  }
}

/** The server's "a sync is already running" answer (429 with details.busy), not its run limit. */
export function isSyncBusy(err: unknown): boolean {
  return err instanceof ApiError && err.status === 429 && (err.details as { busy?: unknown } | undefined)?.busy === true;
}

/** One page, asked again after the wait the server asks for (or a short one) when it says too many requests. */
async function askPage(api: SyncApi, since: string | undefined, token: string | undefined, wait: (ms: number) => Promise<void>): Promise<SnapshotPage> {
  for (let tries = 1; ; tries++) {
    try {
      return await api.snapshot(since, token);
    } catch (err) {
      if (isSyncBusy(err)) throw new SyncBusyError(retryAfterMs(err as ApiError));
      if (!(err instanceof ApiError) || err.status !== 429 || tries >= RATE_LIMIT_TRIES) throw err;
      await wait(retryAfterMs(err) ?? RATE_LIMIT_WAIT_MS * tries);
    }
  }
}

export async function runSync(qc: QueryClient, store: OfflineStore, api: SyncApi, opts: SyncOptions = {}): Promise<{ at: string } | null> {
  const now = opts.now ?? Date.now;
  const wait = opts.wait ?? sleep;
  const current = opts.isCurrent ?? (() => true);
  if (!current()) return null;
  let since = (await store.get<string>('meta', 'cursor')) ?? undefined;
  if (since) {
    // e2e fix 1 follow-up: an incremental answer rebuilds the lists from the task rows in the cache. Right after the
    // app opens, the saved copy may not be back in the cache yet: the lists would be rebuilt from nothing. Then the
    // whole copy is asked for instead.
    if (!(await copyInCache(qc, store))) since = undefined;
  }

  const live = (key: QueryKey) => (qc.getQueryCache().find({ queryKey: key, exact: true })?.getObserversCount() ?? 0) > 0;
  let updatedAt = now();
  const put = (key: QueryKey, data: unknown) => {
    if (!live(key)) qc.setQueryData(key, data, { updatedAt });
  };
  const drop = (key: QueryKey) => {
    if (!live(key)) qc.removeQueries({ queryKey: key, exact: true });
  };

  // Read every page first: nothing is replaced until the whole answer is in (a dropped connection changes nothing).
  const pages: SnapshotPage[] = [];
  let token: string | undefined;
  let restarts = 0;
  for (;;) {
    let page: SnapshotPage;
    try {
      page = await askPage(api, since, token, wait);
    } catch (err) {
      if (!current()) return null;
      // A later page's link expired (a long wait) or is no longer good (400), or the server says start again (409
      // OFFLINE_RESTART: what the person sees changed, or that page was already sent): page 1 again, once.
      const startAgain = err instanceof ApiError && (err.status === 400 || (err.status === 409 && err.code === 'OFFLINE_RESTART'));
      if (!startAgain || !token || restarts >= 1) throw err;
      restarts++;
      pages.length = 0;
      token = undefined;
      continue;
    }
    if (!current()) return null;
    if (page.restarted) pages.length = 0; // the server started again (the person's scope changed between pages)
    pages.push(page);
    if (!page.nextPage) break;
    token = page.nextPage;
  }
  const first = pages[0]!;
  const last = pages[pages.length - 1]!;
  updatedAt = Date.parse(last.serverTime) || now();
  // An incremental answer adds to the tasks the last sync kept: read before anything is written, and nothing is
  // written if the person signed out meanwhile (final review I2).
  const before = first.full ? undefined : await store.get<string[]>('meta', 'taskIds');
  if (!current()) return null;

  // ---- tasks ----
  const seen = new Set<string>();
  for (const p of pages) {
    for (const t of p.tasks) {
      seen.add(t.row.id);
      if (!live(['task', t.row.id])) qc.setQueryData(['task', t.row.id], (old: ApiTask | undefined) => ({ ...(old ?? {}), ...t.row }), { updatedAt });
      put(['comments', t.row.id], t.comments);
      put(['checklist', t.row.id], t.checklist);
      put(['attachments', t.row.id], t.attachments);
      // e2e fix 2: the panel's Assigned reads its own key (an older server sends none: left alone).
      if (Array.isArray(t.assignees)) put(['assignees', t.row.id], t.assignees);
    }
  }
  const dropTask = (id: string) => {
    for (const part of TASK_PARTS) drop([part, id]);
  };
  const cachedTaskIds = () =>
    qc
      .getQueryCache()
      .findAll({ queryKey: ['task'] })
      .filter((q) => q.queryKey.length === 2 && typeof q.queryKey[1] === 'string')
      .map((q) => q.queryKey[1] as string);
  // The tasks the sync has given (the lists are built from these only — never from a task opened by its link).
  let synced: Set<string>;
  if (first.full) {
    for (const id of cachedTaskIds()) if (!seen.has(id)) dropTask(id);
    synced = seen;
  } else {
    for (const id of first.removed.tasks) dropTask(id);
    synced = new Set([...(before ?? cachedTaskIds()), ...seen]);
    for (const id of first.removed.tasks) synced.delete(id);
  }

  // ---- projects (always complete) ----
  const projectIds = new Set(first.projects.map((p) => p.id));
  put(['projects'], first.projects);

  // ---- the lists, from the task copy ----
  const tasks = [...synced]
    .map((id) => qc.getQueryData<ApiTask>(['task', id]))
    .filter((t): t is ApiTask => !!t && typeof t.projectId === 'string');
  // A task of a project the person no longer sees (after a full refresh) is already gone; one opened by its
  // link from outside the lists stays in its own key but is in no list (it is not one the sync gave).
  const listed = filterTasksOffline(tasks, {});
  const inList = first.listProjectIds === null ? listed : listed.filter((t) => first.listProjectIds!.includes(t.projectId));
  put(['tasks', 'all'], inList);
  if (opts.meId) put(['my-tasks'], filterTasksOffline(listed, { assigneeId: opts.meId }));
  const byProject = new Map<string, ApiTask[]>();
  for (const t of listed) byProject.set(t.projectId, [...(byProject.get(t.projectId) ?? []), t]);
  for (const id of projectIds) put(['board', id], byProject.get(id) ?? []);
  // e2e fix 3: each project's columns (the task panel's Status, the board's columns offline).
  if (Array.isArray(first.columns)) for (const c of first.columns) if (projectIds.has(c.projectId)) put(['columns', c.projectId], c.columns);
  for (const q of qc.getQueryCache().findAll({ queryKey: ['columns'] })) {
    const id = q.queryKey[1];
    if (typeof id === 'string' && !projectIds.has(id)) drop(q.queryKey);
  }
  // Every board key of a project no longer seen (any view: month, search), whatever its length.
  for (const q of qc.getQueryCache().findAll({ queryKey: ['board'] })) {
    const id = q.queryKey[1];
    if (typeof id === 'string' && !projectIds.has(id)) drop(q.queryKey);
  }
  if (first.full) {
    // Calendar ranges a page read earlier may hold tasks no longer seen; the snapshot's own window replaces them.
    // Fix round 1 (M-3): only the ranges — the calendar's own prefs and overdue list are not a range.
    for (const q of qc.getQueryCache().findAll({ queryKey: ['calendar'] })) if (q.queryKey.length > 1 && q.queryKey[1] !== 'prefs' && q.queryKey[1] !== 'overdue') drop(q.queryKey);
    // A task's parts with no task left (its task dropped while a page held them).
    for (const part of TASK_PARTS.slice(1)) {
      for (const q of qc.getQueryCache().findAll({ queryKey: [part] })) {
        const id = q.queryKey[1];
        if (q.queryKey.length === 2 && typeof id === 'string' && !qc.getQueryData(['task', id])) drop(q.queryKey);
      }
    }
  }
  if (first.calendar) put(['calendar'], first.calendar);

  // ---- meetings (the window is always complete) ----
  put(['meetings', 'all'], first.meetings.all);
  put(['meetings', 'mine'], first.meetings.mine);
  const meetingIds = new Set([...first.meetings.all, ...first.meetings.mine].map((m) => m.id));
  // The details come a few per page (the lists on page 1 only).
  const meetingDetails = Object.assign({}, ...pages.map((p) => p.meetings.details)) as SnapshotPage['meetings']['details'];
  for (const [id, d] of Object.entries(meetingDetails)) {
    if (!live(['meeting', id])) qc.setQueryData(['meeting', id], (old: object | undefined) => ({ ...(old ?? {}), ...d.meeting }), { updatedAt });
    put(['meeting', id, 'notes'], d.notes);
    put(['meeting', id, 'action-items'], d.actionItems);
    put(['meeting', id, 'agenda'], d.agenda);
    // e2e fix 4: its people (attendance offline) and their names (the organizer, note authors) beside them.
    if (Array.isArray(d.attendees)) put(['meeting', id, 'attendees'], d.attendees);
    if (Array.isArray(d.people)) put(['meeting', id, 'people'], d.people);
  }
  for (const q of qc.getQueryCache().findAll({ queryKey: ['meeting'] })) {
    const id = q.queryKey[1];
    if (typeof id === 'string' && !meetingIds.has(id)) drop(q.queryKey);
  }

  // ---- people, companies (only when the server gave them), tags and categories ----
  if (first.people.length) put(['directory'], first.people);
  if (first.companies.length) put(['me', 'companies'], first.companies);
  if (!current()) return null;
  await store.put('meta', 'tags', first.tags);
  if (first.full) await store.put('meta', 'categories', first.categories);

  // ---- what a later sync, the outbox and the time limit read ----
  // (A successful page is an authenticated answer from the server: it counts as the time limit's server check.)
  await store.put('meta', 'syncToken', last.syncToken);
  await store.put('meta', 'taskIds', [...synced]);
  await store.put('meta', 'cursor', last.cursor);
  await store.put('meta', 'lastSyncAt', last.serverTime);
  await store.put('meta', 'lastServerCheckAt', now());
  return { at: last.serverTime };
}

// ---------------------------------------------------------------------------------------------------------------
// The schedule: on open, when the connection comes back, when the app is shown again, every 10 minutes while it
// is visible, and right after a change is queued. The outbox always goes first (changes made offline are sent
// before the copy is refreshed); a flush another window is doing ('other-window') is not an error.

interface Listenable {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

export interface OfflineSyncDeps {
  mode(): 'installed' | 'tab';
  readUserId(): string | null;
  /** Called whenever the signed-in person changes (null = signed out). Returns an unsubscribe. */
  subscribeUser(cb: (userId: string | null) => void): () => void;
  openStore(userId: string): Promise<OfflineStore | null>;
  /** The public /config (offline.enabled: an administrator may turn offline use off). */
  config(): Promise<{ offline?: { enabled: boolean; maxDays: number } }>;
  /** The snapshot reader, per person (apiClient.forUser: never sent as someone else). A plain SyncApi is used for everyone. */
  api: SyncApi | ((userId: string) => SyncApi);
  /** The person's outbox (send.ts createAppOutbox: the old localStorage queue first, one window at a time). */
  makeOutbox(store: OfflineStore, userId: string): Outbox;
  win?: Listenable;
  doc?: Listenable & { visibilityState: DocumentVisibilityState };
  online?: () => boolean;
  intervalMs?: number;
  /** e2e fix 1: how soon a cycle that found the outbox lock taken tries again (default 5 s). */
  retryMs?: number;
  /** After a finished sync (final review I6: the copy is saved at once). Default saveOfflineCopyNow. */
  afterSync?: () => void;
}

const OTHER_WINDOW_RETRY_MS = 5_000;
const OTHER_WINDOW_RETRIES = 3;
/** e2e fix 1 follow-up: an app opened again this soon after its last sync doesn't read the snapshot on open. */
const JUST_SYNCED_MS = 60_000;
/** e2e check 6: after a busy answer, the server's wait (Retry-After 2 s) before the snapshot is asked again. */
const BUSY_WAIT_MS = 2_000;
/**
 * Final review I3 (server load): coming back online or to the page syncs at most this often — unless something waits
 * in the outbox, or the person pressed "Sync now".
 */
export const AUTO_SYNC_GAP_MS = 3 * 60_000;

/** Is every task the last sync kept (meta.taskIds) back in the cache? (A copy not restored yet: no.) */
async function copyInCache(qc: QueryClient, store: OfflineStore): Promise<boolean> {
  const known = await store.get<string[]>('meta', 'taskIds');
  return !Array.isArray(known) || known.every((id) => qc.getQueryData(['task', id]) !== undefined);
}

async function justSynced(store: OfflineStore): Promise<boolean> {
  try {
    const at = Date.parse((await store.get<string>('meta', 'lastSyncAt')) ?? '');
    const age = Date.now() - at;
    return Number.isFinite(age) && age >= 0 && age < JUST_SYNCED_MS;
  } catch {
    return false;
  }
}

interface Session {
  userId: string;
  store: OfflineStore;
  outbox: Outbox;
  qc: QueryClient;
  stop: () => void;
}

let current: Session | null = null;
let kickCurrent: (() => void) | null = null;

/** The signed-in person's outbox while offline sync runs (installed app), else null. */
export function currentOutbox(): Outbox | null {
  return current?.outbox ?? null;
}

/** Whose outbox it is, and the query cache its changes show in (task-actions runOrQueue), else null. */
export function currentOfflineSession(): { userId: string; outbox: Outbox; qc: QueryClient; store?: OfflineStore } | null {
  // `store`: the person's offline database (files attached offline are kept in its `blobs`, Task 13).
  return current ? { userId: current.userId, outbox: current.outbox, qc: current.qc, store: current.store } : null;
}

/** Ask for a flush and a sync now (e.g. the Sync panel's "Sync now"); nothing outside the installed app. */
export function requestSync(): void {
  kickCurrent?.();
}

export function startOfflineSync(qc: QueryClient, deps: OfflineSyncDeps): () => void {
  if (deps.mode() !== 'installed') return () => {};
  const win = deps.win ?? (typeof window !== 'undefined' ? window : undefined);
  const doc = deps.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const visible = () => !doc || doc.visibilityState === 'visible';
  let generation = 0;
  let session: Session | null = null;

  const detach = () => {
    generation++;
    session?.stop();
    if (current === session) {
      current = null;
      kickCurrent = null;
    }
    session = null;
    // Task 15: nothing of the last person's stays on the chip or in the Sync panel.
    resetOfflineSyncState();
  };

  const attach = async (userId: string) => {
    const mine = ++generation;
    const enabled = await deps.config().then((c) => c.offline?.enabled !== false).catch(() => true);
    if (!enabled || mine !== generation) return;
    const store = await deps.openStore(userId).catch(() => null);
    if (mine !== generation) return;
    if (!store) {
      // Task 15: the chip says "Can't save offline on this device" (private mode, storage blocked or full).
      useOfflineSyncState.setState({ storeFailed: true });
      return;
    }
    const outbox = deps.makeOutbox(store, userId);
    const api = typeof deps.api === 'function' ? deps.api(userId) : deps.api;

    let running: Promise<void> | null = null;
    let again = false;
    let stopped = false;
    /** Still this person's session (Task 14 I1): a run left over from them never writes for the next one. */
    const isCurrent = () => !stopped && mine === generation && deps.readUserId() === userId;
    /** The changes still waiting, back on screen (after a sync rewrote the copy, or a send left some waiting). */
    const putBack = async () => {
      try {
        const items = await outbox.list();
        if (!isCurrent()) return;
        reapplyPending(qc, items, { meId: userId });
      } catch {
        /* the next cycle puts them back */
      }
    };
    let firstCycle = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retries = 0;
    // e2e check 6: every ask counts toward the server's six runs a minute, busy answers too. After a busy answer
    // nothing here asks again before the server's wait; then once, by itself.
    let busyUntil = 0;
    let busyTimer: ReturnType<typeof setTimeout> | null = null;
    // Follow-up: one automatic re-ask per busy streak; a run that isn't busy ends the streak.
    let busyFollowUpUsed = false;
    // I3: when the last sync here finished, and whether every trigger since the last cycle was online/visible.
    let lastSyncedAt = 0;
    let autoOnly = true;
    const afterBusyWait = () => {
      if (busyTimer) return;
      busyTimer = setTimeout(() => {
        busyTimer = null;
        kick();
      }, Math.max(0, busyUntil - Date.now()));
    };
    const cycle = async () => {
      const first = firstCycle;
      firstCycle = false;
      const auto = autoOnly;
      autoOnly = true;
      let flushed: FlushResult | null = null;
      try {
        flushed = await outbox.flush();
      } catch {
        /* the next trigger tries again */
      }
      // Only the window holding the person's outbox lock reads the snapshot: two windows would compete for the
      // server's one-at-a-time slot and spend the run limit. A flush another window is doing ('other-window')
      // means that window syncs next; a busy answer (SyncBusyError: another window or device) is skipped quietly.
      // e2e fix 1: the first cycle after attach always tries (exclusive still keeps it to one window at a time),
      // and a cycle that found the lock taken tries again shortly by itself (a few times), not only at the next trigger.
      let lockBusy = flushed?.paused === 'other-window';
      // e2e fix 1 follow-up: an app opened again within a minute of its last sync (reloads, page to page) doesn't
      // read it all again: the server allows six runs a minute. The next trigger syncs as usual.
      // Follow-up: only with the copy back in the cache (else this sync is what fills it).
      const fresh = first && (await justSynced(store)) && (await copyInCache(qc, store).catch(() => false));
      if (fresh) lockBusy = false;
      // I3: an online/visible trigger soon after the last sync, with nothing waiting to be sent: flush only.
      const tooSoon = auto && !first && lastSyncedAt > 0 && Date.now() - lastSyncedAt < AUTO_SYNC_GAP_MS && waiting === 0;
      if (tooSoon) lockBusy = false;
      const waitingOnBusy = Date.now() < busyUntil;
      if (waitingOnBusy && !stopped && online()) afterBusyWait();
      if (!stopped && online() && !fresh && !tooSoon && !waitingOnBusy && (first || !lockBusy)) {
        lockBusy = false;
        try {
          const ran = await outbox.exclusive(async () => {
            // The dashboard badge: "Syncing…" only while this window reads the copy (not while another holds the lock).
            if (isCurrent()) useOfflineSyncState.setState({ syncing: true });
            try {
              return { synced: await runSync(qc, store, api, { meId: userId, isCurrent }) };
            } finally {
              if (useOfflineSyncState.getState().syncing && isCurrent()) useOfflineSyncState.setState({ syncing: false });
            }
          });
          if (ran === null) lockBusy = true;
          else {
            busyFollowUpUsed = false;
            if (ran.synced) {
              lastSyncedAt = Date.now();
              if (isCurrent()) (deps.afterSync ?? saveOfflineCopyNow)();
            }
            if (ran.synced && isCurrent()) useOfflineSyncState.setState({ lastSyncAt: ran.synced.at });
          }
        } catch (err) {
          /* offline, signed out, busy elsewhere or a server error: the next trigger tries again */
          if (err instanceof SyncBusyError && !stopped) {
            busyUntil = Date.now() + (err.retryAfterMs ?? BUSY_WAIT_MS);
            if (!busyFollowUpUsed) {
              busyFollowUpUsed = true;
              afterBusyWait();
            }
          } else {
            busyFollowUpUsed = false;
          }
        }
      }
      if (stopped) return;
      if (lockBusy && online() && retries < OTHER_WINDOW_RETRIES) {
        retries++;
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          kick();
        }, deps.retryMs ?? OTHER_WINDOW_RETRY_MS);
      } else if (!lockBusy) {
        retries = 0;
      }
      // Sent, refused or held: the pages open now read again (their own live reads, which the sync leaves alone).
      if (flushed && flushed.sent + flushed.failed + flushed.clashes > 0) {
        void invalidateTaskQueries(qc);
        for (const root of ['comments', 'checklist', 'meeting', 'my-action-items', 'attachments']) void qc.invalidateQueries({ queryKey: [root] });
      }
      await putBack();
    };
    /** `auto`: the online or visibilitychange event (held to AUTO_SYNC_GAP_MS); anything else syncs as before. */
    const kick = (auto = false) => {
      if (stopped) return;
      if (!auto) autoOnly = false;
      if (running) {
        again = true;
        return;
      }
      running = cycle().finally(() => {
        running = null;
        if (again && !stopped) {
          again = false;
          kick(true); // the triggers that asked meanwhile already noted whether one was not automatic
        }
      });
    };
    const onOnline = () => kick(true);
    const onVisible = () => visible() && kick(true);
    win?.addEventListener('online', onOnline);
    doc?.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => visible() && kick(), deps.intervalMs ?? SYNC_INTERVAL_MS);
    let count: number | null = null;
    /** Changes waiting to be sent (not failed, not held as a clash): only these bypass the 3-minute spacing. */
    let waiting = 0;
    let folds = new Map<string, number>();
    // The copy follows the outbox: reads re-covered, refused/discarded changes taken back, creates swapped.
    const unfollow = followOutbox(qc, outbox, { meId: userId });
    // Task 15: the chip and the Sync panel read this session (its outbox, last sync, what it sent).
    useOfflineSyncState.setState({ outbox, storeFailed: false, lastSyncAt: null, syncing: false, sent: [] });
    void store
      .get<string>('meta', 'lastSyncAt')
      .then((at) => {
        if (typeof at === 'string' && isCurrent() && !useOfflineSyncState.getState().lastSyncAt) useOfflineSyncState.setState({ lastSyncAt: at });
      })
      .catch(() => {});
    const unsent = outbox.onSettle((item, how) => {
      if (how === 'sent' && isCurrent()) noteSent(item);
    });
    const unsubscribe = outbox.subscribe((items: OutboxItem[]) => {
      // Right after a change is queued (the list grew) or folded into a waiting one: send it, then refresh.
      // (A fold made while a flush here held the lock would otherwise wait for the next interval.)
      const now = new Map(items.map((i) => [i.id, i.folds ?? 0]));
      const folded = count !== null && items.some((i) => (i.folds ?? 0) > (folds.get(i.id) ?? 0));
      if ((count !== null && items.length > count) || folded) kick();
      count = items.length;
      waiting = items.filter((i) => i.state === 'pending' || i.state === 'sending').length;
      folds = now;
    });
    session = {
      userId,
      store,
      outbox,
      qc,
      stop: () => {
        stopped = true;
        clearInterval(timer);
        if (retryTimer) clearTimeout(retryTimer);
        if (busyTimer) clearTimeout(busyTimer);
        unsubscribe();
        unfollow();
        unsent();
        win?.removeEventListener('online', onOnline);
        doc?.removeEventListener('visibilitychange', onVisible);
      },
    };
    current = session;
    kickCurrent = kick;
    // Ask the browser to keep this data (helps Android/Chrome; best effort).
    void (typeof navigator !== 'undefined' ? navigator.storage?.persist?.() : undefined)?.catch?.(() => {});
    kick();
  };

  let known: string | null = null;
  const follow = (id: string | null) => {
    if (id === known) return;
    known = id;
    detach();
    if (id) void attach(id).catch(() => {});
  };
  const unsubscribeUser = deps.subscribeUser(follow);
  follow(deps.readUserId());
  return () => {
    unsubscribeUser();
    detach();
    known = null;
  };
}
