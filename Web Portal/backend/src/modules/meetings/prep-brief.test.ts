import { describe, expect, it } from 'vitest';
import { briefText, createPrepBriefs, prepBriefPrompt, readBriefSummary, type BriefMeeting, type PrepBriefDeps, type PrepBriefStore } from './prep-brief';

const TZ = 'Asia/Muscat';
// Thursday 17 Dec 2026, 06:00 Muscat.
const NOW = new Date('2026-12-17T02:00:00Z');
const meeting = (over: Partial<BriefMeeting> = {}): BriefMeeting => ({
  id: 'm2', title: 'Site sync', startAt: new Date('2026-12-17T06:00:00Z'), timeZone: TZ, status: 'SCHEDULED', projectId: 'p1', projectName: 'Tower A', organizerId: 'u-org', companyId: 'c1', ...over,
});

function store(over: Partial<PrepBriefStore> = {}): PrepBriefStore {
  return {
    meeting: async (id) => (id === 'm2' ? meeting() : null),
    previousMeeting: async () => ({ id: 'm1', title: 'Site sync', startAt: new Date('2026-12-10T06:00:00Z') }),
    openActionItems: async () => [
      { id: 'a1', text: 'Send the drawings', assigneeId: 'u-omar', dueDate: new Date('2026-12-14T00:00:00Z') },
      { id: 'a2', text: 'Book the crane', assigneeId: null, dueDate: null },
    ],
    decisions: async () => ['Use the north gate'],
    overdueTasks: async () => [{ id: 't1', key: 'TWR-12', title: 'Pour the slab', dueDate: new Date('2026-12-15T00:00:00Z'), assigneeIds: ['u-sara'] }],
    meetingsOf: async () => ['m2'],
    meetingsBetween: async () => [{ id: 'm2', userIds: ['u-org', 'u-omar', 'u-ar'] }],
    names: async () => new Map([['u-omar', 'Omar Haddad'], ['u-sara', 'Sara Khan']]),
    ...over,
  };
}

function deps(over: Partial<PrepBriefDeps> = {}): PrepBriefDeps {
  return {
    store: store(),
    canViewMeeting: async () => true,
    canSeeProject: async () => true,
    reader: async (id) => ({ id, roles: ['EMPLOYEE'], locale: id === 'u-ar' ? 'ar' : 'en' }),
    enabled: async () => true,
    cachedSummary: async () => null,
    timeZone: TZ,
    now: () => NOW,
    ...over,
  };
}
const reader = { id: 'u-omar', roles: ['EMPLOYEE'], locale: 'en' as const };

describe('prep brief facts', () => {
  it('gathers the last meeting’s open items and decisions, and the project’s overdue tasks', async () => {
    const b = (await createPrepBriefs(deps()).briefFor(reader, 'm2'))!;
    expect(b.facts.previous).toEqual({ id: 'm1', title: 'Site sync', day: '2026-12-10' });
    expect(b.facts.openActions).toEqual([
      { id: 'a1', text: 'Send the drawings', owner: 'Omar Haddad', due: '2026-12-14', overdue: true },
      { id: 'a2', text: 'Book the crane', owner: null, due: null, overdue: false },
    ]);
    expect(b.facts.decisions).toEqual(['Use the north gate']);
    expect(b.facts.overdueTasks).toEqual([{ id: 't1', key: 'TWR-12', title: 'Pour the slab', due: '2026-12-15', owners: ['Sara Khan'] }]);
    expect(b.text).toBe('From the last meeting, “Site sync” (2026-12-10): 2 open action items (1 overdue) and 1 decision. Tower A: 1 overdue task.');
    expect(b.empty).toBe(false);
  });

  it('shows nothing the reader can’t open', async () => {
    const d = deps({ canViewMeeting: async (_u, _r, id) => id === 'm2', canSeeProject: async () => false });
    const b = (await createPrepBriefs(d).briefFor(reader, 'm2'))!;
    expect(b.facts.previous).toBeNull();
    expect(b.facts.openActions).toEqual([]);
    expect(b.facts.project).toBeNull();
    expect(b.empty).toBe(true);
    expect(await createPrepBriefs(deps({ canViewMeeting: async () => false })).briefFor(reader, 'm2')).toBeNull();
  });

  it('is off when the switch says so', async () => {
    expect(await createPrepBriefs(deps({ enabled: async () => false })).briefFor(reader, 'm2')).toBeNull();
  });

  it('uses the AI summary written for exactly these facts in this language', async () => {
    const asked: string[] = [];
    const d = deps({ cachedSummary: async (s) => (asked.push(s), 'Two items are still open.') });
    const b = (await createPrepBriefs(d).briefFor(reader, 'm2'))!;
    expect(b.summary).toBe('Two items are still open.');
    expect(asked[0]).toMatch(/^m2:2026-12-17:en:[0-9a-f]{12}$/);
    const ar = (await createPrepBriefs(d).briefFor({ ...reader, locale: 'ar' }, 'm2'))!;
    expect(ar.subject).not.toBe(b.subject);
    expect(ar.text).toContain('من الاجتماع السابق');
  });
});

describe('prepBriefsForUserOnDate', () => {
  it('lists the day’s meetings with something in their brief', async () => {
    const list = await createPrepBriefs(deps()).prepBriefsForUserOnDate('u-omar', '2026-12-17');
    expect(list.map((b) => b.meetingId)).toEqual(['m2']);
    const none = await createPrepBriefs(deps({ store: store({ previousMeeting: async () => null, overdueTasks: async () => [] }) })).prepBriefsForUserOnDate('u-omar', '2026-12-17');
    expect(none).toEqual([]);
    expect(await createPrepBriefs(deps({ reader: async () => null })).prepBriefsForUserOnDate('x', '2026-12-17')).toEqual([]);
  });
});

describe('morningWork', () => {
  it('asks for one summary per facts and language not written yet, from 05:00', async () => {
    const work = await createPrepBriefs(deps()).morningWork(10, async () => false);
    expect(work.map((w) => w.locale).sort()).toEqual(['ar', 'en']);
    expect(await createPrepBriefs(deps()).morningWork(10, async () => true)).toEqual([]);
    expect(await createPrepBriefs(deps({ now: () => new Date('2026-12-16T23:00:00Z') })).morningWork(10, async () => false)).toEqual([]);
  });
});

describe('texts', () => {
  it('says when there is nothing, in both languages', async () => {
    const f = (await createPrepBriefs(deps({ store: store({ previousMeeting: async () => null, overdueTasks: async () => [] }) })).briefFor(reader, 'm2'))!.facts;
    expect(briefText(f, 'en')).toMatch(/^Nothing open/);
    expect(briefText(f, 'ar')).toMatch(/^لا توجد/);
  });
  it('asks the AI for the reader’s language with only the facts', async () => {
    const f = (await createPrepBriefs(deps()).briefFor(reader, 'm2'))!.facts;
    const ar = prepBriefPrompt(f, 'ar');
    expect(ar.system).toMatch(/Modern Standard Arabic/);
    expect(ar.prompt).toContain('Send the drawings (owner: Omar Haddad) (due 2026-12-14, overdue)');
    expect(readBriefSummary({ summary: '  Ok.  ' })).toBe('Ok.');
    expect(readBriefSummary({ nope: 1 })).toBeNull();
  });
});
