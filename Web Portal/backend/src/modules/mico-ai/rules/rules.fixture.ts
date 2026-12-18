import { createMemoryMicoAiData, type MemoryData } from '../mico-ai-data.fixture';
import type { AiProjectRec, AiTaskRec, MicoAiDataPort, Viewer } from '../mico-ai-data';
import type { MicoAiRulesPort, RuleHealth, RuleNoticeFacts, RulePersonPolicy, RulePriorityRow, RuleTaskFacts } from './rules-port';

/**
 * Two companies for the rule lookups' tests (names are made up: Contoso and Fabrikam):
 *   - Nadia (administrator), Hana (company Manager of Contoso), Omar (owner of RIG = runs it),
 *     Sara (Member of RIG), Layla (owner of Fabrikam's FAB — another company).
 *   - RIG (Contoso): RIG-1 created by Omar, assigned to Sara; RIG-2 created by Sara, needs approval, repeating;
 *     RIG-3 made by an automatic rule, archived column off. FAB (Fabrikam): FAB-1, secret.
 */
export const NOW = new Date('2026-12-17T08:00:00Z'); // Thu 17 Dec 2026, 12:00 in Muscat

export const ADMIN: Viewer = { userId: 'u-nadia', roles: ['ADMIN'] };
export const MANAGER: Viewer = { userId: 'u-hana', roles: ['MANAGER'] };
export const PM: Viewer = { userId: 'u-omar', roles: ['EMPLOYEE'] };
export const EMPLOYEE: Viewer = { userId: 'u-sara', roles: ['EMPLOYEE'] };
export const OTHER_CO: Viewer = { userId: 'u-layla', roles: ['EMPLOYEE'] };

const day = (key: string) => new Date(`${key}T12:00:00.000Z`);

const COMPANY_OF: Record<string, string> = { 'p-rig': 'c-contoso', 'p-ops': 'c-contoso', 'p-fab': 'c-fabrikam' };
const COMPANIES = [
  { id: 'c-contoso', name: 'Contoso' },
  { id: 'c-fabrikam', name: 'Fabrikam' },
];
const MEMBER_OF: Record<string, string[]> = { 'u-nadia': ['c-contoso', 'c-fabrikam'], 'u-hana': ['c-contoso'], 'u-omar': ['c-contoso'], 'u-sara': ['c-contoso'], 'u-layla': ['c-fabrikam'] };
const NAMES: Record<string, string> = { 'u-nadia': 'Nadia Karim', 'u-hana': 'Hana Yusuf', 'u-omar': 'Omar Haddad', 'u-sara': 'Sara Nasser', 'u-layla': 'Layla Faris' };

function project(id: string, code: string, name: string, extra: Partial<AiProjectRec> = {}): AiProjectRec & { createdById: string } {
  return { id, code, number: null, name, status: 'ACTIVE', clientName: null, description: null, startDate: null, targetDate: null, managerId: null, ownerId: null, createdById: 'u-nadia', ...extra };
}
function task(id: string, key: string, title: string, projectId: string, extra: Partial<AiTaskRec> = {}): AiTaskRec {
  return {
    id, key, title, projectId, projectName: projectId === 'p-fab' ? 'Fabrikam Rollout' : projectId === 'p-ops' ? 'Contoso Operations' : 'Rig Inspection',
    columnName: 'To do', category: 'TODO', priority: 'NORMAL', startDate: null, dueDate: null, completedAt: null,
    createdAt: new Date('2026-12-01T08:00:00Z'), updatedAt: new Date('2026-12-10T08:00:00Z'), progress: 0, isMilestone: false, assigneeIds: [], ...extra,
  };
}

