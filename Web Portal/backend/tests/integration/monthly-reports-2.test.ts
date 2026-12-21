import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { testPrisma } from './test-prisma';
import { batch4aWorld } from './batch4a-helpers';
import { createPrismaReportStore } from '../../src/modules/monthly-reports/prisma-report-store';
import { createManagementService } from '../../src/modules/monthly-reports/management-service';
import { createSetupService, type SetupViewer } from '../../src/modules/monthly-reports/setup-service';
import { createPersonalDataRemover } from '../../src/modules/data-policy/personal-data-removal';
import { createMemoryReportFileStore } from '../../src/modules/monthly-reports/report-files';
import { readPdfText } from '../../src/lib/pdf-read-text';
import { createPrismaDataExporter } from '../../src/modules/users/data-export';
import type { NewManagement, ReportStore } from '../../src/modules/monthly-reports/report-store';

// Requires a running MySQL / MariaDB (TEST_DATABASE_URL) with migrations applied.
// Monthly report improvements (21 Dec 2026) on the database: ready-made templates and drafts with two administrators at
// once; approving at the same moment as an edit, an AI answer or another approval; the CC list and each sending's people;
// and a leaving person's data in the new tables.
const prisma = testPrisma();
const w = batch4aWorld(prisma, 'MR2');
const store = createPrismaReportStore(prisma);
const u = Date.now().toString(36);
const scope = () => `company:${companyId}`;
let admin: SetupViewer;
let admin2: SetupViewer;
let reader = { id: '', email: '' };
let companyId = '';
const templateIds: string[] = [];
const reminderKeys: string[] = [];
const service = createSetupService({ store, zone: 'Asia/Muscat', now: () => new Date('2027-04-03T08:00:00Z') });

const row = (over: Partial<NewManagement> = {}): NewManagement => ({
  scopeKey: scope(),
  companyId,
  month: '2027-03',
  content: { cover: { scopeKey: scope(), scopeName: 'Contoso', month: '2027-03', reports: 1, approved: 1, missing: 0, builtOn: '2027-04-03' }, kpis: [], projects: [], departments: [], monthOnMonth: [], missing: [] },
  summary: null,
  summarySource: 'plain',
  summaryLang: 'en',
  inputsHash: 'a'.repeat(64),
  builtById: null,
  builtAuto: false,
  needsApproval: true,
  note: null,
  decisions: null,
  ...over,
});

beforeAll(async () => {
  await w.clean();
  admin = { id: (await w.user(true)).id, roles: ['ADMIN'] };
  admin2 = { id: (await w.user(true)).id, roles: ['ADMIN'] };
  const r = await w.user();
  reader = { id: r.id, email: (await prisma.user.findUniqueOrThrow({ where: { id: r.id } })).email };
  companyId = (await prisma.company.create({ data: { name: `Contoso MR2 ${u}`, code: `M2${u.slice(-6)}` } })).id;
  await prisma.companyMember.create({ data: { companyId, userId: reader.id } });
});

afterAll(async () => {
  await prisma.managementReport.deleteMany({ where: { scopeKey: scope() } });
  await prisma.reminderLog.deleteMany({ where: { dedupeKey: { in: reminderKeys } } });
  await prisma.reportCc.deleteMany({ where: { scopeKey: scope() } });
  await prisma.reportDistribution.deleteMany({ where: { scopeKey: scope() } });
  await prisma.reportScopeSettings.deleteMany({ where: { scopeKey: scope() } });
  await prisma.reportTemplate.deleteMany({ where: { id: { in: templateIds } } });
  await prisma.companyMember.deleteMany({ where: { companyId } });
  await prisma.company.deleteMany({ where: { id: companyId } });
  await w.clean();
  await prisma.$disconnect();
});

