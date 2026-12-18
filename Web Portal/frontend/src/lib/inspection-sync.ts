import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { inspectionsApi } from '../api/inspections';
import { useAuthStore } from '../stores/auth-store';
import { createInspectionOutbox, localDraftStorage, type DraftView, type FlushState, type InspectionOutbox } from './inspection-outbox';
import { provideInspectionOutbox } from './inspection-waiting';

/**
 * One outbox per person who signed in on this browser, over the one store of records (as the app's
 * inspection-outboxes.ts): a person's answers, follow-up requests and signed finishes are sent only
 * with that person's session (`apiClient.forUser`, batch 2 review #7) — while someone else is signed
 * in they are never sent (SessionChangedError: a 401, "signed out" to the outbox), and they go when
 * the same person signs in again. Each method names its person, so `inspectionOutbox` below hands it
 * to theirs; the shared outbox code (inspection-outbox.ts, copied by the app) is unchanged.
 */
const outboxes = new Map<string, InspectionOutbox>();
const outboxListeners = new Set<() => void>();
const tellListeners = () => {
  for (const l of [...outboxListeners]) l();
};
function outboxFor(ownerId: string): InspectionOutbox {
  let o = outboxes.get(ownerId);
  if (!o) {
    o = createInspectionOutbox({ storage: localDraftStorage, api: inspectionsApi(apiClient.forUser(ownerId)) });
    o.subscribe(tellListeners);
    outboxes.set(ownerId, o);
  }
  return o;
}

/**
 * The app's inspection outbox (see inspection-outbox), and the hooks the pages use. Waiting
 * changes are sent a moment after they are made, when the browser comes back online, when the tab
 * is shown again, every 20 seconds while something waits, and after signing in again.
 */
export const inspectionOutbox: InspectionOutbox = {
  subscribe(listener) {
    outboxListeners.add(listener);
    return () => void outboxListeners.delete(listener);
  },
  changedElsewhere: tellListeners,
  draft: (ownerId, inspectionId) => outboxFor(ownerId).draft(ownerId, inspectionId),
  view: (ownerId, inspectionId) => outboxFor(ownerId).view(ownerId, inspectionId),
  remember: (ownerId, detail) => outboxFor(ownerId).remember(ownerId, detail),
  saveAnswer: (ownerId, inspectionId, value) => outboxFor(ownerId).saveAnswer(ownerId, inspectionId, value),
  queueFinish: (ownerId, inspectionId, signatures) => outboxFor(ownerId).queueFinish(ownerId, inspectionId, signatures),
  cancelFinish: (ownerId, inspectionId) => outboxFor(ownerId).cancelFinish(ownerId, inspectionId),
  queueFollowUps: (ownerId, inspectionId, itemIds, assigneeId, detail) => outboxFor(ownerId).queueFollowUps(ownerId, inspectionId, itemIds, assigneeId, detail),
  clearProblem: (ownerId, inspectionId) => outboxFor(ownerId).clearProblem(ownerId, inspectionId),
  forgetUnsaved: (ownerId) => outboxFor(ownerId).forgetUnsaved(ownerId),
  discard: (ownerId, inspectionId) => outboxFor(ownerId).discard(ownerId, inspectionId),
  ackFinished: (ownerId, inspectionId) => outboxFor(ownerId).ackFinished(ownerId, inspectionId),
  ackFollowUpReport: (ownerId, inspectionId) => outboxFor(ownerId).ackFollowUpReport(ownerId, inspectionId),
  flush: (ownerId, inspectionId, opts) => outboxFor(ownerId).flush(ownerId, inspectionId, opts),
  waiting: (ownerId) => outboxFor(ownerId).waiting(ownerId),
  flushAll: (ownerId, opts) => outboxFor(ownerId).flushAll(ownerId, opts),
};

// The sign-out warning and the Sync panel count with this outbox from now on (lib/inspection-waiting).
provideInspectionOutbox(inspectionOutbox);

// Another tab changed a record: tell this tab's pages.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key.startsWith('mico360.inspection.')) inspectionOutbox.changedElsewhere();
  });
}

// Signed out on purpose: what was held only in this page (the phone's storage was full) goes with
// the person (their stored records are removed by the sign-out itself). An expired session keeps it.
useAuthStore.subscribe((state, prev) => {
  if (prev.user && !state.user && state.endedBy === 'user') inspectionOutbox.forgetUnsaved(prev.user.id);
});

let version = 0;
inspectionOutbox.subscribe(() => {
  version += 1;
});
const subscribe = (cb: () => void) => inspectionOutbox.subscribe(cb);
const getVersion = () => version;