export function rulesData(): MemoryData {
  return {
    projects: [project('p-rig', 'RIG', 'Rig Inspection', { ownerId: 'u-omar' }), project('p-ops', 'OPS', 'Contoso Operations'), project('p-fab', 'FAB', 'Fabrikam Rollout', { ownerId: 'u-layla' })],
    members: [
      { projectId: 'p-rig', userId: 'u-sara', role: 'MEMBER' },
      { projectId: 'p-fab', userId: 'u-layla', role: 'MANAGER' },
    ],
    tasks: [
      task('t1', 'RIG-1', 'Pressure test', 'p-rig', { dueDate: day('2026-12-10'), assigneeIds: ['u-sara'] }),
      task('t2', 'RIG-2', 'Weekly valve check', 'p-rig', { dueDate: day('2026-12-20'), assigneeIds: ['u-sara'] }),
      task('t3', 'RIG-3', 'Follow-up of RIG-1', 'p-rig', { dueDate: day('2026-12-15'), assigneeIds: ['u-omar'] }),
      task('t4', 'OPS-1', 'Fleet plan', 'p-ops', {}),
      task('f1', 'FAB-1', 'Fabrikam secret contract', 'p-fab', { assigneeIds: ['u-layla'] }),
    ],
    people: Object.entries(NAMES).map(([id, n]) => ({ id, firstName: n.split(' ')[0]!, lastName: n.split(' ')[1]!, username: n.split(' ')[0]!.toLowerCase(), active: true })),
  };
}

const facts = (t: Partial<RuleTaskFacts> & Pick<RuleTaskFacts, 'id' | 'key' | 'projectId'>): RuleTaskFacts => ({
  title: 'A task', projectName: t.projectId === 'p-fab' ? 'Fabrikam Rollout' : 'Rig Inspection', projectStatus: 'ACTIVE', projectArchived: false, projectCarryForward: true,
  createdById: 'u-omar', assigneeIds: [], column: { name: 'To do', category: 'TODO', enabled: true }, priority: 'NORMAL', dueDate: null, completedAt: null, archivedAt: null,
  boardDate: day('2026-12-17'), needsApproval: false, approvalRequestedAt: null, approvedAt: null, repeating: false, origin: { kind: 'person', byId: 'u-omar' }, ...t,
});

export const TASK_FACTS: Record<string, RuleTaskFacts> = {
  t1: facts({ id: 't1', key: 'RIG-1', projectId: 'p-rig', title: 'Pressure test', createdById: 'u-omar', assigneeIds: ['u-sara'], dueDate: day('2026-12-10'), boardDate: day('2026-12-10') }),
  t2: facts({ id: 't2', key: 'RIG-2', projectId: 'p-rig', title: 'Weekly valve check', createdById: 'u-sara', assigneeIds: ['u-sara'], dueDate: day('2026-12-20'), needsApproval: true, approvalRequestedAt: new Date('2026-12-16T08:00:00Z'), column: { name: 'Review', category: 'REVIEW', enabled: true }, repeating: true, origin: { kind: 'repeat', byId: 'u-sara', sourceKey: 'RIG-0' } }),
  t3: facts({ id: 't3', key: 'RIG-3', projectId: 'p-rig', title: 'Follow-up of RIG-1', createdById: 'u-hana', assigneeIds: ['u-omar'], column: { name: 'Waiting', category: 'BLOCKED', enabled: false }, origin: { kind: 'rule', byId: 'u-hana', ruleId: 'r-escalate', ruleName: 'Escalate late pressure tests', companyId: 'c-contoso' } }),
  t4: facts({ id: 't4', key: 'OPS-1', projectId: 'p-ops', title: 'Fleet plan', createdById: 'u-nadia' }),
  f1: facts({ id: 'f1', key: 'FAB-1', projectId: 'p-fab', title: 'Fabrikam secret contract', createdById: 'u-layla', assigneeIds: ['u-layla'] }),
};

