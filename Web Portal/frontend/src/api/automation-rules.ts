import type { ApiClient } from '../lib/api-client';

/** Automatic rules (15 Dec 2026): administrators' "when this happens, do that" rules for one company. */
export type RulePriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';
export type RuleStatus = 'BACKLOG' | 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'REVIEW' | 'DONE';
export type NotifyGroup = 'PROJECT_MANAGERS' | 'ASSIGNEES' | 'CREATOR' | 'WATCHERS' | 'ADMINS';

export type RuleTrigger =
  | { type: 'TASK_CREATED' }
  | { type: 'TASK_DONE' }
  | { type: 'STATUS_CHANGED'; status: RuleStatus }
  | { type: 'OVERDUE'; days: number; workingDays: boolean }
  | { type: 'DUE_SOON'; days: number }
  | { type: 'ASSIGNED' }
  | { type: 'UNASSIGNED' }
  | { type: 'COMMENT_ADDED' }
  | { type: 'PRIORITY_CHANGED'; to: RulePriority | null };
export type TriggerType = RuleTrigger['type'];

export interface RuleConditions {
  priorities: RulePriority[];
  tags: string[];
  categories: string[];
  assigneeIds: string[];
  createdByIds: string[];
}

export type RuleAction =
  | { type: 'NOTIFY'; groups: NotifyGroup[]; userIds: string[]; message: string | null }
  | { type: 'SET_PRIORITY'; priority: RulePriority }
  | { type: 'MOVE_TO_STATUS'; status: RuleStatus }
  | { type: 'ADD_ASSIGNEE'; userId: string }
  | { type: 'ADD_WATCHER'; userId: string }
  | { type: 'ADD_TAG'; tag: string }
  | { type: 'ADD_CATEGORY'; category: string }
  | { type: 'ADD_COMMENT'; text: string };
export type ActionType = RuleAction['type'];

export interface RuleInput {
  companyId: string;
  name: string;
  enabled: boolean;
  projectIds: string[] | null;
  trigger: RuleTrigger;
  conditions: RuleConditions;
  actions: RuleAction[];
}

export interface AutomationRule extends RuleInput {
  id: string;
  summary: string;
  createdById: string;
  updatedById: string | null;
  lastRunAt: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export type RunResult = 'DONE' | 'PARTLY' | 'NOTHING' | 'FAILED';
export interface RuleRun {
  id: string;
  taskId: string | null;
  taskKey: string | null;
  result: RunResult;
  summary: string;
  createdAt: string;
}

export interface RuleOptions {
  companies: { id: string; name: string }[];
  projects: { id: string; name: string; code: string; companyIds: string[] }[];
  people: { id: string; name: string; companyIds: string[] }[];
  tags: string[];
}

export interface RuleTestResult {
  matches: boolean;
  reason: string | null;
  task: { id: string; key: string; title: string };
  steps: { words: string; status: 'done' | 'nothing' | 'failed' }[];
}

export function automationRulesApi(client: ApiClient) {
  return {
    list: (companyId?: string) => client.get<{ data: AutomationRule[] }>(`/automation-rules${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`).then((r) => r.data),
    options: () => client.get<{ data: RuleOptions }>('/automation-rules/options').then((r) => r.data),
    create: (input: RuleInput) => client.post<{ data: AutomationRule }>('/automation-rules', input).then((r) => r.data),
    update: (id: string, patch: Partial<Omit<RuleInput, 'companyId'>>) => client.patch<{ data: AutomationRule }>(`/automation-rules/${encodeURIComponent(id)}`, patch).then((r) => r.data),
    remove: (id: string) => client.del(`/automation-rules/${encodeURIComponent(id)}`),
    runs: (id: string) => client.get<{ data: RuleRun[] }>(`/automation-rules/${encodeURIComponent(id)}/runs`).then((r) => r.data),
    test: (rule: RuleInput, task: string) => client.post<{ data: RuleTestResult }>('/automation-rules/test', { rule, task }).then((r) => r.data),
  };
}
