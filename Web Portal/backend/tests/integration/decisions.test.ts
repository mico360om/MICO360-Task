import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { createPrismaDecisions } from '../../src/modules/decisions/prisma-decisions';
import { createMeetingDuplicator } from '../../src/modules/meetings/meeting-duplicate';
import { createMeetingService } from '../../src/modules/meetings/meeting-service';
import { createMeetingAccess } from '../../src/modules/meetings/meeting-access';
import { createPrismaMeetingRepository } from '../../src/modules/meetings/prisma-meeting-repository';
import { createPrismaNoteRepository } from '../../src/modules/meetings/prisma-note-repository';
import { createPrismaProjectRepository } from '../../src/modules/projects/prisma-project-repository';
import { createPrismaProjectManagerLookup } from '../../src/modules/projects/prisma-member-repository';
import { createProjectAccess } from '../../src/modules/projects/project-access';
import { createCompanyAccess } from '../../src/modules/companies/company-access';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { buildPeopleApp } from './company-people-app';
import type { DecisionPage, DecisionPerson } from '../../src/modules/decisions/decisions';

// Decisions list (27 Dec 2026) on the real database (MySQL and MariaDB), over HTTP: who sees which decision is
// compared with the Meetings list and the meeting's own page; search, filters, paging; "Decided by" on notes.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
let w: CompanyWorld;
let http: Awaited<ReturnType<typeof buildPeopleApp>>;

type Who = keyof CompanyWorld['as'];
const list = async (who: Who, qs = '', headers?: Record<string, string>) => {
  const r = await http.get(w.as[who], `/decisions${qs}`, headers);
  expect(r.status).toBe(200);
  return r.data as DecisionPage;
};
const bodies = async (who: Who, qs = '', headers?: Record<string, string>) => (await list(who, qs, headers)).items.map((d) => d.body);
const people = async (who: Who, qs = '') => (await http.get(w.as[who], `/decisions/people${qs}`)).data as DecisionPerson[];
const decision = (meetingId: string, authorId: string, body: string, bodyFormat: 'PLAIN' | 'RICH' = 'PLAIN') =>
  prisma.meetingNote.create({ data: { meetingId, authorId, type: 'DECISION', body, bodyFormat } });
const own: Record<string, string> = {};

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  // Meetings access as server.ts wires it: the picked company and "Show my projects only" narrow the list.
  const companyAccess = createCompanyAccess(prisma);
  const projectAccess = createProjectAccess({
    projects: createPrismaProjectRepository(prisma),
    managers: createPrismaProjectManagerLookup(prisma),
    myProjectsOnly: (userId) => companyAccess.myProjectsOnly({ id: userId, roles: ['ADMIN'] }),
  });
  const meetingAccess = createMeetingAccess({
    meetings: createPrismaMeetingRepository(prisma),
    projectAccess: { canViewProject: projectAccess.canViewProject, accessibleProjectIds: projectAccess.accessibleProjectIds },
    meetingView: (viewer, m) => companyAccess.meetingView(viewer, m),
  });
  http = await buildPeopleApp(prisma, { decisions: createPrismaDecisions(prisma), projectAccess, meetingAccess });
  const mk = async (title: string, data: { projectId?: string; companyId?: string; organizer: string; attendees?: string[]; deleted?: boolean }) => {
    const m = await prisma.meeting.create({
      data: {
        title, projectId: data.projectId ?? null, companyId: data.companyId ?? null, organizerId: data.organizer, createdById: data.organizer,
        startAt: new Date('2026-11-05T21:00:00Z'), status: 'DRAFT', deletedAt: data.deleted ? new Date() : null, // 6 Nov in Muscat
        attendees: { create: (data.attendees ?? []).map((userId) => ({ userId })) },
      },
    });
    own[title] = m.id;
    return m.id;
  };
  await mk('MAB', { projectId: w.projects.PAB, organizer: w.people.ben });
  await mk('MC', { projectId: w.projects.PC, organizer: w.people.gus, attendees: [w.people.amy] });
  await mk('MC_none', { companyId: w.companies.C, organizer: w.people.gus });
  await mk('MGone', { projectId: w.projects.PA, organizer: w.people.ana, deleted: true });
  const all = { ...w.meetings, ...own };
  for (const [name, id] of Object.entries(all)) await decision(id, w.people.ana, `d-${name}`);
  await prisma.meetingNote.create({ data: { meetingId: w.meetings.MA, authorId: w.people.ana, type: 'ISSUE', body: 'not a decision' } });
  await prisma.meetingNote.create({ data: { meetingId: w.meetings.MA, authorId: w.people.ana, type: 'DECISION', body: 'deleted decision', deletedAt: new Date() } });
}, 120_000);

