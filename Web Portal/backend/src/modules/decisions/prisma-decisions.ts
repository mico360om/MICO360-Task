import { Prisma, type PrismaClient } from '@prisma/client';
import { personName } from '../../lib/person-summary';
import { escapeLike } from '../search/task-search-query';
import { DECIDERS, namedDeciders } from '../meetings/prisma-note-repository';
import { DECISIONS_PAGE, DECISION_TYPE, encodeCursor, searchWords, type DecisionFilter, type DecisionPerson, type DecisionScope, type DecisionStore } from './decisions';

/** n: the note, m: its meeting. */
const FROM = Prisma.sql`FROM meeting_notes n JOIN meetings m ON m.id = n.meetingId`;
const and = (parts: Prisma.Sql[]) => Prisma.join(parts, ' AND ');
const or = (parts: Prisma.Sql[]) => Prisma.sql`(${Prisma.join(parts, ' OR ')})`;

/**
 * The meetings of the list seen in full, decided by the database — so neither a count nor a page can give away one
 * that isn't. meetingScopeWhere (the Meetings list) in SQL, and for anyone but an administrator meetingView's 'full':
 * an active company of their own, one of the project's when there is one (else they see it as an invitee, without its
 * notes). tests/integration/decisions.test.ts checks both against the originals.
 */
function meetingsSeen({ meetings: scope, admin }: DecisionScope): Prisma.Sql {
  const me = scope.userId;
  const own = Prisma.sql`(m.organizerId = ${me} OR m.createdById = ${me} OR EXISTS (SELECT 1 FROM meeting_attendees a WHERE a.meetingId = m.id AND a.userId = ${me}))`;
  const inProjects = scope.projectIds?.length ? [Prisma.sql`m.projectId IN (${Prisma.join(scope.projectIds)})`] : [];
  const myCompanies = Prisma.sql`company_members cm JOIN companies co ON co.id = cm.companyId AND co.status = 'ACTIVE'`;
  const inFull = admin
    ? []
    : [
        Prisma.sql`((m.projectId IS NULL AND EXISTS (SELECT 1 FROM ${myCompanies} WHERE cm.userId = ${me}))
          OR EXISTS (SELECT 1 FROM project_companies pc JOIN ${myCompanies} WHERE pc.projectId = m.projectId AND pc.companyId = cm.companyId AND cm.userId = ${me}))`,
      ];
  if (scope.pick) {
    const { companyId, everyone } = scope.pick;
    const ofCompany = Prisma.sql`((m.projectId IS NULL AND m.companyId = ${companyId})
      OR EXISTS (SELECT 1 FROM project_companies pk WHERE pk.projectId = m.projectId AND pk.companyId = ${companyId}))`;
    return and([or([...inProjects, everyone ? ofCompany : Prisma.sql`(${ofCompany} AND ${own})`]), ...inFull]);
  }
  if (scope.projectIds === null) return and([Prisma.sql`TRUE`, ...inFull]);
  return and([or([own, ...inProjects]), ...inFull]);
}

/**
 * The note's own words. Formatted text is kept in one fixed HTML form (lib/rich-text.ts): the marks inside a line go
 * (a half-bold word is still one word), any other tag is a gap. What is typed is matched as that HTML writes it (&amp;).
 */
const RICH_WORDS = Prisma.sql`REGEXP_REPLACE(REGEXP_REPLACE(n.body, ${'</?(strong|em|u|mark|a)( [^>]*)?>'}, ''), ${'<[^>]*>'}, ' ')`;
const asHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const holds = (word: string) =>
  Prisma.sql`(CASE WHEN n.bodyFormat = 'RICH' THEN ${RICH_WORDS} LIKE ${`%${escapeLike(asHtml(word))}%`} ESCAPE '!' ELSE n.body LIKE ${`%${escapeLike(word)}%`} ESCAPE '!' END)`;

const noDecider = Prisma.sql`NOT EXISTS (SELECT 1 FROM meeting_note_deciders nd WHERE nd.noteId = n.id)`;

function whereOf(scope: DecisionScope, f: DecisionFilter): Prisma.Sql {
  const parts = [Prisma.sql`n.type = ${DECISION_TYPE} AND n.deletedAt IS NULL AND m.deletedAt IS NULL`, meetingsSeen(scope)];
  if (f.projectId === 'none') parts.push(Prisma.sql`m.projectId IS NULL`);
  else if (f.projectId) parts.push(Prisma.sql`m.projectId = ${f.projectId}`);
  if (f.from) parts.push(Prisma.sql`m.startAt >= ${f.from}`);
  if (f.before) parts.push(Prisma.sql`m.startAt < ${f.before}`);
  if (f.person) {
    // As the row reads: who decided it, or who wrote it while nobody is named.
    parts.push(
      'userId' in f.person
        ? Prisma.sql`(EXISTS (SELECT 1 FROM meeting_note_deciders d WHERE d.noteId = n.id AND d.userId = ${f.person.userId}) OR (n.authorId = ${f.person.userId} AND ${noDecider}))`
        : Prisma.sql`EXISTS (SELECT 1 FROM meeting_note_deciders d WHERE d.noteId = n.id AND d.userId IS NULL AND d.guestName = ${f.person.guestName})`,
    );
  }
  for (const word of searchWords(f.q)) parts.push(holds(word));
  return and(parts);
}

