import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { buildCompanyWorld, dropCompanyWorld, sorted, type CompanyWorld } from './company-world';
import { buildCompanyApp, type CompanyApp } from './company-app';
import { createPrismaSnapshotChanges } from '../../src/modules/offline/prisma-snapshot-changes';
import { readSyncToken } from '../../src/modules/offline/sync-token';
import type { Viewer } from '../../src/modules/companies/company-access';
import { createCommentService } from '../../src/modules/tasks/comment-service';
import { createPrismaCommentRepository } from '../../src/modules/tasks/prisma-comment-repository';
import { createPrismaTaskLookup } from '../../src/modules/tasks/prisma-assignee-repository';
import { createChecklistService } from '../../src/modules/tasks/checklist-service';
import { createPrismaChecklistStore } from '../../src/modules/tasks/prisma-checklist-store';
import { createAttachmentService } from '../../src/modules/tasks/attachment-service';
import { createPrismaAttachmentRepository } from '../../src/modules/tasks/prisma-attachment-repository';
import { createCategoryService } from '../../src/modules/categories/category-service';
import { createAssigneeService } from '../../src/modules/tasks/assignee-service';
import { createPrismaAssigneeRepository } from '../../src/modules/tasks/prisma-assignee-repository';
import { createColumnService } from '../../src/modules/projects/column-service';
import { createPrismaColumnRepository } from '../../src/modules/projects/prisma-column-repository';
import { createAttendeeService } from '../../src/modules/meetings/attendee-service';
import { createPrismaAttendeeRepository } from '../../src/modules/meetings/prisma-attendee-repository';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Offline app (Task 10): GET /offline/snapshot is built from the person's own scoped reads — the same rows the
// task lists, the projects list and the meetings list give them — on the real routes over the real database.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } }, log: [{ emit: 'event', level: 'query' }] });
let queries = 0;
prisma.$on('query', () => {
  queries++;
});
const SECRET = 'offline-snapshot-secret';
const LIMIT = 40;
let w: CompanyWorld;
let api: CompanyApp;
let mia: Viewer;
let miaId: string;

interface Snapshot {
  tasks: Array<{ row: { id: string; projectId: string }; comments: unknown[]; checklist: unknown; attachments: unknown[]; assignees?: unknown[] }>;
  projects: Array<{ id: string }>;
  meetings: { all: Array<{ id: string }>; mine: Array<{ id: string }>; details: Record<string, { meeting: { view?: string } }> };
  removed: { tasks: string[]; projects: string[]; meetings: string[] };
  full: boolean;
  cursor: string;
  nextPage: string | null;
  syncToken: string;
}

const snapshot = async (viewer: Viewer, query = '', headers: Record<string, string> = {}) => (await api.get(viewer, `/offline/snapshot${query}`, headers)) as Snapshot;
const taskIds = (s: Snapshot) => sorted(s.tasks.map((t) => t.row.id));
const ids = (rows: unknown) => sorted((rows as Array<{ id: string }>).map((r) => r.id));
const worldTasks = () => Object.values(w.tasks);
const inWorld = (list: string[]) => sorted(list.filter((id) => worldTasks().includes(id) || Object.values(w.projects).includes(id) || Object.values(w.meetings).includes(id)));
const ninetyDaysAgo = () => encodeURIComponent(new Date(Date.now() - 90 * 86_400_000).toISOString());

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  // mia: a company Manager in Alpha (sees every Alpha project without being on its team).
  const role = await prisma.role.findUniqueOrThrow({ where: { name: 'MANAGER' } });
  miaId = (
    await prisma.user.create({
      data: {
        email: `mia.${w.tag}@world.test`,
        username: `mia_${w.tag}`,
        passwordHash: 'x',
        firstName: 'Mia',
        lastName: `Manager ${w.tag}`,
        roles: { create: { roleId: role.id } },
        primaryCompanyId: w.companies.A,
        companies: { create: [{ companyId: w.companies.A }] },
      },
    })
  ).id;
  mia = { id: miaId, roles: ['MANAGER'] };
  api = await buildCompanyApp(prisma, () => ({
    offlineSecret: SECRET,
    // The live limit is 6 a minute; here a higher one, so many tests can ask as the same person.
    offlineSnapshotsPerMinute: LIMIT,
    offlineSnapshotChanges: createPrismaSnapshotChanges(prisma),
    commentService: createCommentService({ repo: createPrismaCommentRepository(prisma), taskLookup: createPrismaTaskLookup(prisma) }),
    checklistService: createChecklistService({ store: createPrismaChecklistStore(prisma), taskLookup: createPrismaTaskLookup(prisma) }),
    attachmentService: createAttachmentService({
      repo: createPrismaAttachmentRepository(prisma),
      taskLookup: createPrismaTaskLookup(prisma),
      storage: { async save() { throw new Error('no uploads here'); }, async read() { throw new Error('no files here'); }, async remove() {} } as never,
      maxSizeBytes: 1024,
      allowedMimeTypes: ['text/plain'],
    }),
    categoryService: createCategoryService({ prisma }),
    assigneeService: createAssigneeService({ repo: createPrismaAssigneeRepository(prisma), taskLookup: createPrismaTaskLookup(prisma) }),
    columnService: createColumnService({ columns: createPrismaColumnRepository(prisma) }),
    attendeeService: createAttendeeService({ attendees: createPrismaAttendeeRepository(prisma) }),
  }));
});