/** The query keys an inspection's change touches. */
export function refreshInspectionQueries(qc: QueryClient, inspectionId: string, projectId?: string | null): void {
  void qc.invalidateQueries({ queryKey: ['inspection', inspectionId] });
  if (projectId) void qc.invalidateQueries({ queryKey: ['project-inspections', projectId] });
  void qc.invalidateQueries({ queryKey: ['task-inspections'] });
}

export type SyncState = 'idle' | 'sending' | FlushState;

const SEND_DELAY_MS = 400;
const RETRY_EVERY_MS = 20_000;

/**
 * One inspection's record on this device, and sending it. `view` is null until the inspection has
 * been read once (or after it was finished and nothing waits).
 */
export function useInspectionDraft(inspectionId: string | undefined) {
  const ownerId = useAuthStore((s) => s.user?.id ?? null);
  const qc = useQueryClient();
  const v = useSyncExternalStore(subscribe, getVersion, getVersion);
  const view: DraftView | null = useMemo(() => (ownerId && inspectionId ? inspectionOutbox.view(ownerId, inspectionId) : null), [ownerId, inspectionId, v]);
  const [sync, setSync] = useState<SyncState>('idle');
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Sends what waits; `force` tries at once even while waiting after a failure (back online, "Try now"). */
  const send = useCallback(
    async (opts: { force?: boolean } = {}): Promise<FlushState> => {
      if (!ownerId || !inspectionId) return 'sent';
      const before = inspectionOutbox.view(ownerId, inspectionId);
      const waitingAfterFailure = !opts.force && !!before?.retryAt && Date.parse(before.retryAt) > Date.now();
      if (!waitingAfterFailure) setSync('sending');
      const { state } = await inspectionOutbox.flush(ownerId, inspectionId, opts);
      setSync(state === 'sent' ? 'idle' : state);
      // No signal is the device's; a server that can't be reached or is in trouble isn't.
      if (state === 'offline') setOnline(false);
      else if (state !== 'unreachable' && state !== 'retry') setOnline(true);
      if (state === 'sent' || state === 'problem') refreshInspectionQueries(qc, inspectionId, before?.projectId);
      return state;
    },
    [ownerId, inspectionId, qc],
  );

  const sendSoon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void send(), SEND_DELAY_MS);
  }, [send]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // Back online, shown again, or something still waits: try again.
  const waiting = !!view && !view.problem && (view.pending.answers > 0 || view.pending.finish || view.pending.followUps > 0);
  useEffect(() => {
    const goOnline = () => {
      setOnline(true);
      void send({ force: true });
    };
    const goOffline = () => setOnline(false);
    const shown = () => document.visibilityState === 'visible' && void send();
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    document.addEventListener('visibilitychange', shown);
    const every = waiting ? setInterval(() => void send(), RETRY_EVERY_MS) : null;
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      document.removeEventListener('visibilitychange', shown);
      if (every) clearInterval(every);
    };
  }, [send, waiting]);

  return { ownerId, view, sync, online, send, sendSoon, outbox: inspectionOutbox };
}

/** The signed-in person's inspections with something waiting on this device (and a problem to look at). */
export function useWaitingInspections() {
  const ownerId = useAuthStore((s) => s.user?.id ?? null);
  const v = useSyncExternalStore(subscribe, getVersion, getVersion);
  return useMemo(() => (ownerId ? inspectionOutbox.waiting(ownerId) : []), [ownerId, v]);
}

/**
 * Sends every inspection change waiting on this device — on load, back online, shown again, and
 * whenever someone signs in (a session that ended offline: their changes go once they are back).
 */
export function useInspectionOutboxSync(): void {
  const ownerId = useAuthStore((s) => s.user?.id ?? null);
  const qc = useQueryClient();
  useEffect(() => {
    if (!ownerId) return;
    let stopped = false;
    const flush = async (force = false) => {
      if (stopped || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      const before = inspectionOutbox.waiting(ownerId);
      if (!before.length) return;
      const r = await inspectionOutbox.flushAll(ownerId, { force });
      if (r.sent > 0) for (const w of before) refreshInspectionQueries(qc, w.inspectionId, w.projectId);
    };
    const shown = () => document.visibilityState === 'visible' && void flush();
    const backOnline = () => void flush(true);
    void flush();
    window.addEventListener('online', backOnline);
    document.addEventListener('visibilitychange', shown);
    const every = setInterval(() => void flush(), 60_000);
    return () => {
      stopped = true;
      window.removeEventListener('online', backOnline);
      document.removeEventListener('visibilitychange', shown);
      clearInterval(every);
    };
  }, [ownerId, qc]);
}

/** The app shell's sender (components/inspections/LazyInspectionSync loads it after the first paint). */
export function InspectionSyncRunner(): null {
  useInspectionOutboxSync();
  return null;
}
