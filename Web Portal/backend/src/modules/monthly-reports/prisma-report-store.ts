import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { saveConflict, withoutSaveRetry } from '../../lib/save-retry';
import { withSentinelLock } from '../../lib/sentinel-lock';
import { ARCHIVE_SELECT, archivedOf } from '../companies/project-archive';
import { cutChars } from '../ai/ai-text';
import { isClientRoles, STAFF_ONLY_WHERE } from '../clients/client-kind';
import { COMPANY_MANAGER_USER_WHERE, managerCompanyIds } from '../auth/company-manager';
import { parseSections, type TemplateSection } from './template-rules';
import type {
  AssignmentData,
  AssignmentRow,
  DistributionKind,
  ManagementRow,
  OpenReport,
  ReportEventData,
  ReportEventRow,
  ReportGuard,
  ReportRow,
  ReportStatusValue,
  ReportStore,
  SendPersonRow,
  SummarySourceValue,
  TargetCompany,
  TargetKind,
  TemplateLang,
  TemplateRow,
  TemplateStatus,
} from './report-store';

/** The one lock every template version bump and assignment check takes (setup-service). */
export const MONTHLY_REPORT_SETUP_LOCK = 'monthly-reports-setup';

type Tx = Prisma.TransactionClient;

const TEMPLATE = { id: true, name: true, lang: true, sections: true, version: true, status: true, usedAt: true, createdById: true, createdAt: true, updatedAt: true, draftName: true, draftLang: true, draftSections: true, draftById: true, draftAt: true, draftRev: true, readyKey: true } as const;
const ASSIGNMENT = {
  id: true,
  templateId: true,
  openDay: true,
  dueDay: true,
  startMonth: true,
  active: true,
  reviewManagers: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  targets: { select: { kind: true, projectId: true, departmentId: true, targetKey: true }, orderBy: { targetKey: 'asc' } },
  people: { select: { userId: true, role: true }, orderBy: { userId: 'asc' } },
} as const;

/** Stored JSON read back: a template's sections as parseSections keeps them (nothing if it no longer fits). */
const sectionsOf = (raw: unknown): TemplateSection[] => {
  const parsed = parseSections(raw);
  return parsed.ok ? parsed.sections : [];
};
const langOf = (l: string): TemplateLang => (l === 'ar' ? 'ar' : 'en');
const json = (v: unknown) => v as Prisma.InputJsonValue;

type TemplateDb = { id: string; name: string; lang: string; sections: unknown; version: number; status: string; usedAt: Date | null; createdById: string | null; createdAt: Date; updatedAt: Date; draftName: string | null; draftLang: string | null; draftSections: unknown; draftById: string | null; draftAt: Date | null; draftRev: number; readyKey: string | null };
const templateOf = ({ draftName, draftLang, draftSections, draftById, draftAt, ...t }: TemplateDb): TemplateRow => ({
  ...t,
  lang: langOf(t.lang),
  sections: sectionsOf(t.sections),
  status: t.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE',
  draft: draftAt ? { name: draftName ?? t.name, lang: langOf(draftLang ?? t.lang), sections: sectionsOf(draftSections), byId: draftById, at: draftAt } : null,
});
/** The draft columns, empty. */
const NO_DRAFT = { draftName: null, draftLang: null, draftSections: Prisma.DbNull, draftById: null, draftAt: null } as const;

type AssignmentDb = Omit<AssignmentRow, 'targets' | 'submitterIds' | 'reviewerIds'> & {
  targets: Array<{ kind: string; projectId: string | null; departmentId: string | null; targetKey: string }>;
  people: Array<{ userId: string; role: string }>;
};
const assignmentOf = (a: AssignmentDb): AssignmentRow => {
  const { targets, people, ...rest } = a;
  return {
    ...rest,
    targets: targets.map((t) => ({ kind: t.kind as TargetKind, id: (t.kind === 'PROJECT' ? t.projectId : t.departmentId) ?? '', targetKey: t.targetKey })),
    submitterIds: people.filter((p) => p.role === 'SUBMITTER').map((p) => p.userId),
    reviewerIds: people.filter((p) => p.role === 'REVIEWER').map((p) => p.userId),
  };
};

const childRows = (assignmentId: string, data: AssignmentData) => ({
  targets: data.targets.map((t) => ({
    assignmentId,
    kind: t.kind,
    projectId: t.kind === 'PROJECT' ? t.id : null,
    departmentId: t.kind === 'DEPARTMENT' ? t.id : null,
    targetKey: t.targetKey,
  })),
  people: [...data.submitterIds.map((userId) => ({ assignmentId, userId, role: 'SUBMITTER' })), ...data.reviewerIds.map((userId) => ({ assignmentId, userId, role: 'REVIEWER' }))],
});

