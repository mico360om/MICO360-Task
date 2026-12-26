import { describe, it, expect, beforeEach } from 'vitest';
import { createMemoryReportStore, type MemoryReportSeed } from './memory-report-store';
import { createMemoryReportFileStore } from './report-files';
import { createReportService, type ReportNoticeOut, type ReportViewer } from './report-service';
import type { FiguresSource, ReportFigures } from './report-figures';
import type { TemplateSection } from './template-rules';

const SECTIONS: TemplateSection[] = [
  {
    id: 's_main',
    title: 'Progress',
    fields: [
      { id: 'f_done', type: 'LONG_TEXT', label: 'What was achieved', required: true },
      { id: 'f_cost', type: 'NUMBER', label: 'Cost', required: true },
      { id: 'f_files', type: 'FILE', label: 'Photos', required: false },
      { id: 'f_auto', type: 'AUTO', label: 'Key figures', required: false, block: 'tasks' },
    ],
  },
];

const figuresWith = (finished: number, extra: Partial<ReportFigures> = {}): ReportFigures => ({
  tasks: { opened: 3, finished, overdue: 0, onTimePct: 100 },
  milestones: { due: 0, finished: 0 },
  health: { rag: 'GREEN', reasons: [] },
  risks: [],
  meetings: { held: 0, openActions: 0 },
  inspections: { done: 0, failedItems: 0 },
  kpis: [],
  projectKpis: [],
  ...extra,
});

const PDF = Buffer.from('%PDF-1.7\n%demo\n', 'utf8');

const v = (id: string, roles: string[] = ['EMPLOYEE'], extra: Partial<ReportViewer> = {}): ReportViewer => ({ id, roles, ...extra });
const admin = v('admin', ['ADMIN']);
const sub = v('sub');
const sub2 = v('sub2');
const rev = v('rev');
const member = v('member');
const mgr = v('mgr', ['MANAGER']);
const client = v('cl', ['CLIENT']);

let clock: Date;
let finished: number;
let mem: ReturnType<typeof createMemoryReportStore>;
let files: ReturnType<typeof createMemoryReportFileStore>;
let notices: ReportNoticeOut[];
let audits: string[];
let reviewManagers: boolean;

const report = (id: string, over: Partial<MemoryReportSeed> = {}): MemoryReportSeed => ({
  id,
  templateId: 'tpl',
  assignmentId: 'a1',
  targetKey: 'project:p1',
  kind: 'PROJECT',
  projectId: 'p1',
  month: '2027-03',
  structure: structuredClone(SECTIONS),
  status: 'PENDING',
  openedOn: '2027-03-20',
  dueOn: '2027-04-05',
  ...over,
});

async function setup(reports: MemoryReportSeed[] = [report('mar')]) {
  mem = createMemoryReportStore({
    clock: () => clock,
    companies: [{ id: 'co-c', name: 'Contoso', active: true }, { id: 'co-f', name: 'Fabrikam', active: true }],
    // Contoso HQ belongs to Contoso (main) and Fabrikam.
    projects: [{ id: 'p1', code: 'CHQ', name: 'Contoso HQ', live: true, companyIds: ['co-c', 'co-f'], managerIds: ['sub'] }],
    departments: [{ id: 'd1', name: 'Fabrikam Operations', active: true, companyId: 'co-c', headIds: [] }],
    people: ['admin', 'sub', 'sub2', 'rev', 'member', 'mgr'].map((id) => ({ id, name: { admin: 'Nadia Admin', sub: 'Amal Haddad', sub2: 'Sara Nasser', rev: 'Omar Said', member: 'Ali Member', mgr: 'Huda Manager' }[id]!, active: true, client: false })),
    managers: { 'co-c': ['mgr'] },
    trainingManagers: [],
    templates: [{ id: 'tpl', name: 'Contoso monthly', sections: SECTIONS }],
    reports,
  });
  const a = await mem.store.createAssignment(
    { templateId: 'tpl', openDay: 20, dueDay: 5, startMonth: '2027-01', active: true, reviewManagers, targets: [{ kind: 'PROJECT', id: 'p1', targetKey: 'project:p1' }], submitterIds: ['sub', 'sub2'], reviewerIds: ['rev'] },
    'admin',
  );
  const d = await mem.store.createAssignment(
    { templateId: 'tpl', openDay: 20, dueDay: 5, startMonth: '2027-01', active: true, reviewManagers: false, targets: [{ kind: 'DEPARTMENT', id: 'd1', targetKey: 'department:d1' }], submitterIds: ['sub'], reviewerIds: ['rev'] },
    'admin',
  );
  for (const r of mem.reports()) mem.patchReport(r.id, { assignmentId: r.targetKey.startsWith('department:') ? d.id : a.id });
}

