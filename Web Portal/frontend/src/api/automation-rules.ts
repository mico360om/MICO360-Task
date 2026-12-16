import type { ApiClient } from '../lib/api-client';
import type { RuleAction, RuleConditions, RuleTrigger } from '../lib/automation-rule-sentence';
import type { ReachDraft, ReachNumbers, SampleTask } from '../lib/automation-rule-message';

/**
 * Automatic rules (15 Dec 2026): administrators' and company Managers' "when this happens, do that" rules for one
 * company. 16 Dec 2026: more "When"s, "Only if"s and "Do"s (their shapes are in lib/automation-rule-sentence.ts,
 * shared word for word with the server), a delay, an order, run counts and a filtered, exportable run history.
 */
export type {
  ActionType,
  ApprovalStep,
  DateFrom,
  DueIs,
  FieldCondition,
  FieldOp,
  NotifyGroup,
  RuleAction,
  RuleConditions,
  RulePriority,
  RuleStatus,
  RuleTrigger,
  ScheduleEvery,
  TriggerType,
} from '../lib/automation-rule-sentence';

export interface RuleInput {
  companyId: string;
  name: string;
  enabled: boolean;
  projectIds: string[] | null;
  trigger: RuleTrigger;
  conditions: RuleConditions;
  actions: RuleAction[];
  /** Do it this many minutes later (event rules only); null = at once. */
  delayMinutes: number | null;
}

export interface AutomationRule extends RuleInput {
  id: string;
  summary: string;
  position: number;
  counts: { week: number; month: number };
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
/** The Run history's filters (days are company days, 'YYYY-MM-DD'). */
export interface RunFilter {
  result?: RunResult | '';
  q?: string;
  from?: string;
  to?: string;
}

export interface RuleOptions {
  companies: { id: string; name: string }[];
  projects: { id: string; name: string; code: string; companyIds: string[] }[];
  people: { id: string; name: string; companyIds: string[] }[];
  tags: string[];
  /** Custom task fields by name (the same name in several projects is one). */
  fields: { name: string; type: string; options: string[]; projectIds: string[] }[];
  categories: { name: string; projectIds: string[] }[];
  /** Send SMS / WhatsApp (16 Dec 2026): texts from rules go out on this site; the action is offered only then. */
  textsOn?: boolean;
}

export interface RuleTestResult {
  matches: boolean;
  reason: string | null;
  /** A delayed rule: when it would act ("in 2 hours"), null when at once. */
  later: string | null;
  task: { id: string; key: string; title: string };
  steps: { words: string; status: 'done' | 'nothing' | 'failed' }[];
}

/** A rule's reach (17 Dec 2026): its projects, the people it may tell, the outside contacts it may email. */
export type RuleReach = ReachNumbers;
/** The reach of a rule in the form, with a real open task in its scope to preview its messages with (null: none). */
export interface DraftReach extends RuleReach {
  sample: SampleTask | null;
}

const runQuery = (f: RunFilter = {}) => {
  const q = new URLSearchParams();
  if (f.result) q.set('result', f.result);
  if (f.q?.trim()) q.set('q', f.q.trim());
  if (f.from) q.set('from', f.from);
  if (f.to) q.set('to', f.to);
  const s = q.toString();
  return s ? `?${s}` : '';
};

export function automationRulesApi(client: ApiClient) {
  return {
    list: (companyId?: string) => client.get<{ data: AutomationRule[] }>(`/automation-rules${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`).then((r) => r.data),
    options: () => client.get<{ data: RuleOptions }>('/automation-rules/options').then((r) => r.data),
    create: (input: RuleInput) => client.post<{ data: AutomationRule }>('/automation-rules', input).then((r) => r.data),
    update: (id: string, patch: Partial<Omit<RuleInput, 'companyId'>>) => client.patch<{ data: AutomationRule }>(`/automation-rules/${encodeURIComponent(id)}`, patch).then((r) => r.data),
    remove: (id: string) => client.del(`/automation-rules/${encodeURIComponent(id)}`),
    reorder: (companyId: string, ids: string[]) => client.post<{ data: AutomationRule[] }>('/automation-rules/order', { companyId, ids }).then((r) => r.data),
    runs: (id: string, filter?: RunFilter) => client.get<{ data: RuleRun[] }>(`/automation-rules/${encodeURIComponent(id)}/runs${runQuery(filter)}`).then((r) => r.data),
    runsExport: (id: string, filter?: RunFilter) => client.getBlob(`/automation-rules/${encodeURIComponent(id)}/runs/export.xlsx${runQuery(filter)}`),
    reach: (draft: ReachDraft) => client.post<{ data: DraftReach }>('/automation-rules/reach', draft).then((r) => r.data),
    reachAll: (companyId: string) => client.get<{ data: Record<string, RuleReach> }>(`/automation-rules/reach?companyId=${encodeURIComponent(companyId)}`).then((r) => r.data),
    test: (rule: RuleInput, task: string) => client.post<{ data: RuleTestResult }>('/automation-rules/test', { rule, task }).then((r) => r.data),
  };
}
