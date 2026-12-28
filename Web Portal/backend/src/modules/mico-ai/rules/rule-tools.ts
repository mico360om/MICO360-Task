import { z } from 'zod';
import { dueDayKey, todayKey } from '../../../lib/due-date';
import { normalizeForSearch } from '../../search/text-normalize';
import { isTaskLate, isTaskDone } from '../../tasks/task-status';
import { DELETE_NOT_ALLOWED, DELETE_SERIES_NOT_ALLOWED, mayDeleteSeries, mayDeleteTask } from '../../tasks/task-delete-rule';
import { APPROVAL_WORDS, SUPER_URGENT_WORDS } from '../../tasks/task-service';
import { boardDateKey } from '../../tasks/board-date';
import { NOT_STARTED_STAGES } from '../../tasks/start-early';
import { PROJECT_ARCHIVED_MESSAGE, TASK_ARCHIVED_MESSAGE } from '../../companies/archive-guard';
import { projectArchived } from '../../companies/project-archive';
import { policyKindOfType, type PolicyKind } from '../../notify-policy/policy';
import { REASON_GROUP } from '../../dashboard/priorities';
import { isCompanyManagerRoles } from '../../auth/company-manager';
import { matchProject } from '../mico-ai-resolve';
import type { ToolInfo } from '../mico-ai-loop';
import type { ResultColumn, ResultRow, SourceRef, ToolResult } from '../mico-ai-types';
import type { AiProjectRec, MicoAiDataPort, Viewer } from '../mico-ai-data';
import { levelAtLeast, levelOf, mayRead, type RuleLevel } from './rule-access';
import { RULE_GUIDE, ruleById, type RuleEntry, type Words } from './rule-guide';
import type { MicoAiRulesPort, RulePerson, RuleTaskFacts } from './rules-port';

/**
 * MICO AI's rule lookups (owner, 17 Dec 2026): why the system behaves as it does, for the person asking and
 * only within their access. Every lookup checks the person first — their role level (rule-access.ts), the
 * project-access rule, `canManageProject` — in the server, never trusting the model; the answers come from the
 * app's own rule functions (the delete rule, isTaskLate, the notification policy, the health rule…). Anything
 * above the person's level comes back as `notForYou` with the people who manage it, and nothing else.
 */

export const RULE_TOOL_NAMES = ['explain_rule', 'my_access', 'why_task', 'why_notified', 'why_project_health', 'setting_explained', 'who_to_ask'] as const;
export type RuleToolName = (typeof RULE_TOOL_NAMES)[number];
export const isRuleTool = (name: string): name is RuleToolName => (RULE_TOOL_NAMES as readonly string[]).includes(name);

const words = (max = 200) => z.string().trim().min(1).max(max);
const SCHEMAS: Record<RuleToolName, z.ZodType> = {
  explain_rule: z.object({ topic: words() }),
  my_access: z.object({}),
  why_task: z.object({ task: words(120) }),
  why_notified: z.object({
    notice: words(191).optional(),
    channel: z.preprocess((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v), z.enum(['bell', 'sms', 'email'])).optional(),
    text: words().optional(),
  }),
  why_project_health: z.object({ project: words(120) }),
  setting_explained: z.object({ setting: words(), project: words(120).optional() }),
  who_to_ask: z.object({ topic: words().optional(), project: words(120).optional() }),
};

const CATALOGUE: Record<RuleToolName, Omit<ToolInfo, 'name'>> = {
  explain_rule: { purpose: 'How a rule, workflow or permission works, for this user’s role.', args: '{"topic": words}', step: () => 'Checking the rules…' },
  my_access: { purpose: 'The user’s role, companies and role on each project.', args: '{}', step: () => 'Checking your access…' },
  why_task: { purpose: 'One task: can the user edit, move, delete, complete or approve it and why not; why overdue; where it came from; Board; My Priorities.', args: '{"task": key}', step: () => 'Checking the task’s rules…' },
  why_notified: { purpose: 'Why the user got one of their own notices, texts or emails, and how to change it.', args: '{"notice"?: id, "channel"?: "bell"|"sms"|"email", "text"?}', step: () => 'Checking your notifications…' },
  why_project_health: { purpose: 'Why a project is red, amber or green.', args: '{"project": name|code}', step: () => 'Checking the project’s health…' },
  setting_explained: { purpose: 'What a setting does; its value only if the user can change it.', args: '{"setting": words, "project"?}', step: () => 'Checking the setting…' },
  who_to_ask: { purpose: 'Who to ask: a project’s managers, or the company’s administrators and Managers.', args: '{"topic"?, "project"?}', step: () => 'Finding who to ask…' },
};

/** Said by a lookup the model should hear (nothing the person can see by that name…). */
export class RuleProblem extends Error {}

type Out = Omit<ToolResult, 'id' | 'truncated'>;
type Lang = 'en' | 'ar';
const say = (w: Words, lang: Lang) => (lang === 'ar' ? w.ar : w.en);
const names = (people: RulePerson[]) => people.map((p) => p.name).filter(Boolean);
const ROLE_WORD: Record<RuleLevel, string> = { everyone: 'Employee', project_manager: 'Employee who runs projects', manager: 'Manager', admin: 'Administrator' };