const source: FiguresSource = {
  async projectMonth() {
    return figuresWith(finished);
  },
  async departmentMonth() {
    return figuresWith(finished, { health: { rag: null, reasons: [], counts: { GREEN: 1, AMBER: 0, RED: 0 } }, training: { completionPct: 80 }, workload: { openTasks: 12, people: 5 }, projects: 2 });
  },
};

const service = () =>
  createReportService({
    store: mem.store,
    figures: source,
    files,
    zone: 'Asia/Muscat',
    now: () => clock,
    notify: async (n) => {
      notices.push(n);
    },
    audit: async (e) => {
      audits.push(e.action);
    },
  });

const ANSWERS = { f_done: '<p>Fit-out of floor 2 done</p>', f_cost: 1200 };

beforeEach(async () => {
  clock = new Date('2027-03-25T06:00:00Z');
  finished = 4;
  notices = [];
  audits = [];
  reviewManagers = false;
  files = createMemoryReportFileStore();
  await setup();
});

describe('who sees a report', () => {
  it('a project member who is not on the assignment gets 404 on the report, its history, files and trends', async () => {
    const s = service();
    const up = await s.uploadFile(sub, 'mar', 'f_files', { filename: 'site.pdf', mimeType: 'application/pdf', content: PDF });
    for (const who of [member, mgr, client]) {
      await expect(s.get(who, 'mar')).rejects.toMatchObject({ status: 404 });
      await expect(s.history(who, 'mar')).rejects.toMatchObject({ status: 404 });
      await expect(s.readFile(who, 'mar', up.id)).rejects.toMatchObject({ status: 404 });
      await expect(s.trends(who, 'project:p1', 'f_cost')).rejects.toMatchObject({ status: 404 });
      await expect(s.save(who, 'mar', { answers: ANSWERS, version: 0 })).rejects.toMatchObject({ status: 404 });
      expect(await s.list(v(who.id, who.roles as string[])).catch(() => [])).toEqual([]);
    }
  });

  it('with reviewManagers the target company’s Managers see it and act as reviewers', async () => {
    reviewManagers = true;
    await setup();
    const s = service();
    const view = await s.get(mgr, 'mar');
    expect(view.role).toEqual({ submitter: false, reviewer: true, admin: false });
    expect((await s.list(mgr, { scope: 'review' })).map((r) => r.id)).toEqual(['mar']);
    expect(await s.access(mgr)).toMatchObject({ reviewer: true, submitter: false });
  });

  it('the sidebar access: submitter, reviewer, admin', async () => {
    const s = service();
    expect(await s.access(sub)).toEqual({ submitter: true, reviewer: false, distribution: false, admin: false, manages: [] });
    expect(await s.access(rev)).toEqual({ submitter: false, reviewer: true, distribution: false, admin: false, manages: [] });
    expect(await s.access(admin)).toMatchObject({ admin: true });
    expect(await s.access(v('admin', ['ADMIN'], { managerView: true }))).toMatchObject({ admin: false });
    await expect(s.access(client)).rejects.toMatchObject({ status: 404 });
  });
});

