import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createPrismaAssigneeRepository, createPrismaTaskLookup } from '../../src/modules/tasks/prisma-assignee-repository';
import { createAssigneeService } from '../../src/modules/tasks/assignee-service';
import { createPrismaTagRepository } from '../../src/modules/tasks/prisma-tag-repository';
import { createGuestService } from '../../src/modules/guests/guest-service';
import { createTagService } from '../../src/modules/tasks/tag-service';
import { runBackfill } from './company-helpers';
import { batch4aWorld } from './batch4a-helpers';
import { testPrisma } from './test-prisma';

// Offline app (design §6): assignees and tags changed offline merge person by person / tag by tag, on the
// real database, with the same access rules as the plain add / remove. Requires MySQL / MariaDB (TEST_DATABASE_URL).
const prisma = testPrisma();
const world = batch4aWorld(prisma, 'OFM');
const added: Array<{ ids: string[]; offline?: unknown }> = [];
const removed: Array<{ id: string; offline?: unknown }> = [];
const guarded: string[][] = [];
const guests = createGuestService({ prisma });
const assignees = createAssigneeService({
  repo: createPrismaAssigneeRepository(prisma),
  taskLookup: createPrismaTaskLookup(prisma),
  onAssigned: (_t, ids, _a, offline) => { added.push({ ids, offline }); },
  onUnassigned: (_t, id, _a, offline) => { removed.push({ id, offline }); },
  beforeUnassign: async (t, ids, opts) => { guarded.push(ids); await guests.assertTeamStays(t, ids, opts); },
});
const tags = createTagService({ repo: createPrismaTagRepository(prisma), taskLookup: createPrismaTaskLookup(prisma) });

beforeAll(async () => { await prisma.$connect(); });
beforeEach(async () => {
  await world.clean();
  added.length = 0; removed.length = 0; guarded.length = 0;
});
afterAll(async () => {
  await world.clean();
  await prisma.taskTag.deleteMany({ where: { tag: { name: { startsWith: 'ofm-' } } } });
  await prisma.tag.deleteMany({ where: { name: { startsWith: 'ofm-' } } });
  await prisma.$disconnect();
});

async function setup() {
  const owner = await world.user(true);
  const omar = await world.user();
  const sara = await world.user();
  const outsider = await world.user();
  const b = await world.project(owner.id, [omar.id, sara.id]);
  await runBackfill(prisma);
  const t = await world.task(b.p.id, b.p.code, b.todo.id, owner.id, { assignees: { create: [{ userId: sara.id }] } });
  return { owner, omar, sara, outsider, t };
}
const people = async (taskId: string) => (await prisma.taskAssignee.findMany({ where: { taskId }, select: { userId: true } })).map((a) => a.userId).sort();

describe('assignee merge (offline)', () => {
  it('I add Omar, they removed Sara: both happen, and each hook fires once for the person really changed', async () => {
    const { owner, omar, sara, t } = await setup();
    const offline = { madeAt: new Date('2026-12-01T10:00:00Z'), sentAt: new Date('2026-12-02T10:00:00Z') };
    const r = await assignees.mergeAssignees(t.id, { add: [omar.id], remove: [sara.id], base: [sara.id] }, owner.id, { offline });
    expect(r.clashes).toEqual([]);
    expect(await people(t.id)).toEqual([omar.id]);
    expect(added).toEqual([{ ids: [omar.id], offline }]);
    expect(removed).toEqual([{ id: sara.id, offline }]);
    expect(guarded).toEqual([[sara.id]]);
  });

  it('I add Omar, they removed Omar: a clash, nothing for him; I remove Sara, they re-added her: a clash', async () => {
    const { owner, omar, sara, t } = await setup();
    const r = await assignees.mergeAssignees(t.id, { add: [omar.id], remove: [sara.id], base: [omar.id] }, owner.id);
    expect(r.clashes.map((c) => [c.id, c.mine, c.theirs])).toEqual([[omar.id, 'add', 'remove'], [sara.id, 'remove', 'add']]);
    expect(await people(t.id)).toEqual([sara.id]);
    expect(added).toEqual([]);
    expect(removed).toEqual([]);
  });

  it('someone who is not on the project cannot be assigned (refused as the plain assign is), and nothing is changed', async () => {
    const { owner, outsider, sara, t } = await setup();
    await expect(assignees.mergeAssignees(t.id, { add: [outsider.id], remove: [sara.id], base: [sara.id] }, owner.id)).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(assignees.assignUsers(t.id, [outsider.id], owner.id)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await people(t.id)).toEqual([sara.id]);
    expect(added).toEqual([]);
  });

  it('a task with guests: swapping its only team member for another is allowed; taking the last one off is still refused', async () => {
    const { owner, omar, sara, t } = await setup();
    await prisma.taskExternalContact.create({ data: { taskId: t.id, position: 0, createdById: owner.id, name: 'Contoso Supplier' } });
    const r = await assignees.mergeAssignees(t.id, { add: [omar.id], remove: [sara.id], base: [sara.id] }, owner.id);
    expect(r.clashes).toEqual([]);
    expect(await people(t.id)).toEqual([omar.id]);
    await expect(assignees.mergeAssignees(t.id, { add: [], remove: [omar.id], base: [omar.id] }, owner.id)).rejects.toMatchObject({ name: 'NeedsTeamMemberError' });
    await expect(assignees.unassignUser(t.id, omar.id, owner.id)).rejects.toMatchObject({ name: 'NeedsTeamMemberError' });
    expect(await people(t.id)).toEqual([omar.id]);
  });

  it('a change that is already so (added by someone else) fires nothing', async () => {
    const { owner, sara, t } = await setup();
    const r = await assignees.mergeAssignees(t.id, { add: [sara.id], remove: [], base: [] }, owner.id);
    expect(r.applied).toEqual([]);
    expect(added).toEqual([]);
  });
});

describe('tag merge (offline)', () => {
  it('merges tag by tag on the real tables, and a clash changes only that tag', async () => {
    const { t } = await setup();
    await tags.setTaskTags(t.id, ['ofm-urgent', 'ofm-late']);
    const ok = await tags.mergeTaskTags(t.id, { add: ['ofm-design'], remove: ['OFM-Late'], base: ['ofm-urgent', 'ofm-late'] });
    expect(ok.clashes).toEqual([]);
    expect(ok.tags.map((x) => x.name).sort()).toEqual(['ofm-design', 'ofm-urgent']);
    const clash = await tags.mergeTaskTags(t.id, { add: ['ofm-late', 'ofm-new'], remove: [], base: ['ofm-urgent', 'ofm-late'] });
    expect(clash.clashes.map((c) => c.id)).toEqual(['ofm-late']);
    expect(clash.tags.map((x) => x.name).sort()).toEqual(['ofm-design', 'ofm-new', 'ofm-urgent']);
  });
});
