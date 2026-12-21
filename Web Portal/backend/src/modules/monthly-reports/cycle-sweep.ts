/**
 * Monthly reports (design §4, §7): the cycle sweep. Run every 15 minutes under the `monthly-reports-sweep` job lock
 * (and safe if two servers run it at once: every write is claimed first).
 *
 *   1. Opening. For each target of an active assignment that is live (project not archived or deleted, department
 *      active), the CURRENT cycle (the latest month whose opening day has come) opens when the assignment's start month
 *      has been reached: the report is written with a frozen copy of the template's current version, its OPENED event
 *      and the template marked used, with `createMany skipDuplicates` on UNIQUE(targetKey, month), so a second run, a
 *      second server or a restart creates nothing. A server that was down opens only the current cycle; if the due day
 *      has already passed it is `openedLate` and gets neither overdue nor weekly notices. When a target has a current
 *      and a future assignment, `pickAssignment` chooses by month (the replaced one serves its months up to the new start).
 *   2. Reminders (`reminderKeys`): open, due 3 / 1 / 0, overdue, weekly, review-wait. Each key is claimed in reminder_logs
 *      before it is sent, so each goes once. Nothing is sent before the company's working hours begin.
 *      Notices go in batches of 50, the pauses adding up to no more than `spreadMs`.
 *   3. `consolidate()` (the management report's automatic build), when the caller gave one.
 * With no assignments and no open reports the sweep reads and writes nothing else.
 */
import { todayKey } from '../../lib/due-date';
import { minutesOf, zonedClock, type WorkCalendar, type WorkHours } from '../../lib/working-days';
import { currentCycle, dueOn as dueOnOf } from './cycle-rules';
import type { FiguresSource } from './report-figures';
import type { ReportNoticeOut } from './report-service';
import type { AssignmentRow, ReportRow, ReportStatusValue, ReportStore, TargetCompany } from './report-store';
import { monthName, reportNotice } from './report-words';
import { pickAssignment } from './setup-service';
import { OWED, reminderKeys, type Reminder } from './status-rules';

export const BATCH_SIZE = 50;

export interface CycleSweepRules {
  calendar: WorkCalendar;
  hours: WorkHours;
}

export interface CycleSweepDeps {
  store: ReportStore;
  /** Not used by the sweep itself: figures are worked out when a report is read or saved. */
  figures?: FiguresSource;
  notify(n: ReportNoticeOut, opts?: Record<string, never>): Promise<unknown>;
  /** A company's rules (calendar and working hours); null: the site's. */
  rules(companyId: string | null): Promise<CycleSweepRules>;
  /** The site's time zone. */
  zone: string;
  now(): Date;
  sleep(ms: number): Promise<void>;
  /** About how long a large run is spread over (ms). */
  spreadMs: number;
  stopping?(): boolean;
  /** Claim a reminder key (false: already claimed). */
  claimKey(key: string): Promise<boolean>;
  /** The management report's automatic build (Task 7). */
  consolidate?(): Promise<void>;
  logger?: { error(msg: string, ctx?: Record<string, unknown>): void; info?(msg: string, ctx?: Record<string, unknown>): void };
}

const WAITING: readonly ReportStatusValue[] = ['SUBMITTED', 'UNDER_REVIEW'];
const unique = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

interface Send {
  reminder: Reminder;
  report: ReportRow;
  target: string;
}

