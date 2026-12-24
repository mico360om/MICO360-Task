import type { TemplateTaskField } from '../templates/template-task-fields';
import type { CompletionMode } from '../project-health/completion';
import type { ChecklistTree } from '../tasks/checklist-tree';
import { STATUS_TONES } from '../../lib/colour-scheme';
export type ProjectStatus = 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'ARCHIVED';
/** SUPER_URGENT is a task priority only (the project routes take the four); the enum is shared with tasks. */
export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT' | 'SUPER_URGENT';

export interface ProjectRecord {
  id: string;
  code: string;
  /** The project's own number (e.g. the client's job number), free text; null when it has none. */
  number: string | null;
  name: string;
  description: string | null;
  clientName: string | null;
  managerId: string | null;
  ownerId: string | null;
  status: ProjectStatus;
  /**
   * companies: whether it counts as archived — its own status is ARCHIVED or every one of its
   * companies is (companies/project-archive). Set by the database repository; absent (a test double)
   * = its own status decides (`projectArchived`).
   */
  archived?: boolean;
  priority: Priority;
  color: string;
  /** One of PROJECT_ICONS, or null for the project's initials. */
  icon: string | null;
  imageUrl: string | null;
  startDate: Date | null;
  targetDate: Date | null;
  notes: string | null;
  /** Each night, its unfinished tasks on past days move to today's board (see ProjectTaskSettings). */
  carryForward: boolean;
  /** A task added without a due date gets today's date (see ProjectTaskSettings). */
  defaultDueToday: boolean;
  /** "New tasks in this project need approval" (see ProjectTaskSettings); absent = off. */
  newTasksNeedApproval?: boolean;
  /** 1.23.5: how its completion is counted, and a task's weight by priority when it has none of its own. */
  completionMode?: CompletionMode;
  weightUrgent?: number;
  weightHigh?: number;
  weightNormal?: number;
  weightLow?: number;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateProjectData {
  code: string;
  number?: string | null;
  name: string;
  description?: string | null;
  clientName?: string | null;
  managerId?: string | null;
  ownerId?: string | null;
  status?: ProjectStatus;
  priority?: Priority;
  color?: string;
  icon?: string | null;
  startDate?: Date | null;
  targetDate?: Date | null;
  notes?: string | null;
  carryForward?: boolean;
  defaultDueToday?: boolean;
  newTasksNeedApproval?: boolean;
  completionMode?: CompletionMode;
  weightUrgent?: number;
  weightHigh?: number;
  weightNormal?: number;
  weightLow?: number;
  createdById: string;
  /** Its team from the start, written with the project in one go (one row per person). */
  members?: NewProjectMember[];
  /** companies: its companies, written with it (`[0]` is its main company); the rules chose them. */
  companyIds?: string[];
  /** A project made from a template: its board and tasks instead of DEFAULT_COLUMNS, in the same transaction. */
  startWith?: StartingContent;
}

/** A task a new project starts with (from a template). */
export interface StartingTask {
  title: string;
  description: string | null;
  priority: Priority;
  startDate: Date | null;
  dueDate: Date | null;
  /** Its board day (tasks scheduled for the future: its start day when later than today); absent = `StartingContent.boardDate`. */
  boardDate?: Date;
  /** Who does it; null = the project's owner (the usual default for a new task), when it has one. */
  assigneeIds: string[] | null;
  /** 1.23.3: its checklists with titles and nesting (none done). */
  checklists: ChecklistTree;
}

/** What a project made from a template starts with: its board and its tasks, keyed CODE-1, CODE-2… in order. */
export interface StartingContent {
  columns: { name: string; category: 'BACKLOG' | 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'REVIEW' | 'DONE'; color: string }[];
  /** The column (its place in `columns`) every task starts in. */
  startColumn: number;
  tasks: StartingTask[];
  /** The board day the tasks appear on (today: per-date boards). */
  boardDate: Date;
  /** The template's name, noted on each task's "created" line in its history. */
  templateName: string;
  /** 1.24: the template's task categories, in order. */
  categories?: { name: string; color: string }[];
  /** Custom task fields (15 Dec 2026): the template's task fields, in order. */
  taskFields?: TemplateTaskField[];
}

/** A person put on a new project's team. */
export interface NewProjectMember {
  userId: string;
  role: 'MEMBER' | 'MANAGER';
}

export interface UpdateProjectData {
  number?: string | null;
  name?: string;
  description?: string | null;
  clientName?: string | null;
  managerId?: string | null;
  ownerId?: string | null;
  status?: ProjectStatus;
  priority?: Priority;
  color?: string;
  icon?: string | null;
  imageUrl?: string | null;
  startDate?: Date | null;
  targetDate?: Date | null;
  notes?: string | null;
  /** Absent = unchanged (older apps send updates without the task settings). */
  carryForward?: boolean;
  defaultDueToday?: boolean;
  newTasksNeedApproval?: boolean;
  /** 1.23.5: absent = unchanged. */
  completionMode?: CompletionMode;
  weightUrgent?: number;
  weightHigh?: number;
  weightNormal?: number;
  weightLow?: number;
}

/**
 * The board every new project starts with (positions 0..n, in this order). 1.23.8: each column's colour is its
 * status kind's in the one colour scheme (lib/colour-scheme.ts) — the website shows that whatever is stored; the
 * Android app shows the stored one.
 */
export const DEFAULT_COLUMNS = [
  { name: 'Backlog', category: 'BACKLOG', color: STATUS_TONES.BACKLOG.light.fill },
  { name: 'To Do', category: 'TODO', color: STATUS_TONES.TODO.light.fill },
  { name: 'In Progress', category: 'IN_PROGRESS', color: STATUS_TONES.IN_PROGRESS.light.fill },
  { name: 'Review', category: 'REVIEW', color: STATUS_TONES.REVIEW.light.fill },
  { name: 'Done', category: 'DONE', color: STATUS_TONES.DONE.light.fill },
] as const;

export interface ProjectRepository {
  /** Create a project with its DEFAULT_COLUMNS and team — or, `startWith`, a template's board and tasks — in one transaction. */
  create(data: CreateProjectData): Promise<ProjectRecord>;
  findById(id: string): Promise<ProjectRecord | null>;
  findByCode(code: string): Promise<ProjectRecord | null>;
  /** Whether any project — deleted ones too — has this code (the database keeps codes unique). */
  codeInUse?(code: string): Promise<boolean>;
  /** Every live project, or with a picked company that company's (an administrator's list). */
  list(pick?: string | null): Promise<ProjectRecord[]>;
  /**
   * Projects a non-admin user may see: those they own, manage or are on the team of (not ones they
   * merely created), inside one of their active companies, and with a pick in that company.
   */
  listForUser(userId: string, pick?: string | null): Promise<ProjectRecord[]>;
  /** Of listForUser, the ones the person owns, manages or is on the team of (a company Manager's "Show my projects only"). */
  listOwnForUser?(userId: string, pick?: string | null): Promise<ProjectRecord[]>;
  /**
   * 1.22: the live projects this person owns, manages or is on the team of — the team rule alone, no
   * company condition — and with a pick in that company: an administrator's own projects ("Show my
   * projects only").
   */
  listTeamOf?(userId: string, pick?: string | null): Promise<ProjectRecord[]>;
  /** True if the user owns, manages or is on the team of the project and shares an active company with it. */
  isAccessibleTo(projectId: string, userId: string): Promise<boolean>;
  /**
   * Change a project. `keepManagers`: in the same write, make sure these people are MANAGER members
   * (added, or promoted from MEMBER) — whoever held the owner or manager place keeps running it.
   * Someone deleted since is not put back on the team.
   */
  update(id: string, patch: UpdateProjectData, opts?: { keepManagers?: string[] }): Promise<ProjectRecord>;
  softDelete(id: string): Promise<void>;
}

/** Who may be picked for a project (owner, manager, team): people who are active and not deleted. */
export interface PeopleLookup {
  /** Those of `ids` who are active users, each once. */
  activeIds(ids: string[]): Promise<string[]>;
  /** companies: of these people, the non-admins who belong to none of these companies' active ones (with their names). */
  outsideCompanies?(userIds: string[], companyIds: string[]): Promise<{ id: string; name: string }[]>;
  /** companies: the project's active companies; null when it has none at all (a project from before companies). */
  projectCompanyIds?(projectId: string): Promise<string[] | null>;
}
