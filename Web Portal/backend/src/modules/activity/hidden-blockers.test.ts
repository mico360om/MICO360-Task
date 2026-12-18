import { describe, it, expect } from 'vitest';
import { withoutHiddenBlockers } from './hidden-blockers';

describe('started early: earlier tasks the reader can’t open are counted, never named', () => {
  const row = { action: 'STARTED_EARLY', meta: { earlier: [{ id: 'a', key: 'ACME-12' }, { id: 'b', key: 'RIG-3' }, { id: 'c', key: 'RIG-4' }] } };

  it('keeps the ones the reader can open and counts the rest', async () => {
    const [out] = await withoutHiddenBlockers([row], async (id) => id === 'a');
    expect(out!.meta).toEqual({ earlier: [{ id: 'a', key: 'ACME-12' }], hidden: 2 });
  });

  it('all visible: unchanged (no hidden count)', async () => {
    const [out] = await withoutHiddenBlockers([row], async () => true);
    expect(out!.meta).toEqual(row.meta);
  });

  it('none visible: no ids or keys left at all', async () => {
    const [out] = await withoutHiddenBlockers([row], async () => false);
    expect(out!.meta).toEqual({ earlier: [], hidden: 3 });
    expect(JSON.stringify(out)).not.toMatch(/RIG|ACME/);
  });

  it('the blocker lines still work as before', async () => {
    const [out] = await withoutHiddenBlockers([{ action: 'BLOCKER_ADDED', meta: { dependsOnTaskId: 'b', key: 'RIG-3', title: 'x' } }], async () => false);
    expect(out!.meta).toEqual({});
  });
});
