import { randomUUID } from 'node:crypto';
import { COMPANY_MANAGER_ROLE } from '../auth/company-manager';
import type { PrismaClient } from '@prisma/client';
import { ConflictError, ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { emailKey, emailProblem, nameProblem } from '../../lib/account-rules';
import { binExpiryOf } from '../recycle-bin/bin-rules';
import { normalizeTagNames } from '../tasks/tag-service';
import { checkGuest, guestEmailKey, guestPhoneKey, isSameGuest } from '../tasks/guest-contacts';
import { guestColumns, storedNameKey } from '../guests/guest-store';
import { fieldsOfProject } from '../task-fields/task-field-service';
import { parseFieldValue } from '../tasks/task-fields';
import { fieldCell, importFieldColumns } from './import-task-fields';
import { CODE_PATTERN, CODE_RULE, normalizeCode } from '../projects/project-icons';
import { WelcomeEmailUnavailableError } from '../users/welcome-service';
import type { NewTask } from '../tasks/task-service';
import type { NewUser } from '../users/user-repository';
import type { NewProjectRequest, ProjectActor } from '../projects/project-service';
import { categoryNameKey, CATEGORY_WORDS, MAX_TASK_CATEGORIES } from '../tasks/task-categories';
import { SUPER_URGENT_WORDS } from '../tasks/task-service';
import { IMPORT_KINDS, KIND_WORDS, SAMPLE_TITLES, checkMatches, type ImportKind } from './import-fields';
import { MAX_IMPORT_ROWS, type ImportRow } from './import-read';
import { parseBirthdayCell } from '../birthdays/birthday-rules';
import { findDepartment, NOTHING_TO_FILL, planFill, type FillContext, type FillPerson, type FillPlan } from './import-fill';
import { parseDay, parseHours, parsePriority, splitChecklist, splitKnown, splitList, splitName, textKey, type Priority } from './import-values';

/**
 * Excel/CSV import (3 Dec 2026): tasks into a project, users, a company's guest contacts and projects.
 *
 *   preview  every row: Ready, "Already here — skipped" (or "Same as row N in this file — skipped"), or its
 *            problems in words. Nothing is written.
 *   run      the same check again (things may have changed since the preview), then the ready rows are added
 *            through the usual services (task numbers, search, history, companies, teams as anywhere else);
 *            the batch remembers what it added. An existing record is never changed.
 *   undo     within 24 hours, by the person who imported: tasks go to the Recycle Bin together; users,
 *            projects and guests are removed only while nothing has used them, the rest are listed with why.
 *
 * Who: tasks — everyone who can open the project (Board Excel, owner 30 Dec 2026: employees too, and each
 * undoes only their own import); users, projects and guests — administrators.
 */

export const UNDO_HOURS = 24;
const UNDO_MS = UNDO_HOURS * 3600_000;
const LIST_DAYS = 30;
const VARCHAR = 191;
const TEXT_BYTES = 65_535;
const CHECKLIST_MAX = 100;
const JOB_TITLE_MAX = 120;

export interface ImportActor {
  id: string;
  roles: string[];
  ip?: string | null;
  /** The company picked in the top bar (a site with several companies), if any. */
  pick?: string | null;
}

export interface ImportInput {
  kind: ImportKind;
  /** Tasks: the project they go into. */
  projectId?: string;
  /** Guests: the company whose list they join. */
  companyId?: string;
  fileName: string;
  headers: string[];
  /** One field key (or null: not imported) for each column. */
  matches: Array<string | null>;
  rows: ImportRow[];
  /** Users: send each new person a welcome email now (on by default on the page). */
  sendWelcome?: boolean;
  /**
   * Users (Department Management, shared with Birthdays): "Fill in missing details for people already here" — a person
   * already here (same email) gets each EMPTY detail the row has (import-fill.ts); nothing is ever overwritten.
   */
  fillMissing?: boolean;
}

export type RowStatus = 'ready' | 'added' | 'filled' | 'skipped' | 'problem';

export interface ImportRowResult {
  rowNumber: number;
  status: RowStatus;
  /** The row's title or name, as the preview lists it. */
  label: string;
  reason?: string;
  problems?: string[];
  /** Something to know about a row that is imported all the same (a person without a designation). */
  warnings?: string[];
  /** Tasks: the board column a ready row goes to, or an added one is in (ImportPreview.columns). */
  columnId?: string;
}

export interface ImportTarget {
  type: 'project' | 'company';
  id: string;
  name: string;
}

export interface ImportPreview {
  /** fill: of the ready rows, people already here whose empty details are filled in (fill-in mode). */
  counts: { ready: number; skipped: number; problems: number; fill?: number };
  rows: ImportRowResult[];
  target: ImportTarget | null;
  /** Tasks: the project's board columns, in order. */
  columns?: Array<{ id: string; name: string }>;
  /** Users: can welcome emails be sent from this server? */
  welcome?: { available: boolean };
}

export interface UndoResult {
  at: string;
  removed: number;
  kept: Array<{ label: string; reason: string }>;
}

export interface BatchView {
  id: string;
  kind: ImportKind;
  fileName: string;
  createdAt: string;
  added: number;
  skipped: number;
  problems: number;
  target: ImportTarget | null;
  /** Until when "Undo this import" works. */
  undoUntil: string;
  canUndo: boolean;
  undone: UndoResult | null;
}

export interface ImportOutcome {
  batch: BatchView;
  /** filled: people already here whose empty details were filled in (not part of the batch: undo never touches them). */
  counts: { added: number; skipped: number; problems: number; filled?: number };
  rows: ImportRowResult[];
  columns?: Array<{ id: string; name: string }>;
  /** Users: welcome emails being sent (after the answer). */
  welcome?: { sending: number };
}

export interface ImportAuditEntry {
  userId: string;
  module: string;
  action: string;
  entityId: string | null;
  newValue?: unknown;
  oldValue?: unknown;
  ip?: string | null;
}

export interface ImportServiceDeps {
  prisma: PrismaClient;
  timeZone: string;
  now?: () => Date;
  /** Who may import into a project: everyone who can open it. */
  canViewProject(userId: string, roles: string[], projectId: string): Promise<boolean>;
  /** Who runs it: only they set Super Urgent, and finish a task that needs approval. */
  canManageProject(userId: string, roles: string[], projectId: string): Promise<boolean>;
  /** Of these people, the ones who may be given the project's tasks (active, on its team). */
  eligibleAssignees(projectId: string, userIds: string[]): Promise<string[]>;
  createTask(input: NewTask): Promise<{ id: string; key: string; title: string; projectId: string }>;
  createUser(input: NewUser): Promise<{ id: string }>;
  deleteUser(id: string): Promise<void>;
  createProject(input: NewProjectRequest, actor: ProjectActor, pick: string | null): Promise<{ id: string; code: string; name: string; team: Array<{ userId: string }> }>;
  welcome?: { isConfigured(): boolean; sendMany(userIds: string[]): Promise<Array<{ sent: boolean }>> };
  /** The Recycle Bin's history and audit lines for tasks an undo sent there. */
  binDeleted?(e: { actorId: string; taskIds: string[]; batchId: string | null; ip?: string | null }): Promise<void>;
  audit?(e: ImportAuditEntry): Promise<unknown>;
  /** After tasks were added to a project or sent to the bin (open boards refresh). */
  onTasksChanged?(projectId: string, event: 'task:created' | 'task:deleted', taskIds: string[]): void;
  /** A new project's team is told, as for a project made on the form. */
  onProjectCreated?(actorId: string, project: { id: string; code: string; name: string }, userIds: string[]): Promise<void>;
  onError?(err: unknown, what: string): void;
}

/** Board Excel: what a task row is told (shown on the website in its language). */
export const SAMPLE_ROW = 'Sample row from the template — skipped';
export const WAITS_FOR_APPROVAL = 'Finished tasks need approval here: it waits for approval first.';
export const STARTS_LATER = 'It starts later: the board shows it from its start date.';

/** A row's outcome while being checked; `value` is what a ready row will be created from. */
/** Designation (owner, 21 Dec 2026): a row without one still imports; the preview says so. */
export const NO_DESIGNATION = 'No designation: the profile will show it as missing.';

interface Planned<T> {
  rowNumber: number;
  label: string;
  status: 'ready' | 'skipped' | 'problem';
  reason?: string;
  problems?: string[];
  warnings?: string[];
  /** Tasks: the board column it goes to. */
  columnId?: string;
  value?: T;
  /** Fill-in mode: a person already here and the empty details this row fills (instead of `value`). */
  fill?: { userId: string; fills: FillPlan['fills'] };
}

interface Plan<T> {
  target: ImportTarget | null;
  rows: Planned<T>[];
  /** Tasks: the project's board columns, in order. */
  columns?: Array<{ id: string; name: string }>;
  /** Users: the departments the rows were checked against (the fill-in mode's audit names them). */
  fillCtx?: FillContext;
}

const fillCtxOf = (p: Plan<unknown>): FillContext => p.fillCtx ?? { departments: [] };

const ALREADY_HERE = 'Already here — skipped';
const sameAs = (rowNumber: number) => `Same as row ${rowNumber} in this file — skipped`;
const isAdmin = (roles: string[]) => roles.includes('ADMIN');
const nameOf = (p: { firstName: string; lastName: string; username?: string }) => `${p.firstName} ${p.lastName}`.trim() || p.username || '';
const dayDate = (day: string | null): Date | null => (day ? new Date(`${day}T00:00:00.000Z`) : null);

/** Column kinds a Status cell may name instead of a column's own name. */
const STATUS_WORDS: Record<string, string> = {
  backlog: 'BACKLOG',
  todo: 'TODO',
  'to do': 'TODO',
  open: 'TODO',
  new: 'TODO',
  'not started': 'TODO',
  'in progress': 'IN_PROGRESS',
  doing: 'IN_PROGRESS',
  started: 'IN_PROGRESS',
  ongoing: 'IN_PROGRESS',
  blocked: 'BLOCKED',
  waiting: 'BLOCKED',
  'on hold': 'BLOCKED',
  review: 'REVIEW',
  'in review': 'REVIEW',
  done: 'DONE',
  complete: 'DONE',
  completed: 'DONE',
  finished: 'DONE',
  closed: 'DONE',
};

/** A row's cell for a field (by the person's matches), trimmed; '' when the field isn't matched. */
function fieldReader(matches: Array<string | null>) {
  const at = new Map<string, number>();
  matches.forEach((m, i) => {
    if (m && !at.has(m)) at.set(m, i);
  });
  return {
    has: (key: string) => at.has(key),
    get: (row: ImportRow, key: string) => {
      const i = at.get(key);
      return i === undefined ? '' : (row.cells[i] ?? '').trim();
    },
  };
}

interface Person {
  id: string;
  email: string;
  username: string;
  firstName: string;
  lastName: string;
  status: string;
  roles: string[];
}

export function createImportService(deps: ImportServiceDeps) {
  const { prisma } = deps;
  const now = deps.now ?? (() => new Date());
  const pending = new Set<Promise<unknown>>();
  const fail = (what: string) => (err: unknown) => {
    if (deps.onError) deps.onError(err, what);
    else console.error(`import: ${what} failed`, err);
  };

  // ---- shared lookups ---------------------------------------------------------------------------------

  /** Staff people (not deleted, not client accounts), found by email, username or full name. */
  async function peopleIndex() {
    const rows = await prisma.user.findMany({
      where: { deletedAt: null },
      select: { id: true, email: true, username: true, firstName: true, lastName: true, status: true, roles: { select: { role: { select: { name: true } } } } },
    });
    const people: Person[] = rows.map((u) => ({ ...u, status: String(u.status), roles: u.roles.map((r) => r.role.name) })).filter((p) => !p.roles.includes('CLIENT'));
    const byEmail = new Map(people.map((p) => [emailKey(p.email), p]));
    const byUsername = new Map(people.map((p) => [p.username.toLowerCase(), p]));
    const byName = new Map<string, Person[]>();
    for (const p of people) {
      const k = textKey(nameOf(p));
      byName.set(k, [...(byName.get(k) ?? []), p]);
    }
    /** A person by what a cell says, or the problem in words. */
    function find(token: string, what = 'person'): { person: Person } | { problem: string } {
      const t = token.trim();
      const hit = byEmail.get(emailKey(t)) ?? byUsername.get(t.toLowerCase().replace(/^@/, ''));
      if (hit) return { person: hit };
      const named = byName.get(textKey(t)) ?? [];
      if (named.length === 1) return { person: named[0]! };
      if (named.length > 1) return { problem: `More than one person is called ${t}. Use their email instead.` };
      return { problem: `Unknown ${what}: ${t}` };
    }
    return { find };
  }

  /** Companies by name or code. */
  async function companyIndex() {
    const companies = await prisma.company.findMany({ select: { id: true, name: true, code: true, status: true } });
    function find(token: string): { company: (typeof companies)[number] } | { problem: string } {
      const t = token.trim();
      const hit = companies.find((c) => textKey(c.name) === textKey(t) || c.code.toUpperCase() === t.toUpperCase());
      if (!hit) return { problem: `Unknown company: ${t}` };
      if (hit.status !== 'ACTIVE') return { problem: `${hit.name} is archived.` };
      return { company: hit };
    }
    /** Several companies in one cell (separated by semicolons). */
    function findAll(cell: string): { ids: string[]; names: string[]; problems: string[] } {
      const out = { ids: [] as string[], names: [] as string[], problems: [] as string[] };
      for (const token of cell.split(';').map((s) => s.trim()).filter(Boolean)) {
        const r = find(token);
        if ('problem' in r) out.problems.push(r.problem);
        else if (!out.ids.includes(r.company.id)) {
          out.ids.push(r.company.id);
          out.names.push(r.company.name);
        }
      }
      return out;
    }
    const active = companies.filter((c) => c.status === 'ACTIVE');
    return { find, findAll, active, byId: new Map(companies.map((c) => [c.id, c])) };
  }

  /** Marks rows already here, the same as an earlier row of the file, or with problems; the rest ready. */
  function settle<T>(rows: Planned<T>[], row: ImportRow, label: string, key: string | null, here: (key: string) => boolean, seen: Map<string, number>, problems: string[], value: T, warnings: string[] = []): void {
    if (key && here(key)) {
      rows.push({ rowNumber: row.rowNumber, label, status: 'skipped', reason: ALREADY_HERE });
      return;
    }
    if (key && seen.has(key)) {
      rows.push({ rowNumber: row.rowNumber, label, status: 'skipped', reason: sameAs(seen.get(key)!) });
      return;
    }
    if (problems.length) {
      rows.push({ rowNumber: row.rowNumber, label, status: 'problem', problems });
      return;
    }
    if (key) seen.set(key, row.rowNumber);
    rows.push({ rowNumber: row.rowNumber, label, status: 'ready', value, ...(warnings.length ? { warnings } : {}) });
  }

  function checkInput(input: ImportInput): void {
    if (!IMPORT_KINDS.includes(input.kind)) throw new NotFoundError('Unknown import.');
    if (input.rows.length > MAX_IMPORT_ROWS) throw new ValidationError(`Import at most ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows at a time — split the file.`);
    const problems = checkMatches(input.kind, input.matches);
    if (problems.length) throw new ValidationError(problems.join(' '), { matches: problems });
  }

  function requireAdmin(actor: ImportActor): void {
    if (!isAdmin(actor.roles)) throw new ForbiddenError(`Only administrators can import ${KIND_WORDS.users.many}, ${KIND_WORDS.projects.many} and guest contacts.`);
  }

  // ---- tasks ------------------------------------------------------------------------------------------

  /** Custom task fields (15 Dec 2026): a row's field values (stored form, by field id), written after the task. */
  type TaskValue = Omit<NewTask, 'createdById'> & { fieldValues?: Record<string, string> };

  async function taskProject(actor: ImportActor, projectId: string | undefined) {
    if (!projectId) throw new ValidationError('Pick the project the tasks go into.');
    const project = await prisma.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true, name: true, code: true, status: true, requireCategory: true, newTasksNeedApproval: true } });
    if (!project) throw new NotFoundError('Project not found.');
    if (!(await deps.canViewProject(actor.id, actor.roles, project.id))) {
      throw new ForbiddenError('You can import tasks only into projects you belong to.');
    }
    if (project.status === 'ARCHIVED') throw new ValidationError('This project is archived. Unarchive it to import tasks into it.');
    return project;
  }

  async function planTasks(actor: ImportActor, input: ImportInput): Promise<Plan<TaskValue>> {
    const project = await taskProject(actor, input.projectId);
    const f = fieldReader(input.matches);
    const columns = await prisma.kanbanColumn.findMany({ where: { projectId: project.id, enabled: true }, orderBy: { position: 'asc' }, select: { id: true, name: true, category: true } });
    if (columns.length === 0) throw new ValidationError('This project has no columns to put tasks in.');
    const existing = new Set((await prisma.task.findMany({ where: { projectId: project.id, deletedAt: null }, select: { title: true } })).map((t) => textKey(t.title)));
    const people = f.has('assignees') ? await peopleIndex() : null;
    const admin = isAdmin(actor.roles);
    const runs = admin || (await deps.canManageProject(actor.id, actor.roles, project.id));
    const categories = await prisma.projectCategory.findMany({ where: { projectId: project.id, retiredAt: null }, orderBy: { position: 'asc' }, select: { id: true, name: true, nameKey: true } });
    const samples = new Set(SAMPLE_TITLES.map(textKey));
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: deps.timeZone }).format(now());
    const notOnTeam = (token: string) => `${token} isn’t on this project’s team.`;
    // Custom task fields: a column matched to one ("field:<id>"), or not matched but named like one ("Cost", "Cost (OMR)").
    const fieldCols = importFieldColumns(await fieldsOfProject(prisma, project.id), input.headers, input.matches);

    // First pass: every row's own checks; the assignees' team check is asked once for the whole file.
    const drafts = input.rows.map((row) => {
      const problems: string[] = [];
      const title = f.get(row, 'title').replace(/\s+/g, ' ');
      if (!title) problems.push('No title.');
      else if (title.length > VARCHAR) problems.push(`The title is longer than ${VARCHAR} characters.`);
      const description = f.get(row, 'description');
      if (Buffer.byteLength(description, 'utf8') > TEXT_BYTES) problems.push('The description is too long.');
      const assignees: Array<{ token: string; id: string }> = [];
      for (const token of splitList(f.get(row, 'assignees'))) {
        const r = people!.find(token, 'assignee');
        // Security review (Dec 2026): someone who runs a project (not an administrator) isn't told whether
        // a name, email or username is on the site at all — unknown, inactive and not on the team read alike.
        if (!admin && ('problem' in r || r.person.status !== 'ACTIVE')) problems.push(notOnTeam(token));
        else if ('problem' in r) problems.push(r.problem);
        else if (r.person.status !== 'ACTIVE') problems.push(`${token} isn’t an active user.`);
        else if (!assignees.some((a) => a.id === r.person.id)) assignees.push({ token, id: r.person.id });
      }
      const due = parseDay(f.get(row, 'dueDate'));
      if (!due.ok) problems.push(due.problem);
      const priorityCell = f.get(row, 'priority');
      const priority = parsePriority(priorityCell);
      if (!priority) problems.push(`“${priorityCell}” isn’t a priority. Use Low, Normal, High or Urgent.`);
      if (priority === 'SUPER_URGENT' && !runs) problems.push(SUPER_URGENT_WORDS.set);
      const start = parseDay(f.get(row, 'startDate'));
      if (!start.ok) problems.push(start.problem);
      if (start.ok && due.ok && start.day && due.day && start.day > due.day) problems.push('The start date must be on or before the due date.');
      const estimate = parseHours(f.get(row, 'estimatedHours'));
      if (!estimate.ok) problems.push(estimate.problem);
      const categoryIds: string[] = [];
      for (const token of splitKnown(f.get(row, 'categories'), (s) => categories.some((c) => c.nameKey === categoryNameKey(s)))) {
        const hit = categories.find((c) => c.nameKey === categoryNameKey(token));
        if (!hit) problems.push(categories.length ? `“${token}” isn’t one of this project’s categories (${categories.slice(0, 8).map((c) => c.name).join(', ')}${categories.length > 8 ? '…' : ''}).` : `“${token}”: this project has no categories.`);
        else if (!categoryIds.includes(hit.id)) categoryIds.push(hit.id);
      }
      if (categoryIds.length > MAX_TASK_CATEGORIES) problems.push(CATEGORY_WORDS.full);
      // The project's own rule for new tasks, as on the New task form.
      if (project.requireCategory && categories.length && !f.get(row, 'categories').trim()) problems.push('This project asks for a category on every task.');
      const statusCell = f.get(row, 'status');
      let column = columns[0]!;
      if (statusCell) {
        const named = columns.find((c) => textKey(c.name) === textKey(statusCell));
        const kind = STATUS_WORDS[textKey(statusCell).replace(/[-_]/g, ' ')];
        const byKind = kind ? columns.find((c) => c.category === kind) : undefined;
        if (named ?? byKind) column = (named ?? byKind)!;
        else problems.push(`“${statusCell}” isn’t one of this project’s columns (${columns.map((c) => c.name).join(', ')}).`);
      }
      let tagNames: string[] = [];
      try {
        tagNames = normalizeTagNames(splitList(f.get(row, 'tags')));
      } catch (err) {
        problems.push(err instanceof Error ? err.message : 'Check the tags.');
      }
      const checklist = splitChecklist(f.get(row, 'checklist'));
      if (checklist.length > CHECKLIST_MAX) problems.push(`A checklist can have at most ${CHECKLIST_MAX} items.`);
      if (checklist.some((c) => c.length > VARCHAR)) problems.push(`A checklist item is longer than ${VARCHAR} characters.`);
      const fieldValues: Record<string, string> = {};
      for (const c of fieldCols) {
        const parsed = parseFieldValue(c.field, fieldCell(c.field, (row.cells[c.index] ?? '').trim()));
        if (!parsed.ok) problems.push(parsed.problem);
        else if (parsed.value !== null) fieldValues[c.field.id] = parsed.value;
      }
      return { row, title, description, assignees, due: due.ok ? due.day : null, priority: (priority ?? 'NORMAL') as Priority, column, tagNames, checklist, problems, fieldValues, start: start.ok ? start.day : null, hours: estimate.ok ? estimate.hours : null, categoryIds };
    });
    const allIds = [...new Set(drafts.flatMap((d) => d.assignees.map((a) => a.id)))];
    const onTeam = new Set(allIds.length ? await deps.eligibleAssignees(project.id, allIds) : []);

    const rows: Planned<TaskValue>[] = [];
    const seen = new Map<string, number>();
    for (const d of drafts) {
      if (samples.has(textKey(d.title))) {
        rows.push({ rowNumber: d.row.rowNumber, label: d.title, status: 'skipped', reason: SAMPLE_ROW });
        continue;
      }
      for (const a of d.assignees) if (!onTeam.has(a.id)) d.problems.push(notOnTeam(a.token));
      const value: TaskValue = {
        title: d.title,
        projectId: project.id,
        columnId: d.column.id,
        priority: d.priority,
        ...(d.description ? { description: d.description } : {}),
        ...(d.due ? { dueDate: dayDate(d.due) } : {}),
        ...(d.start ? { startDate: dayDate(d.start) } : {}),
        ...(d.hours !== null ? { estimatedHours: d.hours } : {}),
        ...(d.categoryIds.length ? { categoryIds: d.categoryIds } : {}),
        tagNames: d.tagNames,
        assigneeIds: d.assignees.map((a) => a.id),
        ...(d.checklist.length ? { checklist: d.checklist } : {}),
        ...(Object.keys(d.fieldValues).length ? { fieldValues: d.fieldValues } : {}),
      };
      settle(rows, d.row, d.title || `Row ${d.row.rowNumber}`, d.title ? textKey(d.title) : null, (k) => existing.has(k), seen, d.problems, value, [
        ...(d.column.category === 'DONE' && project.newTasksNeedApproval && !runs ? [WAITS_FOR_APPROVAL] : []),
        ...(d.start && d.start > today ? [STARTS_LATER] : []),
      ]);
      const planned = rows.at(-1)!;
      if (planned.status === 'ready') planned.columnId = d.column.id;
    }
    return { target: { type: 'project', id: project.id, name: project.name }, rows, columns: columns.map((c) => ({ id: c.id, name: c.name })) };
  }

  // ---- users ------------------------------------------------------------------------------------------

  /** Fill-in mode: the people already here (not deleted), by email, with what the fill fields look at. */
  async function fillPeople(): Promise<Map<string, FillPerson>> {
    const users = await prisma.user.findMany({
      where: { deletedAt: null },
      select: { id: true, email: true, departmentId: true, birthMonth: true, birthDay: true, companies: { select: { companyId: true } }, roles: { select: { role: { select: { name: true } } } } },
    });
    return new Map(users.map((u) => [emailKey(u.email), { id: u.id, departmentId: u.departmentId, companyIds: u.companies.map((c) => c.companyId), client: u.roles.some((r) => r.role.name === 'CLIENT'), hasBirthday: u.birthMonth !== null && u.birthDay !== null }]));
  }

  /** Fill-in mode: one row for a person already here — fills their empty details, else skipped (never overwrites). */
  function planFillRow<T>(rows: Planned<T>[], row: ImportRow, person: FillPerson, key: string, seen: Map<string, number>, cellOf: (k: string) => string, ctx: FillContext): void {
    const label = cellOf('email');
    if (seen.has(key)) {
      rows.push({ rowNumber: row.rowNumber, label, status: 'skipped', reason: sameAs(seen.get(key)!) });
      return;
    }
    seen.set(key, row.rowNumber);
    const p = planFill(person, cellOf, ctx);
    if (p.problems.length) rows.push({ rowNumber: row.rowNumber, label, status: 'problem', problems: p.problems });
    else if (p.fills.length === 0) rows.push({ rowNumber: row.rowNumber, label, status: 'skipped', reason: NOTHING_TO_FILL });
    else rows.push({ rowNumber: row.rowNumber, label, status: 'ready', reason: `Fills in: ${p.fills.map((x) => x.field.label).join(', ')}`, fill: { userId: person.id, fills: p.fills } });
  }

  /** Fill-in mode: writes the empty details (each only while still empty) and audits it as a user change. */
  async function applyFill(actor: ImportActor, fill: NonNullable<Planned<unknown>['fill']>, ctx: FillContext): Promise<boolean> {
    let changed = false;
    const oldValue: Record<string, unknown> = {};
    const newValue: Record<string, unknown> = {};
    for (const { field, value } of fill.fills) {
      const done = await prisma.user.updateMany({ where: { id: fill.userId, deletedAt: null, ...field.emptyWhere }, data: field.data(value) });
      if (done.count === 0) continue;
      changed = true;
      const a = field.audit(value, ctx);
      oldValue[a.key] = null;
      newValue[a.key] = a.value;
    }
    if (changed) {
      await deps
        .audit?.({ userId: actor.id, module: 'users', action: 'user.update', entityId: fill.userId, newValue: { ...newValue, imported: true }, oldValue, ip: actor.ip ?? null })
        .catch(fail('audit line'));
    }
    return changed;
  }

  async function planUsers(actor: ImportActor, input: ImportInput): Promise<Plan<NewUser>> {
    requireAdmin(actor);
    const f = fieldReader(input.matches);
    const existing = await prisma.user.findMany({ where: { deletedAt: null }, select: { email: true, username: true } });
    const emails = new Set(existing.map((u) => emailKey(u.email)));
    const usernames = new Set(existing.map((u) => u.username.toLowerCase()));
    const companies = await companyIndex();
    const pick = actor.pick && companies.byId.get(actor.pick)?.status === 'ACTIVE' ? actor.pick : null;
    // Department Management: the Department column (new people) and the fill-in mode (people already here).
    const fillCtx: FillContext = { departments: f.has('department') ? await prisma.department.findMany({ select: { id: true, name: true, code: true, companyId: true, active: true } }) : [], now: new Date() };
    const here = input.fillMissing ? await fillPeople() : null;

    const rows: Planned<NewUser>[] = [];
    const seen = new Map<string, number>();
    for (const row of input.rows) {
      const problems: string[] = [];
      const hereKey = here ? emailKey(f.get(row, 'email')) : null;
      const person = hereKey ? here!.get(hereKey) : undefined;
      if (person && hereKey) {
        planFillRow(rows, row, person, hereKey, seen, (k) => f.get(row, k), fillCtx);
        continue;
      }
      let firstName = f.get(row, 'firstName');
      let lastName = f.get(row, 'lastName');
      const full = f.get(row, 'name');
      if (!firstName && !lastName && full) ({ firstName, lastName } = splitName(full));
      const fromFull = !f.get(row, 'firstName') && !f.get(row, 'lastName') && !!full;
      const first = nameProblem(firstName, 'firstName');
      if (first) problems.push(first);
      const last = nameProblem(lastName, 'lastName');
      if (last) problems.push(fromFull && firstName ? 'Enter a last name (the full name has one word).' : last);
      const email = f.get(row, 'email');
      const badEmail = emailProblem(email);
      if (badEmail) problems.push(badEmail);
      const jobTitle = f.get(row, 'jobTitle');
      if (jobTitle.length > JOB_TITLE_MAX) problems.push(`The designation is longer than ${JOB_TITLE_MAX} characters.`);
      const roleCell = textKey(f.get(row, 'role'));
      let role = 'EMPLOYEE';
      let roleProblem: string | null = null;
      if (['admin', 'administrator', 'admins'].includes(roleCell)) role = 'ADMIN';
      // Manager role (owner, 10 Dec 2026): the role column takes Manager (the company-wide role, not a project's).
      else if (['manager', 'managers'].includes(roleCell)) role = COMPANY_MANAGER_ROLE;
      else if (roleCell === 'client') roleProblem = 'Client accounts are made on the Clients page.';
      else if (roleCell && !['employee', 'staff', 'member', 'user'].includes(roleCell)) roleProblem = `“${f.get(row, 'role')}” isn’t a role. Use Administrator, Manager or Employee.`;
      const named = companies.findAll(f.get(row, 'company'));
      problems.push(...named.problems);
      if (roleProblem) problems.push(roleProblem);
      let companyIds = named.ids;
      if (!f.get(row, 'company')) {
        if (pick) companyIds = [pick];
        else if (companies.active.length === 1) companyIds = [companies.active[0]!.id];
        else if (role !== 'ADMIN' && companies.active.length > 1) problems.push('Name the company: this site has more than one.');
      }
      let departmentId: string | null = null;
      const departmentCell = f.get(row, 'department');
      if (departmentCell) {
        const hit = findDepartment(departmentCell, companyIds, fillCtx.departments);
        if ('problem' in hit) problems.push(hit.problem);
        else departmentId = hit.department.id;
      }
      // Birthdays: day and month, the year optional.
      let birthday: NewUser['birthday'] = null;
      const birthdayCell = f.get(row, 'birthday');
      if (birthdayCell) {
        const b = parseBirthdayCell(birthdayCell, fillCtx.now ?? new Date());
        if (b.ok) birthday = { month: b.value.month, day: b.value.day, year: b.value.year ?? null };
        else problems.push(b.problem);
      }
      const label = `${`${firstName} ${lastName}`.trim() || email || `Row ${row.rowNumber}`}${email && (firstName || lastName) ? ` (${email})` : ''}`;
      const key = badEmail ? null : emailKey(email);
      // A username from the email's first part, made unique (the person can change it later).
      let username = '';
      if (key && problems.length === 0 && !emails.has(key) && !seen.has(key)) {
        let base = (email.split('@')[0] ?? '').replace(/[^\p{L}\p{N}._-]/gu, '').slice(0, 28);
        if (base.length < 3) base = `${base}user`;
        username = base;
        for (let n = 2; usernames.has(username.toLowerCase()); n++) username = `${base.slice(0, 32 - String(n).length)}${n}`;
        usernames.add(username.toLowerCase());
      }
      const value: NewUser = { email, username, firstName, lastName, roleNames: [role], companyIds, primaryCompanyId: companyIds[0] ?? null, ...(jobTitle ? { jobTitle } : {}), ...(departmentId ? { departmentId } : {}), ...(birthday ? { birthday } : {}) };
      settle(rows, row, label, key, (k) => emails.has(k), seen, problems, value, jobTitle ? [] : [NO_DESIGNATION]);
    }
    return { target: null, rows, fillCtx };
  }

  // ---- guests -----------------------------------------------------------------------------------------

  type GuestValue = ReturnType<typeof guestColumns>;

  async function guestCompany(actor: ImportActor, companyId: string | undefined) {
    requireAdmin(actor);
    if (!companyId) throw new ValidationError('Pick the company whose guest list they join.');
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, status: true } });
    if (!company) throw new NotFoundError('Company not found.');
    if (company.status !== 'ACTIVE') throw new ValidationError('This company is archived.');
    return company;
  }

  async function planGuests(actor: ImportActor, input: ImportInput): Promise<Plan<GuestValue>> {
    const company = await guestCompany(actor, input.companyId);
    const f = fieldReader(input.matches);
    const existing = await prisma.guestContact.findMany({ where: { companyId: company.id, mergedIntoId: null }, select: { name: true, company: true, email: true, phone: true } });
    const emails = new Set(existing.map((g) => guestEmailKey(g.email)).filter(Boolean));
    const phones = new Set(existing.map((g) => guestPhoneKey(g.phone)).filter(Boolean));
    const rows: Planned<GuestValue>[] = [];
    const seenEmail = new Map<string, number>();
    const seenPhone = new Map<string, number>();
    const seenBare: Array<{ rowNumber: number; guest: GuestValue }> = [];
    for (const row of input.rows) {
      const check = checkGuest({ name: f.get(row, 'name'), company: f.get(row, 'company') || null, designation: f.get(row, 'designation') || null, email: f.get(row, 'email') || null, phone: f.get(row, 'phone') || null });
      const label = f.get(row, 'name') || `Row ${row.rowNumber}`;
      const eKey = guestEmailKey(f.get(row, 'email'));
      const pKey = guestPhoneKey(f.get(row, 'phone'));
      // The owner's rule: the same email or phone in the company. Without either, the guest list's own
      // "same person" rule (same name, same company or no details at all) keeps a re-import from doubling them.
      const here = (eKey && emails.has(eKey)) || (pKey && phones.has(pKey)) || (!eKey && !pKey && existing.some((g) => isSameGuest(g, { name: label, company: f.get(row, 'company') || null })));
      if (here) {
        rows.push({ rowNumber: row.rowNumber, label, status: 'skipped', reason: ALREADY_HERE });
        continue;
      }
      if (!check.ok) {
        rows.push({ rowNumber: row.rowNumber, label, status: 'problem', problems: Object.values(check.problems).filter((p): p is string => !!p) });
        continue;
      }
      const value = guestColumns(check.guest);
      const earlier = (eKey && seenEmail.get(eKey)) || (pKey && seenPhone.get(pKey)) || (!eKey && !pKey ? seenBare.find((s) => isSameGuest(s.guest, value))?.rowNumber : undefined);
      if (earlier) {
        rows.push({ rowNumber: row.rowNumber, label, status: 'skipped', reason: sameAs(earlier) });
        continue;
      }
      if (eKey) seenEmail.set(eKey, row.rowNumber);
      if (pKey) seenPhone.set(pKey, row.rowNumber);
      if (!eKey && !pKey) seenBare.push({ rowNumber: row.rowNumber, guest: value });
      rows.push({ rowNumber: row.rowNumber, label, status: 'ready', value });
    }
    return { target: { type: 'company', id: company.id, name: company.name }, rows };
  }

  // ---- projects ---------------------------------------------------------------------------------------

  /** Department Management: and its departments (linked after it is made). */
  type ProjectValue = NewProjectRequest & { departmentIds?: string[] };

  async function planProjects(actor: ImportActor, input: ImportInput): Promise<Plan<ProjectValue>> {
    requireAdmin(actor);
    const f = fieldReader(input.matches);
    const codes = await prisma.project.findMany({ select: { code: true, deletedAt: true } });
    const live = new Set(codes.filter((c) => !c.deletedAt).map((c) => c.code.toUpperCase()));
    const deleted = new Set(codes.filter((c) => c.deletedAt).map((c) => c.code.toUpperCase()));
    const companies = await companyIndex();
    const people = f.has('manager') ? await peopleIndex() : null;
    const pick = actor.pick && companies.byId.get(actor.pick)?.status === 'ACTIVE' ? actor.pick : null;
    const primary = await prisma.user.findUnique({ where: { id: actor.id }, select: { primaryCompanyId: true } });
    const ownDefault = primary?.primaryCompanyId && companies.byId.get(primary.primaryCompanyId)?.status === 'ACTIVE' ? primary.primaryCompanyId : null;
    const departments = f.has('departments') ? await prisma.department.findMany({ select: { id: true, name: true, code: true, companyId: true, active: true } }) : [];

    const rows: Planned<ProjectValue>[] = [];
    const seen = new Map<string, number>();
    for (const row of input.rows) {
      const problems: string[] = [];
      const name = f.get(row, 'name').replace(/\s+/g, ' ');
      if (!name) problems.push('No name.');
      else if (name.length > VARCHAR) problems.push(`The name is longer than ${VARCHAR} characters.`);
      const code = normalizeCode(f.get(row, 'code'));
      const goodCode = CODE_PATTERN.test(code);
      if (!code) problems.push('No code.');
      else if (!goodCode) problems.push(CODE_RULE);
      else if (deleted.has(code)) problems.push(`The code ${code} belonged to a deleted project. Codes are never used twice — choose another.`);
      const named = companies.findAll(f.get(row, 'company'));
      problems.push(...named.problems);
      let companyIds = named.ids;
      if (!f.get(row, 'company')) {
        const fallback = pick ?? ownDefault ?? (companies.active.length === 1 ? companies.active[0]!.id : null);
        if (fallback) companyIds = [fallback];
        else problems.push('Name the company: this site has more than one.');
      }
      let managerId: string | null = null;
      const managerCell = f.get(row, 'manager');
      if (managerCell) {
        const r = people!.find(managerCell);
        if ('problem' in r) problems.push(r.problem);
        else if (r.person.status !== 'ACTIVE') problems.push(`${managerCell} isn’t an active user.`);
        else {
          managerId = r.person.id;
          if (!r.person.roles.includes('ADMIN') && companyIds.length && named.problems.length === 0) {
            const inOne = await prisma.companyMember.count({ where: { userId: managerId, companyId: { in: companyIds } } });
            if (!inOne) problems.push(`${managerCell} isn’t in ${companyIds.map((id) => companies.byId.get(id)?.name ?? id).join(' or ')}. Add them to the company first, or name someone else.`);
          }
        }
      }
      const start = parseDay(f.get(row, 'startDate'));
      if (!start.ok) problems.push(start.problem);
      const target = parseDay(f.get(row, 'targetDate'));
      if (!target.ok) problems.push(target.problem);
      if (start.ok && target.ok && start.day && target.day && start.day > target.day) problems.push('The start date is after the target date.');
      const departmentIds: string[] = [];
      for (const token of f.get(row, 'departments').split(';').map((x) => x.trim()).filter(Boolean)) {
        const hit = findDepartment(token, companyIds, departments);
        if ('problem' in hit) problems.push(hit.problem);
        else if (!departmentIds.includes(hit.department.id)) departmentIds.push(hit.department.id);
      }
      const label = name && code ? `${name} (${code})` : name || code || `Row ${row.rowNumber}`;
      const value: ProjectValue = {
        code,
        name,
        createdById: actor.id,
        ...(managerId ? { managerId, ownerId: managerId } : {}),
        ...(start.ok && start.day ? { startDate: dayDate(start.day) } : {}),
        ...(target.ok && target.day ? { targetDate: dayDate(target.day) } : {}),
        companyIds,
        ...(departmentIds.length ? { departmentIds } : {}),
      };
      settle(rows, row, label, goodCode ? code : null, (k) => live.has(k), seen, problems, value);
    }
    return { target: null, rows };
  }

  // ---- preview / run ----------------------------------------------------------------------------------

  async function plan(actor: ImportActor, input: ImportInput): Promise<Plan<unknown>> {
    checkInput(input);
    if (input.kind === 'tasks') return planTasks(actor, input);
    if (input.kind === 'users') return planUsers(actor, input);
    if (input.kind === 'guests') return planGuests(actor, input);
    return planProjects(actor, input);
  }

  const strip = (r: Planned<unknown>): ImportRowResult => ({
    rowNumber: r.rowNumber,
    status: r.status,
    label: r.label,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.problems ? { problems: r.problems } : {}),
    ...(r.warnings ? { warnings: r.warnings } : {}),
    ...(r.columnId ? { columnId: r.columnId } : {}),
  });
  const count = (rows: Array<{ status: string }>, status: string) => rows.filter((r) => r.status === status).length;

  async function preview(actor: ImportActor, input: ImportInput): Promise<ImportPreview> {
    const p = await plan(actor, input);
    const rows = p.rows.map(strip);
    return {
      counts: { ready: count(rows, 'ready'), skipped: count(rows, 'skipped'), problems: count(rows, 'problem'), ...(input.fillMissing ? { fill: p.rows.filter((r) => r.status === 'ready' && r.fill).length } : {}) },
      rows,
      target: p.target,
      ...(p.columns ? { columns: p.columns } : {}),
      ...(input.kind === 'users' ? { welcome: { available: Boolean(deps.welcome?.isConfigured()) } } : {}),
    };
  }

  /** Creates one ready row; returns the new record's id. */
  async function create(actor: ImportActor, kind: ImportKind, value: unknown, target: ImportTarget | null): Promise<string> {
    if (kind === 'tasks') {
      const { fieldValues, ...task } = value as TaskValue;
      const t = await deps.createTask({ ...task, createdById: actor.id });
      if (fieldValues) await prisma.taskFieldValue.createMany({ data: Object.entries(fieldValues).map(([fieldId, v]) => ({ taskId: t.id, fieldId, value: v, updatedById: actor.id })), skipDuplicates: true });
      return t.id;
    }
    if (kind === 'users') {
      const u = await deps.createUser(value as NewUser);
      const v = value as NewUser;
      await deps
        .audit?.({ userId: actor.id, module: 'users', action: 'user.create', entityId: u.id, newValue: { email: v.email, username: v.username, roleNames: v.roleNames, companyIds: v.companyIds, primaryCompanyId: v.primaryCompanyId, imported: true }, ip: actor.ip ?? null })
        .catch(fail('audit line'));
      return u.id;
    }
    if (kind === 'guests') {
      const g = value as GuestValue;
      const made = await prisma.guestContact.create({ data: { companyId: target!.id, ...g, nameKey: storedNameKey(g.name), createdById: actor.id } });
      return made.id;
    }
    const { departmentIds, ...project } = value as ProjectValue;
    const p = await deps.createProject(project, { id: actor.id, roles: actor.roles }, actor.pick ?? null);
    // Department Management: its departments (checked against its companies above).
    if (departmentIds?.length) await prisma.projectDepartment.createMany({ data: departmentIds.map((departmentId) => ({ projectId: p.id, departmentId })), skipDuplicates: true });
    await deps
      .audit?.({ userId: actor.id, module: 'projects', action: 'project.create', entityId: p.id, newValue: { code: p.code, name: p.name, createdById: actor.id, team: p.team, imported: true }, ip: actor.ip ?? null })
      .catch(fail('audit line'));
    if (deps.onProjectCreated) await deps.onProjectCreated(actor.id, p, p.team.map((m) => m.userId)).catch(fail('project notices'));
    return p.id;
  }

  async function run(actor: ImportActor, input: ImportInput): Promise<ImportOutcome> {
    if (input.kind === 'users' && input.sendWelcome && !deps.welcome?.isConfigured()) throw new WelcomeEmailUnavailableError();
    const p = await plan(actor, input);
    const batch = await prisma.importBatch.create({
      data: {
        kind: input.kind,
        createdById: actor.id,
        projectId: p.target?.type === 'project' ? p.target.id : null,
        companyId: p.target?.type === 'company' ? p.target.id : null,
        fileName: input.fileName.slice(0, 255),
        createdAt: now(),
      },
    });
    const results: ImportRowResult[] = [];
    const addedIds: string[] = [];
    try {
      for (const r of p.rows) {
        if (r.status !== 'ready') {
          results.push(strip(r));
          continue;
        }
        if (r.fill) {
          // Fill-in mode: never part of the batch (undo removes only people this import added).
          const filled = await applyFill(actor, r.fill, fillCtxOf(p));
          results.push(filled ? { rowNumber: r.rowNumber, status: 'filled', label: r.label, ...(r.reason ? { reason: r.reason } : {}) } : { rowNumber: r.rowNumber, status: 'skipped', label: r.label, reason: NOTHING_TO_FILL });
          continue;
        }
        try {
          const id = await create(actor, input.kind, r.value, p.target);
          await prisma.importBatchItem.create({ data: { batchId: batch.id, entityId: id, rowNumber: r.rowNumber, label: r.label.slice(0, 255) } });
          addedIds.push(id);
          results.push({ rowNumber: r.rowNumber, status: 'added', label: r.label });
        } catch (err) {
          // Refused in words by the usual rules (changed since the check, a race): this row only.
          if (!(err instanceof HttpError)) throw err;
          results.push({ rowNumber: r.rowNumber, status: 'problem', label: r.label, problems: [err.message] });
        }
      }
    } finally {
      const counts = { added: addedIds.length, skipped: count(results, 'skipped'), problems: count(results, 'problem') };
      await prisma.importBatch.update({ where: { id: batch.id }, data: counts });
      if (input.kind === 'tasks' && addedIds.length && p.target) deps.onTasksChanged?.(p.target.id, 'task:created', addedIds);
    }
    // Tasks: the column each one is really in (one that needs approval waits in another).
    if (input.kind === 'tasks' && addedIds.length) {
      const at = new Map((await prisma.importBatchItem.findMany({ where: { batchId: batch.id }, select: { entityId: true, rowNumber: true } })).map((i) => [i.entityId, i.rowNumber]));
      const columnOf = new Map((await prisma.task.findMany({ where: { id: { in: addedIds } }, select: { id: true, columnId: true } })).map((t) => [at.get(t.id), t.columnId]));
      for (const r of results) if (r.status === 'added') r.columnId = columnOf.get(r.rowNumber);
    }
    const filledRows = count(results, 'filled');
    const counts = { added: addedIds.length, skipped: count(results, 'skipped'), problems: count(results, 'problem'), ...(input.fillMissing ? { filled: filledRows } : {}) };
    let welcome: ImportOutcome['welcome'];
    if (input.kind === 'users' && input.sendWelcome && addedIds.length && deps.welcome) {
      // After the answer: an import of hundreds of people would otherwise wait on every email.
      const sending = deps.welcome.sendMany(addedIds).catch(fail('welcome emails'));
      pending.add(sending);
      void sending.finally(() => pending.delete(sending));
      welcome = { sending: addedIds.length };
    }
    await deps
      .audit?.({
        userId: actor.id,
        module: 'imports',
        action: `import.${input.kind}`,
        entityId: batch.id,
        newValue: {
          fileName: input.fileName,
          ...counts,
          ...(p.target?.type === 'project' ? { projectId: p.target.id } : {}),
          ...(p.target?.type === 'company' ? { companyId: p.target.id } : {}),
          ...(input.kind === 'users' ? { welcomeEmails: Boolean(input.sendWelcome) } : {}),
        },
        ip: actor.ip ?? null,
      })
      .catch(fail('audit line'));
    const saved = await prisma.importBatch.findUniqueOrThrow({ where: { id: batch.id } });
    return { batch: await view(saved, p.target), counts, rows: results, ...(p.columns ? { columns: p.columns } : {}), ...(welcome ? { welcome } : {}) };
  }

  // ---- list / undo ------------------------------------------------------------------------------------

  type BatchRow = Awaited<ReturnType<typeof prisma.importBatch.findUniqueOrThrow>>;

  async function targetOf(b: BatchRow): Promise<ImportTarget | null> {
    if (b.projectId) {
      const p = await prisma.project.findUnique({ where: { id: b.projectId }, select: { name: true } });
      return { type: 'project', id: b.projectId, name: p?.name ?? 'A deleted project' };
    }
    if (b.companyId) {
      const c = await prisma.company.findUnique({ where: { id: b.companyId }, select: { name: true } });
      return { type: 'company', id: b.companyId, name: c?.name ?? 'A removed company' };
    }
    return null;
  }

  async function view(b: BatchRow, target?: ImportTarget | null): Promise<BatchView> {
    const until = new Date(b.createdAt.getTime() + UNDO_MS);
    return {
      id: b.id,
      kind: b.kind as ImportKind,
      fileName: b.fileName,
      createdAt: b.createdAt.toISOString(),
      added: b.added,
      skipped: b.skipped,
      problems: b.problems,
      target: target === undefined ? await targetOf(b) : target,
      undoUntil: until.toISOString(),
      canUndo: !b.undoneAt && b.added > 0 && now().getTime() < until.getTime(),
      undone: b.undoneAt ? ((b.undoResult as unknown as UndoResult | null) ?? { at: b.undoneAt.toISOString(), removed: 0, kept: [] }) : null,
    };
  }

  async function list(actor: ImportActor): Promise<BatchView[]> {
    const since = new Date(now().getTime() - LIST_DAYS * 24 * 3600_000);
    const rows = await prisma.importBatch.findMany({ where: { createdById: actor.id, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 30 });
    return Promise.all(rows.map((b) => view(b)));
  }

  /** Why a user, project or guest can't be removed (null: nobody has used it). */
  async function usedUser(id: string): Promise<string | null> {
    const u = await prisma.user.findUnique({ where: { id }, select: { lastLoginAt: true, activatedAt: true, deletedAt: true } });
    if (!u || u.deletedAt) return null;
    if (u.lastLoginAt || u.activatedAt) return 'Has signed in.';
    if (await prisma.projectMember.count({ where: { userId: id } })) return 'Is on a project team.';
    if (await prisma.project.count({ where: { OR: [{ managerId: id }, { ownerId: id }], deletedAt: null } })) return 'Runs a project.';
    if (await prisma.taskAssignee.count({ where: { userId: id } })) return 'Has tasks assigned.';
    if ((await prisma.task.count({ where: { createdById: id } })) || (await prisma.comment.count({ where: { userId: id } }))) return 'Has added tasks or comments.';
    return null;
  }

  /**
   * Anything made in the project since the import keeps it (deleting it would cascade to, or strand, those
   * rows). What the import itself made doesn't count: the project, its board columns, its companies and its
   * first team — the owner/manager it named (an administrator importing is never put on the team).
   */
  async function usedProject(id: string): Promise<string | null> {
    const p = await prisma.project.findUnique({ where: { id }, select: { ownerId: true, managerId: true } });
    if (!p) return null;
    const where = { projectId: id };
    if (await prisma.task.count({ where })) return 'Has tasks.';
    if ((await prisma.meeting.count({ where })) || (await prisma.meetingSeries.count({ where })) || (await prisma.meetingTemplate.count({ where }))) return 'Has meetings.';
    if ((await prisma.actionItem.count({ where })) || (await prisma.decision.count({ where }))) return 'Has meeting action items or decisions.';
    if (await prisma.inspection.count({ where })) return 'Has inspections.';
    if (await prisma.chatMessage.count({ where: { conversation: { projectId: id } } })) return 'Has chat messages.';
    if ((await prisma.clientShare.count({ where })) || (await prisma.clientProjectGrant.count({ where }))) return 'Is shared with a client.';
    if (await prisma.projectKpi.count({ where })) return 'Has KPIs.';
    if (await prisma.projectCategory.count({ where })) return 'Has task categories.';
    // 1.34.1 (review 7 Dec 2026, row 49): rows that would lose the project quietly (SET NULL), or its old
    // task numbers (a task made here and moved on) — they use it too.
    if (await prisma.roomBooking.count({ where })) return 'Has room bookings.';
    if (await prisma.savedSearch.count({ where })) return 'Has saved searches.';
    if (await prisma.taskKeyAlias.count({ where })) return 'Has tasks.';
    const importTeam = [p.ownerId, p.managerId].filter((u): u is string => !!u);
    if (await prisma.projectMember.count({ where: { projectId: id, userId: { notIn: importTeam } } })) return 'Has people added to its team.';
    if (await prisma.activity.count({ where })) return 'Has activity.';
    return null;
  }

  /** Deletes a project nobody has used, with its empty chat channel (that one has no foreign key to it). */
  async function deleteUnusedProject(id: string): Promise<void> {
    await prisma.$transaction([
      prisma.conversation.deleteMany({ where: { projectId: id, messages: { none: {} } } }),
      prisma.project.deleteMany({ where: { id } }),
    ]);
  }

  async function undo(actor: ImportActor, batchId: string): Promise<UndoResult> {
    const b = await prisma.importBatch.findUnique({ where: { id: batchId }, include: { items: true } });
    if (!b || b.createdById !== actor.id) throw new NotFoundError('That import was not found.');
    if (b.undoneAt) throw new ConflictError('This import was already undone.', 'IMPORT_UNDONE');
    const at = now();
    if (at.getTime() - b.createdAt.getTime() >= UNDO_MS) throw new ConflictError(`Undo is only possible for ${UNDO_HOURS} hours after an import.`, 'UNDO_EXPIRED');
    // The same right as to import, checked again (it may have changed).
    if (b.kind === 'tasks') await taskProject(actor, b.projectId ?? undefined).catch((err: unknown) => {
      if (err instanceof ValidationError) return; // an archived project's tasks still go to the bin
      throw err;
    });
    else requireAdmin(actor);
    const items = b.items.filter((i) => !i.removedAt);
    const kept: UndoResult['kept'] = [];
    const removed: string[] = [];
    if (b.kind === 'tasks') {
      // Only tasks still in the project the import added them to: one moved to another project since is
      // that project's now (the right to undo was checked on this one), so it stays, and is reported as kept.
      const found = await prisma.task.findMany({ where: { id: { in: items.map((i) => i.entityId) } }, select: { id: true, projectId: true, deletedAt: true } });
      const movedIds = new Set(found.filter((t) => b.projectId && t.projectId !== b.projectId).map((t) => t.id));
      const live = found.filter((t) => !t.deletedAt && !movedIds.has(t.id)).map((t) => t.id);
      for (const i of items) if (movedIds.has(i.entityId)) kept.push({ label: i.label, reason: 'Moved to another project.' });
      const binBatch = randomUUID();
      if (live.length) {
        await prisma.task.updateMany({
          where: { id: { in: live }, deletedAt: null, ...(b.projectId ? { projectId: b.projectId } : {}) },
          data: { deletedAt: at, deletedById: actor.id, binExpiresAt: binExpiryOf(at, deps.timeZone), deleteBatchId: binBatch },
        });
        await deps.binDeleted?.({ actorId: actor.id, taskIds: live, batchId: binBatch, ip: actor.ip ?? null }).catch(fail('recycle bin lines'));
        if (b.projectId) deps.onTasksChanged?.(b.projectId, 'task:deleted', live);
      }
      removed.push(...items.map((i) => i.entityId).filter((id) => !movedIds.has(id)));
    } else {
      for (const item of items) {
        let why: string | null = null;
        try {
          if (b.kind === 'users') {
            why = await usedUser(item.entityId);
            if (!why && (await prisma.user.count({ where: { id: item.entityId, deletedAt: null } }))) await deps.deleteUser(item.entityId);
          } else if (b.kind === 'projects') {
            why = await usedProject(item.entityId);
            // Never used: deleted for good, so its code is free again (codes of deleted projects are never reused).
            if (!why) await deleteUnusedProject(item.entityId);
          } else {
            if (await prisma.taskExternalContact.count({ where: { guestId: item.entityId } })) why = 'Is on a task.';
            // Security review (Dec 2026): other contacts were merged into it since — removing it would lose
            // them too (they were deleted with it before), so it stays, as a guest on a task does.
            else if (await prisma.guestContact.count({ where: { mergedIntoId: item.entityId } })) why = 'Has merged contacts.';
            else await prisma.guestContact.deleteMany({ where: { id: item.entityId } });
          }
        } catch (err) {
          why = err instanceof HttpError ? err.message : 'It couldn’t be removed.';
          if (!(err instanceof HttpError)) fail('undo')(err);
        }
        if (why) kept.push({ label: item.label, reason: why });
        else removed.push(item.entityId);
      }
    }
    if (removed.length) await prisma.importBatchItem.updateMany({ where: { batchId: b.id, entityId: { in: removed } }, data: { removedAt: at } });
    const result: UndoResult = { at: at.toISOString(), removed: removed.length, kept };
    await prisma.importBatch.update({ where: { id: b.id }, data: { undoneAt: at, undoneById: actor.id, undoResult: result as object } });
    await deps
      .audit?.({ userId: actor.id, module: 'imports', action: 'import.undo', entityId: b.id, newValue: { kind: b.kind, fileName: b.fileName, removed: removed.length, kept }, ip: actor.ip ?? null })
      .catch(fail('audit line'));
    return result;
  }

  /** Tests: wait for welcome emails still being sent. */
  async function flushWelcomes(): Promise<void> {
    await Promise.all([...pending]);
  }

  return { preview, run, list, undo, flushWelcomes };
}

export type ImportService = ReturnType<typeof createImportService>;