describe('writing a report', () => {
  it('a save takes the lock; a second writer gets 409 naming the holder, and can take it over', async () => {
    const s = service();
    const saved = await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    expect(saved).toMatchObject({ version: 1, status: 'DRAFT' });
    await expect(s.save(sub2, 'mar', { answers: ANSWERS, version: 1 })).rejects.toMatchObject({ status: 409, code: 'REPORT_LOCKED', details: { holder: { id: 'sub', name: 'Amal Haddad' } } });
    await expect(s.lock(sub2, 'mar')).rejects.toMatchObject({ status: 409, message: 'Amal Haddad is editing this report right now.' });
    expect(await s.lock(sub2, 'mar', true)).toMatchObject({ holder: { id: 'sub2', name: 'Sara Nasser' } });
    await s.save(sub2, 'mar', { answers: { ...ANSWERS, f_cost: 1300 }, version: 1 });
    expect(mem.events().filter((e) => e.type === 'SAVED').map((e) => [e.actorId, e.meta])).toEqual([
      ['sub', null],
      ['sub2', { tookOverFrom: 'sub' }],
    ]);
    // The lease runs out after 5 minutes: then anyone may write.
    clock = new Date(clock.getTime() + 6 * 60_000);
    expect(await s.save(sub, 'mar', { answers: ANSWERS, version: 2 })).toMatchObject({ version: 3 });
  });

  it('a save on an older copy is refused (409 "Someone saved a newer copy")', async () => {
    const s = service();
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    await expect(s.save(sub, 'mar', { answers: ANSWERS, version: 0 })).rejects.toMatchObject({ status: 409, code: 'REPORT_VERSION', message: expect.stringMatching(/^Someone saved a newer copy/) });
  });

  it('a save racing another write is refused, not written over it', async () => {
    const s = service();
    mem.raceNextUpdate('mar', { version: 7 });
    await expect(s.save(sub, 'mar', { answers: ANSWERS, version: 0 })).rejects.toMatchObject({ status: 409, code: 'REPORT_VERSION' });
  });

  it('reviewers can’t save; answers are cleaned; a missing key clears it; unknown files are refused', async () => {
    const s = service();
    await expect(s.save(rev, 'mar', { answers: ANSWERS, version: 0 })).rejects.toMatchObject({ status: 403 });
    await expect(s.save(sub, 'mar', { answers: { f_cost: 'lots' }, version: 0 })).rejects.toMatchObject({ status: 400, message: '“Cost” must be a number.' });
    await expect(s.save(sub, 'mar', { answers: { f_files: ['someone-elses-file'] }, version: 0 })).rejects.toMatchObject({ status: 400 });
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    await s.save(sub, 'mar', { answers: { f_done: '<p>Only this</p>' }, version: 1 });
    expect(mem.reports()[0]!.answers).toEqual({ f_done: '<p>Only this</p>' });
  });

  it('saves within 30 minutes leave one SAVED event (brought up to date); later ones a new event', async () => {
    const s = service();
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    clock = new Date(clock.getTime() + 2 * 60_000);
    await s.save(sub, 'mar', { answers: ANSWERS, version: 1 });
    expect(mem.events().filter((e) => e.type === 'SAVED').map((e) => e.version)).toEqual([2]);
    clock = new Date(clock.getTime() + 31 * 60_000);
    await s.save(sub, 'mar', { answers: ANSWERS, version: 2 });
    expect(mem.events().filter((e) => e.type === 'SAVED').map((e) => e.version)).toEqual([2, 3]);
    expect(audits).toEqual([]); // autosaves are not audited
  });

  it('a submitter taken off the assignment gets 404 everywhere', async () => {
    const s = service();
    await s.save(sub2, 'mar', { answers: ANSWERS, version: 0 });
    const a = (await mem.store.assignments()).find((x) => x.submitterIds.includes('sub2'))!;
    await mem.store.updateAssignment(a.id, { ...a, submitterIds: ['sub'] });
    await expect(s.get(sub2, 'mar')).rejects.toMatchObject({ status: 404 });
    await expect(s.save(sub2, 'mar', { answers: ANSWERS, version: 1 })).rejects.toMatchObject({ status: 404 });
    await expect(s.history(sub2, 'mar')).rejects.toMatchObject({ status: 404 });
    await expect(s.uploadFile(sub2, 'mar', 'f_files', { filename: 'a.pdf', mimeType: 'application/pdf', content: PDF })).rejects.toMatchObject({ status: 404 });
    expect((await s.list(sub2)).length).toBe(0);
  });

  it('a take-over is kept as a SAVED event at once (not only in memory)', async () => {
    await service().save(sub, 'mar', { answers: ANSWERS, version: 0 });
    clock = new Date(clock.getTime() + 60_000);
    await service().lock(sub2, 'mar', true); // a fresh service: nothing carried in memory
    expect(mem.events().filter((e) => e.type === 'SAVED').map((e) => [e.actorId, e.meta])).toEqual([
      ['sub', null],
      ['sub2', { tookOverFrom: 'sub' }],
    ]);
  });

  it('reading reuses figures under 5 minutes old and writes only when they changed', async () => {
    const s = service();
    let calls = 0;
    const counting = createReportService({ store: mem.store, figures: { ...source, async projectMonth(...args) { calls += 1; return source.projectMonth(...args); } }, files, zone: 'Asia/Muscat', now: () => clock, notify: async () => undefined });
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    const at = mem.reports()[0]!.figuresAt;
    await counting.get(sub, 'mar');
    expect(calls).toBe(0); // under 5 minutes: reused
    clock = new Date(clock.getTime() + 6 * 60_000);
    await counting.get(sub, 'mar');
    expect(calls).toBe(1);
    expect(mem.reports()[0]!.figuresAt).toEqual(at); // unchanged: nothing written
    finished = 5;
    clock = new Date(clock.getTime() + 6 * 60_000);
    expect((await counting.get(sub, 'mar')).figures!.tasks.finished).toBe(5);
    expect(mem.reports()[0]!.figuresAt).toEqual(clock);
    await counting.comment(rev, 'mar', { body: 'Looks fine' });
    expect(calls).toBe(2); // the comment's reply reused them
  });

  it('files follow the edit lock: refused while someone else holds it, and the lease is refreshed', async () => {
    const s = service();
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    await expect(s.uploadFile(sub2, 'mar', 'f_files', { filename: 'a.pdf', mimeType: 'application/pdf', content: PDF })).rejects.toMatchObject({ status: 409, code: 'REPORT_LOCKED', details: { holder: { id: 'sub', name: 'Amal Haddad' } } });
    expect(files.files.size).toBe(0);
    clock = new Date(clock.getTime() + 4 * 60_000);
    const up = await s.uploadFile(sub, 'mar', 'f_files', { filename: 'a.pdf', mimeType: 'application/pdf', content: PDF });
    expect(mem.reports()[0]!.lockedUntil).toEqual(new Date(clock.getTime() + 5 * 60_000));
    await expect(s.removeFile(sub2, 'mar', up.id)).rejects.toMatchObject({ status: 409, code: 'REPORT_LOCKED' });
    expect(files.files.size).toBe(1);
  });

  it('the 10-file limit holds when uploads race', async () => {
    const s = service();
    for (let i = 0; i < 9; i++) await s.uploadFile(sub, 'mar', 'f_files', { filename: `p${i}.pdf`, mimeType: 'application/pdf', content: PDF });
    const both = await Promise.allSettled([0, 1].map((i) => s.uploadFile(sub, 'mar', 'f_files', { filename: `r${i}.pdf`, mimeType: 'application/pdf', content: PDF })));
    expect(both.some((x) => x.status === 'rejected')).toBe(true);
    expect((await mem.store.files('mar')).length).toBeLessThanOrEqual(10);
    expect(files.files.size).toBe((await mem.store.files('mar')).length);
  });

  it('the figures are stored with each save', async () => {
    await service().save(sub, 'mar', { answers: ANSWERS, version: 0 });
    expect(mem.reports()[0]).toMatchObject({ figures: { tasks: { finished: 4 } }, figuresAt: clock, figuresFinal: false });
  });
});