describe('templates on the database', () => {
  it('imports all seven in both languages, published at once; a second import makes copies and changes nothing', async () => {
    const before = await prisma.reportTemplate.findMany({ orderBy: { id: 'asc' } });
    const keys = (await service.readyTemplates(admin, 'en')).map((r) => r.key);
    expect(keys).toHaveLength(7);
    const made = [...(await service.importReady(admin, { keys, lang: 'en' })).made, ...(await service.importReady(admin, { keys, lang: 'ar' })).made];
    templateIds.push(...made.map((t) => t.id));
    expect(made).toHaveLength(14);
    for (const t of made) {
      expect(t).toMatchObject({ status: 'ACTIVE', version: 1 });
      expect(await prisma.reportTemplateVersion.count({ where: { templateId: t.id, version: 1 } })).toBe(1);
    }
    const again = (await service.importReady(admin, { keys: [keys[0]!], lang: 'en' })).made;
    templateIds.push(...again.map((t) => t.id));
    expect(again[0]!.name).not.toBe(made[0]!.name);
    for (const t of before) expect(await prisma.reportTemplate.findUnique({ where: { id: t.id } })).toEqual(t);
    expect((await service.getTemplate(admin, made[0]!.id)).version).toBe(1);
  });

  it('two administrators save one draft at once: one is kept, the other is told; publishing makes one new version', async () => {
    const id = templateIds[0]!;
    const t = await service.getTemplate(admin, id);
    const named = (n: string) => ({ rev: t.draftRev, sections: t.sections.map((s, i) => (i === 0 ? { ...s, title: n } : s)) });
    const both = await Promise.allSettled([service.saveDraft(admin, id, named('First words')), service.saveDraft(admin2, id, named('Second words'))]);
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((both.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    const draft = await service.getTemplate(admin, id);
    expect(draft.version).toBe(1);
    const published = await Promise.allSettled([service.publishTemplate(admin, id, { rev: draft.draftRev }), service.publishTemplate(admin2, id, { rev: draft.draftRev })]);
    expect(published.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((await service.templateVersions(admin, id)).map((v) => v.version)).toEqual([2, 1]);
  });
});

describe('approving on the database', () => {
  it('approve at the same moment as an edit, an AI answer and another approval: the approved words are the ones that were read', async () => {
    for (let i = 0; i < 6; i++) {
      const m = (await store.createManagement(row({ month: `2026-0${i + 1}` })))!;
      const results = await Promise.all([
        store.approveManagement(m.id, m.rev, admin.id, new Date()),
        store.approveManagement(m.id, m.rev, admin2.id, new Date()),
        store.updateManagementSummary(m.id, { rev: m.rev }, { note: 'Changed' }),
        store.updateManagementSummary(m.id, { sources: ['plain'], lang: 'en' }, { summary: { highlights: [] }, summarySource: 'ai', summaryLang: 'en' }),
      ]);
      const now = (await store.managementReport(m.id))!;
      const approvals = results.slice(0, 2).filter(Boolean).length;
      expect(approvals).toBeLessThanOrEqual(1);
      if (now.approvedAt) {
        expect(approvals).toBe(1);
        // Approved: exactly the copy that was read, and nothing after it.
        expect([now.note, now.summary, now.summarySource]).toEqual([null, null, 'plain']);
        expect(results.slice(2)).toEqual([null, null]);
        expect(await store.updateManagementSummary(m.id, {}, { note: 'Later' })).toBeNull();
        expect(await store.managementReport(m.id)).toEqual(now);
      } else expect(now.rev).toBeGreaterThan(m.rev);
    }
  });
});

describe('CC and the record of each sending', () => {
  it('sends to the list and the CC, keeps each person, and the removal of a person takes their name and address out', async () => {
    const list = { admins: false, managers: false, userIds: [reader.id] };
    const body = { consolidationDay: 1, autoBuild: false, autoSend: true, distribution: list, attachPdf: false, cc: { userIds: [admin2.id], emails: [{ email: `board-${u}@northwind.test`, name: 'Board' }] } };
    const preview = await service.previewSettings(admin, scope(), body);
    const saved = await service.saveSettings(admin, scope(), { ...body, previewKey: preview.key });
    expect(saved).toMatchObject({ autoSend: true, attachPdf: false, cc: { userIds: [admin2.id], emails: [{ email: `board-${u}@northwind.test`, name: 'Board' }] } });
    // Saved twice at once: one list, never doubled.
    await Promise.all([service.saveSettings(admin, scope(), body), service.saveSettings(admin2, scope(), body)]);
    expect(await prisma.reportCc.count({ where: { scopeKey: scope() } })).toBe(2);

    const mails: Array<{ to: string; files: number }> = [];
    const asked: string[] = [];
    const server = (s: ReportStore = store) =>
      createManagementService({
        store: s,
        zone: 'Asia/Muscat',
        now: () => new Date('2027-04-03T08:00:00Z'),
        appUrl: 'https://tasks.contoso.test',
        mail: async (to, _c, _t, o) => void mails.push({ to, files: o?.attachments?.length ?? 0 }),
        notify: async (n) => void (n.type === 'MANAGEMENT_REPORT_APPROVAL' ? asked.push(n.userId) : undefined),
        claimKey: async (key) => {
          reminderKeys.push(key);
          return (await prisma.reminderLog.createMany({ data: [{ dedupeKey: key }], skipDuplicates: true })).count === 1;
        },
      });
    const m = (await store.createManagement(row()))!;
    // Two servers' daily runs: administrators are asked once; nothing goes before the approval.
    await Promise.all([server().autoRun('2027-04-03'), server().autoRun('2027-04-03')]);
    expect(mails).toEqual([]);
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked).toEqual(expect.arrayContaining([admin.id, admin2.id]));
    await server().approve(admin, m.id, m.rev);
    await Promise.all([server().autoRun('2027-04-03'), server().autoRun('2027-04-03'), server().autoRun('2027-04-04')]);
    expect(mails.map((x) => [x.to === reader.email ? 'reader' : x.to.startsWith('board') ? 'board' : 'cc', x.files]).sort()).toEqual([['board', 1], ['cc', 0], ['reader', 0]]);
    const g = await server().get(admin, m.id);
    expect(g).toMatchObject({ state: 'SENT', distribution: { times: 1, recipients: 3, failed: 0 } });
    expect(g.sends[0]!.people!.map((p) => [p.role, p.via, p.result]).sort()).toEqual([['CC', 'LINK', 'SENT'], ['CC', 'PDF', 'SENT'], ['TO', 'LINK', 'SENT']]);

    // "Download my data": their own sending only.
    const mine = await createPrismaDataExporter(prisma)(reader.id);
    expect(mine!.managementReports).toEqual([expect.objectContaining({ month: '2027-03', iPrepared: false, iApproved: false, sentToMe: [expect.objectContaining({ role: 'TO', email: reader.email, via: 'LINK', result: 'SENT' })] })]);
    expect(JSON.stringify(mine!.managementReports)).not.toContain('northwind');
    expect((await createPrismaDataExporter(prisma)(admin.id))!.managementReports).toContainEqual(expect.objectContaining({ month: '2027-03', iApproved: true }));

    // The reader leaves, and the outside list held their address too.
    await prisma.reportCc.create({ data: { scopeKey: 'all', email: reader.email, name: 'Typed in' } });
    await prisma.user.update({ where: { id: reader.id }, data: { status: 'INACTIVE' } });
    await createPersonalDataRemover({ prisma }).remove(reader.id, reader.email);
    expect(await prisma.reportCc.count({ where: { OR: [{ userId: reader.id }, { email: reader.email }] } })).toBe(0);
    expect(await prisma.managementReportRecipient.count({ where: { OR: [{ userId: reader.id }, { email: reader.email }] } })).toBe(0);
    const after = await server().get(admin, m.id);
    expect(after.sends[0]!.recipients).toBe(3);
    expect(after.sends[0]!.people).toHaveLength(3);
    expect(JSON.stringify(after)).not.toContain(reader.email);
    // An administrator who approved it leaves: the report stays approved.
    await prisma.user.update({ where: { id: admin.id }, data: { status: 'INACTIVE' } });
    const email = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).email;
    // Its PDF carries their name, as does one they prepared: neither stays, in the row or in the folder.
    const files = createMemoryReportFileStore();
    const withFiles = createManagementService({ store, zone: 'Asia/Muscat', files });
    const prepared = (await store.createManagement(row({ month: '2026-11', builtById: admin.id })))!;
    const other = (await store.createManagement(row({ month: '2026-10', builtById: admin2.id })))!;
    const name = `${(await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).firstName}`;
    for (const x of [m, prepared]) expect(readPdfText((await withFiles.pdf(admin2, x.id)).pdf).text).toContain(name);
    await withFiles.pdf(admin2, other.id);
    expect(files.files.size).toBe(3);
    await createPersonalDataRemover({ prisma, removeReportPdf: (key) => files.remove(key) }).remove(admin.id, email);
    const keyOf = async (id: string) => (await store.managementReport(id))!.pdfKey;
    expect([await keyOf(m.id), await keyOf(prepared.id)]).toEqual([null, null]);
    expect([...files.files.keys()]).toEqual([await keyOf(other.id)]);
    expect(await server().get(admin2, m.id)).toMatchObject({ state: 'SENT', approvedBy: 'Removed person' });
    expect(readPdfText((await withFiles.pdf(admin2, m.id)).pdf).text).toContain('Management report');
  });
});
