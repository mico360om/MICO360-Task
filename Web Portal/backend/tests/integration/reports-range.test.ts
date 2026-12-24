import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inspectPdf } from '../../src/lib/pdf-inspect';
import { inspectXlsx } from '../../src/lib/xlsx-inspect';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { buildCompanyApp, type CompanyApp } from './company-app';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Reports date range (owner, 16 Dec 2026): "Work in the period" over the real data source — March 2025, in
// project PA (company Alpha, picked so only PA and PAB count). The world's own tasks were made today: never in March 2025.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
let w: CompanyWorld;
let api: CompanyApp;
let pick: Record<string, string>;

const MARCH = 'from=2025-03-01&to=2025-03-31';
const at = (iso: string) => new Date(iso);

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  pick = { 'x-company-id': w.companies.A };
  const PA = w.projects.PA;
  const todo = (await prisma.kanbanColumn.findFirst({ where: { projectId: PA, category: 'TODO' } }))!.id;
  const done = (await prisma.kanbanColumn.create({ data: { projectId: PA, name: 'Done', category: 'DONE', position: 1 } })).id;
  const task = (key: string, d: { created: string; completed?: string; due?: string; deleted?: boolean }) =>
    prisma.task.create({
      data: {
        key: `RR${w.tag.toUpperCase()}-${key}`,
        title: `Northwind fit-out ${key}`,
        projectId: PA,
        columnId: d.completed ? done : todo,
        createdById: w.people.ana,
        createdAt: at(d.created),
        ...(d.completed ? { completedAt: at(d.completed) } : {}),
        ...(d.due ? { dueDate: at(d.due) } : {}),
        ...(d.deleted ? { deletedAt: at('2025-03-20T08:00:00Z') } : {}),
        assignees: { create: { userId: w.people.ana } },
      },
    });
  // Carried over from February, still open, due 10 March: late at the end of March.
  await task('1', { created: '2025-02-10T08:00:00Z', due: '2025-03-10T00:00:00Z' });
  // Finished in February: not March's work.
  await task('2', { created: '2025-02-02T08:00:00Z', completed: '2025-02-20T08:00:00Z', due: '2025-02-25T00:00:00Z' });
  // Made and finished in March, on time.
  await task('3', { created: '2025-03-03T08:00:00Z', completed: '2025-03-08T08:00:00Z', due: '2025-03-10T00:00:00Z' });
  // Made in March, finished in April after its due day: open (and late) at the end of March.
  await task('4', { created: '2025-03-05T08:00:00Z', completed: '2025-04-05T08:00:00Z', due: '2025-03-20T00:00:00Z' });
  // Made in April: not March's.
  await task('5', { created: '2025-04-02T08:00:00Z' });
  // Deleted: never in a report.
  await task('6', { created: '2025-03-05T08:00:00Z', deleted: true });
  api = await buildCompanyApp(prisma);
});

afterAll(async () => {
  await api?.close();
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('Reports date range over the database (work in the period)', () => {
  it('projects, status, workload and completion count March’s work, carried-over tasks included', async () => {
    const { admin } = w.as;
    const projects = (await api.get(admin, `/reports/projects?${MARCH}`, pick)) as { projectId: string; total: number; completed: number; overdue: number }[];
    expect(projects).toEqual([expect.objectContaining({ projectId: w.projects.PA, total: 3, completed: 1, overdue: 2 })]);
    expect(await api.get(admin, `/reports/status?${MARCH}`, pick)).toEqual({ TODO: 1, DONE: 2 });
    const people = (await api.get(admin, `/reports/workload?${MARCH}`, pick)) as { userId: string; assigned: number; completed: number; overdue: number }[];
    expect(people.find((p) => p.userId === w.people.ana)).toMatchObject({ assigned: 3, completed: 1, overdue: 2 });
    expect(await api.get(admin, `/reports/completion?${MARCH}`, pick)).toMatchObject({ total: 3, completed: 1, onTime: 1, late: 0 });
  });

  it('the trend agrees with the tiles', async () => {
    const series = (await api.get(w.as.admin, `/reports/timeseries?${MARCH}`, pick)) as { points: { completed: number; overdue: number; remaining: number }[] };
    expect(series.points).toHaveLength(31);
    expect(series.points.reduce((n, p) => n + p.completed, 0)).toBe(1);
    expect(series.points.at(-1)).toMatchObject({ overdue: 2, remaining: 2 });
  });

  it('without a period: all time, as before (the deleted task still left out)', async () => {
    const projects = (await api.get(w.as.admin, '/reports/projects', pick)) as { projectId: string; total: number }[];
    // The world's two tasks and five of ours.
    expect(projects.find((p) => p.projectId === w.projects.PA)).toMatchObject({ total: 7 });
  });

  it('the exports carry the period and its numbers', async () => {
    const xlsx = await api.getRaw(w.as.admin, `/reports/export.xlsx?${MARCH}`, pick);
    expect(xlsx.statusCode).toBe(200);
    expect(String(xlsx.headers['content-disposition'])).toContain('2025-03-01-to-2025-03-31.xlsx');
    const book = inspectXlsx(xlsx.rawPayload);
    expect(book.text[0]!.join(' ')).toContain('Period: 1 Mar 2025 – 31 Mar 2025');
    const tasks = book.text[book.sheets.indexOf('Tasks')]!.join(' ');
    expect(tasks).toContain('Northwind fit-out 1');
    expect(tasks).not.toContain('Northwind fit-out 2');
    expect(tasks).not.toContain('Northwind fit-out 5');
    const pdf = await api.getRaw(w.as.admin, `/reports/workload.pdf?${MARCH}`, pick);
    expect(inspectPdf(pdf.rawPayload).pages.flat().join(' ')).toContain('Period: 1 Mar 2025 – 31 Mar 2025');
    const csv = await api.getRaw(w.as.admin, `/reports/status.csv?${MARCH}`, pick);
    expect(String(csv.headers['content-disposition'])).toContain('2025-03-01-to-2025-03-31.csv');
    expect(csv.body).toContain('Done,2');
  });
});
