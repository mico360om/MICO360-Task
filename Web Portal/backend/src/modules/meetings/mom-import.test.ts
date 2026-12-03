import { describe, it, expect } from 'vitest';
import { buildPreview, filterPlan, mergeFinalMinutes, planImport, pointsOf, sameText, type MeetingContents, type TargetState } from './mom-import';

// Import from previous MOM (owner, 2–3 Dec 2026): pick parts of an earlier meeting and copy them into this one —
// people, agenda topics, action items, and discussion points / decisions into the Final MOM draft. Exact
// duplicates are skipped ("Already in this meeting"); the original is only read.

const d = (iso: string) => new Date(iso);

function source(over: Partial<MeetingContents> = {}): MeetingContents {
  return {
    meeting: { id: 'src', title: 'Weekly site review', startAt: d('2026-12-01T06:00:00Z'), projectId: 'p1' },
    attendees: [
      { id: 'at1', userId: 'omar', externalName: null, externalEmail: null, role: 'REQUIRED', department: null },
      { id: 'at2', userId: 'sara', externalName: null, externalEmail: null, role: 'OPTIONAL', department: 'Design' },
      { id: 'at3', userId: null, externalName: 'Pat Fabrikam', externalEmail: 'Pat@Fabrikam.example', role: 'REQUIRED', department: null },
    ],
    agenda: [
      { id: 'ag1', title: 'Safety  walk', ownerId: 'omar', expectedMinutes: 10, position: 0 },
      { id: 'ag2', title: 'Concrete pour', ownerId: null, expectedMinutes: null, position: 1 },
    ],
    actionItems: [
      { id: 'ai1', description: 'Order rebar', assigneeId: 'sara', dueDate: d('2026-12-05T00:00:00Z'), priority: 'HIGH', status: 'OPEN', progress: 20, completedAt: null, taskId: null, agendaItemId: 'ag2', copiedFromId: null },
      { id: 'ai2', description: 'Book the crane', assigneeId: 'omar', dueDate: null, priority: 'NORMAL', status: 'COMPLETED', progress: 100, completedAt: d('2026-12-01T09:00:00Z'), taskId: 't9', agendaItemId: null, copiedFromId: null },
      { id: 'ai3', description: 'Check permits', assigneeId: null, dueDate: null, priority: 'LOW', status: 'IN_PROGRESS', progress: 0, completedAt: null, taskId: null, agendaItemId: null, copiedFromId: 'ai0' },
    ],
    finalMinutes: {
      summary: 'All good.',
      discussion: [
        { topic: 'Safety walk', text: 'Two missing barriers on level 3.' },
        { topic: 'Concrete pour', text: 'Pour moved to Thursday.' },
      ],
      decisions: ['Use Northwind Supplies for rebar', 'Daily toolbox talk at 7'],
      risks: [],
      nextSteps: [],
    },
    notes: [],
    ...over,
  };
}

function target(over: Partial<TargetState> = {}): TargetState {
  return {
    meeting: { id: 'tgt', title: 'Weekly site review', status: 'SCHEDULED', projectId: 'p1', organizerId: 'admin' },
    attendees: [{ userId: 'sara', externalName: null, externalEmail: null }],
    agenda: [{ id: 'tag1', title: 'safety walk' }],
    actionItems: [],
    finalMinutes: null,
    ...over,
  };
}

describe('sameText', () => {
  it('ignores case and runs of spaces', () => {
    expect(sameText('  Safety   Walk ', 'safety walk')).toBe(true);
    expect(sameText('Safety walk', 'Safety walks')).toBe(false);
  });
});

describe('pointsOf: the discussion points and decisions an earlier meeting offers', () => {
  it('takes them from its Final MOM when it has any', () => {
    const p = pointsOf(source());
    expect(p.discussion).toEqual([
      { topic: 'Safety walk', text: 'Two missing barriers on level 3.' },
      { topic: 'Concrete pour', text: 'Pour moved to Thursday.' },
    ]);
    expect(p.decisions).toEqual(['Use Northwind Supplies for rebar', 'Daily toolbox talk at 7']);
  });

  it('else from its notes: discussion and information notes under their topic (or Other points), decision notes', () => {
    const p = pointsOf(
      source({
        finalMinutes: null,
        notes: [
          { type: 'DISCUSSION', text: 'Barriers missing', agendaTitle: 'Safety walk' },
          { type: 'INFORMATION', text: 'Site closed Friday', agendaTitle: null },
          { type: 'DECISION', text: 'Use Contoso cranes', agendaTitle: null },
          { type: 'ACTION', text: 'Call the inspector', agendaTitle: null },
          { type: 'DISCUSSION', text: '   ', agendaTitle: null },
        ],
      }),
    );
    expect(p.discussion).toEqual([
      { topic: 'Safety walk', text: 'Barriers missing' },
      { topic: 'Other points', text: 'Site closed Friday' },
    ]);
    expect(p.decisions).toEqual(['Use Contoso cranes']);
  });
});

