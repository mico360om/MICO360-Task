import type { WaitingInspection } from './inspection-outbox';
import { hasInspectionRecords } from './inspection-storage';

/**
 * Speed pass (Dec 2026): how many inspection changes wait on this device, without loading the inspection outbox
 * into the script every page loads first. The outbox (lib/inspection-sync) introduces itself here once loaded;
 * until then, a person with no inspection record kept on this device has nothing waiting, and one who has needs
 * the outbox loaded to count (`inspectionsWaitingCount`).
 */
type WaitingSource = { waiting(ownerId: string): WaitingInspection[] };
let source: WaitingSource | null = null;
let loading: Promise<unknown> | null = null;

/** lib/inspection-sync calls this as it loads. */
export function provideInspectionOutbox(outbox: WaitingSource): void {
  source = outbox;
}

/** Load the inspection outbox (and its sending) once. */
export function loadInspectionSync(): Promise<unknown> {
  loading ??= import('./inspection-sync').catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

const countOf = (list: WaitingInspection[]) => list.reduce((n, w) => n + w.pending.answers + w.pending.followUps + (w.pending.finish ? 1 : 0), 0);

/** Waiting inspection answers, signatures and follow-up requests now — null: unknown until the outbox has loaded. */
export function inspectionsWaitingNow(userId: string | null | undefined): number | null {
  if (!userId) return 0;
  if (source) return countOf(source.waiting(userId));
  return hasInspectionRecords(userId) ? null : 0;
}

/** The same, loading the outbox first when it is needed to count. */
export async function inspectionsWaitingCount(userId: string | null | undefined): Promise<number> {
  const now = inspectionsWaitingNow(userId);
  if (now !== null) return now;
  await loadInspectionSync();
  return inspectionsWaitingNow(userId) ?? 0;
}