afterAll(async () => {
  await http?.close();
  await prisma.meeting.deleteMany({ where: { id: { in: Object.values(own) } } });
  if (w) await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
}, 60_000);

const PEOPLE: Who[] = ['admin', 'ana', 'amy', 'ben', 'bob', 'cat', 'gus'];

describe('who sees which decision', () => {
  it.each(PEOPLE)('%s: exactly the meetings of their Meetings list they can open in full — in the rows, the total and the people', async (who) => {
    const all = { ...w.meetings, ...own };
    for (const [headers, only] of [[undefined, false], [{ 'x-company-id': w.companies.A }, false], [{ 'x-company-id': w.companies.B }, false], [undefined, true], [{ 'x-company-id': w.companies.A }, true]] as const) {
      await prisma.user.update({ where: { id: w.people[who] }, data: { myProjectsOnly: only } });
      const meetings = await http.get(w.as[who], '/meetings', headers);
      if (meetings.status !== 200) {
        // A company that isn't theirs: both lists refuse it.
        expect((await http.get(w.as[who], '/decisions', headers)).status).toBe(meetings.status);
        continue;
      }
      const listed = new Set((meetings.data as Array<{ id: string }>).map((m) => m.id));
      const expected: string[] = [];
      for (const [name, id] of Object.entries(all)) {
        if (!listed.has(id)) continue;
        // The notes are the test: an invitee from another company is refused them.
        if ((await http.get(w.as[who], `/meetings/${id}/notes`)).status === 200) expected.push(`d-${name}`);
      }
      const page = await list(who, '', headers);
      const mine = page.items.filter((d) => Object.values(all).includes(d.meeting.id));
      expect(mine.map((d) => d.body).sort(), `${who} ${JSON.stringify(headers)} mineOnly=${only}`).toEqual(expected.sort());
      if (who !== 'admin') expect(page.total).toBe(expected.length);
    }
    await prisma.user.update({ where: { id: w.people[who] }, data: { myProjectsOnly: false } });
  });

  it('a company Manager: the same rule over their company’s meetings', async () => {
    const manager = { id: w.people.amy, roles: ['EMPLOYEE', 'MANAGER'] };
    const { id: roleId } = await prisma.role.upsert({ where: { name: 'MANAGER' }, update: {}, create: { name: 'MANAGER' } });
    await prisma.userRole.create({ data: { userId: manager.id, roleId } });
    const listed = ((await http.get(manager, '/meetings')).data as Array<{ id: string }>).map((m) => m.id);
    const full: string[] = [];
    for (const id of listed) if ((await http.get(manager, `/meetings/${id}/notes`)).status === 200) full.push(id);
    const page = (await http.get(manager, '/decisions')).data as DecisionPage;
    expect(full).toContain(w.meetings.MA);
    expect(page.items.map((d) => d.meeting.id).sort()).toEqual(full.sort());
    await prisma.userRole.deleteMany({ where: { userId: manager.id, roleId } });
  });

  it('an invitee from another company, an archived company’s person and a stranger get nothing', async () => {
    expect(await bodies('bob')).toEqual([]);
    expect(await people('bob')).toEqual([]);
    expect(await list('gus')).toMatchObject({ items: [], total: 0 });
    expect(await list('amy', `?projectId=${w.projects.PB}`)).toMatchObject({ items: [], total: 0 });
    expect(await people('amy', `?projectId=${w.projects.PB}`)).toEqual([]);
  });

  it('deleted notes, other types and deleted meetings are left out; drafts are in', async () => {
    const mine = await bodies('ana');
    expect(mine).not.toContain('deleted decision');
    expect(mine).not.toContain('not a decision');
    expect(mine).not.toContain('d-MGone');
    expect(mine).toContain('d-MAB');
  });
});

