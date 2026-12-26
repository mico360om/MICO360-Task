import type { TemplateSection } from './template-rules';
import type {
  AssignmentRow,
  CcRow,
  DistributionRow,
  ManagementRow,
  ManagementSendRow,
  OpenReport,
  ReportEventData,
  ReportEventRow,
  ReportFileRow,
  ReportGuard,
  ReportRow,
  ReportStore,
  ScopeSettingsRow,
  SendPersonRow,
  SetupCompany,
  SetupDepartment,
  SetupPerson,
  SetupProject,
  TemplateRow,
  TemplateVersionRow,
} from './report-store';

/** A report as the memory store keeps it: the full row (a seed may leave out what it doesn't need). */
export type MemoryReport = ReportRow;
export type MemoryReportSeed = Partial<ReportRow> & { id: string; templateId: string; structure: TemplateSection[] };

const REPORT_DEFAULTS = (at: Date): Omit<ReportRow, 'id' | 'templateId' | 'structure'> => ({
  assignmentId: '',
  targetKey: '',
  kind: 'PROJECT',
  projectId: null,
  departmentId: null,
  month: '',
  templateVersion: 1,
  lang: 'en',
  status: 'PENDING',
  openedOn: '',
  dueOn: '',
  openedLate: false,
  answers: {},
  figures: null,
  figuresAt: null,
  figuresFinal: false,
  version: 0,
  lockedById: null,
  lockedUntil: null,
  submittedAt: null,
  submittedById: null,
  approvedAt: null,
  approvedById: null,
  reopenCount: 0,
  createdAt: at,
  updatedAt: at,
});

const clone = <T>(v: T): T => structuredClone(v);
const openOf = (r: MemoryReport): OpenReport => ({ id: r.id, status: r.status as OpenReport['status'], templateVersion: r.templateVersion, structure: r.structure, answers: r.answers, version: r.version });

