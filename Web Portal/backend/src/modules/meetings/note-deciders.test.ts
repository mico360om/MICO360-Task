import { describe, it, expect } from 'vitest';
import { createNoteService, type MeetingDeciders } from './note-service';
import type { NoteDeciderData, NoteRecord, NoteRepository, UpdateNoteData } from './note-repository';
import { EditConflictError } from '../offline/clash';

/** Notes in memory, with their deciders kept as the database keeps them. */
function fakeNotes(names: Record<string, string>): NoteRepository {
  const rows = new Map<string, NoteRecord>();
  const deciders = new Map<string, NoteDeciderData[]>();
  let seq = 0;
  const out = (id: string): NoteRecord => ({
    ...rows.get(id)!,
    decidedBy: (deciders.get(id) ?? []).map((d) => ({ userId: d.userId, attendeeId: d.attendeeId, name: (d.userId ? names[d.userId] : d.guestName) ?? '' })),
  });
  const save = (id: string, { decidedBy, ...patch }: UpdateNoteData) => {
    const was = rows.get(id)!;
    rows.set(id, { ...was, ...patch, version: (was.version ?? 0) + 1 } as NoteRecord);
    if (decidedBy) deciders.set(id, decidedBy);
    return out(id);
  };
  return {
    async add({ decidedBy, ...d }) {
      const id = `n${seq++}`;
      rows.set(id, { id, agendaItemId: null, highlighted: false, bodyFormat: 'PLAIN', taskId: null, actionItemId: null, decisionId: null, createdAt: new Date(), editedAt: null, version: 0, ...d } as NoteRecord);
      deciders.set(id, decidedBy ?? []);
      return out(id);
    },
    async findById(id) { return rows.has(id) ? out(id) : null; },
    async listByMeeting() { return [...rows.keys()].map(out); },
    async update(id, patch) { return save(id, patch); },
    async updateIfVersion(id, version, patch) { return rows.get(id)?.version === version ? save(id, patch) : null; },
    async decidersOf(id) { return deciders.get(id) ?? []; },
    async remove() {},
    async findDeleted() { return null; },
    async restore(id) { return out(id); },
    async claimTask() { return false; },
    async releaseTaskClaim() {},
  };
}

function setup() {
  const people: MeetingDeciders & { userIds: Set<string>; attendees: Map<string, { userId: string | null; name: string | null; email: string | null }> } = {
    userIds: new Set(['org', 'ann']),
    attendees: new Map([
      ['a1', { userId: 'ann', name: null, email: null }],
      ['g1', { userId: null, name: 'Gail Contoso', email: 'gail@contoso.test' }],
      ['g2', { userId: null, name: null, email: 'hal@contoso.test' }],
    ]),
  };
  const svc = createNoteService({ notes: fakeNotes({ org: 'Olga', ann: 'Ann' }), decidersFor: async () => people });
  return { svc, people };
}
const ANN = { userId: 'ann', attendeeId: null, name: 'Ann' };
const OLGA = { userId: 'org', attendeeId: null, name: 'Olga' };
const GAIL = { userId: null, attendeeId: 'g1', name: 'Gail Contoso' };