describe('moving a report', () => {
  it('submit lists the required fields still empty', async () => {
    const s = service();
    await expect(s.act(sub, 'mar', 'submit', { version: 0 })).rejects.toMatchObject({ status: 400, message: 'Fill in these fields before you submit: What was achieved, Cost.', details: { missing: ['What was achieved', 'Cost'] } });
  });

  it('submit notifies the reviewers; return notifies the writers with the reason and field comments', async () => {
    const s = service();
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    const after = await s.act(sub, 'mar', 'submit', { version: 1 });
    expect(after.report.status).toBe('SUBMITTED');
    expect(after.lock).toBeNull();
    expect(notices).toEqual([
      { userId: 'rev', type: 'MONTHLY_REPORT_SUBMITTED', title: 'Monthly report submitted: Contoso HQ — March 2027', body: 'The March 2027 report for Contoso HQ was submitted by Amal Haddad.', entityType: 'monthly-report', entityId: 'mar', projectId: 'p1' },
    ]);
    expect(mem.events().find((e) => e.type === 'SUBMITTED')!.meta).toEqual({ submissionNo: 1 });
    notices = [];
    await expect(s.act(rev, 'mar', 'return', { reason: 'no', version: 1 })).rejects.toMatchObject({ status: 400 });
    const back = await s.act(rev, 'mar', 'return', { reason: 'Please add the costs per floor.', version: 1, comments: [{ fieldId: 'f_cost', body: 'Split by floor' }] });
    expect(back.report.status).toBe('RETURNED');
    expect(back.comments.map((c) => [c.type, c.fieldId, c.body])).toEqual([
      ['RETURNED', null, 'Please add the costs per floor.'],
      ['COMMENT', 'f_cost', 'Split by floor'],
    ]);
    expect(notices.map((n) => [n.userId, n.type])).toEqual([
      ['sub', 'MONTHLY_REPORT_RETURNED'],
      ['sub2', 'MONTHLY_REPORT_RETURNED'],
    ]);
    await s.act(sub, 'mar', 'submit', { version: 1 });
    expect(mem.events().filter((e) => e.type === 'SUBMITTED').map((e) => e.meta)).toEqual([{ submissionNo: 1 }, { submissionNo: 2 }]);
    expect(audits).toEqual(['report.submit', 'report.return', 'report.submit']);
  });

  it('a reviewer’s comment on a submitted report takes it into review; a writer’s does not', async () => {
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'sub', answers: ANSWERS })]);
    const s = service();
    await s.comment(sub, 'mar', { body: 'Added the photos' });
    expect(mem.reports()[0]!.status).toBe('SUBMITTED');
    await s.comment(rev, 'mar', { fieldId: 'f_done', body: 'Which floor?' });
    expect(mem.reports()[0]!.status).toBe('UNDER_REVIEW');
    await expect(s.comment(rev, 'mar', { fieldId: 'nope', body: 'x' })).rejects.toMatchObject({ status: 400 });
  });

  it('approval opens on day 2 of the next month (Muscat), then the figures freeze', async () => {
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'sub', answers: ANSWERS })]);
    const s = service();
    for (const day of ['2027-03-30T10:00:00Z', '2027-03-31T19:59:00Z', '2027-04-01T12:00:00Z']) {
      clock = new Date(day);
      await expect(s.act(rev, 'mar', 'approve', { version: 0 })).rejects.toMatchObject({ status: 409, message: 'Approval opens on 2027-04-02.' });
      expect((await s.get(rev, 'mar')).can).toMatchObject({ approve: false, approvalOpensOn: '2027-04-02' });
    }
    clock = new Date('2027-04-01T20:30:00Z'); // 00:30 on the 2nd in Muscat
    finished = 9;
    const done = await s.act(rev, 'mar', 'approve', { version: 0 });
    expect(done.report.status).toBe('APPROVED');
    expect(done.figures!.tasks.finished).toBe(9);
    expect(done.figuresNote).toEqual({ kind: 'final', at: clock.toISOString() });
    // A later KPI rebuild changes nothing.
    finished = 1;
    clock = new Date('2027-05-10T08:00:00Z');
    const later = await s.get(sub, 'mar');
    expect(later.figures!.tasks.finished).toBe(9);
    expect(mem.reports()[0]).toMatchObject({ figuresFinal: true });
    expect(notices.map((n) => [n.userId, n.type])).toEqual([
      ['sub', 'MONTHLY_REPORT_APPROVED'],
      ['sub2', 'MONTHLY_REPORT_APPROVED'],
    ]);
  });

  it('whoever submitted cannot approve it, administrators included (separation of duties)', async () => {
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'rev', answers: ANSWERS })]);
    clock = new Date('2027-04-03T08:00:00Z');
    await expect(service().act(rev, 'mar', 'approve', { version: 0 })).rejects.toMatchObject({ status: 403, message: 'You submitted this report, so someone else must approve it.' });
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'admin', answers: ANSWERS })]);
    await expect(service().act(admin, 'mar', 'approve', { version: 0 })).rejects.toMatchObject({ status: 403, message: 'You submitted this report, so someone else must approve it.' });
    expect((await service().act(rev, 'mar', 'approve', { version: 0 })).report.status).toBe('APPROVED');
  });

  it('the page is told when approval is blocked as their own, and when no one else could approve', async () => {
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'admin', answers: ANSWERS })]);
    clock = new Date('2027-04-03T08:00:00Z');
    let can = (await service().get(admin, 'mar')).can;
    expect(can).toMatchObject({ approve: false, approveBlockedOwn: true });
    expect(can).not.toHaveProperty('noOtherReviewer'); // the named reviewer "rev" can
    const a = (await mem.store.assignments()).find((x) => x.reviewerIds.includes('rev') && x.targets[0]!.kind === 'PROJECT')!;
    await mem.store.updateAssignment(a.id, { ...a, reviewerIds: [] });
    can = (await service().get(admin, 'mar')).can;
    expect(can).toMatchObject({ approve: false, approveBlockedOwn: true, noOtherReviewer: true });
    expect((await service().get(rev, 'mar').catch(() => null))).toBeNull(); // no longer a reviewer
    // Someone else's submission: no flags.
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'sub', answers: ANSWERS })]);
    can = (await service().get(admin, 'mar')).can;
    expect(can.approve).toBe(true);
    expect(can).not.toHaveProperty('approveBlockedOwn');
  });

  it('reopen is for administrators only, needs a reason and counts', async () => {
    await setup([report('mar', { status: 'APPROVED', approvedById: 'rev', figuresFinal: true, figures: figuresWith(2), answers: ANSWERS })]);
    const s = service();
    await expect(s.act(rev, 'mar', 'reopen', { reason: 'Wrong month' })).rejects.toMatchObject({ status: 403 });
    await expect(s.act(sub, 'mar', 'reopen', { reason: 'Wrong month' })).rejects.toMatchObject({ status: 403 });
    await expect(s.act(admin, 'mar', 'reopen', {})).rejects.toMatchObject({ status: 400 });
    const back = await s.act(admin, 'mar', 'reopen', { reason: 'The costs were for April' });
    expect(back.report).toMatchObject({ status: 'RETURNED', reopenCount: 1 });
    // The approved figures stay frozen through a reopen (ruling): only the answers are corrected.
    expect(mem.reports()[0]!.figuresFinal).toBe(true);
    expect(back.figures!.tasks.finished).toBe(2);
    expect(back.figuresNote.kind).toBe('final');
    await expect(s.act(admin, 'mar', 'approve', { version: 0 })).rejects.toMatchObject({ status: 409, code: 'REPORT_STATUS' });
  });

  it('approve and return name the copy the reviewer read: a newer copy is refused (409 REPORT_VERSION)', async () => {
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'sub', answers: ANSWERS, version: 5 })]);
    clock = new Date('2027-04-03T08:00:00Z');
    const s = service();
    const seen = (await s.get(rev, 'mar')).report.version;
    expect(seen).toBe(5);
    // Meanwhile the writer recalls, changes and submits again.
    await s.act(sub, 'mar', 'recall');
    await s.save(sub, 'mar', { answers: { ...ANSWERS, f_cost: 9999 }, version: 5 });
    await s.save(sub, 'mar', { answers: { ...ANSWERS, f_cost: 9998 }, version: 6 });
    await s.act(sub, 'mar', 'submit', { version: 7 });
    const stale = { status: 409, code: 'REPORT_VERSION', message: 'This report changed since you opened it. Reload it to read the latest copy, then try again.' };
    await expect(s.act(rev, 'mar', 'approve', { version: seen })).rejects.toMatchObject(stale);
    await expect(s.act(rev, 'mar', 'return', { reason: 'Please add the costs per floor.', version: seen })).rejects.toMatchObject(stale);
    expect(mem.reports()[0]!.status).toBe('SUBMITTED');
    // No version at all: refused before anything moves.
    await expect(s.act(rev, 'mar', 'approve')).rejects.toMatchObject({ status: 400, message: 'Reload the report and try again.' });
    // The copy they now read: approved.
    expect((await s.act(rev, 'mar', 'approve', { version: 7 })).report.status).toBe('APPROVED');
  });

  it('approve racing a newer save is refused, not approved unseen', async () => {
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'sub', answers: ANSWERS, version: 5 })]);
    clock = new Date('2027-04-03T08:00:00Z');
    mem.raceNextUpdate('mar', { version: 6 });
    await expect(service().act(rev, 'mar', 'approve', { version: 5 })).rejects.toMatchObject({ status: 409, code: 'REPORT_VERSION' });
    expect(mem.reports()[0]!.status).toBe('SUBMITTED');
  });

  it('submit names the copy it was made on: a save landing in between is refused (409 REPORT_VERSION)', async () => {
    const s = service();
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    await expect(s.act(sub, 'mar', 'submit', { version: 0 })).rejects.toMatchObject({ status: 409, code: 'REPORT_VERSION' });
    mem.raceNextUpdate('mar', { version: 2 });
    await expect(s.act(sub, 'mar', 'submit', { version: 1 })).rejects.toMatchObject({ status: 409, code: 'REPORT_VERSION' });
    expect(mem.reports()[0]!.status).toBe('DRAFT');
    await expect(s.act(sub, 'mar', 'submit')).rejects.toMatchObject({ status: 400 });
    expect((await s.act(sub, 'mar', 'submit', { version: 2 })).report.status).toBe('SUBMITTED');
  });

  it('a reopened report keeps its approved figures; re-approval keeps them too (no recompute)', async () => {
    await setup([report('mar', { status: 'APPROVED', approvedById: 'rev', submittedById: 'sub', figuresFinal: true, figures: figuresWith(2), figuresAt: new Date('2027-04-02T06:00:00Z'), answers: ANSWERS })]);
    clock = new Date('2027-04-10T08:00:00Z');
    finished = 7;
    const s = service();
    await s.act(admin, 'mar', 'reopen', { reason: 'The costs were for April' });
    expect((await s.get(sub, 'mar')).figures!.tasks.finished).toBe(2);
    await s.save(sub, 'mar', { answers: { ...ANSWERS, f_cost: 800 }, version: 0 });
    expect(mem.reports()[0]).toMatchObject({ figuresFinal: true, figures: { tasks: { finished: 2 } } });
    await s.act(sub, 'mar', 'submit', { version: 1 });
    expect(mem.reports()[0]).toMatchObject({ figuresFinal: true, figures: { tasks: { finished: 2 } } });
    const again = await s.act(rev, 'mar', 'approve', { version: 1 });
    expect(again.report.status).toBe('APPROVED');
    expect(again.figures!.tasks.finished).toBe(2);
    expect(mem.reports()[0]).toMatchObject({ figuresFinal: true, figuresAt: new Date('2027-04-02T06:00:00Z') });
  });

  it('a reopened report is not flagged overdue (list and page)', async () => {
    await setup([report('mar', { status: 'RETURNED', reopenCount: 1, dueOn: '2027-04-05', answers: ANSWERS }), report('feb', { month: '2027-02', status: 'RETURNED', dueOn: '2027-03-05', answers: ANSWERS })]);
    clock = new Date('2027-05-20T08:00:00Z');
    const s = service();
    expect((await s.list(sub)).map((r) => [r.id, r.overdue])).toEqual([
      ['mar', false],
      ['feb', true],
    ]);
    expect((await s.get(sub, 'mar')).report.overdue).toBe(false);
  });

  it('noOtherReviewer counts only active reviewers', async () => {
    await setup([report('mar', { status: 'SUBMITTED', submittedById: 'admin', answers: ANSWERS })]);
    clock = new Date('2027-04-03T08:00:00Z');
    expect((await service().get(admin, 'mar')).can).not.toHaveProperty('noOtherReviewer');
    mem.patchPerson('rev', { active: false });
    expect((await service().get(admin, 'mar')).can).toMatchObject({ approveBlockedOwn: true, noOtherReviewer: true });
  });

  it('an action that doesn’t fit the status is 409 in words', async () => {
    const s = service();
    await expect(s.act(sub, 'mar', 'recall')).rejects.toMatchObject({ status: 409, message: 'Only a submitted report can be recalled.' });
    await expect(s.act(rev, 'mar', 'startReview')).rejects.toMatchObject({ status: 409 });
  });
});