// ── What each notice type is (the Notifications settings' kinds) ──────────────────────
/** Plain words for each kind of notice (drift: every kind of the notification policy has words). */
export const KIND_WORDS: Record<PolicyKind, string> = {
  assigned: 'you were assigned a task',
  dueSoon: 'a task of yours is due soon (its reminder schedule)',
  reminders: 'a reminder set on a task for you',
  overdue: 'a task of yours is overdue (its reminder schedule)',
  escalation: 'an overdue or blocked task in a project you run (escalation step 1)',
  escalationAdmin: 'an overdue task or approval waiting too long (escalation step 2, to administrators or chosen people)',
  approvals: 'a task is waiting for your approval (or a client sign-off)',
  approvalWaiting: 'an approval has been waiting too long',
  inactivity: 'a started task has had no activity',
  mentions: 'someone @mentioned you',
  comments: 'a new comment on a task you follow',
  status: 'a task you follow changed status (or an automatic rule told you)',
  projectAdded: 'you were added to a project',
  meetings: 'a meeting reminder or room notice',
  training: 'a training course notice: a course assigned to you, due soon or overdue, or a reminder an administrator or Training manager sent you (at most one a day about the same course); mandatory courses that are due soon or overdue also come by email unless you or an administrator turned those emails off',
  appreciation: 'someone appreciated you',
  readyToStart: 'the last earlier task of a task assigned to you was finished, so it is ready to start',
  birthdayGreeting: 'your own birthday greeting, on your birthday',
  birthdays: 'the daily list of colleagues’ birthdays (people close to you; everyone in a company that chose to tell the whole company), and an administrator’s request to add your own',
  monthlyReports: 'a monthly report notice: a report opened, due, overdue, submitted, waiting for your review, returned, approved or reopened, or a management report ready, (administrators) waiting for approval before it can be sent, or (the Manager who asked for the approval) approved',
  profileReminders: 'your own profile is missing something (name, designation, mobile number, photo or birthday): in the bell only, first after 3 days, then weekly on a working day until it is complete; nothing is ever blocked because of it',
  learning: 'a reminder to go on with a course you were given or started, or a well-done message: at most one a day, never on a day off, in quiet hours or during Pause; you choose the goal, how often and the time, and an administrator cannot make it required',
};
const OTHER_TYPES: Record<string, string> = {
  CHAT_MESSAGE: 'a direct chat message to you',
  MICO_AI_ANSWER: 'MICO AI finished an answer you asked for',
  MICO_AI_FAILED: 'MICO AI could not finish an answer you asked for',
  AI_DRAFT_READY: 'an AI draft you asked for is ready',
  TASK_DIGEST: 'your task digest',
};
/** Text message kinds (drift: every SMS kind has words). */
export const SMS_WORDS: Record<string, string> = {
  ASSIGNED: 'you were assigned a Super Urgent task',
  BECAME: 'a task assigned to you became Super Urgent',
  BEFORE: 'a Super Urgent task of yours is nearly due',
  OVERDUE: 'a Super Urgent task of yours is overdue',
  MEETING: 'a meeting you are invited to starts soon',
  SIGNIN: 'your sign-in code',
  APPROVAL: 'an approval has been waiting for you',
  URGENT_OVERDUE: 'an Urgent task of yours is overdue',
  SYSTEM: 'a system alert for administrators',
  RULE: 'an automatic rule’s text message',
  REMIND: 'a reminder someone on the task sent you',
  TEST: 'a test message sent from the SMS settings',
};
const EMAIL_WORDS: Record<string, string> = {
  'task-assigned': 'you were assigned a task',
  'daily-pending': 'your daily task email',
  otp: 'your sign-in code',
  welcome: 'your welcome email',
  'task-reminder': 'a reminder someone on the task sent you',
  'course-reminder': 'a reminder to finish your courses',
  'birthday-greeting': 'your birthday greeting',
};


export interface RuleToolsDeps {
  data: MicoAiDataPort;
  rules: MicoAiRulesPort;
  timeZone: string;
  now?: () => Date;
}