describe('buildPreview', () => {
  it('marks what is already in this meeting and ticks only open action items', () => {
    const pv = buildPreview(source(), target({ actionItems: [{ id: 'mine', copiedFromId: 'ai1' }] }), { canImportPeople: true });
    expect(pv.source).toEqual({ id: 'src', title: 'Weekly site review', startAt: '2026-12-01T06:00:00.000Z', projectId: 'p1' });
    expect(pv.attendees.map((a) => [a.id, a.already])).toEqual([['at1', false], ['at2', true], ['at3', false]]);
    expect(pv.agendaItems.map((a) => [a.id, a.already])).toEqual([['ag1', true], ['ag2', false]]);
    expect(pv.actionItems.map((a) => [a.id, a.done, a.already])).toEqual([['ai1', false, true], ['ai2', true, false], ['ai3', false, false]]);
    expect(pv.actionItems[0]).toMatchObject({ agendaTitle: 'Concrete pour', dueDate: '2026-12-05T00:00:00.000Z' });
    expect(pv.discussion.map((x) => [x.index, x.already])).toEqual([[0, false], [1, false]]);
    expect(pv.finalMinutesLocked).toBe(false);
  });

  it('the organizer counts as already in it; a guest is matched by email, ignoring case', () => {
    const pv = buildPreview(source(), target({ meeting: { ...target().meeting, organizerId: 'omar' }, attendees: [{ userId: null, externalName: 'P', externalEmail: 'pat@fabrikam.example' }] }), { canImportPeople: true });
    expect(pv.attendees.map((a) => a.already)).toEqual([true, false, true]);
  });

  it('someone who can’t manage the meeting gets no People part', () => {
    const pv = buildPreview(source(), target(), { canImportPeople: false });
    expect(pv.canImportPeople).toBe(false);
    expect(pv.attendees).toEqual([]);
  });

  it('people who can’t be invited here are marked', () => {
    const pv = buildPreview(source(), target(), { canImportPeople: true, invitable: new Set(['sara']) });
    expect(pv.attendees.map((a) => [a.id, a.invitable])).toEqual([['at1', false], ['at2', true], ['at3', true]]);
  });

  it('an action item in the same chain as one already here is already in (copy of mine, mine a copy of it, both copies of one)', () => {
    const t = target({ actionItems: [{ id: 'ai0', copiedFromId: null }] });
    expect(buildPreview(source(), t, { canImportPeople: true }).actionItems.find((a) => a.id === 'ai3')!.already).toBe(true);
    const t2 = target({ actionItems: [{ id: 'x', copiedFromId: 'ai0' }] });
    expect(buildPreview(source(), t2, { canImportPeople: true }).actionItems.find((a) => a.id === 'ai3')!.already).toBe(true);
  });

  it('discussion points and decisions already in the Final MOM draft are marked; an approved Final MOM is locked', () => {
    const fm = { summary: '', discussion: [{ topic: 'safety WALK', text: 'Earlier text.\nTwo missing barriers on level 3.' }], decisions: ['use northwind supplies for  rebar'], risks: [], nextSteps: [] };
    const pv = buildPreview(source(), target({ finalMinutes: { content: fm, status: 'DRAFT' } }), { canImportPeople: true });
    expect(pv.discussion.map((x) => x.already)).toEqual([true, false]);
    expect(pv.decisions.map((x) => x.already)).toEqual([true, false]);
    expect(buildPreview(source(), target({ finalMinutes: { content: fm, status: 'APPROVED' } }), { canImportPeople: true }).finalMinutesLocked).toBe(true);
  });
});