describe('what a report shows', () => {
  it('training and workload are left out for a reviewer who is not an administrator or Training manager', async () => {
    await setup([report('dmar', { targetKey: 'department:d1', kind: 'DEPARTMENT', projectId: null, departmentId: 'd1' })]);
    const s = service();
    const seen = await s.get(rev, 'dmar');
    expect(seen.figures!.health.counts).toEqual({ GREEN: 1, AMBER: 0, RED: 0 });
    expect(seen.figures).not.toHaveProperty('training');
    expect(seen.figures).not.toHaveProperty('workload');
    expect((await s.get(admin, 'dmar')).figures).toMatchObject({ training: { completionPct: 80 }, workload: { openTasks: 12, people: 5 } });
  });

  it('live figures say “running”, with last month’s answers matched by field id', async () => {
    await setup([report('feb', { month: '2027-02', status: 'APPROVED', answers: { f_cost: 900, f_gone: 'old field' }, figures: figuresWith(2), figuresFinal: true }), report('mar')]);
    const view = await service().get(sub, 'mar');
    expect(view.figuresNote).toEqual({ kind: 'running', upTo: '2027-03-25' });
    expect(view.last).toEqual({ month: '2027-02', answers: { f_cost: 900 }, figures: figuresWith(2) });
    expect(view.can).toMatchObject({ edit: true, submit: true, approve: false, reopen: false });
  });

  it('history labels the system\'s own events "Automatic" and a removed person\'s "Removed person"', async () => {
    const s = service();
    await mem.store.addEvent({ reportId: 'mar', actorId: null, type: 'OPENED' });
    await mem.store.addEvent({ reportId: 'mar', actorId: null, type: 'OPENED', meta: { system: true } });
    await mem.store.addEvent({ reportId: 'mar', actorId: null, type: 'COMMENT', body: 'Please add the photos.' });
    await s.save(sub, 'mar', { answers: ANSWERS, version: 0 });
    expect((await s.history(rev, 'mar')).map((e) => [e.type, e.actorName, e.system])).toEqual([
      ['OPENED', 'Automatic', true],
      ['OPENED', 'Automatic', true],
      ['COMMENT', 'Removed person', false],
      ['SAVED', 'Amal Haddad', false],
    ]);
  });

  it('trends: 12 months of a field, from the reports this person may see', async () => {
    await setup([report('feb', { month: '2027-02', answers: { f_cost: 900 }, figures: figuresWith(2) }), report('mar', { answers: { f_cost: 1200 }, figures: figuresWith(5) })]);
    const s = service();
    const t = await s.trends(rev, 'project:p1', 'f_cost');
    expect(t.months).toHaveLength(12);
    expect(t.months.at(-1)).toBe('2027-03');
    expect(t.values.slice(-2)).toEqual([900, 1200]);
    expect((await s.trends(rev, 'project:p1', 'auto:tasks.finished')).values.slice(-2)).toEqual([2, 5]);
  });

  it('files: only for a FILE field, at most 10, served through the service with the private headers', async () => {
    const s = service();
    await expect(s.uploadFile(sub, 'mar', 'f_cost', { filename: 'a.pdf', mimeType: 'application/pdf', content: PDF })).rejects.toMatchObject({ status: 400 });
    await expect(s.uploadFile(sub, 'mar', 'f_files', { filename: 'evil.pdf', mimeType: 'application/pdf', content: Buffer.from('MZ not a pdf') })).rejects.toMatchObject({ status: 400 });
    const up = await s.uploadFile(sub, 'mar', 'f_files', { filename: 'site.pdf', mimeType: 'application/pdf', content: PDF });
    expect([...files.files.keys()][0]).toMatch(/^reports\//);
    const got = await s.readFile(rev, 'mar', up.id);
    expect(got.content.equals(PDF)).toBe(true);
    expect(got.headers).toMatchObject({ 'Content-Type': 'application/pdf', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    await s.save(sub, 'mar', { answers: { ...ANSWERS, f_files: [up.id] }, version: 0 });
    expect((await s.get(sub, 'mar')).answers.f_files).toEqual([up.id]);
    await s.removeFile(sub, 'mar', up.id);
    expect(files.files.size).toBe(0);
    expect((await s.get(sub, 'mar')).answers.f_files).toEqual([]);
    for (let i = 0; i < 10; i++) await s.uploadFile(sub, 'mar', 'f_files', { filename: `p${i}.pdf`, mimeType: 'application/pdf', content: PDF });
    await expect(s.uploadFile(sub, 'mar', 'f_files', { filename: 'p11.pdf', mimeType: 'application/pdf', content: PDF })).rejects.toMatchObject({ status: 400, message: 'A field can have at most 10 files.' });
  });

  it('list: one project’s own reports, whatever company is picked, and still only for who may see them', async () => {
    await setup([report('mar'), report('dep', { targetKey: 'department:d1', kind: 'DEPARTMENT', projectId: null, departmentId: 'd1' } as Partial<MemoryReportSeed>)]);
    const s = service();
    expect((await s.list(sub, { projectId: 'p1' })).map((r) => r.id)).toEqual(['mar']);
    expect((await s.list({ ...sub, pick: 'co-other' }, { projectId: 'p1' })).map((r) => r.id)).toEqual(['mar']);
    expect(await s.list({ id: 'member', roles: ['EMPLOYEE'] } as typeof sub, { projectId: 'p1' })).toEqual([]);
  });

  it('list: mine / review scopes and the overdue flag', async () => {
    await setup([report('feb', { month: '2027-02', status: 'DRAFT', dueOn: '2027-03-05' }), report('mar', { status: 'SUBMITTED' })]);
    const s = service();
    expect((await s.list(sub, { scope: 'mine' })).map((r) => [r.id, r.overdue])).toEqual([
      ['mar', false],
      ['feb', true],
    ]);
    expect((await s.list(rev, { scope: 'mine' })).map((r) => r.id)).toEqual([]);
    expect((await s.list(rev, { scope: 'review' })).map((r) => r.id)).toEqual(['mar', 'feb']);
    expect((await s.list(admin, { scope: 'review' })).map((r) => r.id)).toEqual(['mar']);
    expect((await s.list(admin, { month: '2027-02' })).map((r) => r.name)).toEqual(['Contoso HQ']);
  });

  it('list: a picked company narrows an administrator to that company\'s targets', async () => {
    await setup([report('mar', { status: 'SUBMITTED' })]);
    const s = service();
    expect((await s.list({ ...admin, pick: 'co-c' })).map((r) => r.id)).toEqual(['mar']);
    // A project in two companies is listed under each of them (not only its main one), and under no other.
    expect((await s.list({ ...admin, pick: 'co-f' })).map((r) => r.id)).toEqual(['mar']);
    expect(await s.list({ ...admin, pick: 'co-other' })).toEqual([]);
    // Opening the one report ignores the pick.
    expect((await s.get({ ...admin, pick: 'co-f' }, 'mar')).report.id).toBe('mar');
  });
});
