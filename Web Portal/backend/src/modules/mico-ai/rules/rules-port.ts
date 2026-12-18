/**
 * What MICO AI's rule lookups read (17 Dec 2026, "MICO AI explains the system's rules"). Every method is
 * answered by the app's own rule code — the project-access rule, `canManageProject`, the notification
 * policy, the health rule, My Priorities — so an explanation can never disagree with what the screen does.
 * Read-only: nothing here changes anything.
 */
import type { Viewer } from '../mico-ai-data';

export interface RulePerson {
  id: string;
  name: string;
}

/** Who is asking, as the access rules see them right now. */
export interface RuleViewerFacts {
  /** Their active companies (id and name). */
  companies: Array<{ id: string; name: string }>;
  /** Projects they can see (null: an administrator, every project). */
  visibleProjectIds: string[] | null;
  /** Of those, the ones they run (`canManageProject`: owner, named manager, MANAGER member, company Manager, admin). */
  runsProjectIds: string[];
}

/** Where a task came from. */
export type TaskOrigin =
  | { kind: 'person'; byId: string }
  | { kind: 'repeat'; byId: string; sourceKey: string | null }
  | { kind: 'meeting'; byId: string; meetingId: string }
  | { kind: 'duplicate'; byId: string; fromTaskId: string }
  | { kind: 'inspection'; byId: string }
  | { kind: 'template'; byId: string; template: string | null }
  | { kind: 'rule'; byId: string; ruleId: string; ruleName: string; companyId: string }
  | { kind: 'import'; byId: string };

export interface RuleTaskFacts {
  id: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  /** PLANNING | ACTIVE | ON_HOLD | COMPLETED | ARCHIVED, and archived by its companies (projectArchived). */
  projectStatus: string;
  projectArchived: boolean;
  /** The project's own carry-forward switch (per-date boards). */
  projectCarryForward: boolean;
  createdById: string;
  assigneeIds: string[];
  column: { name: string; category: string; enabled: boolean };
  priority: string;
  dueDate: Date | null;
  completedAt: Date | null;
  archivedAt: Date | null;
  boardDate: Date | null;
  needsApproval: boolean;
  approvalRequestedAt: Date | null;
  approvedAt: Date | null;
  /** A repeating task (the series' first task or a copy). */
  repeating: boolean;
  origin: TaskOrigin;
}

/** One of the asker's own notices, texts or emails. */
export interface RuleNoticeFacts {
  channel: 'bell' | 'sms' | 'email';
  id: string;
  /** Notice type (TASK_OVERDUE…), SMS kind (ASSIGNED…), or email template. */
  type: string;
  title: string;
  at: Date;
  taskId: string | null;
  projectId: string | null;
  /** A notice an automatic rule sent: that rule (found from its runs on the task). */
  rule: { id: string; name: string; companyId: string } | null;
}

/** The person's notification settings as Settings → Notifications shows them (notifyWiring.personPolicy). */
export interface RulePersonPolicy {
  companyName: string | null;
  quietHours: { mode: string; start: string; end: string; meetings: boolean; mentions: boolean };
  quiet: { now: boolean; endsAt: string | null; nextStart: string | null; zone: string };
  pause: { until: string; requiredAt: string } | null;
  kinds: Array<{ key: string; types: string[]; required: boolean; on: boolean; current: { bell: boolean; push: boolean; email: boolean } }>;
}

/** A project's health, as the project page's Overview shows it (projectHealth.detail). */
export interface RuleHealth {
  rag: string;
  reasons: Array<{ code: string; level: string; text: string }>;
  completion: { mode: string; pct: number; countPct?: number; weightPct?: number };
  timeUsedPct: number | null;
  risks: Array<{ code: string; level: string; title: string }>;
  counts: { open: number; overdue: number };
}

/** A row of the person's My Priorities Today, as the Dashboard ranks it. */
export interface RulePriorityRow {
  taskId: string;
  position: number;
  group: number;
  reason: { code: string } & Record<string, unknown>;
  also: Array<{ code: string } & Record<string, unknown>>;
}

/** A company setting's current value (only read for someone who can change it). */
export type RuleSettingValue = Record<string, unknown> | null;

export interface MicoAiRulesPort {
  viewerFacts(viewer: Viewer): Promise<RuleViewerFacts>;
  /** The object check the task routes use (projectAccess.canViewTask). */
  canViewTask(viewer: Viewer, taskId: string): Promise<boolean>;
  /** Admins and whoever runs the project (projectAuthz.canManageProject). */
  canManageProject(viewer: Viewer, projectId: string): Promise<boolean>;
  /** A task by id or key, whoever may see it (the caller checks canViewTask first). */
  findTaskId(said: string): Promise<string | null>;
  taskFacts(taskId: string): Promise<RuleTaskFacts | null>;
  /** The company-wide carry-forward switch (per-date boards). */
  carryForwardOn(): Promise<boolean>;
  /** One of the person's own notices / texts / emails: by id, else the latest (matching `text` when given). */
  ownNotice(viewer: Viewer, q: { id?: string; channel?: 'bell' | 'sms' | 'email'; text?: string }): Promise<RuleNoticeFacts | null>;
  personPolicy(userId: string): Promise<RulePersonPolicy>;
  /** The person's own SMS switches (their phone alerts on, their per-kind switches). */
  smsSwitches?(userId: string): Promise<{ on: boolean; kinds: Record<string, boolean> } | null>;
  projectHealth(projectId: string): Promise<RuleHealth | null>;
  /** The task's row in the person's My Priorities Today (null: not on it). */
  priorityOf?(viewer: Viewer, taskId: string): Promise<RulePriorityRow | null>;
  /** Task dependencies: its unfinished earlier tasks — the keys the person may open, the others counted. */
  earlierOf?(viewer: Viewer, taskId: string): Promise<{ keys: string[]; hidden: number }>;
  /** Owner, named manager and MANAGER members of a project. */
  projectManagers(projectId: string): Promise<RulePerson[]>;
  /** The administrators and company Managers of these companies (administrators of no company: all of them). */
  companyLeads(companyIds: string[]): Promise<{ admins: RulePerson[]; managers: RulePerson[] }>;
  /** A company setting's value (the tool asks only for someone who may change it). */
  settingValue(key: string, viewer: Viewer): Promise<RuleSettingValue>;
  /** People's names. */
  names(ids: string[]): Promise<Map<string, string>>;
}
