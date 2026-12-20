import type { TemplateSection } from './template-rules';
import type {
  AssignmentRow,
  DistributionRow,
  OpenReport,
  ReportEventData,
  ReportStore,
  ScopeSettingsRow,
  SetupCompany,
  SetupDepartment,
  SetupPerson,
  SetupProject,
  TemplateLang,
  TemplateRow,
  TemplateVersionRow,
} from './report-store';

/** A report as the memory store keeps it (only what the tasks so far read). */
export interface MemoryReport {
  id: string;
  templateId: string;
  status: string;
  templateVersion: number;
  structure: TemplateSection[];
  answers: Record<string, unknown>;
  lang: TemplateLang;
  version: number;
}

const clone = <T>(v: T): T => structuredClone(v);
const openOf = (r: MemoryReport): OpenReport => ({ id: r.id, status: r.status as OpenReport['status'], templateVersion: r.templateVersion, structure: r.structure, answers: r.answers, version: r.version });

/** Monthly reports: an in-memory store for unit tests (demo names only). */
export function createMemoryReportStore(seed: {
  projects?: SetupProject[];
  departments?: SetupDepartment[];
  people?: SetupPerson[];
  companies?: SetupCompany[];
  templates?: Array<Partial<TemplateRow> & { id: string; name: string; sections: TemplateSection[] }>;
  reports?: MemoryReport[];
} = {}) {
  const at = new Date('2026-12-20T08:00:00Z');
  const templates: TemplateRow[] = (seed.templates ?? []).map((t) => ({ lang: 'en', version: 1, status: 'ACTIVE', usedAt: null, createdById: null, createdAt: at, updatedAt: at, ...t }));
  const versions: TemplateVersionRow[] = templates.map((t) => ({ templateId: t.id, version: t.version, name: t.name, lang: t.lang, sections: clone(t.sections), createdById: null, createdAt: at }));
  const assignments: AssignmentRow[] = [];
  const settings = new Map<string, ScopeSettingsRow>();
  const distribution = new Map<string, DistributionRow[]>();
  const reports: MemoryReport[] = clone(seed.reports ?? []);
  const events: Array<ReportEventData & { at: Date }> = [];
  let n = 0;
  /** Test hook: runs just before a template change is written (a concurrent save can be simulated here). */
  let beforeApply: ((r: MemoryReport) => void) | undefined;
  const id = (prefix: string) => `${prefix}${++n}`;

  const store: ReportStore = {
    async withSetupLock(work) {
      return work(store);
    },
    async templates() {
      return clone(templates);
    },
    async template(tid) {
      const t = templates.find((x) => x.id === tid);
      return t ? clone(t) : null;
    },
    async createTemplate(data, createdById) {
      const t: TemplateRow = { id: id('t'), ...clone(data), version: 1, status: 'ACTIVE', usedAt: null, createdById, createdAt: at, updatedAt: at };
      templates.push(t);
      versions.push({ templateId: t.id, version: 1, ...clone(data), createdById, createdAt: at });
      return clone(t);
    },
    async updateTemplate(tid, data, version, createdById) {
      if (versions.some((v) => v.templateId === tid && v.version === version)) throw new Error('Unique constraint failed: (templateId, version)');
      const t = templates.find((x) => x.id === tid)!;
      Object.assign(t, clone(data), { version, updatedAt: at });
      versions.push({ templateId: tid, version, ...clone(data), createdById, createdAt: at });
      return clone(t);
    },
    async setTemplateStatus(tid, status) {
      const t = templates.find((x) => x.id === tid)!;
      t.status = status;
      return clone(t);
    },
    async removeTemplate(tid) {
      if (assignments.some((a) => a.templateId === tid)) throw Object.assign(new Error('Foreign key constraint failed (report_assignments.templateId)'), { code: 'P2003' });
      templates.splice(
        templates.findIndex((x) => x.id === tid),
        1,
      );
      for (let i = versions.length - 1; i >= 0; i--) if (versions[i]!.templateId === tid) versions.splice(i, 1);
    },
    async templateVersions(tid) {
      return clone(versions.filter((v) => v.templateId === tid).sort((a, b) => b.version - a.version));
    },
    async assignmentCounts() {
      const m = new Map<string, number>();
      for (const a of assignments) m.set(a.templateId, (m.get(a.templateId) ?? 0) + 1);
      return m;
    },

    async assignments() {
      return clone(assignments);
    },
    async assignment(aid) {
      const a = assignments.find((x) => x.id === aid);
      return a ? clone(a) : null;
    },
    async createAssignment(data, createdById) {
      const a: AssignmentRow = { id: id('a'), ...clone(data), createdById, createdAt: at, updatedAt: at };
      assignments.push(a);
      return clone(a);
    },
    async updateAssignment(aid, data) {
      const a = assignments.find((x) => x.id === aid)!;
      Object.assign(a, clone(data), { updatedAt: at });
      return clone(a);
    },

    async settings(scopeKey) {
      const s = settings.get(scopeKey);
      return s ? { ...s } : null;
    },
    async distribution(scopeKey) {
      return clone(distribution.get(scopeKey) ?? []);
    },
    async saveSettings(row, rows) {
      settings.set(row.scopeKey, { ...row });
      distribution.set(row.scopeKey, clone(rows));
    },

    async projects(ids) {
      return clone((seed.projects ?? []).filter((p) => !ids || ids.includes(p.id)));
    },
    async departments(ids) {
      return clone((seed.departments ?? []).filter((d) => !ids || ids.includes(d.id)));
    },
    async people(ids) {
      return clone((seed.people ?? []).filter((p) => !ids || ids.includes(p.id)));
    },
    async companies() {
      return clone(seed.companies ?? []);
    },

    async openReportsOfTemplate(tid) {
      return clone(
        reports
          .filter((r) => r.templateId === tid && (r.status === 'PENDING' || r.status === 'DRAFT'))
          .map(openOf),
      );
    },
    async openReport(rid) {
      const r = reports.find((x) => x.id === rid && (x.status === 'PENDING' || x.status === 'DRAFT'));
      return r ? clone(openOf(r)) : null;
    },
    async applyTemplate(rid, version, data, event) {
      const r = reports.find((x) => x.id === rid);
      if (!r || (r.status !== 'PENDING' && r.status !== 'DRAFT') || r.version !== version) return false;
      beforeApply?.(r);
      if (r.version !== version) return false;
      Object.assign(r, clone(data), { version: r.version + 1 });
      events.push({ ...clone(event), at });
      return true;
    },
    async addEvent(event) {
      events.push({ ...clone(event), at });
    },
  };

  return {
    store,
    /** Test helpers: what was written. */
    reports: () => clone(reports),
    events: () => clone(events),
    versions: () => clone(versions),
    /** Simulate someone saving a report between the read and the write of a template change (once). */
    saveBeforeNextApply(rid: string, answers: Record<string, unknown>) {
      beforeApply = (r) => {
        if (r.id !== rid) return;
        beforeApply = undefined;
        r.answers = clone(answers);
        r.version += 1;
      };
    },
    markUsed(tid: string) {
      templates.find((x) => x.id === tid)!.usedAt = at;
    },
  };
}