const fields = (data: AssignmentData) => ({
  templateId: data.templateId,
  openDay: data.openDay,
  dueDay: data.dueDay,
  startMonth: data.startMonth,
  active: data.active,
  reviewManagers: data.reviewManagers,
});

const eventRow = (e: ReportEventData) => ({
  reportId: e.reportId,
  actorId: e.actorId,
  type: e.type,
  fieldId: e.fieldId ?? null,
  body: e.body ?? null,
  ...(e.meta !== undefined ? { meta: json(e.meta) } : {}),
  version: e.version ?? 0,
  ...(e.at ? { createdAt: e.at } : {}),
});

const OPEN = { id: true, status: true, templateVersion: true, structure: true, answers: true, version: true } as const;
const openOf = (r: { id: string; status: string; templateVersion: number; structure: unknown; answers: unknown; version: number }): OpenReport => ({
  id: r.id,
  status: r.status as OpenReport['status'],
  templateVersion: r.templateVersion,
  structure: sectionsOf(r.structure),
  answers: r.answers && typeof r.answers === 'object' && !Array.isArray(r.answers) ? (r.answers as Record<string, unknown>) : {},
  version: r.version,
});

const REPORT = {
  id: true,
  assignmentId: true,
  targetKey: true,
  kind: true,
  projectId: true,
  departmentId: true,
  month: true,
  templateId: true,
  templateVersion: true,
  structure: true,
  lang: true,
  status: true,
  openedOn: true,
  dueOn: true,
  openedLate: true,
  answers: true,
  figures: true,
  figuresAt: true,
  figuresFinal: true,
  version: true,
  lockedById: true,
  lockedUntil: true,
  submittedAt: true,
  submittedById: true,
  approvedAt: true,
  approvedById: true,
  reopenCount: true,
  createdAt: true,
  updatedAt: true,
} as const;
type ReportDb = Prisma.MonthlyReportGetPayload<{ select: typeof REPORT }>;
const objectOf = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const reportOf = (r: ReportDb): ReportRow => ({
  ...r,
  kind: r.kind === 'DEPARTMENT' ? 'DEPARTMENT' : 'PROJECT',
  structure: sectionsOf(r.structure),
  lang: langOf(r.lang),
  status: r.status as ReportStatusValue,
  answers: objectOf(r.answers),
  figures: r.figures ?? null,
});

const EVENT = { id: true, reportId: true, actorId: true, type: true, fieldId: true, body: true, meta: true, version: true, createdAt: true } as const;
const eventOf = (e: Prisma.MonthlyReportEventGetPayload<{ select: typeof EVENT }>): ReportEventRow => ({ ...e, meta: e.meta ?? null });

const guardWhere = (id: string, g: ReportGuard): Prisma.MonthlyReportWhereInput => ({
  id,
  ...(g.version !== undefined ? { version: g.version } : {}),
  ...(g.status ? { status: { in: [...g.status] } } : {}),
  ...(g.notFinal ? { figuresFinal: false } : {}),
  ...(g.lockFree ? { OR: [{ lockedById: null }, { lockedById: g.lockFree.by }, { lockedUntil: null }, { lockedUntil: { lte: g.lockFree.now } }] } : {}),
});

/** A version without its content and summary. */
const MANAGEMENT_META = {
  id: true,
  scopeKey: true,
  companyId: true,
  month: true,
  version: true,
  summarySource: true,
  summaryLang: true,
  inputsHash: true,
  builtById: true,
  builtAuto: true,
  pdfKey: true,
  createdAt: true,
  updatedAt: true,
  needsApproval: true,
  approvedAt: true,
  approvedById: true,
  rev: true,
  note: true,
  decisions: true,
  approvalAskedAt: true,
  approvalAskedById: true,
} as const;
const MANAGEMENT = { ...MANAGEMENT_META, content: true, summary: true } as const;
const SEND = { id: true, reportId: true, sentById: true, auto: true, recipients: true, version: true, sentAt: true } as const;
type ManagementDb = Prisma.ManagementReportGetPayload<{ select: typeof MANAGEMENT }>;
const SUMMARY_SOURCES: readonly SummarySourceValue[] = ['none', 'plain', 'ai', 'edited'];
const sourceOf = (s: string): SummarySourceValue => ((SUMMARY_SOURCES as readonly string[]).includes(s) ? (s as SummarySourceValue) : 'none');
const managementOf = (m: ManagementDb): ManagementRow => ({
  ...m,
  content: m.content ?? null,
  summary: m.summary ?? null,
  summarySource: sourceOf(m.summarySource),
  summaryLang: langOf(m.summaryLang),
});
/** A unique key was taken meanwhile (another build of the same version number), or the two writes deadlocked. */
const isUniqueClash = (err: unknown) => ['P2002', 'P2034'].includes((err as { code?: string })?.code ?? '');
/** How many times a build tries the next version number when another build took it first. */
const VERSION_TRIES = 5;