export const NOTICES: Array<RuleNoticeFacts & { userId: string }> = [
  { userId: 'u-sara', channel: 'bell', id: 'n-sara-overdue', type: 'TASK_OVERDUE', title: 'RIG-1 is overdue', at: new Date('2026-12-16T05:00:00Z'), taskId: 't1', projectId: 'p-rig', rule: null },
  { userId: 'u-sara', channel: 'bell', id: 'n-sara-rule', type: 'TASK_RULE', title: 'Automatic rule: Escalate late pressure tests', at: new Date('2026-12-16T06:00:00Z'), taskId: 't3', projectId: 'p-rig', rule: { id: 'r-escalate', name: 'Escalate late pressure tests', companyId: 'c-contoso' } },
  { userId: 'u-sara', channel: 'sms', id: 's-sara-1', type: 'BECAME', title: 'RIG-1 is Super Urgent', at: new Date('2026-12-16T07:00:00Z'), taskId: 't1', projectId: 'p-rig', rule: null },
  { userId: 'u-omar', channel: 'bell', id: 'n-omar-esc', type: 'TASK_ESCALATION', title: 'RIG-1 is 5 days late', at: new Date('2026-12-16T05:00:00Z'), taskId: 't1', projectId: 'p-rig', rule: null },
  { userId: 'u-layla', channel: 'bell', id: 'n-layla-secret', type: 'TASK_ASSIGNED', title: 'FAB-1 assigned to you', at: new Date('2026-12-15T05:00:00Z'), taskId: 'f1', projectId: 'p-fab', rule: null },
  { userId: 'u-hana', channel: 'bell', id: 'n-hana-rule', type: 'TASK_RULE', title: 'Automatic rule: Escalate late pressure tests', at: new Date('2026-12-16T06:00:00Z'), taskId: 't3', projectId: 'p-rig', rule: { id: 'r-escalate', name: 'Escalate late pressure tests', companyId: 'c-contoso' } },
];

export const POLICY: RulePersonPolicy = {
  companyName: 'Contoso',
  quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true },
  quiet: { now: false, endsAt: null, nextStart: '2026-12-17T14:00:00.000Z', zone: 'Asia/Muscat' },
  pause: null,
  kinds: [
    { key: 'overdue', types: ['TASK_OVERDUE'], required: false, on: true, current: { bell: true, push: true, email: false } },
    { key: 'status', types: ['TASK_STATUS', 'TASK_RULE'], required: false, on: true, current: { bell: true, push: false, email: false } },
    { key: 'escalation', types: ['TASK_ESCALATION'], required: true, on: true, current: { bell: true, push: true, email: false } },
    { key: 'assigned', types: ['TASK_ASSIGNED'], required: false, on: true, current: { bell: true, push: true, email: false } },
  ],
};

export const HEALTH: Record<string, RuleHealth> = {
  'p-rig': { rag: 'AMBER', reasons: [{ code: 'LATE_TASKS', level: 'AMBER', text: '1 late task' }], completion: { mode: 'COUNT', pct: 0 }, timeUsedPct: null, risks: [], counts: { open: 3, overdue: 1 } },
  'p-fab': { rag: 'RED', reasons: [{ code: 'MILESTONE_LATE', level: 'RED', text: 'Milestone “Secret launch” is 4 days late' }], completion: { mode: 'COUNT', pct: 10 }, timeUsedPct: 80, risks: [], counts: { open: 9, overdue: 4 } },
};

export const PRIORITIES: Record<string, RulePriorityRow> = {
  'u-sara:t1': { taskId: 't1', position: 1, group: 1, reason: { code: 'overdue', days: 7 }, also: [] },
};

const isAdmin = (v: Viewer) => v.roles.includes('ADMIN');
const isManager = (v: Viewer) => v.roles.includes('MANAGER') && !isAdmin(v);

/** The data port, with the Manager role's leg (every project of their companies) the memory port doesn't know. */
export function rulesDataPort(d: MemoryData = rulesData()): MicoAiDataPort {
  const base = createMemoryMicoAiData(d);
  return {
    ...base,
    async accessibleProjectIds(v) {
      if (isManager(v)) return d.projects.filter((p) => MEMBER_OF[v.userId]?.includes(COMPANY_OF[p.id]!)).map((p) => p.id);
      return base.accessibleProjectIds(v);
    },
  };
}