export function createRuleTools({ data, rules, timeZone, now = () => new Date() }: RuleToolsDeps) {
  const catalogue: ToolInfo[] = RULE_TOOL_NAMES.map((name) => ({ name, ...CATALOGUE[name] }));

  /** Who is asking: their level, language, companies, and the people who lead their companies. */
  async function scopeOf(viewer: Viewer) {
    const facts = await rules.viewerFacts(viewer);
    const level = levelOf(viewer.roles, facts.runsProjectIds);
    const lang: Lang = viewer.lang === 'ar' ? 'ar' : 'en';
    let leads: { admins: RulePerson[]; managers: RulePerson[] } | null = null;
    const companyLeads = async () => (leads ??= await rules.companyLeads(facts.companies.map((c) => c.id)));
    const visible = facts.visibleProjectIds;
    const sees = (projectId: string) => visible === null || visible.includes(projectId);
    return { viewer, facts, level, lang, companyLeads, sees, admin: viewer.roles.includes('ADMIN') };
  }
  type Scope = Awaited<ReturnType<typeof scopeOf>>;

  /** Who manages something above the person's level: their companies' administrators (and Managers when it is theirs). */
  async function managedBy(s: Scope, audience: RuleLevel) {
    const l = await s.companyLeads();
    const people = audience === 'admin' ? l.admins : [...l.admins, ...l.managers];
    return { managedBy: names(people), say: people.length ? 'Managed by your administrators. Ask them.' : 'Managed by your administrators.' };
  }

  const pageRef = (e: RuleEntry, s: Scope): SourceRef | null =>
    e.where && levelAtLeast(s.level, e.where.level) ? { type: 'page', id: e.id, label: say(e.where.label, s.lang), url: e.where.url } : null;
  const taskRef = (t: Pick<RuleTaskFacts, 'id' | 'key'>): SourceRef => ({ type: 'task', id: t.id, label: t.key, url: `?task=${t.id}` });
  const projectRef = (p: Pick<AiProjectRec, 'id' | 'name'>): SourceRef => ({ type: 'project', id: p.id, label: p.name, url: `/projects/${p.id}` });

  /** The guide's entries for some words, best first (id, keywords, title). */
  function matchEntries(topic: string): Array<{ e: RuleEntry; score: number }> {
    const q = normalizeForSearch(topic);
    if (!q) return [];
    const scored = RULE_GUIDE.map((e) => {
      let score = 0;
      if (q.includes(normalizeForSearch(e.id.replace(/-/g, ' ')))) score += 3;
      for (const k of e.keywords) {
        const n = normalizeForSearch(k);
        if (n && (q.includes(n) || (n.length > 4 && n.includes(q)))) score += 1 + n.split(' ').length;
      }
      for (const w of [e.title.en, e.title.ar]) if (normalizeForSearch(w) === q) score += 5;
      return { e, score };
    });
    return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  }

  /** The asker's visible projects (by name, code or number) — never one outside their scope. */
  async function resolveProject(s: Scope, said: string): Promise<AiProjectRec> {
    const ids = await data.accessibleProjectIds(s.viewer);
    const projects = (await data.projects(ids)).filter((p) => ids === null || ids.includes(p.id));
    const m = matchProject(projects, said);
    if ('found' in m) return m.found;
    if ('several' in m) throw new RuleProblem(`Several projects match “${said}”: ${m.several.slice(0, 6).map((p) => `${p.name} (${p.code})`).join(', ')}. Ask which one.`);
    throw new RuleProblem(`No project you can see matches “${said}”.`);
  }

  const RULE_COLUMNS: ResultColumn[] = [
    { key: 'rule', label: 'Rule' },
    { key: 'explanation', label: 'Explanation' },
  ];

  // ── The lookups ──────────────────────────────────────────────────────────────
  const run: Record<RuleToolName, (s: Scope, a: Record<string, unknown>) => Promise<Out>> = {
    async explain_rule(s, a) {
      const topic = String(a.topic);
      const found = matchEntries(topic);
      const readable = found.filter((x) => mayRead(x.e.audience, s.level)).slice(0, 3);
      const best = readable[0]?.score ?? 0;
      // Above the person's level: only that it exists and who manages it — never its words.
      const hidden = found.filter((x) => !mayRead(x.e.audience, s.level) && x.score >= best).slice(0, 2);
      const notForYou = [];
      for (const x of hidden) notForYou.push({ topic: say(x.e.title, s.lang), ...(await managedBy(s, x.e.audience)) });
      const rows: ResultRow[] = readable.map(({ e }) => ({ ref: null, values: { rule: say(e.title, s.lang), explanation: say(e.text, s.lang) } }));
      const refs = readable.map(({ e }) => pageRef(e, s)).filter((r): r is SourceRef => !!r);
      // The full words, a sentence each: the loop cuts long strings for the model, never a list's short items.
      const details: Record<string, unknown> = readable.length ? { explained: readable.map(({ e }) => ({ rule: say(e.title, s.lang), sentences: sentences(say(e.text, s.lang)) })) } : {};
      if (notForYou.length) details.notForYou = notForYou;
      if (!rows.length && !notForYou.length) {
        details.nothingCovers = 'No rule in the guide covers this. Say so plainly and do not guess.';
        details.topicsYouCanAsk = RULE_GUIDE.filter((e) => mayRead(e.audience, s.level)).map((e) => say(e.title, s.lang));
      }
      return { tool: 'explain_rule', args: a, title: `Rules about “${topic.slice(0, 60)}”`, columns: RULE_COLUMNS, rows, total: rows.length, details, detailRefs: refs };
    },

    async my_access(s, a) {
      const ids = await data.accessibleProjectIds(s.viewer);
      const [projects, members] = await Promise.all([data.projects(ids), data.memberships(ids)]);
      const runs = new Set(s.facts.runsProjectIds);
      const visible = projects.filter((p) => ids === null || ids.includes(p.id)).sort((x, y) => x.name.localeCompare(y.name));
      const roleOn = (p: AiProjectRec) => {
        const mine = members.find((m) => m.projectId === p.id && m.userId === s.viewer.userId);
        if (p.ownerId === s.viewer.userId) return 'Owner';
        if (p.managerId === s.viewer.userId || mine?.role === 'MANAGER') return 'Manager';
        if (mine) return runs.has(p.id) ? 'Member (runs it as a company Manager)' : 'Member';
        if (s.admin) return 'Administrator (not on the team)';
        return runs.has(p.id) ? 'Runs it as a company Manager' : 'Can see it';
      };
      const rows = visible.slice(0, 60).map((p): ResultRow => ({ ref: projectRef(p), values: { project: p.name, yourRole: roleOn(p), runsIt: runs.has(p.id) || s.admin ? 'Yes' : 'No' } }));
      return {
        tool: 'my_access',
        args: a,
        title: 'Your access',
        columns: [
          { key: 'project', label: 'Project' },
          { key: 'yourRole', label: 'Your role' },
          { key: 'runsIt', label: 'Runs it' },
        ],
        rows,
        total: visible.length,
        details: {
          role: ROLE_WORD[s.level],
          accountRoles: s.viewer.roles,
          companies: s.facts.companies.map((c) => c.name),
          seesEveryProject: ids === null,
          note: s.level === 'admin' ? 'Administrators may see and run every project.' : isCompanyManagerRoles(s.viewer.roles) ? 'As a Manager you run every project of your own companies.' : 'You see the projects of your companies you are on the team of.',
        },
      };
    },

    async why_task(s, a) {
      const said = String(a.task).replace(/^task:/, '').trim();
      const ids = await data.accessibleProjectIds(s.viewer);
      // The person's own scope first, then the task routes' object check.
      const id = (await data.findTask(ids, said))?.id ?? (await rules.findTaskId(said));
      if (!id || !(await rules.canViewTask(s.viewer, id))) throw new RuleProblem(`No task you can see matches “${said}”.`);
      const t = await rules.taskFacts(id);
      if (!t) throw new RuleProblem(`No task you can see matches “${said}”.`);
      const me = s.viewer.userId;
      const mayManage = await rules.canManageProject(s.viewer, t.projectId);
      const closed = t.projectArchived || projectArchived({ status: t.projectStatus });
      const done = isTaskDone({ columnCategory: t.column.category, completedAt: t.completedAt });
      const blocked = closed ? PROJECT_ARCHIVED_MESSAGE : t.archivedAt ? TASK_ARCHIVED_MESSAGE : null;
      const row = (action: string, allowed: string, why: string): ResultRow => ({ ref: null, values: { action, allowed, why } });
      const yes = 'Yes';
      const no = 'No';
      const rows: ResultRow[] = [];
      rows.push(row('Edit', blocked ? no : yes, blocked ?? 'Anyone who can open a task can edit it.'));
      // Task dependencies (warn only): a task not started yet (Backlog, To Do or Blocked) whose earlier tasks aren't all finished.
      if (!done && !blocked && NOT_STARTED_STAGES.includes(t.column.category) && rules.earlierOf) {
        const e = await rules.earlierOf(s.viewer, t.id);
        if (e.keys.length || e.hidden) {
          const named = e.keys.join(', ');
          const unseen = e.hidden ? `${e.hidden} earlier task${e.hidden === 1 ? '' : 's'} you can’t see` : '';
          rows.push(row('Start (move to In Progress)', 'Yes, with a warning', `Earlier tasks aren’t finished yet: ${[named, unseen].filter(Boolean).join(' and ')}. You may start anyway; it is recorded in the task’s activity.`));
        }
      }
      if (!done) {
        const needs = t.needsApproval && !mayManage;
        rows.push(row('Complete (move to Done)', blocked ? no : needs ? 'Yes, then it waits for approval' : yes, blocked ?? (needs ? 'This task needs approval and you can’t approve it: it waits in Review until an approver approves it.' : t.needsApproval ? 'You can approve it, so finishing it approves it.' : 'Anyone who can open it can finish it.')));
      }
      rows.push(
        row(
          'Approve or send back',
          t.needsApproval && mayManage && !blocked ? yes : no,
          !t.needsApproval ? 'This task doesn’t need approval.' : blocked ?? (mayManage ? 'You run this project, so you are one of its approvers.' : APPROVAL_WORDS.notApprover),
        ),
      );
      const canDelete = mayDeleteTask({ viewerId: me, mayManage, createdById: t.createdById, assigneeIds: t.assigneeIds });
      rows.push(row('Delete', canDelete ? yes : no, canDelete ? 'You may delete tasks here and you created it or are its only assignee.' : mayManage ? DELETE_NOT_ALLOWED : 'Only administrators and the people who run this project can delete its tasks.'));
      if (t.repeating) {
        const series = mayDeleteSeries({ viewerId: me, mayManage, seriesCreatorId: t.createdById });
        rows.push(row('Delete the entire series', series ? yes : no, series ? 'You created this repeating task.' : DELETE_SERIES_NOT_ALLOWED));
      }
      rows.push(
        row(
          'Move to another project',
          closed ? no : s.admin ? yes : mayManage ? 'Yes, into open projects you also run' : no,
          closed ? PROJECT_ARCHIVED_MESSAGE : s.admin ? 'Administrators may move any task into an open project.' : mayManage ? 'You run this project; you must also run the project you move it to.' : `You need to run ${t.projectName} and the project you move it to.`,
        ),
      );
      rows.push(row('Merge with other tasks', mayManage && !blocked ? yes : no, blocked ?? (mayManage ? 'You run this project (every project involved must be one you run).' : `You need to manage ${t.projectName} to merge its tasks.`)));
      rows.push(row('Set or remove Super Urgent', mayManage && !blocked ? yes : no, blocked ?? (mayManage ? 'You run this project.' : SUPER_URGENT_WORDS.set)));

      // Why it is (or isn't) overdue — isTaskLate, the rule every list uses.
      const due = dueDayKey(t.dueDate, timeZone);
      const late = !t.archivedAt && isTaskLate({ dueDate: t.dueDate, columnCategory: t.column.category, completedAt: t.completedAt, approvalRequestedAt: t.approvalRequestedAt }, timeZone, now());
      const today = todayKey(timeZone, now());
      const overdue = late
        ? `Overdue: it is not done and its due day (${due}) is before today (${today}, company time).`
        : t.archivedAt
          ? 'Not overdue: it is archived.'
          : done
            ? 'Not overdue: it is done.'
            : t.approvalRequestedAt
              ? 'Not overdue: it is waiting for approval.'
              : due
                ? `Not overdue: it is due ${due}.`
                : 'Not overdue: it has no due date.';

      const board = boardOf(t, done, today, await rules.carryForwardOn());
      const origin = await originOf(s, t);
      const priority = rules.priorityOf ? await rules.priorityOf(s.viewer, t.id) : null;
      const managers = await rules.projectManagers(t.projectId);
      return {
        tool: 'why_task',
        args: a,
        title: `${t.key}: what you can do and why`,
        columns: [
          { key: 'action', label: 'Action' },
          { key: 'allowed', label: 'Allowed for you' },
          { key: 'why', label: 'Why' },
        ],
        rows,
        total: rows.length,
        details: {
          task: { key: t.key, title: t.title, project: t.projectName, status: t.column.name, youRunThisProject: mayManage },
          overdue,
          approval: t.needsApproval ? (t.approvalRequestedAt ? `Waiting for approval since ${dueDayKey(t.approvalRequestedAt, timeZone)}.` : t.approvedAt ? 'Approved.' : 'Needs approval when it is finished.') : 'Doesn’t need approval.',
          cameFrom: origin,
          board,
          myPriorities: priority
            ? { onTheList: true, position: priority.position, group: priority.group, why: reasonWords(priority.reason), alsoBecause: priority.also.map(reasonWords) }
            : rules.priorityOf
              ? { onTheList: false, why: 'It is not on your My Priorities Today (not yours, or nothing about it is urgent today).' }
              : undefined,
          askAbout: names(managers).length ? `Its project is run by ${names(managers).join(', ')}.` : 'Ask your administrators.',
        },
        detailRefs: [taskRef(t)],
      };
    },

    async why_notified(s, a) {
      const notice = await rules.ownNotice(s.viewer, { id: a.notice as string | undefined, channel: a.channel as 'bell' | 'sms' | 'email' | undefined, text: a.text as string | undefined });
      // Only the person's own: someone else's notice is never found, whatever the id.
      if (!notice) throw new RuleProblem('No notification, text or email of yours matches. Only your own can be explained.');
      const policy = await rules.personPolicy(s.viewer.userId);
      const settings = ruleById('notifications')!;
      const details: Record<string, unknown> = { channel: notice.channel, title: notice.title, at: dueDayKey(notice.at, timeZone) };
      if (notice.channel === 'bell') {
        const kind = policyKindOfType(notice.type);
        details.event = kind ? KIND_WORDS[kind] : (OTHER_TYPES[notice.type] ?? 'a MICO360 Tasks notice');
        if (kind) {
          const k = policy.kinds.find((x) => x.key === kind);
          if (k) {
            details.yourChannelsNow = k.current;
            details.required = k.required ? 'Your company made this kind required: its bell and push stay on for everyone.' : 'Not required: you can switch it off.';
            if (k.required) details.toChangeRequired = await managedBy(s, 'admin');
          }
        }
      } else if (notice.channel === 'sms') {
        details.event = SMS_WORDS[notice.type] ?? 'a text message from MICO360 Tasks';
        const sw = rules.smsSwitches ? await rules.smsSwitches(s.viewer.userId) : null;
        if (sw) details.yourSmsSwitches = sw;
      } else {
        details.event = EMAIL_WORDS[notice.type] ?? 'an email from MICO360 Tasks (task notices by email follow your Notifications settings)';
      }
      if (notice.rule) {
        // An automatic rule: its name only for someone who may manage that company's rules.
        const leadsIt = s.admin || (isCompanyManagerRoles(s.viewer.roles) && s.facts.companies.some((c) => c.id === notice.rule!.companyId));
        details.sentBy = leadsIt ? { automaticRule: notice.rule.name } : { automaticRule: 'an automatic rule of your company', ...(await managedBy(s, 'manager')) };
      }
      details.quietHours = policy.quiet.now ? `Quiet hours now (until ${policy.quiet.endsAt ?? 'later'}): pushes and emails wait; the bell still fills.` : 'Not in quiet hours now.';
      if (policy.pause) details.pause = `Paused until ${policy.pause.until}: only required notices come (after the pause).`;
      const taskVisible = notice.taskId ? await rules.canViewTask(s.viewer, notice.taskId) : false;
      const refs: SourceRef[] = [];
      if (taskVisible && notice.taskId) {
        const t = await rules.taskFacts(notice.taskId);
        if (t) refs.push(taskRef(t));
      }
      const page = pageRef(settings, s);
      if (page) refs.push(page);
      details.howToChange = 'In My settings → Notifications (your own channels, quiet hours and Pause).';
      return {
        tool: 'why_notified',
        args: a,
        title: `Why you got “${notice.title.slice(0, 60)}”`,
        columns: [],
        rows: [],
        total: 1,
        details,
        detailRefs: refs,
      };
    },

    async why_project_health(s, a) {
      const p = await resolveProject(s, String(a.project));
      const h = await rules.projectHealth(p.id);
      if (!h) throw new RuleProblem(`${p.name} has no health figures yet.`);
      const rows = h.reasons.map((r): ResultRow => ({ ref: null, values: { level: r.level, reason: r.text } }));
      return {
        tool: 'why_project_health',
        args: a,
        title: `${p.name}: health ${h.rag}`,
        columns: [
          { key: 'level', label: 'Level' },
          { key: 'reason', label: 'Reason' },
        ],
        rows,
        total: rows.length,
        details: { rag: h.rag, completion: h.completion, timeUsedPct: h.timeUsedPct, risks: h.risks.slice(0, 8), openTasks: h.counts.open, overdueTasks: h.counts.overdue, rule: 'Every reason that applies is listed, worst first; the mark is the worst of them (explain_rule "project health").' },
        detailRefs: [projectRef(p)],
      };
    },

    async setting_explained(s, a) {
      const said = String(a.setting);
      const q = normalizeForSearch(said);
      const setting = SETTINGS.map((x) => ({ x, score: x.keywords.filter((k) => q.includes(normalizeForSearch(k))).reduce((n, k) => n + k.length, 0) }))
        .filter((m) => m.score > 0)
        .sort((m, n) => n.score - m.score)[0]?.x;
      if (!setting) {
        return { tool: 'setting_explained', args: a, title: `Setting “${said.slice(0, 60)}”`, columns: [], rows: [], total: 0, details: { nothingCovers: 'No setting matches. Say so plainly and do not guess.', settingsYouCanAsk: SETTINGS.filter((x) => mayRead(ruleById(x.rule)!.audience, s.level)).map((x) => x.title) } };
      }
      const entry = ruleById(setting.rule)!;
      if (!mayRead(entry.audience, s.level)) {
        return { tool: 'setting_explained', args: a, title: setting.title, columns: [], rows: [], total: 0, details: { notForYou: { topic: setting.title, ...(await managedBy(s, entry.audience)) } } };
      }
      const details: Record<string, unknown> = { setting: setting.title, whatItDoes: sentences(say(entry.text, s.lang)), whoCanChange: setting.whoCanChange };
      if (setting.scope === 'personal') {
        details.yourValue = await personalValue(s, setting.id);
      } else if (setting.scope === 'project') {
        if (a.project) {
          const p = await resolveProject(s, String(a.project));
          if (await rules.canManageProject(s.viewer, p.id)) details.value = await rules.settingValue(`${setting.id}:${p.id}`, s.viewer);
          else details.value = { notShown: 'Only the people who run this project see and change it.', askThem: names(await rules.projectManagers(p.id)) };
        }
      } else if (levelAtLeast(s.level, setting.changeLevel)) {
        details.value = await rules.settingValue(setting.id, s.viewer);
      } else {
        details.value = { notShown: 'Its value is shown only to the people who can change it.', ...(await managedBy(s, setting.changeLevel)) };
      }
      const page = pageRef(entry, s);
      return { tool: 'setting_explained', args: a, title: setting.title, columns: [], rows: [], total: 1, details, detailRefs: page ? [page] : [] };
    },

    async who_to_ask(s, a) {
      const topic = a.topic ? String(a.topic) : '';
      const entry = topic ? matchEntries(topic)[0]?.e : undefined;
      const rows: ResultRow[] = [];
      const person = (p: RulePerson, role: string, about: string): ResultRow => ({ ref: { type: 'person', id: p.id, label: p.name, url: null }, values: { person: p.name, role, about } });
      let project: AiProjectRec | null = null;
      if (a.project) project = await resolveProject(s, String(a.project));
      if (project && (!entry || entry.owner === 'project')) {
        for (const p of await rules.projectManagers(project.id)) rows.push(person(p, 'Runs the project', project.name));
      }
      if (!rows.length) {
        const l = await s.companyLeads();
        const companies = s.facts.companies.map((c) => c.name).join(', ') || 'your company';
        for (const p of l.admins) rows.push(person(p, 'Administrator', companies));
        if (!entry || entry.audience !== 'admin') for (const p of l.managers) rows.push(person(p, 'Manager', companies));
      }
      return {
        tool: 'who_to_ask',
        args: a,
        title: project ? `Who to ask about ${project.name}` : 'Who to ask',
        columns: [
          { key: 'person', label: 'Person' },
          { key: 'role', label: 'Role' },
          { key: 'about', label: 'For' },
        ],
        rows,
        total: rows.length,
        details: rows.length ? undefined : { nobody: 'No one is named for this. Say so.' },
      };
    },
  };

  /** Why a task is (or isn't) on today's Board — the per-date boards' rule. */
  function boardOf(t: RuleTaskFacts, done: boolean, today: string, companyCarry: boolean) {
    const day = t.boardDate ? boardDateKey(t.boardDate, timeZone) : null;
    if (t.archivedAt) return { onTodaysBoard: false, why: 'Archived tasks are not on the Board.' };
    if (!t.column.enabled) return { onTodaysBoard: false, why: `Its column “${t.column.name}” is switched off in Manage columns, so the Board doesn’t show it.` };
    if (!day || day === today) return { onTodaysBoard: true, why: `It is on today’s board in “${t.column.name}”.` };
    if (day > today) return { onTodaysBoard: false, boardDay: day, why: `It is planned for the board of ${day}.` };
    if (done) return { onTodaysBoard: false, boardDay: day, why: `It is done: it stays on the board of ${day}, the day it was finished.` };
    if (!companyCarry) return { onTodaysBoard: false, boardDay: day, why: `It is on the board of ${day}: carry-forward is switched off for the company, so open tasks stay on their day.` };
    if (!t.projectCarryForward) return { onTodaysBoard: false, boardDay: day, why: `It is on the board of ${day}: ${t.projectName} has carry-forward switched off.` };
    return { onTodaysBoard: false, boardDay: day, why: `It is on the board of ${day}; tonight’s carry-forward moves it to today.` };
  }

  /** Where a task came from, in words (an automatic rule's name only for those who manage that company's rules). */
  async function originOf(s: Scope, t: RuleTaskFacts) {
    const o = t.origin;
    const who = (await rules.names([o.byId])).get(o.byId) ?? 'someone';
    switch (o.kind) {
      case 'repeat':
        return `A copy of a repeating task${o.sourceKey ? ` (made from ${o.sourceKey})` : ''}: the next copy is made when the newest one is done or on its schedule.`;
      case 'meeting':
        return (await data.canViewMeeting(s.viewer, o.meetingId)) ? `Created from a meeting (an action item), by ${who}.` : `Created from a meeting you can’t open, by ${who}.`;
      case 'duplicate':
        return `A duplicate of another task, made by ${who}.`;
      case 'inspection':
        return 'A scheduled inspection check.';
      case 'template':
        return `Created by a project template${o.template ? ` (“${o.template}”)` : ''}.`;
      case 'import':
        return `Imported from an Excel/CSV file by ${who}.`;
      case 'rule': {
        const leadsIt = s.admin || (isCompanyManagerRoles(s.viewer.roles) && s.facts.companies.some((c) => c.id === o.companyId));
        if (leadsIt) return `Created by the automatic rule “${o.ruleName}”.`;
        const m = await managedBy(s, 'manager');
        return `Created by an automatic rule of your company (its details are managed by ${m.managedBy.join(', ') || 'your administrators'}).`;
      }
      default:
        return `Created by ${who}.`;
    }
  }

  /** The person's own value of a personal setting. */
  async function personalValue(s: Scope, id: string) {
    const policy = await rules.personPolicy(s.viewer.userId);
    if (id === 'my-notifications') return policy.kinds.map((k) => ({ kind: k.key, ...k.current, required: k.required, companySendsIt: k.on }));
    if (id === 'quiet-hours') return { quiet: policy.quiet, companyQuietHours: policy.quietHours, pause: policy.pause };
    if (id === 'my-sms') return rules.smsSwitches ? await rules.smsSwitches(s.viewer.userId) : null;
    return null;
  }

  async function runTool(viewer: Viewer, name: string, rawArgs: Record<string, unknown>): Promise<Omit<ToolResult, 'id'>> {
    const tool = name as RuleToolName;
    const empty = (args: Record<string, unknown>, error: string): Omit<ToolResult, 'id'> => ({ tool, args, title: tool, columns: [], rows: [], total: 0, error, truncated: false });
    const parsed = SCHEMAS[tool].safeParse(rawArgs ?? {});
    if (!parsed.success) return empty(rawArgs, `Check the arguments: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'args'} ${i.message}`.trim()).join('; ')}.`);
    const args = parsed.data as Record<string, unknown>;
    try {
      const out = await run[tool](await scopeOf(viewer), args);
      return { ...out, truncated: out.total > out.rows.length && out.rows.length > 0 };
    } catch (err) {
      if (err instanceof RuleProblem) return empty(args, err.message);
      throw err;
    }
  }

  return { catalogue, run: runTool };
}

export type RuleTools = ReturnType<typeof createRuleTools>;

/** A rule's words as sentences (each short enough to reach the model whole; see SENTENCE_MAX). */
export const SENTENCE_MAX = 300;
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?؟]|[.!?؟]["”»])\s+(?=\S)/u)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** My Priorities' reason in words (its group from REASON_GROUP). */
function reasonWords(r: { code: string } & Record<string, unknown>): string {
  const group = (REASON_GROUP as Record<string, number>)[r.code];
  const words: Record<string, string> = {
    overdue: `overdue${typeof r.days === 'number' ? ` by ${r.days} day(s)` : ''}`,
    approval: 'waiting for your approval',
    blocking: `it blocks ${typeof r.count === 'number' ? r.count : 'other'} task(s)`,
    'due-today': 'due today',
    urgent: 'urgent priority',
    'team-overdue': 'overdue in a project you run',
    'team-blocked': 'blocked in a project you run',
    unassigned: 'no one is assigned',
    'blocked-status': 'it is in a Blocked column',
    'blocked-by': 'it waits on another task',
    'due-soon': `due in ${typeof r.days === 'number' ? r.days : 'a few'} day(s)`,
  };
  return `${words[r.code] ?? r.code}${group ? ` (group ${group} of the order)` : ''}`;
}

/** The settings MICO AI can explain: what it does (its guide entry), who changes it, and where its value lives. */
export interface SettingEntry {
  id: string;
  title: string;
  keywords: string[];
  /** The guide entry that says what it does (its audience decides who may hear it). */
  rule: string;
  scope: 'personal' | 'company' | 'project';
  /** Who may change it (and so see its value). */
  changeLevel: RuleLevel;
  whoCanChange: string;
}

export const SETTINGS: readonly SettingEntry[] = [
  { id: 'my-notifications', title: 'My notification channels', keywords: ['my notifications', 'notification settings', 'bell', 'push', 'email notifications', 'channels', 'إشعاراتي', 'إعدادات الإشعارات'], rule: 'notifications', scope: 'personal', changeLevel: 'everyone', whoCanChange: 'You, in My settings → Notifications (a required kind stays on).' },
  { id: 'quiet-hours', title: 'Quiet hours and Pause', keywords: ['quiet hours', 'quiet', 'pause', 'do not disturb', 'ساعات الهدوء', 'إيقاف مؤقت'], rule: 'quiet-hours', scope: 'personal', changeLevel: 'everyone', whoCanChange: 'You, for yourself (My settings → Notifications); the company default by administrators.' },
  { id: 'my-sms', title: 'My text messages (SMS)', keywords: ['my sms', 'sms', 'text messages', 'phone alerts', 'رسائل نصية'], rule: 'sms-alerts', scope: 'personal', changeLevel: 'everyone', whoCanChange: 'You (My settings); the company’s SMS switches by administrators.' },
  { id: 'company-notifications', title: 'Company notification rules', keywords: ['company notification', 'notification rules', 'escalation days', 'required', 'reminder schedule', 'company quiet hours', 'قواعد الإشعارات'], rule: 'notification-company-rules', scope: 'company', changeLevel: 'admin', whoCanChange: 'Administrators (System Settings → Notifications).' },
  { id: 'sms-setup', title: 'SMS gateway and SMS kinds', keywords: ['sms gateway', 'gateway', 'sms setup', 'what sends an sms', 'allowed countries', 'بوابة الرسائل'], rule: 'sms-gateway', scope: 'company', changeLevel: 'admin', whoCanChange: 'Administrators (System Settings → SMS).' },
  { id: 'ai-features', title: 'AI settings', keywords: ['ai settings', 'ai features', 'ai provider', 'ai model', 'ai limit', 'إعدادات الذكاء الاصطناعي'], rule: 'ai-settings', scope: 'company', changeLevel: 'admin', whoCanChange: 'Administrators (AI Management).' },
  { id: 'carry-forward', title: 'Carry-forward (per-date boards)', keywords: ['carry forward', 'carry-forward', 'board day', 'ترحيل'], rule: 'board', scope: 'company', changeLevel: 'admin', whoCanChange: 'Administrators for the company; the people who run a project for that project.' },
  { id: 'project-carry-forward', title: 'A project’s carry-forward', keywords: ['project carry forward', 'project carry-forward'], rule: 'board', scope: 'project', changeLevel: 'project_manager', whoCanChange: 'The people who run the project (project settings).' },
  { id: 'automatic-rules', title: 'Automatic rules', keywords: ['automatic rules', 'automation', 'rules list', 'القواعد التلقائية'], rule: 'automatic-rules-setup', scope: 'company', changeLevel: 'manager', whoCanChange: 'Administrators (every company) and Managers (their own companies).' },
];