describe('Decided by', () => {
  it('names portal users and guests of the meeting, the organizer included, each once', async () => {
    const { svc } = setup();
    const n = await svc.addNote('m1', 'ann', { type: 'DECISION', body: 'Go', decidedBy: [{ userId: 'org' }, { attendeeId: 'g1' }, { userId: 'ann' }, { attendeeId: 'a1' }, { attendeeId: 'g2' }] });
    expect(n.decidedBy).toEqual([OLGA, GAIL, ANN, { userId: null, attendeeId: 'g2', name: 'hal@contoso.test' }]);
  });

  it('refuses anyone not on the meeting', async () => {
    const { svc } = setup();
    await expect(svc.addNote('m1', 'ann', { type: 'DECISION', body: 'Go', decidedBy: [{ userId: 'zoe' }] })).rejects.toThrow(/people on this meeting/);
    const n = await svc.addNote('m1', 'ann', { type: 'DECISION', body: 'Go' });
    await expect(svc.updateNote('m1', n.id, { decidedBy: [{ attendeeId: 'g9' }] })).rejects.toThrow(/people on this meeting/);
  });

  it('is only for a decision', async () => {
    const { svc } = setup();
    await expect(svc.addNote('m1', 'ann', { body: 'Talk', decidedBy: [{ userId: 'ann' }] })).rejects.toThrow(/Only a decision/);
    const n = await svc.addNote('m1', 'ann', { body: 'Talk' });
    await expect(svc.updateNote('m1', n.id, { decidedBy: [{ userId: 'ann' }] })).rejects.toThrow(/Only a decision/);
    expect((await svc.updateNote('m1', n.id, { type: 'DECISION', decidedBy: [{ userId: 'ann' }] })).decidedBy).toEqual([ANN]);
  });

  it('is left alone by a save that says nothing about it, and by a change of type and back', async () => {
    const { svc } = setup();
    const n = await svc.addNote('m1', 'ann', { type: 'DECISION', body: 'Go', decidedBy: [{ attendeeId: 'g1' }] });
    expect((await svc.updateNote('m1', n.id, { body: 'Go now' })).decidedBy).toEqual([GAIL]);
    await svc.updateNote('m1', n.id, { type: 'ISSUE' });
    expect((await svc.updateNote('m1', n.id, { type: 'DECISION' })).decidedBy).toEqual([GAIL]);
    expect((await svc.updateNote('m1', n.id, { decidedBy: [] })).decidedBy).toEqual([]);
  });

  it('keeps someone taken off the meeting, but does not let them be named anew', async () => {
    const { svc, people } = setup();
    const n = await svc.addNote('m1', 'org', { type: 'DECISION', body: 'Go', decidedBy: [{ userId: 'ann' }, { attendeeId: 'g1' }] });
    people.userIds.delete('ann');
    people.attendees.clear();
    expect((await svc.updateNote('m1', n.id, { decidedBy: [{ userId: 'org' }, { userId: 'ann' }, { attendeeId: 'g1' }] })).decidedBy).toEqual([OLGA, ANN, GAIL]);
    await svc.updateNote('m1', n.id, { decidedBy: [] });
    await expect(svc.updateNote('m1', n.id, { decidedBy: [{ attendeeId: 'g1' }] })).rejects.toThrow(/people on this meeting/);
  });

  it('does not mark the note edited', async () => {
    const { svc } = setup();
    const n = await svc.addNote('m1', 'ann', { type: 'DECISION', body: 'Go' });
    expect((await svc.updateNote('m1', n.id, { decidedBy: [{ userId: 'org' }] }, 'org')).editedAt).toBeNull();
  });

  it('offline: clashes only when the people differ, and shows them by name', async () => {
    const { svc } = setup();
    const n = await svc.addNote('m1', 'ann', { type: 'DECISION', body: 'Go', decidedBy: [{ userId: 'ann' }, { userId: 'org' }] });
    // The same people in another order, under another name: no clash.
    const base = { decidedBy: [{ ...OLGA, name: 'Old name' }, ANN] };
    await svc.updateNote('m1', n.id, { highlighted: true });
    expect((await svc.updateNote('m1', n.id, { decidedBy: [GAIL] }, 'ann', { baseVersion: 0, base })).decidedBy).toEqual([GAIL]);
    const err = await svc.updateNote('m1', n.id, { decidedBy: [ANN] }, 'ann', { baseVersion: 0, base }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EditConflictError);
    expect((err as EditConflictError).clashes).toEqual([expect.objectContaining({ field: 'decidedBy', mine: [ANN], theirs: [GAIL] })]);
  });

  it('made offline: a name that no longer fits is left out, and the words are saved', async () => {
    const { svc } = setup();
    const made = await svc.addNote('m1', 'ann', { type: 'DECISION', body: 'Written on site', decidedBy: [{ userId: 'ann' }, { attendeeId: 'taken-off' }], createdAt: new Date() });
    expect(made).toMatchObject({ body: 'Written on site', decidedBy: [ANN] });
    // A colleague made it an issue meanwhile.
    await svc.updateNote('m1', made.id, { type: 'ISSUE' }, 'org');
    const saved = await svc.updateNote('m1', made.id, { body: 'Written on site, better', decidedBy: [{ userId: 'org' }] }, 'ann', { baseVersion: 0, base: { body: 'Written on site', decidedBy: [ANN] } });
    expect(saved).toMatchObject({ type: 'ISSUE', body: 'Written on site, better' });
  });
});