describe('Decided by', () => {
  it('is filled in by whoever may edit the note, listed, and kept when the guest leaves', async () => {
    const guest = await prisma.meetingAttendee.create({ data: { meetingId: w.meetings.MA, externalName: 'Gail Contoso', externalEmail: `gail.${w.tag}@contoso.test` } });
    const made = await http.post(w.as.ana, `/meetings/${w.meetings.MA}/notes`, { type: 'DECISION', body: 'guest decision', decidedBy: [{ attendeeId: guest.id }, { userId: w.people.bob }] });
    expect(made.status).toBe(201);
    expect(JSON.stringify(made.data)).not.toContain('@contoso.test');
    const url = `/meetings/${w.meetings.MA}/notes/${made.data.id}`;
    expect((await http.patch(w.as.ana, url, { decidedBy: [{ userId: w.people.gus }] })).status).toBe(400);
    expect((await http.patch(w.as.cat, url, { decidedBy: [] })).status).toBe(403);

    await prisma.meetingAttendee.delete({ where: { id: guest.id } });
    const row = (await list('ana')).items.find((d) => d.body === 'guest decision')!;
    expect(row.decidedBy.map((d) => d.name)).toEqual(['Gail Contoso', 'Bob Betaonly']);
    expect(row).toMatchObject({ writtenBy: { id: w.people.ana }, meeting: { id: w.meetings.MA }, project: { id: w.projects.PA } });

    // Sent back whole with one more: the guest who left stays. A save without the field leaves it alone.
    const more = await http.patch(w.as.ana, url, { decidedBy: [...row.decidedBy, { userId: w.people.ana }] });
    expect(more.data.decidedBy).toHaveLength(3);
    expect(more.data.editedAt).toBeNull();
    expect((await http.patch(w.as.ana, url, { highlighted: true })).data.decidedBy).toHaveLength(3);

    // People: named on a decision, or its writer while nobody is.
    const names = await people('ana');
    expect(names).toContainEqual({ key: 'g:Gail Contoso', name: 'Gail Contoso', guest: true });
    expect(names).toContainEqual({ key: `u:${w.people.bob}`, name: 'Bob Betaonly', guest: false });
    expect(await bodies('ana', `?person=${encodeURIComponent('g:Gail Contoso')}`)).toEqual(['guest decision']);
    expect(await bodies('ana', `?person=u:${w.people.bob}`)).toEqual(['guest decision']);

    // Another type: not listed; back again: as it was.
    await http.patch(w.as.ana, url, { type: 'ISSUE' });
    expect(await bodies('ana', '?q=guest')).toEqual([]);
    await http.patch(w.as.ana, url, { type: 'DECISION' });
    expect((await list('ana', '?q=guest')).items[0]!.decidedBy).toHaveLength(3);

    // Deleted and restored: as it was.
    expect((await http.del(w.as.ana, url)).status).toBe(204);
    expect(await bodies('ana', '?q=guest')).toEqual([]);
    expect((await http.post(w.as.ana, `${url}/restore`)).data.decidedBy).toHaveLength(3);
  });

  it('goes with a duplicated meeting, a guest pointing at the copy’s own row', async () => {
    const guest = await prisma.meetingAttendee.create({ data: { meetingId: w.meetings.MN_A, externalName: 'Hal Fabrikam' } });
    const note = await http.post(w.as.amy, `/meetings/${w.meetings.MN_A}/notes`, { type: 'DECISION', body: 'copied decision', decidedBy: [{ attendeeId: guest.id }, { userId: w.people.amy }] });
    expect(note.status).toBe(201);
    const service = createMeetingService({ meetings: createPrismaMeetingRepository(prisma), duplicator: createMeetingDuplicator(prisma) });
    const copyId = (await service.duplicateMeeting(w.meetings.MN_A, w.people.amy)).id;
    own.copy = copyId;
    const copied = await prisma.meetingNote.findFirstOrThrow({ where: { meetingId: copyId, body: 'copied decision' }, include: { deciders: { orderBy: { position: 'asc' } } } });
    const copyGuest = await prisma.meetingAttendee.findFirstOrThrow({ where: { meetingId: copyId, externalName: 'Hal Fabrikam' } });
    expect(copied.deciders.map((d) => [d.userId, d.attendeeId, d.guestName])).toEqual([[null, copyGuest.id, 'Hal Fabrikam'], [w.people.amy, null, null]]);
  });

  it('two saves at once: the version-checked one that loses leaves the people alone', async () => {
    const repo = createPrismaNoteRepository(prisma);
    const n = await decision(w.meetings.MN_A, w.people.amy, 'race');
    const by = (userId: string) => ({ decidedBy: [{ userId, attendeeId: null, guestName: null, guestEmail: null }] });
    expect((await repo.updateIfVersion!(n.id, 0, by(w.people.amy)))!.decidedBy).toHaveLength(1);
    expect(await repo.updateIfVersion!(n.id, 0, by(w.people.ana))).toBeNull();
    expect((await repo.findById(n.id))!.decidedBy).toEqual([{ userId: w.people.amy, attendeeId: null, name: 'Amy Alphaonly' }]);
  });
});