export function createCycleSweep(d: CycleSweepDeps) {
  const fail = (what: string, ctx: Record<string, unknown>) => (err: unknown) => d.logger?.error(`monthly reports sweep: ${what} failed`, { err, ...ctx });

  async function run(): Promise<{ opened: number; reminded: number }> {
    const at = d.now();
    const today = todayKey(d.zone, at);
    const minutes = zonedClock(at, d.zone).minutes;
    const ruleCache = new Map<string, Promise<CycleSweepRules>>();
    const rulesOf = (companyId: string | null) => {
      const key = companyId ?? '';
      let r = ruleCache.get(key);
      if (!r) ruleCache.set(key, (r = d.rules(companyId)));
      return r;
    };

    const all = await d.store.assignments();
    const opened = await open(all.filter((a) => a.active), today, rulesOf);
    const reminded = await remind(all, today, minutes, rulesOf);
    if (d.consolidate) await d.consolidate().catch(fail('consolidation', {}));
    if (opened || reminded) d.logger?.info?.('Monthly reports swept', { day: today, opened, reminded });
    return { opened, reminded };
  }

  /** Which of these targets may be reported on: live projects and active departments. */
  async function liveTargets(keys: string[]): Promise<Set<string>> {
    const ids = (prefix: string) => keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
    const [projectIds, departmentIds] = [ids('project:'), ids('department:')];
    const [projects, departments] = await Promise.all([projectIds.length ? d.store.projects(projectIds) : [], departmentIds.length ? d.store.departments(departmentIds) : []]);
    return new Set([...projects.filter((p) => p.live).map((p) => `project:${p.id}`), ...departments.filter((x) => x.active).map((x) => `department:${x.id}`)]);
  }

  async function open(active: AssignmentRow[], today: string, rulesOf: (c: string | null) => Promise<CycleSweepRules>): Promise<number> {
    if (active.length === 0) return 0;
    const targets = new Map<string, { kind: 'PROJECT' | 'DEPARTMENT'; id: string }>();
    for (const a of active) for (const t of a.targets) targets.set(t.targetKey, { kind: t.kind, id: t.id });
    const keys = [...targets.keys()];
    const [live, companies] = await Promise.all([liveTargets(keys), d.store.targetCompanies(keys)]);
    const templates = new Map<string, Awaited<ReturnType<ReportStore['template']>>>();
    let opened = 0;
    for (const [key, target] of targets) {
      if (!live.has(key)) continue;
      try {
        // The candidate cycles: each active assignment's current month, where it is the one that month follows.
        let best: { a: AssignmentRow; month: string } | null = null;
        for (const a of active) {
          if (!a.targets.some((t) => t.targetKey === key)) continue;
          const month = currentCycle(today, a.openDay);
          if (month < a.startMonth || pickAssignment(active, key, month)?.id !== a.id) continue;
          if (!best || month > best.month) best = { a, month };
        }
        if (!best) continue;
        const { a, month } = best;
        if (!templates.has(a.templateId)) templates.set(a.templateId, await d.store.template(a.templateId));
        const tpl = templates.get(a.templateId);
        if (!tpl) continue;
        const rules = await rulesOf((companies.get(key) as TargetCompany | undefined)?.companyId ?? null);
        const due = dueOnOf(month, a.dueDay, rules.calendar);
        const late = today > due;
        const made = await d.store.createReport(
          {
            assignmentId: a.id,
            targetKey: key,
            kind: target.kind,
            projectId: target.kind === 'PROJECT' ? target.id : null,
            departmentId: target.kind === 'DEPARTMENT' ? target.id : null,
            month,
            templateId: tpl.id,
            templateVersion: tpl.version,
            structure: structuredClone(tpl.sections),
            lang: tpl.lang,
            // The day it actually opened: the opening day itself, or the day a server that was down caught up.
            openedOn: today,
            dueOn: due,
            openedLate: late,
          },
          { actorId: null, type: 'OPENED', meta: { openedLate: late, system: true } },
        );
        if (made) opened++;
      } catch (err) {
        fail('opening', { targetKey: key })(err);
      }
    }
    return opened;
  }

  async function remind(all: AssignmentRow[], today: string, minutes: number, rulesOf: (c: string | null) => Promise<CycleSweepRules>): Promise<number> {
    const reports = await d.store.reports({ statuses: [...OWED, ...WAITING] });
    if (reports.length === 0) return 0;
    const byId = new Map(all.map((a) => [a.id, a]));
    const keys = unique(reports.map((r) => r.targetKey));
    const [live, companies] = await Promise.all([liveTargets(keys), d.store.targetCompanies(keys)]);
    const staff = new Set(
      (await d.store.people(unique(reports.flatMap((r) => { const a = byId.get(r.assignmentId); return a ? [...a.submitterIds, ...a.reviewerIds] : []; })))).filter((p) => p.active && !p.client).map((p) => p.id),
    );
    const managers = new Map<string, string[]>();
    const sends: Send[] = [];
    for (const r of reports) {
      try {
        const a = byId.get(r.assignmentId);
        const target = companies.get(r.targetKey);
        if (!a || !a.active || !a.targets.some((t) => t.targetKey === r.targetKey) || !target || !live.has(r.targetKey)) continue;
        const rules = await rulesOf(target.companyId);
        let reviewerIds = [...a.reviewerIds];
        if (a.reviewManagers && !target.shared && target.companyId) {
          if (!managers.has(target.companyId)) managers.set(target.companyId, await d.store.companyManagers(target.companyId));
          reviewerIds = unique([...reviewerIds, ...managers.get(target.companyId)!]);
        }
        const people = { submitters: a.submitterIds.filter((u) => staff.has(u)), reviewers: reviewerIds.filter((u) => staff.has(u) || !a.reviewerIds.includes(u)) /* company Managers come already filtered (active staff) */ };
        const submissionNo = WAITING.includes(r.status) ? await d.store.countEvents(r.id, 'SUBMITTED') : 0;
        const hourOk = minutes >= minutesOf(rules.hours.start);
        const due = reminderKeys(
          { id: r.id, openedOn: r.openedOn, dueOn: r.dueOn, openedLate: r.openedLate, reopenCount: r.reopenCount, status: r.status, submittedAt: r.submittedAt ? todayKey(d.zone, r.submittedAt) : null, submissionNo },
          today,
          rules.calendar,
          people,
          hourOk,
        );
        for (const reminder of due) sends.push({ reminder, report: r, target: target.name });
      } catch (err) {
        fail('reminders', { reportId: r.id })(err);
      }
    }
    if (sends.length === 0) return 0;

    // Batches of 50; the pauses between them add up to no more than the spread.
    const batches = Math.ceil(sends.length / BATCH_SIZE);
    const pause = batches > 1 ? Math.floor(d.spreadMs / (batches - 1)) : 0;
    let reminded = 0;
    for (let i = 0; i < batches; i++) {
      if (i > 0) {
        if (d.stopping?.()) break;
        if (pause > 0) await d.sleep(pause);
      }
      for (const s of sends.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE)) {
        try {
          if (!(await d.claimKey(s.reminder.key))) continue;
          const words = reportNotice(s.reminder.type, { target: s.target, month: monthName(s.report.month), due: s.report.dueOn });
          await d.notify({ userId: s.reminder.userId, type: s.reminder.type, ...words, entityType: 'monthly-report', entityId: s.report.id, projectId: s.report.kind === 'PROJECT' ? s.report.projectId : null });
          reminded++;
        } catch (err) {
          fail('notice', { key: s.reminder.key })(err);
        }
      }
    }
    return reminded;
  }

  /** Opens what is due to be open now (an assignment was just saved): as `run` does, with no reminders or building. */
  async function openDue(): Promise<number> {
    const ruleCache = new Map<string, Promise<CycleSweepRules>>();
    const rulesOf = (companyId: string | null) => {
      const key = companyId ?? '';
      let r = ruleCache.get(key);
      if (!r) ruleCache.set(key, (r = d.rules(companyId)));
      return r;
    };
    return open((await d.store.assignments()).filter((a) => a.active), todayKey(d.zone, d.now()), rulesOf);
  }

  return { run, openDue };
}

export type CycleSweep = ReturnType<typeof createCycleSweep>;
