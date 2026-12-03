import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { Viewer } from '../../src/modules/companies/company-access';
import { buildCompanyWorld, dropCompanyWorld, type CompanyWorld } from './company-world';
import { buildCompanyApp, type CompanyApp } from './company-app';

// Requires a running MySQL (TEST_DATABASE_URL) with migrations applied.
// Go-live (owner 3 Dec 2026): a plain member keeps READING archived work — an archived task in a live
// project, and the tasks of an archived project. Pinned so a later "tidy-up" can't hide them.
// cat is a plain MEMBER (not a manager, not an assignee) of PA and PB.
const prisma = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } });
let w: CompanyWorld;
let api: CompanyApp;

async function get(viewer: Viewer, path: string) {
  const token = (await api.deps.tokenService!.issueTokens({ id: viewer.id, roles: viewer.roles })).accessToken;
  return api.app.inject({ method: 'GET', url: `/api/v1${path}`, headers: { authorization: `Bearer ${token}` } });
}

beforeAll(async () => {
  await prisma.$connect();
  w = await buildCompanyWorld(prisma);
  // TA1 (PA, assigned to ana) archived by ana; PB archived as a whole.
  await prisma.task.update({ where: { id: w.tasks.TA1 }, data: { archivedAt: new Date(), archivedById: w.people.ana } });
  await prisma.project.update({ where: { id: w.projects.PB }, data: { status: 'ARCHIVED' } });
  api = await buildCompanyApp(prisma);
});

afterAll(async () => {
  await api?.close();
  await dropCompanyWorld(prisma, w);
  await prisma.$disconnect();
});

describe('members can read archived tasks (go-live pin)', () => {
  it('a plain member opens an archived task of their project', async () => {
    const res = await get(w.as.cat, `/tasks/${w.tasks.TA1}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.id).toBe(w.tasks.TA1);
  });

  it('a plain member sees it in the project’s Archived tasks list', async () => {
    const res = await get(w.as.cat, `/tasks?projectId=${w.projects.PA}&archived=only`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((t: { id: string }) => t.id)).toContain(w.tasks.TA1);
  });

  it('a plain member opens and lists the tasks of an archived project', async () => {
    expect((await get(w.as.cat, `/tasks/${w.tasks.TB1}`)).statusCode).toBe(200);
    const list = await get(w.as.cat, `/tasks?projectId=${w.projects.PB}`);
    expect(list.statusCode).toBe(200);
    expect(list.json().data.map((t: { id: string }) => t.id)).toEqual(expect.arrayContaining([w.tasks.TB1, w.tasks.TB2]));
  });

  it('someone off the team still can’t (404/403)', async () => {
    expect([403, 404]).toContain((await get(w.as.gus, `/tasks/${w.tasks.TA1}`)).statusCode);
  });
});
