import type { Prisma, PrismaClient } from '@prisma/client';
import { withSentinelLock } from '../../lib/sentinel-lock';
import { ARCHIVE_SELECT, archivedOf } from '../companies/project-archive';
import { isClientRoles } from '../clients/client-kind';
import { parseSections, type TemplateSection } from './template-rules';
import type {
  AssignmentData,
  AssignmentRow,
  DistributionKind,
  OpenReport,
  ReportEventData,
  ReportStore,
  TargetKind,
  TemplateLang,
  TemplateRow,
  TemplateStatus,
} from './report-store';

/** The one lock every template version bump and assignment check takes (setup-service). */
export const MONTHLY_REPORT_SETUP_LOCK = 'monthly-reports-setup';

type Tx = Prisma.TransactionClient;

const TEMPLATE = { id: true, name: true, lang: true, sections: true, version: true, status: true, usedAt: true, createdById: true, createdAt: true, updatedAt: true } as const;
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

type TemplateDb = { id: string; name: string; lang: string; sections: unknown; version: number; status: string; usedAt: Date | null; createdById: string | null; createdAt: Date; updatedAt: Date };
const templateOf = (t: TemplateDb): TemplateRow => ({ ...t, lang: langOf(t.lang), sections: sectionsOf(t.sections), status: t.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE' });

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
    async createTemplate(data, createdById) {
      return inTx(prisma, tx, async (t) => {
        const made = await t.reportTemplate.create({ data: { name: data.name, lang: data.lang, sections: json(data.sections), version: 1, createdById }, select: TEMPLATE });
        await t.reportTemplateVersion.create({ data: { templateId: made.id, version: 1, name: data.name, lang: data.lang, sections: json(data.sections), createdById } });
        return templateOf(made);
      });
    },
    async updateTemplate(id, data, version, createdById) {
      return inTx(prisma, tx, async (t) => {
        const saved = await t.reportTemplate.update({ where: { id }, data: { name: data.name, lang: data.lang, sections: json(data.sections), version }, select: TEMPLATE });
        await t.reportTemplateVersion.create({ data: { templateId: id, version, name: data.name, lang: data.lang, sections: json(data.sections), createdById } });
        return templateOf(saved);
      });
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
      return db.reportScopeSettings.findUnique({ where: { scopeKey }, select: { scopeKey: true, consolidationDay: true, autoBuild: true, autoSend: true, autoById: true } });
    },
    async distribution(scopeKey) {
      const rows = await db.reportDistribution.findMany({ where: { scopeKey }, select: { kind: true, userId: true } });
      return rows.map((r) => ({ kind: r.kind as DistributionKind, userId: r.userId }));
    },
    async saveSettings(row, rows) {
      await inTx(prisma, tx, async (t) => {
        const { scopeKey, ...rest } = row;
        await t.reportScopeSettings.upsert({ where: { scopeKey }, create: row, update: rest });
        // ADMINS / MANAGERS rows have a NULL person, which the unique key doesn't dedupe: always replace them all.
        await t.reportDistribution.deleteMany({ where: { scopeKey } });
        if (rows.length) await t.reportDistribution.createMany({ data: rows.map((r) => ({ scopeKey, kind: r.kind, userId: r.userId })) });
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
  };
  return store;
}
