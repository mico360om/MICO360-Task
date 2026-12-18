import { describe, it, expect, beforeEach, vi } from 'vitest';

// Speed pass (Dec 2026): the sign-out warning and the Sync panel count waiting inspections without the
// inspection outbox in the first script — it loads only when this person has records kept on the device.
beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe('inspectionsWaitingNow / inspectionsWaitingCount', () => {
  it('nobody signed in, or no record kept on this device: nothing waits (and nothing is loaded)', async () => {
    const w = await import('./inspection-waiting');
    expect(w.inspectionsWaitingNow(null)).toBe(0);
    expect(w.inspectionsWaitingNow('u1')).toBe(0);
    localStorage.setItem('mico360.inspection.u2.i1', '{}');
    expect(w.inspectionsWaitingNow('u1')).toBe(0); // someone else's record
  });

  it('a record kept but the outbox not loaded yet: unknown now; counted once the outbox loads', async () => {
    const w = await import('./inspection-waiting');
    localStorage.setItem('mico360.inspection.u1.i1', '{}');
    expect(w.inspectionsWaitingNow('u1')).toBeNull();
    w.provideInspectionOutbox({ waiting: () => [{ inspectionId: 'i1', projectId: 'p', title: 'T', pending: { answers: 2, finish: true, followUps: 1 }, problem: null, persisted: true }] as never });
    expect(w.inspectionsWaitingNow('u1')).toBe(4);
    expect(await w.inspectionsWaitingCount('u1')).toBe(4);
  });

  it('loading the outbox introduces it (lib/inspection-sync)', async () => {
    const w = await import('./inspection-waiting');
    localStorage.setItem('mico360.inspection.u1.i1', 'not a record');
    expect(await w.inspectionsWaitingCount('u1')).toBe(0);
    expect(w.inspectionsWaitingNow('u1')).toBe(0);
  });
});