afterAll(async () => {
  await api?.deps.settingsService?.set('offline.enabled', true).catch(() => {});
  await api?.close();
  if (miaId) await prisma.user.deleteMany({ where: { id: miaId } });
  if (w) await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('GET /offline/snapshot (database)', () => {
  it('snapshot returns only visible rows: employee, Manager and admin each get what their own lists give them', async () => {
    const { ana, admin } = w.as;
    for (const viewer of [ana, mia, admin]) {
      const snap = await snapshot(viewer);
      const listed = [...((await api.get(viewer, '/tasks')) as Array<{ id: string }>), ...((await api.get(viewer, '/tasks/mine')) as Array<{ id: string }>)];
      expect(inWorld(taskIds(snap)), viewer.id).toEqual(inWorld([...new Set(listed.map((t) => t.id))]));
      expect(inWorld(ids(snap.projects))).toEqual(inWorld(ids(await api.get(viewer, '/projects'))));
      expect(inWorld(ids(snap.meetings.all))).toEqual(inWorld(ids(await api.get(viewer, `/meetings?from=${ninetyDaysAgo()}`))));
      expect(snap.full).toBe(true);
      expect(snap.nextPage).toBeNull();
      expect(readSyncToken(snap.syncToken, viewer.id, SECRET)).not.toBeNull();
    }
    // The employee: her two projects only (PA, PAB) — never Beta's or Gamma's tasks.
    expect(inWorld(taskIds(await snapshot(ana)))).toEqual(sorted([w.tasks.TA1, w.tasks.TA2, w.tasks.TAB1]));
    // The Manager: every Alpha project, though on no team.
    expect(inWorld(taskIds(await snapshot(mia)))).toEqual(sorted([w.tasks.TA1, w.tasks.TA2, w.tasks.TAB1]));
    // The admin: every world task; with Beta picked, Beta's only.
    expect(inWorld(taskIds(await snapshot(admin)))).toEqual(expect.arrayContaining(sorted([w.tasks.TA1, w.tasks.TB1, w.tasks.TAB1])));
    expect(inWorld(taskIds(await snapshot(admin, '', { 'x-company-id': w.companies.B })))).toEqual(sorted([w.tasks.TB1, w.tasks.TB2, w.tasks.TAB1]));
  });

  it('each task carries its comments; each meeting its details as its own route shows them to this person', async () => {
    const { ana, bob } = w.as;
    const snap = await snapshot(ana);
    const ta1 = snap.tasks.find((t) => t.row.id === w.tasks.TA1)!;
    expect(ta1.comments).toEqual([expect.objectContaining({ body: 'ZZALPHA comment on TA1' })]);
    expect(snap.meetings.details[w.meetings.MA]!.meeting).toEqual(await api.get(ana, `/meetings/${w.meetings.MA}`));
    // bob (Beta) is invited to Alpha's MA: exactly what GET /meetings/:id gives him, and no Alpha task.
    const his = await snapshot(bob);
    expect(his.meetings.details[w.meetings.MA]?.meeting).toEqual(await api.get(bob, `/meetings/${w.meetings.MA}`));
    expect(Object.keys(his.meetings.details)).not.toContain(w.meetings.MB);
    expect(his.tasks.some((t) => t.row.projectId === w.projects.PA)).toBe(false);
  });

  it('since returns changes only: the edited task, and the deleted one under removed', async () => {
    const { ben } = w.as;
    const first = await snapshot(ben);
    expect(inWorld(taskIds(first))).toEqual(sorted([w.tasks.TB1, w.tasks.TB2, w.tasks.TAB1]));
    await new Promise((r) => setTimeout(r, 20));
    await prisma.task.update({ where: { id: w.tasks.TB1 }, data: { title: 'TB1 ZZBETA renamed' } });
    await prisma.task.update({ where: { id: w.tasks.TAB1 }, data: { deletedAt: new Date() } });
    const next = await snapshot(ben, `?since=${encodeURIComponent(first.cursor)}`);
    expect(next.full).toBe(false);
    expect(taskIds(next)).toEqual([w.tasks.TB1]);
    expect(next.removed.tasks).toContain(w.tasks.TAB1);
    await prisma.task.update({ where: { id: w.tasks.TAB1 }, data: { deletedAt: null } });
  });

  it('removed ids drop rows (lost project membership): the next sync is a full refresh without that project', async () => {
    const { ana } = w.as;
    const first = await snapshot(ana);
    expect(inWorld(taskIds(first))).toEqual(expect.arrayContaining([w.tasks.TA1, w.tasks.TA2]));
    await prisma.projectMember.deleteMany({ where: { projectId: w.projects.PA, userId: ana.id } });
    const next = await snapshot(ana, `?since=${encodeURIComponent(first.cursor)}`);
    expect(next.full).toBe(true);
    expect(next.tasks.some((t) => t.row.projectId === w.projects.PA)).toBe(false);
    expect(ids(next.projects)).not.toContain(w.projects.PA);
    await prisma.projectMember.create({ data: { projectId: w.projects.PA, userId: ana.id, role: 'MEMBER' } });
  });

  it('disabled setting → 403; a client account → 403; a limit a minute per person', async () => {
    const { cat, gus } = w.as;
    await api.deps.settingsService!.set('offline.enabled', false);
    try {
      const off = await api.getRaw(cat, '/offline/snapshot');
      expect(off.statusCode).toBe(403);
      expect((off.json() as { error: { code: string } }).error.code).toBe('OFFLINE_OFF');
      const config = (await api.get(cat, '/config')) as { offline: { enabled: boolean; maxDays: number } };
      expect(config.offline).toEqual({ enabled: false, maxDays: 7 });
    } finally {
      await api.deps.settingsService!.set('offline.enabled', true);
    }
    const client = await api.getRaw({ id: cat.id, roles: ['CLIENT'] }, '/offline/snapshot');
    expect(client.statusCode).toBe(403);
    const codes: number[] = [];
    for (let i = 0; i <= LIMIT; i++) codes.push((await api.getRaw(gus, '/offline/snapshot')).statusCode);
    expect(codes).toEqual([...Array<number>(LIMIT).fill(200), 429]);
    // Without an override: six a minute.
    const live = await buildCompanyApp(prisma, () => ({ offlineSecret: SECRET, offlineSnapshotChanges: createPrismaSnapshotChanges(prisma) }));
    try {
      const six: number[] = [];
      for (let i = 0; i < 7; i++) six.push((await live.getRaw(w.as.ben, '/offline/snapshot')).statusCode);
      expect(six).toEqual([200, 200, 200, 200, 200, 200, 429]);
    } finally {
      await live.close();
    }
  });

  it('task details are read a kind at a time: the last 20 comments, the checklist and the files as their own routes give them', async () => {
    const { ana } = w.as;
    const task = w.tasks.TA2;
    const base = Date.now() - 3600_000;
    await prisma.comment.createMany({ data: Array.from({ length: 22 }, (_, i) => ({ taskId: task, userId: ana.id, body: `ZZALPHA note ${i}`, createdAt: new Date(base + i * 1000) })) });
    await prisma.attachment.create({ data: { taskId: task, uploadedById: ana.id, filename: 'contoso-plan.txt', mimeType: 'text/plain', sizeBytes: 4, storageKey: `k-${w.tag}`, url: `/files/k-${w.tag}` } });
    expect((await api.post(ana, `/tasks/${task}/checklist`, { text: 'Check the Fabrikam valve' })).statusCode).toBeLessThan(300);
    try {
      const snap = await snapshot(ana);
      const row = snap.tasks.find((t) => t.row.id === task)!;
      const thread = (await api.get(ana, `/tasks/${task}/comments`)) as unknown[];
      expect(thread.length).toBeGreaterThanOrEqual(22);
      expect(row.comments).toEqual(JSON.parse(JSON.stringify(thread.slice(-20))));
      expect(row.checklist).toEqual(await api.get(ana, `/tasks/${task}/checklist`));
      expect(row.attachments).toEqual(await api.get(ana, `/tasks/${task}/attachments`));
    } finally {
      await prisma.comment.deleteMany({ where: { taskId: task, body: { startsWith: 'ZZALPHA note ' } } });
      await prisma.attachment.deleteMany({ where: { taskId: task, storageKey: `k-${w.tag}` } });
      await prisma.checklistItem.deleteMany({ where: { taskId: task } });
      await prisma.checklistList.deleteMany({ where: { taskId: task } });
    }
  });

  it('the number of database queries does not grow with the number of tasks on a page', async () => {
    const { ana } = w.as;
    const pa = await prisma.task.findUniqueOrThrow({ where: { id: w.tasks.TA1 }, select: { projectId: true, columnId: true, createdById: true } });
    await snapshot(ana); // warm up (checklists homed, caches)
    queries = 0;
    await snapshot(ana);
    const before = queries;
    const made = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        prisma.task.create({ data: { projectId: pa.projectId, columnId: pa.columnId, createdById: pa.createdById, title: `ZZALPHA bulk ${i}`, key: `BULK-${w.tag}-${i}`, position: 1000 + i } as never, select: { id: true } }),
      ),
    );
    try {
      await snapshot(ana);
      queries = 0;
      const snap = await snapshot(ana);
      expect(made.every((m) => snap.tasks.some((t) => t.row.id === m.id))).toBe(true);
      // Per-task reads would add 90 or more; one read per kind adds none.
      expect(queries - before).toBeLessThan(5);
    } finally {
      await prisma.task.deleteMany({ where: { id: { in: made.map((m) => m.id) } } });
    }
  });

  it('a page token is the server’s own: a forged or unsigned one is refused (400), the sync token is server time', async () => {
    const { ana } = w.as;
    const forged = Buffer.from(JSON.stringify({ v: 2, t: 0, s: 'x', since: null, f: 0, a: null, td: true, md: 0, mn: 0 })).toString('base64url');
    const res = await api.getRaw(ana, `/offline/snapshot?page=${forged}.AAAA`);
    expect(res.statusCode).toBe(400);
    const old = Buffer.from(JSON.stringify({ v: 1, t: 0, s: 'x', since: null, skip: 1 })).toString('base64url');
    expect((await api.getRaw(ana, `/offline/snapshot?page=${old}`)).statusCode).toBe(400);
    const before = Date.now();
    const snap = await snapshot(ana, `?since=${encodeURIComponent(forged)}.AAAA`);
    expect(snap.full).toBe(true);
    expect(readSyncToken(snap.syncToken, ana.id, SECRET)!.getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('e2e fixes 2–4: each task carries its assignees, each project its columns, each meeting its people — as their own routes answer', async () => {
    const { ana } = w.as;
    const snap = (await snapshot(ana)) as Snapshot & {
      columns?: Array<{ projectId: string; columns: unknown[] }>;
      meetings: { details: Record<string, { attendees?: unknown[]; people?: unknown[] }> };
    };
    const ta1 = snap.tasks.find((t) => t.row.id === w.tasks.TA1)!;
    expect(ta1.assignees).toEqual(await api.get(ana, `/tasks/${w.tasks.TA1}/assignees`));
    expect((ta1.assignees as Array<{ id: string }>).map((a) => a.id)).toContain(ana.id);
    for (const p of snap.projects) {
      const mine = snap.columns?.find((c) => c.projectId === p.id);
      expect(mine?.columns, p.id).toEqual(await api.get(ana, `/projects/${p.id}/columns`));
    }
    const raw = (await api.getRaw(ana, `/meetings/${w.meetings.MA}/attendees`)).json() as { data: unknown[]; people?: unknown[] };
    const ma = snap.meetings.details[w.meetings.MA]!;
    expect(ma.attendees).toEqual(raw.data);
    expect(ma.attendees).toHaveLength(2);
    expect(ma.people).toEqual(raw.people ?? []);
  });

  it('categories come for every project in one read', async () => {
    const { ana } = w.as;
    const cat = await prisma.projectCategory.create({ data: { projectId: w.projects.PA, name: 'Northwind works', nameKey: `northwind works ${w.tag}`, color: '#336699', position: 0 } as never });
    try {
      const snap = (await snapshot(ana)) as Snapshot & { categories: Array<{ projectId: string; categories: { categories: Array<{ id: string; name: string }> } }> };
      const pa = snap.categories.find((c) => c.projectId === w.projects.PA)!;
      expect(pa.categories.categories.map((c) => c.name)).toContain('Northwind works');
      const own = (await api.get(ana, `/projects/${w.projects.PA}/categories`)) as { categories: Array<{ id: string }> };
      expect(pa.categories.categories.map((c) => c.id)).toEqual(own.categories.map((c) => c.id));
    } finally {
      await prisma.projectCategory.delete({ where: { id: cat.id } });
    }
  });

  it('a full sync of 10 or more pages finishes on the live limit (6 a minute counts first pages only)', async () => {
    const { admin } = w.as;
    // One task and one meeting a page: the admin's full sync is many pages long.
    const live = await buildCompanyApp(prisma, () => ({ offlineSecret: SECRET, offlineSnapshotChanges: createPrismaSnapshotChanges(prisma), offlineSnapshotPageSizes: { tasks: 1, meetings: 1 } }));
    const pa = await prisma.task.findUniqueOrThrow({ where: { id: w.tasks.TA1 }, select: { projectId: true, columnId: true, createdById: true } });
    const made = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        prisma.task.create({ data: { projectId: pa.projectId, columnId: pa.columnId, createdById: pa.createdById, title: `ZZALPHA page ${i}`, key: `PAGE-${w.tag}-${i}`, position: 2000 + i } as never, select: { id: true } }),
      ),
    );
    try {
      const codes: number[] = [];
      let token: string | null = null;
      do {
        const res = await live.getRaw(admin, `/offline/snapshot${token ? `?page=${encodeURIComponent(token)}` : ''}`);
        codes.push(res.statusCode);
        if (res.statusCode !== 200) break;
        token = (res.json() as { data: Snapshot }).data.nextPage;
      } while (token && codes.length < 200);
      expect(codes.length, JSON.stringify(codes)).toBeGreaterThanOrEqual(10);
      expect(codes.every((c) => c === 200)).toBe(true);
      // First pages still count: six a minute, then 429 with how long to wait.
      const firsts: number[] = [];
      let refused: { statusCode: number; headers: Record<string, unknown>; json(): unknown } | null = null;
      for (let i = 0; i < 6 && !refused; i++) {
        const res = await live.getRaw(admin, '/offline/snapshot');
        firsts.push(res.statusCode);
        if (res.statusCode === 429) refused = res;
      }
      expect(firsts.filter((c) => c === 200)).toHaveLength(5);
      expect(refused?.statusCode).toBe(429);
      expect(Number(refused!.headers['retry-after'])).toBeGreaterThan(0);
      expect((refused!.json() as { error: { details: { retryAfterSeconds: number } } }).error.details.retryAfterSeconds).toBeGreaterThan(0);
    } finally {
      await prisma.task.deleteMany({ where: { id: { in: made.map((m) => m.id) } } });
      await live.close();
    }
  });
  it('follow-up: busy answers don\'t spend a run — 7 busy answers in a minute, then the run limit still lets a run through', async () => {
    const { ben } = w.as;
    // A run held open (its categories read waits) while the same person asks seven more times.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = false;
    const real = createCategoryService({ prisma });
    const slow = {
      ...real,
      async listMany(ids: string[]) {
        if (!held) {
          held = true;
          await gate;
        }
        return real.listMany(ids);
      },
    } as typeof real;
    const live = await buildCompanyApp(prisma, () => ({ offlineSecret: SECRET, offlineSnapshotChanges: createPrismaSnapshotChanges(prisma), categoryService: slow }));
    try {
      const first = live.getRaw(ben, '/offline/snapshot');
      for (let i = 0; i < 50 && !held; i++) await new Promise((r) => setTimeout(r, 20));
      expect(held).toBe(true);
      const busy: Array<{ status: number; code: string; busy?: boolean }> = [];
      for (let i = 0; i < 7; i++) {
        const res = await live.getRaw(ben, '/offline/snapshot');
        const err = (res.json() as { error?: { code: string; details?: { busy?: boolean } } }).error;
        busy.push({ status: res.statusCode, code: err?.code ?? '', busy: err?.details?.busy });
      }
      release();
      expect((await first).statusCode).toBe(200);
      expect(busy).toEqual(Array.from({ length: 7 }, () => ({ status: 429, code: 'RATE_LIMITED', busy: true })));
      // The busy answers used none of the six runs: the next run goes through (not the run limit's 429).
      const after = await live.getRaw(ben, '/offline/snapshot');
      expect(after.statusCode).toBe(200);
    } finally {
      release();
      await live.close();
    }
  });

  /** A run whose task read (assignees) waits on its n-th call, and how to ask as one person while it waits. */
  async function heldRun(holdAtCall: number, pageSizes?: { tasks?: number; meetings?: number }) {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    let held = false;
    const real = createAssigneeService({ repo: createPrismaAssigneeRepository(prisma), taskLookup: createPrismaTaskLookup(prisma) });
    const slow = {
      ...real,
      async listAssigneesMany(ids: string[]) {
        if (++calls === holdAtCall) {
          held = true;
          await gate;
        }
        return real.listAssigneesMany(ids);
      },
    } as typeof real;
    const live = await buildCompanyApp(prisma, () => ({ offlineSecret: SECRET, offlineSnapshotChanges: createPrismaSnapshotChanges(prisma), assigneeService: slow, ...(pageSizes ? { offlineSnapshotPageSizes: pageSizes } : {}) }));
    const waitHeld = async () => {
      for (let i = 0; i < 100 && !held; i++) await new Promise((r) => setTimeout(r, 20));
      expect(held).toBe(true);
    };
    const ask = async (who: { id: string; roles: string[] }, url = '/offline/snapshot') => {
      const res = await live.getRaw(who, url);
      const err = (res.json() as { error?: { code: string; details?: { busy?: boolean } } }).error;
      return { status: res.statusCode, busy: err?.details?.busy === true };
    };
    return { live, release, waitHeld, ask };
  }

  it('hardening: a first page arriving during the same person\'s later page is answered busy without spending a run; the page itself is counted', async () => {
    const { admin } = w.as;
    const h = await heldRun(2, { tasks: 1, meetings: 1 });
    try {
      const page1 = (await h.live.get(admin, '/offline/snapshot')) as Snapshot;
      expect(page1.nextPage).toBeTruthy();
      const page2 = h.ask(admin, `/offline/snapshot?page=${encodeURIComponent(page1.nextPage!)}`);
      await h.waitHeld();
      const busy = [];
      for (let i = 0; i < 7; i++) busy.push(await h.ask(admin));
      h.release();
      expect((await page2).status).toBe(200);
      expect(busy).toEqual(Array.from({ length: 7 }, () => ({ status: 429, busy: true })));
      // Only page 1 spent a run: five more runs go through.
      const runs = [];
      for (let i = 0; i < 5; i++) runs.push((await h.live.getRaw(admin, '/offline/snapshot')).statusCode);
      expect(runs).toEqual([200, 200, 200, 200, 200]);
    } finally {
      h.release();
      await h.live.close();
    }
  });

  it('hardening: at most 30 busy answers a minute go past the run limit; after that they count again', async () => {
    const { ben } = w.as;
    const h = await heldRun(1);
    try {
      const first = h.ask(ben);
      await h.waitHeld();
      const answers = [];
      for (let i = 0; i < 36; i++) answers.push(await h.ask(ben));
      h.release();
      expect((await first).status).toBe(200);
      // 30 let past, then 5 counted (runs 2–6, still busy), then the run limit's own 429.
      expect(answers.slice(0, 35)).toEqual(Array.from({ length: 35 }, () => ({ status: 429, busy: true })));
      expect(answers[35]).toEqual({ status: 429, busy: false });
    } finally {
      h.release();
      await h.live.close();
    }
  });

  // Final review (I3): server load — at most 3 snapshots are built at once in a process; a fourth first page is
  // answered busy with a longer wait (15–30 s), spends no run, and goes through once one finished.
  it('server-wide: a fourth person asking while three snapshots are being built is answered busy (Retry-After 15–30 s)', async () => {
    const { admin, ben, ana, amy } = w.as;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = 0;
    const real = createCategoryService({ prisma });
    const slow = {
      ...real,
      async listMany(ids: string[]) {
        held++;
        await gate;
        return real.listMany(ids);
      },
    } as typeof real;
    const live = await buildCompanyApp(prisma, () => ({ offlineSecret: SECRET, offlineSnapshotChanges: createPrismaSnapshotChanges(prisma), categoryService: slow }));
    try {
      const three = [admin, ben, ana].map((who) => live.getRaw(who, '/offline/snapshot'));
      for (let i = 0; i < 100 && held < 3; i++) await new Promise((r) => setTimeout(r, 20));
      expect(held).toBe(3);
      const fourth = await live.getRaw(amy, '/offline/snapshot');
      const err = (fourth.json() as { error?: { code: string; details?: { busy?: boolean; retryAfterSeconds?: number } } }).error;
      expect(fourth.statusCode).toBe(429);
      expect(err).toMatchObject({ code: 'RATE_LIMITED', details: { busy: true } });
      const wait = Number(fourth.headers['retry-after']);
      expect(wait).toBeGreaterThanOrEqual(15);
      expect(wait).toBeLessThanOrEqual(30);
      expect(err?.details?.retryAfterSeconds).toBe(wait);
      release();
      expect((await Promise.all(three)).map((r) => r.statusCode)).toEqual([200, 200, 200]);
      // The busy answer spent none of the fourth person's six runs: six more go through.
      const runs = [];
      for (let i = 0; i < 6; i++) runs.push((await live.getRaw(amy, '/offline/snapshot')).statusCode);
      expect(runs).toEqual([200, 200, 200, 200, 200, 200]);
    } finally {
      release();
      await live.close();
    }
  });

  it('a page token is no way round the run limit: another scope → 409 no data, a replay → 409, two at once → 429', async () => {
    const { admin } = w.as;
    const live = await buildCompanyApp(prisma, () => ({ offlineSecret: SECRET, offlineSnapshotChanges: createPrismaSnapshotChanges(prisma), offlineSnapshotPageSizes: { tasks: 1, meetings: 1 } }));
    try {
      const page1 = (await live.get(admin, '/offline/snapshot')) as Snapshot;
      const two = `/offline/snapshot?page=${encodeURIComponent(page1.nextPage!)}`;
      // The same token with another company picked: nothing is served.
      const switched = await live.getRaw(admin, two, { 'x-company-id': w.companies.B });
      expect(switched.statusCode).toBe(409);
      const body = switched.json() as { error: { code: string }; data?: unknown };
      expect(body.error.code).toBe('OFFLINE_RESTART');
      expect(body.data).toBeUndefined();
      // Page 2 once; the same token again is refused.
      const page2 = (await live.get(admin, two)) as Snapshot;
      expect((await live.getRaw(admin, two)).statusCode).toBe(409);
      // Two at once for one person: the second waits its turn (429, Retry-After 2).
      const three = `/offline/snapshot?page=${encodeURIComponent(page2.nextPage!)}`;
      const both = await Promise.all([live.getRaw(admin, three), live.getRaw(admin, '/offline/snapshot')]);
      const codes = both.map((r) => r.statusCode).sort();
      expect(codes).toEqual([200, 429]);
      const busy = both.find((r) => r.statusCode === 429)!;
      expect(busy.headers['retry-after']).toBe('2');
      expect((busy.json() as { error: { details: { retryAfterSeconds: number; busy?: boolean } } }).error.details).toMatchObject({ retryAfterSeconds: 2, busy: true });
    } finally {
      await live.close();
    }
  });

});