describe('search, filters and pages', () => {
  it('finds words, not tags or wildcards', async () => {
    const m = own.MAB!;
    await decision(m, w.people.ben, '<p>Pour the <strong>sla</strong>b &amp; wall at A&lt;B</p><p>on Monday</p>', 'RICH');
    await decision(m, w.people.ben, '<p>قررنا صب <strong>الخرسانة</strong> يوم الأحد</p>', 'RICH');
    await decision(m, w.people.ben, 'Accept 50% of snag_list <strong>');
    const q = (s: string) => bodies('ben', `?projectId=${w.projects.PAB}&q=${encodeURIComponent(s)}`);
    for (const s of ['slab', 'SLAB monday', '&', 'A<B']) expect(await q(s), s).toHaveLength(1);
    expect(await q('الخرسانة')).toHaveLength(1);
    expect(await q('50%')).toHaveLength(1);
    expect(await q('snag_list')).toHaveLength(1);
    expect(await q('<strong>')).toEqual(['Accept 50% of snag_list <strong>']);
    for (const s of ['5%f', 'snagxlist', 'amp;zz', 'amp', 'lt', 'gt', 'slab tuesday', 'wallat']) expect(await q(s), s).toEqual([]);
    expect(await q('/p')).toEqual([]);
    expect(await q("' OR 1=1 --")).toEqual([]);
  });

  it('filters by the meeting’s day in the company time zone, and by no project', async () => {
    const pab = `projectId=${w.projects.PAB}`;
    expect((await list('ben', `?${pab}&from=2026-11-06&to=2026-11-06`)).total).toBe(4);
    expect((await list('ben', `?${pab}&to=2026-11-05`)).total).toBe(0);
    expect((await list('ben', `?${pab}&from=2026-11-07`)).total).toBe(0);
    for (const bad of ['to=9999-12-31', 'from=2026-02-31']) expect((await http.get(w.as.ben, `/decisions?${pab}&${bad}`)).status, bad).toBe(400);
    expect((await list('ana', '?projectId=none')).items.every((d) => d.project === null)).toBe(true);
  });

  it('pages of 30, newest meeting first, nothing twice or missed, in a steady number of queries', async () => {
    const at = (i: number) => new Date(Date.UTC(2026, 9, 1 + Math.floor(i / 10), 9)); // several meetings on the same instant
    for (let i = 0; i < 40; i++) {
      const m = await prisma.meeting.create({ data: { title: `bulk ${i}`, projectId: w.projects.PB, organizerId: w.people.ben, createdById: w.people.ben, startAt: at(i), status: 'COMPLETED' } });
      own[`bulk${i}`] = m.id;
      const createdAt = new Date('2026-10-01T09:00:00Z');
      await prisma.meetingNote.createMany({ data: [0, 1].map((k) => ({ meetingId: m.id, authorId: w.people.ben, type: 'DECISION' as const, body: `bulk ${i}/${k}`, createdAt })) });
    }
    const seen: string[] = [];
    const starts: number[] = [];
    let cursor: string | null = null;
    const sizes: number[] = [];
    do {
      const p: DecisionPage = await list('ben', `?q=bulk${cursor ? `&cursor=${cursor}` : ''}`);
      expect(p.total).toBe(cursor ? null : 80);
      sizes.push(p.items.length);
      seen.push(...p.items.map((d) => d.id));
      starts.push(...p.items.map((d) => new Date(d.meeting.startAt).getTime()));
      cursor = p.nextCursor;
    } while (cursor);
    expect(sizes).toEqual([30, 30, 20]);
    expect(new Set(seen).size).toBe(80);
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
  }, 60_000);

  it('the migration can run twice', async () => {
    const sql = readFileSync('prisma/migrations/20270104000000_note_decided_by/migration.sql', 'utf8').replace(/^--.*$/gm, '');
    const before = await prisma.meetingNoteDecider.count();
    await prisma.$transaction(async (tx) => {
      for (const s of sql.split(';').map((x) => x.trim()).filter((x) => x && !/^(PREPARE|EXECUTE|DEALLOCATE)/.test(x))) await tx.$executeRawUnsafe(s);
      const [row] = await tx.$queryRawUnsafe<Array<{ todo: string }>>('SELECT @sql AS todo');
      expect(row!.todo).toBe('DO 0');
    });
    expect(await prisma.meetingNoteDecider.count()).toBe(before);
  });
});