/** Monthly reports: an in-memory store for unit tests (demo names only). */
export function createMemoryReportStore(seed: {
  projects?: SetupProject[];
  departments?: SetupDepartment[];
  /** People; `email` defaults to <id>@contoso.test (null: none). */
  people?: Array<SetupPerson & { email?: string | null }>;
  companies?: SetupCompany[];
  templates?: Array<Partial<TemplateRow> & { id: string; name: string; sections: TemplateSection[] }>;
  reports?: MemoryReportSeed[];
  /** companyId → its company Managers (active staff with the Manager role). */
  managers?: Record<string, string[]>;
  /**
   * companyId → the people who belong to it (company_members; a company's Managers always do). Left out: every seeded
   * person belongs to every seeded company (tests that don't care about membership).
   */
  members?: Record<string, string[]>;
  trainingManagers?: string[];
  /** Active administrators. */
  admins?: string[];
  /** The clock events and files are stamped with (default: a fixed day). */
  clock?: () => Date;
} = {}) {
  const at = new Date('2026-12-20T08:00:00Z');
  const clock = seed.clock ?? (() => at);
  const membersRef: { current: Record<string, string[]> | null } = { current: seed.members ? structuredClone(seed.members) : null };
  const belongs = (companyId: string, userId: string) =>
    membersRef.current ? (membersRef.current[companyId] ?? []).includes(userId) || (seed.managers?.[companyId] ?? []).includes(userId) : (seed.people ?? []).some((p) => p.id === userId);
  const templates: TemplateRow[] = (seed.templates ?? []).map((t) => ({ lang: 'en', version: 1, status: 'ACTIVE', usedAt: null, createdById: null, createdAt: at, updatedAt: at, draft: null, draftRev: 0, readyKey: null, ...t }));
  const versions: TemplateVersionRow[] = templates.map((t) => ({ templateId: t.id, version: t.version, name: t.name, lang: t.lang, sections: clone(t.sections), createdById: null, createdAt: at }));
  const assignments: AssignmentRow[] = [];
  const settings = new Map<string, ScopeSettingsRow>();
  const distribution = new Map<string, DistributionRow[]>();
  const claims = new Set<string>();
  const reports: MemoryReport[] = clone(seed.reports ?? []).map((r) => ({ ...REPORT_DEFAULTS(at), ...r }));
  const events: Array<ReportEventRow & { at: Date }> = [];
  const files: ReportFileRow[] = [];
  const management: ManagementRow[] = [];
  const summaryCache = new Map<string, unknown>();
  const sends: ManagementSendRow[] = [];
  const sendPeople: SendPersonRow[] = [];
  const ccLists = new Map<string, CcRow[]>();
  /** Test hook: runs inside createManagement after the newest version was read (a build racing this one). */
  let beforeCreateManagement: (() => void) | undefined;
  const eventOf = (e: ReportEventData): ReportEventRow & { at: Date } => {
    const when = e.at ?? clock();
    return { id: id('e'), reportId: e.reportId, actorId: e.actorId, type: e.type, fieldId: e.fieldId ?? null, body: e.body ?? null, meta: e.meta === undefined ? null : clone(e.meta), version: e.version ?? 0, createdAt: when, at: when };
  };
  const rowOfEvent = (e: ReportEventRow & { at: Date }): ReportEventRow => {
    const row: Partial<ReportEventRow & { at: Date }> = clone(e);
    delete row.at;
    return row as ReportEventRow;
  };
  const matches = (r: MemoryReport, g: ReportGuard): boolean => {
    if (g.version !== undefined && r.version !== g.version) return false;
    if (g.status && !g.status.includes(r.status)) return false;
    if (g.lockFree && r.lockedById && r.lockedById !== g.lockFree.by && r.lockedUntil && r.lockedUntil.getTime() > g.lockFree.now.getTime()) return false;
    if (g.notFinal && r.figuresFinal) return false;
    return true;
  };
  let n = 0;
  /** Test hook: runs just before a template change is written (a concurrent save can be simulated here). */
  let beforeApply: ((r: MemoryReport) => void) | undefined;
  /** Test hook: runs inside a conditional report write, after the guard was checked once (a race). */
  let beforeUpdate: ((r: MemoryReport) => void) | undefined;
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
    async createTemplate(data, createdById, readyKey = null) {
      const t: TemplateRow = { id: id('t'), ...clone(data), version: 1, status: 'ACTIVE', usedAt: null, createdById, createdAt: at, updatedAt: at, draft: null, draftRev: 0, readyKey };
      templates.push(t);
      versions.push({ templateId: t.id, version: 1, ...clone(data), createdById, createdAt: at });
      return clone(t);
    },
    async updateTemplate(tid, rev, data, version, createdById) {
      if (versions.some((v) => v.templateId === tid && v.version === version)) throw new Error('Unique constraint failed: (templateId, version)');
      const t = templates.find((x) => x.id === tid);
      if (!t || t.draftRev !== rev) return null;
      Object.assign(t, clone(data), { version, updatedAt: at, draft: null, draftRev: t.draftRev + 1 });
      versions.push({ templateId: tid, version, ...clone(data), createdById, createdAt: at });
      return clone(t);
    },
    async saveTemplateDraft(tid, rev, draft) {
      const t = templates.find((x) => x.id === tid);
      if (!t || t.draftRev !== rev) return null;
      t.draft = clone(draft);
      t.draftRev += 1;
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
    async cc(scopeKey) {
      return clone(ccLists.get(scopeKey) ?? []).sort((a, b) => a.name.localeCompare(b.name));
    },
    async saveSettings(row, rows, cc) {
      const prev = settings.get(row.scopeKey);
      settings.set(row.scopeKey, { ...row, autoAi: row.autoAi ?? prev?.autoAi ?? false, autoAiById: row.autoAiById !== undefined ? row.autoAiById : (prev?.autoAiById ?? null), attachPdf: row.attachPdf ?? prev?.attachPdf ?? false });
      if (cc) ccLists.set(row.scopeKey, clone([...cc.rows]));
      distribution.set(row.scopeKey, clone(rows));
    },

    async projects(ids) {
      return clone((seed.projects ?? []).filter((p) => !ids || ids.includes(p.id)));
    },
    async departments(ids) {
      return clone((seed.departments ?? []).filter((d) => !ids || ids.includes(d.id)));
    },
    async people(ids) {
      return clone((seed.people ?? []).filter((p) => !ids || ids.includes(p.id))).map(({ email: _email, ...p }) => p);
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
      events.push(eventOf(event));
      return true;
    },
    async addEvent(event) {
      events.push(eventOf(event));
    },

    async report(rid) {
      const r = reports.find((x) => x.id === rid);
      return r ? clone(r) : null;
    },
    async reports(q) {
      return clone(
        reports
          .filter((r) => (!q.ids || q.ids.includes(r.id)) && (!q.assignmentIds || q.assignmentIds.includes(r.assignmentId)) && (!q.targetKeys || q.targetKeys.includes(r.targetKey)) && (!q.month || r.month === q.month) && (!q.status || r.status === q.status) && (!q.statuses || q.statuses.includes(r.status)) && (!q.months || q.months.includes(r.month)))
          .sort((a, b) => b.month.localeCompare(a.month) || a.targetKey.localeCompare(b.targetKey)),
      );
    },
    async createReport(data, event) {
      if (reports.some((r) => r.targetKey === data.targetKey && r.month === data.month)) return null;
      const r: MemoryReport = { ...REPORT_DEFAULTS(clock()), ...clone(data), id: id('r'), templateId: data.templateId, structure: clone(data.structure) };
      reports.push(r);
      events.push(eventOf({ ...event, reportId: r.id }));
      const t = templates.find((x) => x.id === data.templateId);
      if (t && !t.usedAt) t.usedAt = clock();
      return clone(r);
    },
    async updateReport(rid, guard, change, evs = []) {
      const r = reports.find((x) => x.id === rid);
      if (!r || !matches(r, guard)) return null;
      beforeUpdate?.(r);
      if (!matches(r, guard)) return null;
      const { bumpVersion, ...rest } = change;
      Object.assign(r, clone(rest), { updatedAt: clock() });
      if (bumpVersion) r.version += 1;
      for (const e of evs) events.push(eventOf(e));
      return clone(r);
    },
    async events(rid) {
      return events.filter((e) => e.reportId === rid).map(rowOfEvent);
    },
    async lastEventOf(rid, actorId, type) {
      const e = events.filter((x) => x.reportId === rid && x.actorId === actorId && x.type === type).at(-1);
      if (!e) return null;
      return rowOfEvent(e);
    },
    async updateEvent(eid, change) {
      const e = events.find((x) => x.id === eid);
      if (!e) return;
      if (change.version !== undefined) e.version = change.version;
      if (change.meta !== undefined) e.meta = clone(change.meta);
    },
    async countEvents(rid, type) {
      return events.filter((e) => e.reportId === rid && e.type === type).length;
    },
    async files(rid) {
      return clone(files.filter((f) => f.reportId === rid));
    },
    async addFile(row) {
      const f: ReportFileRow = { ...clone(row), id: id('f'), createdAt: clock() };
      files.push(f);
      return clone(f);
    },
    async removeFile(fid) {
      const i = files.findIndex((f) => f.id === fid);
      if (i >= 0) files.splice(i, 1);
    },
    async targetCompanies(keys) {
      const out = new Map<string, { targetKey: string; name: string; companyId: string | null; companyIds: string[]; shared: boolean }>();
      for (const key of keys) {
        const [kind, tid] = key.split(':') as [string, string];
        if (kind === 'project') {
          const p = (seed.projects ?? []).find((x) => x.id === tid);
          if (p) out.set(key, { targetKey: key, name: p.name, companyId: p.companyIds[0] ?? null, companyIds: [...p.companyIds], shared: false });
        } else {
          const d = (seed.departments ?? []).find((x) => x.id === tid);
          if (d) out.set(key, { targetKey: key, name: d.name, companyId: d.companyId, companyIds: d.companyId ? [d.companyId] : [], shared: d.companyId === null });
        }
      }
      return out;
    },
    async viewerFacts(userId) {
      return {
        managerCompanyIds: Object.entries(seed.managers ?? {})
          .filter(([, ids]) => ids.includes(userId))
          .map(([c]) => c),
        trainingManager: (seed.trainingManagers ?? []).includes(userId),
      };
    },
    async companyMemberIds(companyId, userIds) {
      return userIds.filter((u) => belongs(companyId, u));
    },
    async companyManagers(companyId) {
      return [...(seed.managers?.[companyId] ?? [])];
    },
    async activeAdminIds() {
      return [...(seed.admins ?? [])];
    },
    async managementReports(q) {
      return clone(
        management
          .filter((m) => (!q.ids || q.ids.includes(m.id)) && (!q.scopeKeys || q.scopeKeys.includes(m.scopeKey)) && (!q.month || m.month === q.month))
          .sort((a, b) => b.month.localeCompare(a.month) || a.scopeKey.localeCompare(b.scopeKey) || b.version - a.version),
      );
    },
    async managementMetas(ids) {
      return (await store.managementReports({ ids: [...ids] })).map(({ content, summary, ...m }) => ({
        ...m,
        cover: (content as { cover?: unknown } | null)?.cover ?? null,
        aiOrigin: (summary as { aiOrigin?: unknown } | null)?.aiOrigin === true,
      }));
    },
    async managementHeads(months, scopeKeys) {
      return management.filter((m) => (!months || months.includes(m.month)) && (!scopeKeys || scopeKeys.includes(m.scopeKey))).map((m) => ({ needsApproval: m.needsApproval, approvedAt: m.approvedAt, id: m.id, scopeKey: m.scopeKey, month: m.month, version: m.version, inputsHash: m.inputsHash, createdAt: m.createdAt }));
    },
    async managementReport(mid) {
      const m = management.find((x) => x.id === mid);
      return m ? clone(m) : null;
    },
    async createManagement(data, opts = {}) {
      const newest = () => management.filter((m) => m.scopeKey === data.scopeKey && m.month === data.month).sort((a, b) => b.version - a.version)[0];
      const first = newest();
      if (opts.onlyIfChanged && first && first.inputsHash === data.inputsHash) return null;
      const hook = beforeCreateManagement;
      beforeCreateManagement = undefined;
      hook?.();
      // Read again, as the database's unique key would make a racing build take the next number.
      const top = newest();
      if (opts.onlyIfChanged && top && top.inputsHash === data.inputsHash) return null;
      const when = clock();
      const m: ManagementRow = { ...clone(data), id: id('m'), version: (top?.version ?? 0) + 1, pdfKey: null, createdAt: when, updatedAt: when, approvedAt: null, approvedById: null, approvalAskedAt: null, approvalAskedById: null, rev: 0 };
      management.push(m);
      return clone(m);
    },
    async updateManagementSummary(mid, guard, change) {
      const m = management.find((x) => x.id === mid);
      if (!m || m.approvedAt) return null;
      if (guard.rev !== undefined && m.rev !== guard.rev) return null;
      if (guard.sources && !guard.sources.includes(m.summarySource)) return null;
      if (guard.lang && m.summaryLang !== guard.lang) return null;
      Object.assign(m, clone(change), { updatedAt: clock(), rev: m.rev + 1 });
      return clone(m);
    },
    async approveManagement(mid, rev, by, when) {
      const m = management.find((x) => x.id === mid);
      if (!m || m.approvedAt || m.rev !== rev) return null;
      Object.assign(m, { approvedAt: when, approvedById: by, updatedAt: clock() });
      return clone(m);
    },
    async askManagementApproval(mid, by, when) {
      const m = management.find((x) => x.id === mid);
      if (!m || m.approvedAt || m.approvalAskedAt) return false;
      Object.assign(m, { approvalAskedAt: when, approvalAskedById: by });
      return true;
    },
    async summaryCache(hash) {
      return summaryCache.has(hash) ? clone(summaryCache.get(hash)) : null;
    },
    async saveSummaryCache(hash, _lang, summary) {
      if (!summaryCache.has(hash)) summaryCache.set(hash, clone(summary));
    },
    async accountsByEmail(emails) {
      return (seed.people ?? []).map((p) => ({ id: p.id, email: (p.email === undefined ? `${p.id}@contoso.test` : (p.email ?? '')).toLowerCase(), active: p.active, client: p.client })).filter((p) => emails.includes(p.email));
    },
    async mailContacts(ids) {
      return (seed.people ?? []).filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, name: p.name, email: p.email === undefined ? `${p.id}@contoso.test` : p.email, active: p.active, client: p.client }));
    },
    async openSend(row, people) {
      const s: ManagementSendRow = { ...row, id: id('s'), sentAt: clock() };
      sends.push(s);
      const made = people.map((p) => ({ ...clone(p), id: id('sp'), sendId: s.id, at: clock() }));
      sendPeople.push(...made);
      return { row: clone(s), peopleIds: made.map((p) => p.id) };
    },
    async setSendPerson(pid, outcome) {
      Object.assign(sendPeople.find((p) => p.id === pid) ?? {}, outcome, { at: clock() });
    },
    async sendPeople(ids) {
      return clone(sendPeople.filter((p) => ids.includes(p.sendId)));
    },
    async sendsOf(ids) {
      return clone(sends.filter((s) => ids.includes(s.reportId)).reverse());
    },
    async sends(rid) {
      return clone(sends.filter((s) => s.reportId === rid).reverse());
    },
    async claimedKeys(prefix) {
      return [...claims].filter((k) => k.startsWith(prefix));
    },
    async setManagementPdfKey(mid, pdfKey) {
      const m = management.find((x) => x.id === mid);
      if (m) m.pdfKey = pdfKey;
    },
    async allDistribution() {
      return [
        ...[...distribution].flatMap(([scopeKey, rows]) => rows.map((r) => ({ ...r, scopeKey }))),
        ...[...ccLists].flatMap(([scopeKey, rows]) =>
          rows
            .map((r) => r.userId ?? (seed.people ?? []).find((p) => p.active && !p.client && (p.email === undefined ? `${p.id}@contoso.test` : p.email)?.toLowerCase() === r.email?.toLowerCase())?.id)
            .filter((u) => !!u)
            .map((userId) => ({ scopeKey, kind: 'USER' as const, userId: userId! })),
        ),
      ];
    },
  };

  return {
    store,
    /** The once-only claims (reminder_logs), for a test's claimKey. */
    claims,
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
    /** Simulate someone else writing the report between the guard check and the write (once). */
    raceNextUpdate(rid: string, change: Partial<MemoryReport>) {
      beforeUpdate = (r) => {
        if (r.id !== rid) return;
        beforeUpdate = undefined;
        Object.assign(r, clone(change));
      };
    },
    /** Change a stored report directly (a test's 'meanwhile'). */
    patchReport(rid: string, change: Partial<MemoryReport>) {
      Object.assign(reports.find((r) => r.id === rid)!, clone(change));
    },
    /** Change a person directly (made inactive, say). */
    /** Moves people: a company's members from now on (turns explicit membership on for every company). */
    setMembers(companyId: string, ids: string[]) {
      if (!membersRef.current) membersRef.current = {};
      membersRef.current[companyId] = [...ids];
    },
    patchPerson(pid: string, change: Partial<SetupPerson>) {
      Object.assign((seed.people ?? []).find((p) => p.id === pid)!, change);
    },
    files: () => clone(files),
    management: () => clone(management),
    /** Change a stored version directly (a test's 'meanwhile', or one made before approvals). */
    patchManagement(mid: string, change: Partial<ManagementRow>) {
      Object.assign(management.find((m) => m.id === mid)!, change);
    },
    summaryCacheSize: () => summaryCache.size,
    /** Simulate another build of the same scope and month landing between the read and the write (once). */
    raceNextManagement(work: () => void) {
      beforeCreateManagement = work;
    },
    markUsed(tid: string) {
      templates.find((x) => x.id === tid)!.usedAt = at;
    },
  };
}