export function rulesPort(d: MemoryData = rulesData()): MicoAiRulesPort & { settingCalls: string[]; leadCalls: string[][] } {
  const data = rulesDataPort(d);
  const settingCalls: string[] = [];
  const leadCalls: string[][] = [];
  const runs = (v: Viewer, projectId: string) => {
    if (isAdmin(v)) return true;
    if (isManager(v) && MEMBER_OF[v.userId]?.includes(COMPANY_OF[projectId]!)) return true;
    const p = d.projects.find((x) => x.id === projectId);
    return !!p && (p.ownerId === v.userId || p.managerId === v.userId || d.members.some((m) => m.projectId === projectId && m.userId === v.userId && m.role === 'MANAGER'));
  };
  const visible = async (v: Viewer) => data.accessibleProjectIds(v);
  const person = (id: string) => ({ id, name: NAMES[id] ?? id });
  return {
    settingCalls,
    leadCalls,
    async viewerFacts(v) {
      const ids = await visible(v);
      const all = d.projects.map((p) => p.id).filter((id) => ids === null || ids.includes(id));
      return { companies: COMPANIES.filter((c) => MEMBER_OF[v.userId]?.includes(c.id)), visibleProjectIds: ids, runsProjectIds: all.filter((id) => runs(v, id)) };
    },
    async canViewTask(v, taskId) {
      const t = d.tasks.find((x) => x.id === taskId);
      const ids = await visible(v);
      return !!t && (ids === null || ids.includes(t.projectId));
    },
    async canManageProject(v, projectId) {
      return runs(v, projectId);
    },
    async findTaskId(said) {
      return d.tasks.find((t) => t.id === said || t.key.toLowerCase() === said.toLowerCase())?.id ?? null;
    },
    async taskFacts(id) {
      return TASK_FACTS[id] ?? null;
    },
    async carryForwardOn() {
      return true;
    },
    async ownNotice(v, q) {
      const mine = NOTICES.filter((n) => n.userId === v.userId && (!q.channel || n.channel === q.channel));
      const hit = q.id ? mine.find((n) => n.id === q.id) : q.text ? mine.find((n) => n.title.toLowerCase().includes(q.text!.toLowerCase())) : mine.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
      if (!hit) return null;
      return { channel: hit.channel, id: hit.id, type: hit.type, title: hit.title, at: hit.at, taskId: hit.taskId, projectId: hit.projectId, rule: hit.rule };
    },
    async personPolicy() {
      return POLICY;
    },
    async smsSwitches() {
      return { on: true, kinds: { smsMeeting: true, smsApproval: true } };
    },
    async projectHealth(projectId) {
      return HEALTH[projectId] ?? null;
    },
    async priorityOf(v, taskId) {
      return PRIORITIES[`${v.userId}:${taskId}`] ?? null;
    },
    // Task dependencies: RIG-1 waits on RIG-0 and on one task in a project nobody here can see.
    async earlierOf(_v, taskId) {
      return taskId === 't1' ? { keys: ['RIG-0'], hidden: 1 } : taskId === 't3' ? { keys: ['RIG-1'], hidden: 0 } : { keys: [], hidden: 0 };
    },
    async projectManagers(projectId) {
      const p = d.projects.find((x) => x.id === projectId);
      const ids = new Set([p?.ownerId, p?.managerId, ...d.members.filter((m) => m.projectId === projectId && m.role === 'MANAGER').map((m) => m.userId)].filter((x): x is string => !!x));
      return [...ids].map(person);
    },
    async companyLeads(companyIds) {
      leadCalls.push(companyIds);
      const inThem = (uid: string) => MEMBER_OF[uid]?.some((c) => companyIds.includes(c));
      return {
        admins: ['u-nadia'].filter(inThem).map(person),
        managers: ['u-hana'].filter(inThem).map(person),
      };
    },
    async settingValue(key) {
      settingCalls.push(key);
      if (key === 'sms-setup') return { on: true, kinds: { meeting: false, signIn: true } };
      if (key === 'ai-features') return { morningBrief: true };
      if (key === 'company-notifications') return { required: ['escalation'], escalation: { step1Days: 3, step2Days: 5 } };
      if (key === 'automatic-rules') return { rules: [{ name: 'Escalate late pressure tests', enabled: true, company: 'Contoso' }] };
      if (key === 'carry-forward') return { on: true };
      return { key };
    },
    async names(ids) {
      return new Map(ids.map((id) => [id, NAMES[id] ?? id]));
    },
  };
}
