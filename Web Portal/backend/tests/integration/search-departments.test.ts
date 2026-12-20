import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createSearchIndex } from '../../src/modules/search/search-index';
import { createSearchEngine } from '../../src/modules/search/search-engine';
import { createVocabulary } from '../../src/modules/search/search-fuzzy';
import { createPrismaSearchWords } from '../../src/modules/search/prisma-search-words';
import type { SearchScopeAll } from '../../src/modules/search/search-scope';
import { createPrismaClient } from '../../src/lib/prisma-adapter';

// Department Management (follow-up review): a project found by its department's name on the Search page is listed,
// not only counted — the results' own re-check reads its departments too. Demo names only.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const words = createPrismaSearchWords(prisma);
const vocabulary = createVocabulary({ load: words.load, store: words.store, ttlMs: 0 });
const index = createSearchIndex({ prisma, words: vocabulary });
const engine = createSearchEngine({ prisma, timeZone: 'Asia/Muscat', suggest: (w) => vocabulary.suggest(w) });
const L = Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
const everyone: SearchScopeAll = { projectIds: null, meetings: { full: null, invitee: [], editable: null } };
let owner = '';
let projectId = '';
let departmentId = '';
let companyDeptId = '';
let companyId = '';

beforeAll(async () => {
  owner = (await prisma.user.create({ data: { email: `owner.${L}@search.test`, username: `owner_${L}`, passwordHash: 'x', firstName: 'Owner', lastName: L } })).id;
  departmentId = (await prisma.department.create({ data: { name: `Contoso Survey${L}` } })).id;
  projectId = (await prisma.project.create({ data: { code: `SV${L.toUpperCase()}`, name: `Northwind depot ${L}`, createdById: owner, ownerId: owner, status: 'ACTIVE' } })).id;
  companyId = (await prisma.company.create({ data: { name: `Fabrikam ${L}`, code: `FB${L.toUpperCase()}`.slice(0, 12) } })).id;
  companyDeptId = (await prisma.department.create({ data: { name: `Fabrikam Survey${L} Kiln${L}`, companyId, scopeKey: companyId } })).id;
  await prisma.projectDepartment.createMany({ data: [{ projectId, departmentId }, { projectId, departmentId: companyDeptId }] });
  await index.refresh('project', [projectId]);
});
afterAll(async () => {
  await prisma.searchIndex.deleteMany({ where: { projectId } }).catch(() => {});
  await prisma.projectDepartment.deleteMany({ where: { projectId } });
  await prisma.project.delete({ where: { id: projectId } });
  await prisma.department.deleteMany({ where: { id: { in: [departmentId, companyDeptId] } } });
  await prisma.company.delete({ where: { id: companyId } });
  await prisma.user.delete({ where: { id: owner } });
  await prisma.$disconnect();
});

describe('Search page: projects by their departments’ names (database)', () => {
  it('the project is a result (with where it matched), and the count agrees', async () => {
    const r = await engine.search({ q: `survey${L}`, scope: everyone, viewerId: owner, limit: 20, withCounts: true });
    const hit = r.hits.find((h) => h.kind === 'project' && h.id === projectId);
    expect(hit, JSON.stringify(r)).toBeTruthy();
    expect(r.counts?.project).toBe(r.hits.filter((h) => h.kind === 'project').length);
  });

  it('another company’s own department is never named to someone outside it (shared ones are)', async () => {
    const outsider = { ...everyone, departmentCompanyIds: [] as string[] };
    const r = await engine.search({ q: `survey${L}`, scope: outsider, viewerId: owner, limit: 20, withCounts: true });
    const hit = r.hits.find((h) => h.kind === 'project' && h.id === projectId);
    expect(hit, JSON.stringify(r)).toBeTruthy(); // found by the shared one
    expect(JSON.stringify(hit)).not.toContain('Fabrikam Survey');
    const member = await engine.search({ q: `survey${L}`, scope: { ...everyone, departmentCompanyIds: [companyId] }, viewerId: owner, limit: 20 });
    expect(JSON.stringify(member.hits.find((h) => h.id === projectId))).toContain('Fabrikam Survey');
  });

  it('a project in two companies: one company’s own department is not searchable there at all (not even counted)', async () => {
    const other = (await prisma.company.create({ data: { name: `Northwind ${L}`, code: `NW${L.toUpperCase()}`.slice(0, 10) } })).id;
    await prisma.projectCompany.createMany({ data: [{ projectId, companyId }, { projectId, companyId: other }] });
    await index.refresh('project', [projectId]);
    try {
      const r = await engine.search({ q: `kiln${L}`, scope: { ...everyone, departmentCompanyIds: [other] }, viewerId: owner, limit: 20, withCounts: true });
      expect(r.hits.some((h) => h.id === projectId)).toBe(false);
      expect(r.counts?.project).toBe(0);
      // The shared department still finds it.
      expect((await engine.search({ q: `contoso survey${L}`, scope: everyone, viewerId: owner, limit: 20 })).hits.some((h) => h.id === projectId)).toBe(true);
    } finally {
      await prisma.projectCompany.deleteMany({ where: { projectId } });
      await prisma.company.delete({ where: { id: other } });
      await index.refresh('project', [projectId]);
    }
  });
});