describe('planImport: the chosen parts, checked', () => {
  const pick = { attendeeIds: [], agendaItemIds: [], actionItems: [], discussion: [], decisions: [] };

  it('takes the chosen items; an action item keeps its owner and due date unless changed', () => {
    const plan = planImport(source(), target(), {
      ...pick,
      agendaItemIds: ['ag2'],
      actionItems: [{ id: 'ai2' }, { id: 'ai3', assigneeId: 'bilal', dueDate: d('2026-12-10T00:00:00Z') }],
      discussion: [1],
      decisions: [0],
    }, { canImportPeople: true });
    expect(plan.agenda.map((a) => a.id)).toEqual(['ag2']);
    expect(plan.actionItems.map((a) => [a.id, a.assigneeId, a.dueDate?.toISOString() ?? null])).toEqual([
      ['ai2', 'omar', null],
      ['ai3', 'bilal', '2026-12-10T00:00:00.000Z'],
    ]);
    expect(plan.discussion).toEqual([{ topic: 'Concrete pour', text: 'Pour moved to Thursday.' }]);
    expect(plan.decisions).toEqual(['Use Northwind Supplies for rebar']);
    expect(plan.skipped).toBe(0);
  });

  it('an owner can be cleared (null) and a due date taken away', () => {
    const plan = planImport(source(), target(), { ...pick, actionItems: [{ id: 'ai1', assigneeId: null, dueDate: null }] }, { canImportPeople: true });
    expect(plan.actionItems[0]).toMatchObject({ assigneeId: null, dueDate: null });
  });

  it('skips what is already in this meeting and counts it', () => {
    const plan = planImport(source(), target(), { ...pick, attendeeIds: ['at1', 'at2'], agendaItemIds: ['ag1', 'ag2'] }, { canImportPeople: true });
    expect(plan.attendees.map((a) => a.id)).toEqual(['at1']);
    expect(plan.agenda.map((a) => a.id)).toEqual(['ag2']);
    expect(plan.skipped).toBe(2);
  });

  it('refuses something that isn’t in the meeting picked', () => {
    expect(() => planImport(source(), target(), { ...pick, agendaItemIds: ['nope'] }, { canImportPeople: true })).toThrow(/isn’t in the meeting you picked/);
    expect(() => planImport(source(), target(), { ...pick, decisions: [9] }, { canImportPeople: true })).toThrow(/isn’t in the meeting you picked/);
    expect(() => planImport(source(), target(), { ...pick, actionItems: [{ id: 'zz' }] }, { canImportPeople: true })).toThrow(/isn’t in the meeting you picked/);
  });

  it('people need the right to manage the meeting; someone who can’t be invited is refused', () => {
    expect(() => planImport(source(), target(), { ...pick, attendeeIds: ['at1'] }, { canImportPeople: false })).toThrow(/organizers/);
    expect(() => planImport(source(), target(), { ...pick, attendeeIds: ['at1'] }, { canImportPeople: true, invitable: new Set() })).toThrow(/can’t be invited/);
  });

  it('discussion points or decisions into an approved Final MOM are refused', () => {
    const fm = { content: { summary: '', discussion: [], decisions: [], risks: [], nextSteps: [] }, status: 'APPROVED' as const };
    expect(() => planImport(source(), target({ finalMinutes: fm }), { ...pick, decisions: [0] }, { canImportPeople: true })).toThrow(/Reopen the Final MOM/);
  });

  it('the same id twice is taken once', () => {
    const plan = planImport(source(), target(), { ...pick, agendaItemIds: ['ag2', 'ag2'], decisions: [1, 1] }, { canImportPeople: true });
    expect(plan.agenda).toHaveLength(1);
    expect(plan.decisions).toHaveLength(1);
  });
});

describe('filterPlan: duplicates checked again against the meeting as it is now (inside the save)', () => {
  it('drops what arrived in the meeting meanwhile (a double click imports once)', () => {
    const plan = planImport(source(), target(), { attendeeIds: ['at1'], agendaItemIds: ['ag2'], actionItems: [{ id: 'ai1' }], discussion: [], decisions: [] }, { canImportPeople: true });
    const now = target({ attendees: [{ userId: 'omar', externalName: null, externalEmail: null }], agenda: [{ id: 'x', title: 'CONCRETE pour' }], actionItems: [{ id: 'c', copiedFromId: 'ai1' }] });
    const kept = filterPlan(plan, now);
    expect(kept.attendees).toEqual([]);
    expect(kept.agenda).toEqual([]);
    expect(kept.actionItems).toEqual([]);
    expect(kept.skipped).toBe(3);
  });

  it('an agenda title chosen twice (two topics with the same name) is added once', () => {
    const src = source({ agenda: [{ id: 'a', title: 'Budget', ownerId: null, expectedMinutes: null, position: 0 }, { id: 'b', title: 'budget ', ownerId: null, expectedMinutes: null, position: 1 }] });
    const plan = filterPlan(planImport(src, target(), { attendeeIds: [], agendaItemIds: ['a', 'b'], actionItems: [], discussion: [], decisions: [] }, { canImportPeople: true }), target());
    expect(plan.agenda.map((a) => a.id)).toEqual(['a']);
  });
});

describe('mergeFinalMinutes: into the Final MOM draft', () => {
  it('starts a draft when there is none', () => {
    const r = mergeFinalMinutes(null, [{ topic: 'Safety walk', text: 'Barriers' }], ['Use Contoso']);
    expect(r.content).toEqual({ summary: '', discussion: [{ topic: 'Safety walk', text: 'Barriers' }], decisions: ['Use Contoso'], risks: [], nextSteps: [] });
    expect(r.added).toEqual({ discussion: 1, decisions: 1 });
  });

  it('adds a point to a topic already there, skips text and decisions already there, keeps the rest as it was', () => {
    const existing = { summary: 'S', discussion: [{ topic: 'Safety Walk', text: 'Earlier.' }], decisions: ['Use Contoso'], risks: ['R'], nextSteps: ['N'] };
    const r = mergeFinalMinutes(existing, [{ topic: 'safety walk', text: 'Barriers' }, { topic: 'Safety walk', text: 'earlier.' }, { topic: 'Budget', text: 'On track' }], ['use contoso', 'Daily talk']);
    expect(r.content).toEqual({
      summary: 'S',
      discussion: [{ topic: 'Safety Walk', text: 'Earlier.\nBarriers' }, { topic: 'Budget', text: 'On track' }],
      decisions: ['Use Contoso', 'Daily talk'],
      risks: ['R'],
      nextSteps: ['N'],
    });
    expect(r.added).toEqual({ discussion: 2, decisions: 1 });
  });
});