export function createPrismaDecisions(prisma: PrismaClient): DecisionStore {
  return {
    async list(scope, filter, limit = DECISIONS_PAGE) {
      const where = whereOf(scope, filter);
      const c = filter.cursor;
      const after = c
        ? Prisma.sql` AND (m.startAt < ${c.startAt} OR (m.startAt = ${c.startAt} AND (m.id > ${c.meetingId} OR (m.id = ${c.meetingId}
            AND (n.createdAt > ${c.createdAt} OR (n.createdAt = ${c.createdAt} AND n.id > ${c.noteId}))))))`
        : Prisma.empty;
      const [found, counted] = await Promise.all([
        prisma.$queryRaw<Array<{ id: string; meetingId: string; startAt: Date; createdAt: Date }>>`
          SELECT n.id AS id, n.meetingId AS meetingId, m.startAt AS startAt, n.createdAt AS createdAt ${FROM}
          WHERE ${where}${after} ORDER BY m.startAt DESC, m.id ASC, n.createdAt ASC, n.id ASC LIMIT ${limit + 1}`,
        c ? null : prisma.$queryRaw<Array<{ n: bigint | number }>>`SELECT COUNT(*) AS n ${FROM} WHERE ${where}`,
      ]);
      const page = found.slice(0, limit);
      const last = page.at(-1);
      const rows = page.length
        ? await prisma.meetingNote.findMany({
            where: { id: { in: page.map((r) => r.id) } },
            select: { id: true, body: true, bodyFormat: true, authorId: true, deciders: DECIDERS, meeting: { select: { id: true, title: true, startAt: true, status: true, projectId: true } } },
          })
        : [];
      const projectIds = [...new Set(rows.flatMap((r) => (r.meeting.projectId ? [r.meeting.projectId] : [])))];
      const authorIds = [...new Set(rows.map((r) => r.authorId))];
      const [named, projects, authors] = await Promise.all([
        namedDeciders(prisma, rows.flatMap((r) => r.deciders)),
        projectIds.length ? prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true, code: true, color: true, icon: true, imageUrl: true } }) : [],
        authorIds.length ? prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, username: true, firstName: true, lastName: true } }) : [],
      ]);
      const rowOf = new Map(rows.map((r) => [r.id, r]));
      const projectOf = new Map(projects.map((p) => [p.id, p]));
      const authorOf = new Map(authors.map((u) => [u.id, personName(u)]));
      return {
        items: page.flatMap(({ id }) => {
          const r = rowOf.get(id);
          if (!r) return []; // gone between the two reads
          const { projectId, ...meeting } = r.meeting;
          return [
            {
              id: r.id,
              body: r.body,
              bodyFormat: r.bodyFormat,
              decidedBy: r.deciders.map(named),
              writtenBy: { id: r.authorId, name: authorOf.get(r.authorId) ?? '' },
              meeting,
              project: (projectId && projectOf.get(projectId)) || null,
            },
          ];
        }),
        nextCursor: found.length > limit && last ? encodeCursor({ startAt: last.startAt, meetingId: last.meetingId, createdAt: last.createdAt, noteId: last.id }) : null,
        total: counted ? Number(counted[0]?.n ?? 0) : null,
      };
    },

    async people(scope, filter) {
      const where = whereOf(scope, filter);
      const [deciders, authors] = await Promise.all([
        prisma.$queryRaw<Array<{ userId: string | null; guestName: string | null }>>`
          SELECT DISTINCT d.userId AS userId, d.guestName AS guestName ${FROM} JOIN meeting_note_deciders d ON d.noteId = n.id WHERE ${where}`,
        prisma.$queryRaw<Array<{ userId: string }>>`SELECT DISTINCT n.authorId AS userId ${FROM} WHERE ${where} AND ${noDecider}`,
      ]);
      const ids = [...new Set([...deciders, ...authors].flatMap((r) => (r.userId ? [r.userId] : [])))];
      const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, firstName: true, lastName: true } }) : [];
      const guests = deciders.flatMap((d): DecisionPerson[] => (!d.userId && d.guestName ? [{ key: `g:${d.guestName}`, name: d.guestName, guest: true }] : []));
      return [...users.map((u) => ({ key: `u:${u.id}`, name: personName(u), guest: false })), ...guests].sort((a, b) => a.name.localeCompare(b.name, 'en'));
    },
  };
}