/** Run `work` in the given transaction, or in a new one. */
function inTx<T>(prisma: PrismaClient, tx: Tx | undefined, work: (t: Tx) => Promise<T>): Promise<T> {
  return tx ? work(tx) : prisma.$transaction(work);
}

export function createPrismaReportStore(prisma: PrismaClient, tx?: Tx): ReportStore {
  const db = (tx ?? prisma) as PrismaClient;
  const store: ReportStore = {
    async withSetupLock(work) {
      if (tx) return work(store);
      return withSentinelLock(prisma, MONTHLY_REPORT_SETUP_LOCK, (t) => work(createPrismaReportStore(prisma, t)));
    },

    async templates() {
      return (await db.reportTemplate.findMany({ select: TEMPLATE, orderBy: [{ name: 'asc' }, { id: 'asc' }] })).map(templateOf);
    },
    async template(id) {
      const t = await db.reportTemplate.findUnique({ where: { id }, select: TEMPLATE });
      return t ? templateOf(t) : null;
    },
    async createTemplate(data, createdById, readyKey = null) {
      return inTx(prisma, tx, async (t) => {
        const made = await t.reportTemplate.create({ data: { name: data.name, lang: data.lang, sections: json(data.sections), version: 1, createdById, readyKey }, select: TEMPLATE });
        await t.reportTemplateVersion.create({ data: { templateId: made.id, version: 1, name: data.name, lang: data.lang, sections: json(data.sections), createdById } });
        return templateOf(made);
      });
    },
    async updateTemplate(id, rev, data, version, createdById) {
      return inTx(prisma, tx, async (t) => {
        const { count } = await t.reportTemplate.updateMany({ where: { id, draftRev: rev }, data: { name: data.name, lang: data.lang, sections: json(data.sections), version, ...NO_DRAFT, draftRev: rev + 1 } });
        if (!count) return null;
        await t.reportTemplateVersion.create({ data: { templateId: id, version, name: data.name, lang: data.lang, sections: json(data.sections), createdById } });
        return templateOf(await t.reportTemplate.findUniqueOrThrow({ where: { id }, select: TEMPLATE }));
      });
    },
    async saveTemplateDraft(id, rev, draft) {
      const { count } = await db.reportTemplate.updateMany({
        where: { id, draftRev: rev },
        data: { ...(draft ? { draftName: draft.name, draftLang: draft.lang, draftSections: json(draft.sections), draftById: draft.byId, draftAt: draft.at } : NO_DRAFT), draftRev: rev + 1 },
      });
      return count ? store.template(id) : null;
    },
    async setTemplateStatus(id, status: TemplateStatus) {
      return templateOf(await db.reportTemplate.update({ where: { id }, data: { status }, select: TEMPLATE }));
    },
    async removeTemplate(id) {
      await db.reportTemplate.delete({ where: { id } });
    },
    async templateVersions(id) {
      const rows = await db.reportTemplateVersion.findMany({
        where: { templateId: id },
        select: { templateId: true, version: true, name: true, lang: true, sections: true, createdById: true, createdAt: true },
        orderBy: { version: 'desc' },
      });
      return rows.map((r) => ({ ...r, lang: langOf(r.lang), sections: sectionsOf(r.sections) }));
    },
    async assignmentCounts() {
      const rows = await db.reportAssignment.groupBy({ by: ['templateId'], _count: { _all: true } });
      return new Map(rows.map((r) => [r.templateId, r._count._all]));
    },

    async assignments() {
      return (await db.reportAssignment.findMany({ select: ASSIGNMENT, orderBy: [{ startMonth: 'asc' }, { id: 'asc' }] })).map((a) => assignmentOf(a as AssignmentDb));
    },
    async assignment(id) {
      const a = await db.reportAssignment.findUnique({ where: { id }, select: ASSIGNMENT });
      return a ? assignmentOf(a as AssignmentDb) : null;
    },
    async createAssignment(data, createdById) {
      return inTx(prisma, tx, async (t) => {
        const made = await t.reportAssignment.create({ data: { ...fields(data), createdById }, select: { id: true } });
        const rows = childRows(made.id, data);
        await t.reportAssignmentTarget.createMany({ data: rows.targets });
        await t.reportAssignmentPerson.createMany({ data: rows.people });
        return assignmentOf((await t.reportAssignment.findUniqueOrThrow({ where: { id: made.id }, select: ASSIGNMENT })) as AssignmentDb);
      });
    },
    async updateAssignment(id, data) {
      return inTx(prisma, tx, async (t) => {
        await t.reportAssignment.update({ where: { id }, data: fields(data) });
        await t.reportAssignmentTarget.deleteMany({ where: { assignmentId: id } });
        await t.reportAssignmentPerson.deleteMany({ where: { assignmentId: id } });
        const rows = childRows(id, data);
        await t.reportAssignmentTarget.createMany({ data: rows.targets });
        await t.reportAssignmentPerson.createMany({ data: rows.people });
        return assignmentOf((await t.reportAssignment.findUniqueOrThrow({ where: { id }, select: ASSIGNMENT })) as AssignmentDb);
      });
    },

    async settings(scopeKey) {
      return db.reportScopeSettings.findUnique({ where: { scopeKey }, select: { scopeKey: true, consolidationDay: true, autoBuild: true, autoSend: true, autoById: true, autoAi: true, autoAiById: true, attachPdf: true } });
    },
    async distribution(scopeKey) {
      const rows = await db.reportDistribution.findMany({ where: { scopeKey }, select: { kind: true, userId: true } });
      return rows.map((r) => ({ kind: r.kind as DistributionKind, userId: r.userId }));
    },
    async cc(scopeKey) {
      return db.reportCc.findMany({ where: { scopeKey }, select: { userId: true, email: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    },
    async saveSettings(row, rows, cc) {
      await inTx(prisma, tx, async (t) => {
        const { scopeKey, ...rest } = row;
        await t.reportScopeSettings.upsert({ where: { scopeKey }, create: row, update: rest });
        // ADMINS / MANAGERS rows have a NULL person, which the unique key doesn't dedupe: always replace them all.
        await t.reportDistribution.deleteMany({ where: { scopeKey } });
        if (rows.length) await t.reportDistribution.createMany({ data: rows.map((r) => ({ scopeKey, kind: r.kind, userId: r.userId })) });
        if (!cc) return;
        // Who added someone, and when, is kept for those who stay.
        const same = (a: { userId: string | null; email: string | null }, b: { userId: string | null; email: string | null }) => (a.userId ? a.userId === b.userId : !b.userId && a.email === b.email);
        const now = await t.reportCc.findMany({ where: { scopeKey }, select: { id: true, userId: true, email: true, name: true } });
        const gone = now.filter((x) => !cc.rows.some((y) => same(x, y)));
        if (gone.length) await t.reportCc.deleteMany({ where: { id: { in: gone.map((x) => x.id) } } });
        const added = cc.rows.filter((y) => !now.some((x) => same(x, y)));
        if (added.length) await t.reportCc.createMany({ data: added.map((y) => ({ scopeKey, userId: y.userId, email: y.email, name: y.name, addedById: cc.by })) });
        for (const x of now) {
          const y = cc.rows.find((z) => same(x, z));
          if (y && y.name !== x.name) await t.reportCc.updateMany({ where: { id: x.id }, data: { name: y.name } });
        }
      });
    },

    async projects(ids) {
      if (ids?.length === 0) return [];
      const rows = await db.project.findMany({
        where: ids ? { id: { in: ids } } : { deletedAt: null },
        select: {
          id: true,
          code: true,
          name: true,
          deletedAt: true,
          ownerId: true,
          managerId: true,
          ...ARCHIVE_SELECT,
          companies: { select: { companyId: true, company: { select: { status: true } } } },
          members: { where: { role: 'MANAGER' }, select: { userId: true } },
        },
      });
      return rows.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        live: p.deletedAt === null && !archivedOf(p),
        companyIds: p.companies.map((c) => c.companyId),
        managerIds: [...new Set([p.ownerId, p.managerId, ...p.members.map((m) => m.userId)].filter((x): x is string => !!x))],
      }));
    },
    async departments(ids) {
      if (ids?.length === 0) return [];
      const rows = await db.department.findMany({
        where: ids ? { id: { in: ids } } : {},
        select: { id: true, name: true, active: true, companyId: true, heads: { select: { userId: true } } },
      });
      return rows.map((d) => ({ id: d.id, name: d.name, active: d.active, companyId: d.companyId, headIds: d.heads.map((h) => h.userId) }));
    },
    async people(ids) {
      if (ids?.length === 0) return [];
      const rows = await db.user.findMany({
        where: ids ? { id: { in: ids } } : { deletedAt: null, status: 'ACTIVE' },
        select: { id: true, firstName: true, lastName: true, username: true, status: true, deletedAt: true, roles: { select: { role: { select: { name: true } } } } },
      });
      return rows.map((u) => ({
        id: u.id,
        name: `${u.firstName} ${u.lastName}`.trim() || u.username,
        active: u.status === 'ACTIVE' && u.deletedAt === null,
        client: isClientRoles(u.roles.map((r) => r.role.name)),
      }));
    },
    async companies() {
      const rows = await db.company.findMany({ select: { id: true, name: true, status: true } });
      return rows.map((c) => ({ id: c.id, name: c.name, active: c.status === 'ACTIVE' }));
    },

    async openReportsOfTemplate(templateId) {
      const rows = await db.monthlyReport.findMany({
        where: { templateId, status: { in: ['PENDING', 'DRAFT'] } },
        select: OPEN,
      });
      return rows.map(openOf);
    },
    async openReport(reportId) {
      const r = await db.monthlyReport.findFirst({ where: { id: reportId, status: { in: ['PENDING', 'DRAFT'] } }, select: OPEN });
      return r ? openOf(r) : null;
    },
    async applyTemplate(reportId, version, data, event) {
      return inTx(prisma, tx, async (t) => {
        // Only while it is still being written: a report submitted meanwhile keeps the copy it was submitted with.
        const done = await t.monthlyReport.updateMany({
          where: { id: reportId, status: { in: ['PENDING', 'DRAFT'] }, version },
          data: { structure: json(data.structure), answers: json(data.answers), templateVersion: data.templateVersion, lang: data.lang, version: version + 1 },
        });
        if (done.count !== 1) return false;
        await t.monthlyReportEvent.create({ data: eventRow(event) });
        return true;
      });
    },
    async addEvent(event) {
      await db.monthlyReportEvent.create({ data: eventRow(event) });
    },

    async report(id) {
      const r = await db.monthlyReport.findUnique({ where: { id }, select: REPORT });
      return r ? reportOf(r) : null;
    },
    async reports(q) {
      for (const list of [q.ids, q.assignmentIds, q.targetKeys, q.months]) if (list && list.length === 0) return [];
      const rows = await db.monthlyReport.findMany({
        where: {
          ...(q.ids ? { id: { in: q.ids } } : {}),
          ...(q.assignmentIds ? { assignmentId: { in: q.assignmentIds } } : {}),
          ...(q.targetKeys ? { targetKey: { in: q.targetKeys } } : {}),
          ...(q.month ? { month: q.month } : {}),
          ...(q.status ? { status: q.status } : {}),
          ...(q.statuses ? { status: { in: [...q.statuses] } } : {}),
          ...(q.months ? { month: { in: [...q.months] } } : {}),
        },
        select: REPORT,
        orderBy: [{ month: 'desc' }, { targetKey: 'asc' }],
      });
      return rows.map(reportOf);
    },
    async createReport(data, event) {
      const id = randomUUID();
      return inTx(prisma, tx, async (t) => {
        const made = await t.monthlyReport.createMany({
          data: [{ id, ...data, structure: json(data.structure), answers: {} }],
          skipDuplicates: true,
        });
        if (made.count !== 1) return null;
        await t.monthlyReportEvent.create({ data: eventRow({ ...event, reportId: id }) });
        await t.reportTemplate.updateMany({ where: { id: data.templateId, usedAt: null }, data: { usedAt: new Date() } });
        return reportOf(await t.monthlyReport.findUniqueOrThrow({ where: { id }, select: REPORT }));
      });
    },
    async updateReport(id, guard, change, events = []) {
      return inTx(prisma, tx, async (t) => {
        const { bumpVersion, answers, figures, ...rest } = change;
        const done = await t.monthlyReport.updateMany({
          where: guardWhere(id, guard),
          data: {
            ...rest,
            ...(answers !== undefined ? { answers: json(answers) } : {}),
            ...(figures !== undefined ? { figures: figures === null ? Prisma.DbNull : json(figures) } : {}),
            ...(bumpVersion ? { version: { increment: 1 } } : {}),
          },
        });
        if (done.count !== 1) return null;
        for (const e of events) await t.monthlyReportEvent.create({ data: eventRow(e) });
        const r = await t.monthlyReport.findUniqueOrThrow({ where: { id }, select: REPORT });
        return reportOf(r);
      });
    },
    async events(reportId) {
      return (await db.monthlyReportEvent.findMany({ where: { reportId }, select: EVENT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map(eventOf);
    },
    async lastEventOf(reportId, actorId, type) {
      const e = await db.monthlyReportEvent.findFirst({ where: { reportId, actorId, type }, select: EVENT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      return e ? eventOf(e) : null;
    },
    async updateEvent(id, change) {
      await db.monthlyReportEvent.update({ where: { id }, data: { ...(change.version !== undefined ? { version: change.version } : {}), ...(change.meta !== undefined ? { meta: json(change.meta) } : {}) } });
    },
    async countEvents(reportId, type) {
      return db.monthlyReportEvent.count({ where: { reportId, type } });
    },
    async files(reportId) {
      return db.monthlyReportFile.findMany({ where: { reportId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    },
    async addFile(row) {
      return db.monthlyReportFile.create({ data: row });
    },
    async removeFile(id) {
      await db.monthlyReportFile.deleteMany({ where: { id } });
    },
    async targetCompanies(keys) {
      const out = new Map<string, TargetCompany>();
      const ids = (prefix: string) => keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
      const projectIds = ids('project:');
      const departmentIds = ids('department:');
      const [projects, departments] = await Promise.all([
        projectIds.length
          ? db.project.findMany({
              where: { id: { in: projectIds } },
              select: { id: true, name: true, mainCompanyId: true, companies: { select: { companyId: true }, orderBy: [{ addedAt: 'asc' }, { companyId: 'asc' }] } },
            })
          : Promise.resolve([]),
        departmentIds.length ? db.department.findMany({ where: { id: { in: departmentIds } }, select: { id: true, name: true, companyId: true } }) : Promise.resolve([]),
      ]);
      for (const p of projects) {
        const main = p.mainCompanyId ?? p.companies[0]?.companyId ?? null;
        out.set(`project:${p.id}`, { targetKey: `project:${p.id}`, name: p.name, companyId: main, companyIds: [...new Set([...(main ? [main] : []), ...p.companies.map((c) => c.companyId)])], shared: false });
      }
      for (const d of departments) out.set(`department:${d.id}`, { targetKey: `department:${d.id}`, name: d.name, companyId: d.companyId, companyIds: d.companyId ? [d.companyId] : [], shared: d.companyId === null });
      return out;
    },
    async viewerFacts(userId) {
      const u = await db.user.findUnique({ where: { id: userId }, select: { trainingManager: true, roles: { select: { role: { select: { name: true } } } } } });
      if (!u) return { managerCompanyIds: [], trainingManager: false };
      const roles = u.roles.map((r) => r.role.name);
      const client = isClientRoles(roles);
      return { managerCompanyIds: client ? [] : await managerCompanyIds(db, { id: userId, roles }), trainingManager: !client && u.trainingManager };
    },
    async companyMemberIds(companyId, userIds) {
      if (!userIds.length) return [];
      const rows = await db.companyMember.findMany({ where: { companyId, userId: { in: userIds } }, select: { userId: true } });
      return rows.map((r) => r.userId);
    },
    async companyManagers(companyId) {
      const rows = await db.companyMember.findMany({
        where: { companyId, company: { status: 'ACTIVE' }, user: { deletedAt: null, status: 'ACTIVE', AND: [COMPANY_MANAGER_USER_WHERE, STAFF_ONLY_WHERE] } },
        select: { userId: true },
      });
      return rows.map((r) => r.userId);
    },
    async activeAdminIds() {
      const rows = await db.user.findMany({ where: { deletedAt: null, status: 'ACTIVE', roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } });
      return rows.map((r) => r.id);
    },
    async managementReports(q) {
      for (const list of [q.ids, q.scopeKeys]) if (list && list.length === 0) return [];
      const rows = await db.managementReport.findMany({
        where: { ...(q.ids ? { id: { in: q.ids } } : {}), ...(q.scopeKeys ? { scopeKey: { in: q.scopeKeys } } : {}), ...(q.month ? { month: q.month } : {}) },
        select: MANAGEMENT,
        orderBy: [{ month: 'desc' }, { scopeKey: 'asc' }, { version: 'desc' }],
      });
      return rows.map(managementOf);
    },
    async managementMetas(ids) {
      if (!ids.length) return [];
      const [rows, read] = await Promise.all([
        db.managementReport.findMany({ where: { id: { in: [...ids] } }, select: MANAGEMENT_META, orderBy: [{ month: 'desc' }, { scopeKey: 'asc' }, { version: 'desc' }] }),
        // Only the cover leaves the database, however long the reports are. As text: MySQL and MariaDB give JSON back differently.
        db.$queryRaw<Array<{ id: string; cover: string | null; aiOrigin: string | null }>>(
          Prisma.sql`SELECT id, CAST(JSON_EXTRACT(content, '$.cover') AS CHAR) AS cover, CAST(JSON_EXTRACT(summary, '$.aiOrigin') AS CHAR) AS aiOrigin FROM management_reports WHERE id IN (${Prisma.join([...ids])})`,
        ),
      ]);
      const of = new Map(read.map((x) => [x.id, x]));
      return rows.map((m) => {
        const x = of.get(m.id);
        return {
          ...m,
          summarySource: sourceOf(m.summarySource),
          summaryLang: langOf(m.summaryLang),
          cover: x?.cover ? (JSON.parse(x.cover) as unknown) : null,
          aiOrigin: x?.aiOrigin === 'true',
        };
      });
    },
    async managementHeads(months, scopeKeys) {
      if ((months && !months.length) || (scopeKeys && !scopeKeys.length)) return [];
      return db.managementReport.findMany({ where: { ...(months ? { month: { in: [...months] } } : {}), ...(scopeKeys ? { scopeKey: { in: [...scopeKeys] } } : {}) }, select: { id: true, scopeKey: true, month: true, version: true, inputsHash: true, createdAt: true, needsApproval: true, approvedAt: true } });
    },
    async managementReport(id) {
      const m = await db.managementReport.findUnique({ where: { id }, select: MANAGEMENT });
      return m ? managementOf(m) : null;
    },
    async createManagement(data, opts = {}) {
      for (let attempt = 1; ; attempt++) {
        try {
          // Its tries are its own: the server's retry layer stays out (lib/save-retry; never 5 × 3).
          return await withoutSaveRetry(() => inTx(prisma, tx, async (t) => {
            const top = await t.managementReport.findFirst({ where: { scopeKey: data.scopeKey, month: data.month }, select: { version: true, inputsHash: true }, orderBy: { version: 'desc' } });
            if (opts.onlyIfChanged && top && top.inputsHash === data.inputsHash) return null;
            const made = await t.managementReport.create({
              data: { ...data, version: (top?.version ?? 0) + 1, content: json(data.content), summary: data.summary === null ? Prisma.DbNull : json(data.summary) },
              select: MANAGEMENT,
            });
            return managementOf(made);
          }));
        } catch (err) {
          // Two builds read the same newest version: the one that lost takes the next number (or finds it was the same).
          // Having opted out of the save-retry layer, it also tries again on 1020 "Record has changed since last read".
          if (!(isUniqueClash(err) || saveConflict(err)) || attempt >= VERSION_TRIES || tx) throw err;
        }
      }
    },
    async updateManagementSummary(id, guard, change) {
      const done = await db.managementReport.updateMany({
        // An approved version is locked here: whatever is written, by whoever, it doesn't change.
        where: { id, approvedAt: null, ...(guard.rev !== undefined ? { rev: guard.rev } : {}), ...(guard.sources ? { summarySource: { in: [...guard.sources] } } : {}), ...(guard.lang ? { summaryLang: guard.lang } : {}) },
        data: {
          ...(change.summary !== undefined ? { summary: change.summary === null ? Prisma.DbNull : json(change.summary) } : {}),
          ...(change.summarySource ? { summarySource: change.summarySource } : {}),
          ...(change.summaryLang ? { summaryLang: change.summaryLang } : {}),
          ...(change.note !== undefined ? { note: change.note } : {}),
          ...(change.decisions !== undefined ? { decisions: change.decisions } : {}),
          rev: { increment: 1 },
        },
      });
      if (done.count !== 1) return null;
      const m = await db.managementReport.findUnique({ where: { id }, select: MANAGEMENT });
      return m ? managementOf(m) : null;
    },
    async approveManagement(id, rev, by, at) {
      const done = await db.managementReport.updateMany({ where: { id, approvedAt: null, rev }, data: { approvedAt: at, approvedById: by } });
      if (done.count !== 1) return null;
      const m = await db.managementReport.findUnique({ where: { id }, select: MANAGEMENT });
      return m ? managementOf(m) : null;
    },
    async askManagementApproval(id, by, at) {
      return (await db.managementReport.updateMany({ where: { id, approvedAt: null, approvalAskedAt: null }, data: { approvalAskedAt: at, approvalAskedById: by } })).count === 1;
    },
    async summaryCache(hash) {
      const row = await db.monthlySummaryCache.findUnique({ where: { hash }, select: { summary: true } });
      return row ? (row.summary ?? null) : null;
    },
    async saveSummaryCache(hash, lang, summary) {
      await db.monthlySummaryCache.createMany({ data: [{ hash, lang, summary: json(summary) }], skipDuplicates: true });
    },
    async accountsByEmail(emails) {
      if (!emails.length) return [];
      const rows = await db.user.findMany({ where: { email: { in: [...emails] } }, select: { id: true, email: true, status: true, deletedAt: true, roles: { select: { role: { select: { name: true } } } } } });
      return rows.map((u) => ({ id: u.id, email: (u.email ?? '').trim().toLowerCase(), active: u.status === 'ACTIVE' && u.deletedAt === null, client: isClientRoles(u.roles.map((r) => r.role.name)) }));
    },
    async mailContacts(ids) {
      if (!ids.length) return [];
      const rows = await db.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, firstName: true, lastName: true, username: true, email: true, status: true, deletedAt: true, roles: { select: { role: { select: { name: true } } } } },
      });
      return rows.map((u) => ({
        id: u.id,
        name: `${u.firstName} ${u.lastName}`.trim() || u.username,
        email: u.email?.trim() || null,
        active: u.status === 'ACTIVE' && u.deletedAt === null,
        client: isClientRoles(u.roles.map((r) => r.role.name)),
      }));
    },
    async openSend(row, people) {
      return inTx(prisma, tx, async (t) => {
        const made = await t.managementReportSend.create({ data: row, select: SEND });
        const rows = people.map((p) => ({ id: randomUUID(), sendId: made.id, userId: p.userId, name: cutChars(p.name, 200), email: p.email, role: p.role, via: p.via, result: p.result, reason: p.reason }));
        if (rows.length) await t.managementReportRecipient.createMany({ data: rows });
        return { row: made, peopleIds: rows.map((x) => x.id) };
      });
    },
    async setSendPerson(id, outcome) {
      await db.managementReportRecipient.updateMany({ where: { id }, data: { ...outcome, at: new Date() } });
    },
    async sendPeople(sendIds) {
      if (!sendIds.length) return [];
      const rows = await db.managementReportRecipient.findMany({
        where: { sendId: { in: [...sendIds] } },
        select: { id: true, sendId: true, userId: true, name: true, email: true, role: true, via: true, result: true, reason: true, at: true },
        orderBy: [{ role: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      });
      return rows as SendPersonRow[];
    },
    async sendsOf(reportIds) {
      if (!reportIds.length) return [];
      return db.managementReportSend.findMany({ where: { reportId: { in: [...reportIds] } }, select: SEND, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }] });
    },
    async sends(reportId) {
      return db.managementReportSend.findMany({
        where: { reportId },
        select: SEND,
        orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      });
    },
    async claimedKeys(prefix) {
      return (await db.reminderLog.findMany({ where: { dedupeKey: { startsWith: prefix } }, select: { dedupeKey: true } })).map((r) => r.dedupeKey);
    },
    async setManagementPdfKey(id, pdfKey) {
      // updateMany: a version deleted meanwhile is not an error (its PDF is simply not remembered).
      await db.managementReport.updateMany({ where: { id }, data: { pdfKey } });
    },
    async allDistribution() {
      const rows = await db.reportDistribution.findMany({ select: { scopeKey: true, kind: true, userId: true } });
      const cc = await db.reportCc.findMany({ select: { scopeKey: true, userId: true, email: true } });
      const address = (c: { email: string | null }) => c.email?.trim().toLowerCase() ?? '';
      const accounts = await store.accountsByEmail([...new Set(cc.filter((c) => !c.userId && c.email).map(address))]);
      const staff = new Map(accounts.filter((a) => a.active && !a.client).map((a) => [a.email, a.id]));
      const ccStaff = cc.map((c) => ({ scopeKey: c.scopeKey, kind: 'USER' as const, userId: c.userId ?? staff.get(address(c)) ?? null })).filter((c) => c.userId);
      return [...rows.map((r) => ({ scopeKey: r.scopeKey, kind: r.kind as DistributionKind, userId: r.userId })), ...ccStaff];
    },
  };
  return store;
}
