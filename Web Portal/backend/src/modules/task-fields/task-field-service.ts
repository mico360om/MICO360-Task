import type { Prisma, PrismaClient, ProjectTaskField } from '@prisma/client';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { noteActivity, type RecordTaskActivity } from '../activity/task-activity';
import {
  checkFieldDefinition,
  fieldChangeText,
  fieldNameKey,
  fieldTransferPlan,
  parseFieldValue,
  FIELD_WORDS,
  MAX_CARD_FIELDS,
  MAX_PROJECT_FIELDS,
  type TaskFieldDef,
  type TaskFieldOption,
  type TaskFieldType,
} from '../tasks/task-fields';

/**
 * Custom task fields (15 Dec 2026): each project's own extra fields on its tasks and the tasks' values. Who may
 * change the list (admins, Managers, the project's managers) and who may fill a task's values (whoever may edit the
 * task) is checked by the routes. "Required" is the website form's rule only: nothing here refuses a save for a
 * missing value, so old tasks, imports, moves, copies and the offline queue keep working.
 */
export const FIELD_CODES = {
  duplicate: 'FIELD_DUPLICATE',
  full: 'TOO_MANY_FIELDS',
  notArchived: 'FIELD_NOT_ARCHIVED',
  optionInUse: 'FIELD_OPTION_IN_USE',
  cardsFull: 'TOO_MANY_CARD_FIELDS',
} as const;

export interface TaskFieldRecord extends TaskFieldDef {
  projectId: string;
  options: TaskFieldOption[] | null;
  currency: string | null;
  required: boolean;
  helpText: string | null;
  showOnCard: boolean;
  clientVisible: boolean;
  position: number;
  archived: boolean;
  archivedAt: Date | null;
  /** Tasks with a value (managers' list only: "Delete" says how many values go). */
  valueCount?: number;
}

export interface FieldInput {
  name?: string | null;
  type?: string | null;
  options?: { id?: string | null; label?: string | null }[] | null;
  currency?: string | null;
  helpText?: string | null;
  required?: boolean;
  showOnCard?: boolean;
  clientVisible?: boolean;
  archived?: boolean;
}

type Db = PrismaClient | Prisma.TransactionClient;

const jsonOptions = (o: TaskFieldOption[] | null | undefined): Prisma.InputJsonValue | undefined => (o ? (o.map((x) => ({ id: x.id, label: x.label })) as Prisma.InputJsonValue) : undefined);

export function toFieldRecord(f: ProjectTaskField, valueCount?: number): TaskFieldRecord {
  return {
    id: f.id,
    projectId: f.projectId,
    name: f.name,
    type: f.type as TaskFieldType,
    options: Array.isArray(f.options) ? (f.options as unknown as TaskFieldOption[]) : null,
    currency: f.currency,
    required: f.required,
    helpText: f.helpText,
    showOnCard: f.showOnCard,
    clientVisible: f.clientVisible,
    position: f.position,
    archived: f.archivedAt !== null,
    archivedAt: f.archivedAt,
    ...(valueCount !== undefined ? { valueCount } : {}),
  };
}

const ORDER = [{ position: 'asc' }, { createdAt: 'asc' }] satisfies Prisma.ProjectTaskFieldOrderByWithRelationInput[];

/** A project's fields in order (archived ones too). */
export async function fieldsOfProject(db: Db, projectId: string): Promise<TaskFieldRecord[]> {
  return (await db.projectTaskField.findMany({ where: { projectId }, orderBy: ORDER })).map((f) => toFieldRecord(f));
}

/** A task's values by field id. */
export async function valuesOfTask(db: Db, taskId: string): Promise<Record<string, string>> {
  const rows = await db.taskFieldValue.findMany({ where: { taskId }, select: { fieldId: true, value: true } });
  return Object.fromEntries(rows.map((r) => [r.fieldId, r.value]));
}

/**
 * A task's values in another project (a move): the ones that project has a live field for by name and type are
 * written there; the rest are removed. Returns the dropped fields' names. Writes nothing when it stays put.
 */
export async function moveFieldValues(db: Db, taskId: string, fromProjectId: string, toProjectId: string, actorId: string | null): Promise<string[]> {
  if (fromProjectId === toProjectId) return [];
  const plan = await fieldMovePlan(db, taskId, fromProjectId, toProjectId);
  await db.taskFieldValue.deleteMany({ where: { taskId } });
  if (plan.keep.length) await db.taskFieldValue.createMany({ data: plan.keep.map((k) => ({ taskId, fieldId: k.toId, value: k.value, updatedById: actorId })) });
  return plan.drop;
}

/** What a move would keep and drop (the move preview). */
export async function fieldMovePlan(db: Db, taskId: string, fromProjectId: string, toProjectId: string) {
  const [from, to, values] = await Promise.all([fieldsOfProject(db, fromProjectId), fieldsOfProject(db, toProjectId), valuesOfTask(db, taskId)]);
  return fieldTransferPlan(from, to, values);
}

export interface TaskFieldServiceDeps {
  prisma: PrismaClient;
  recordActivity?: RecordTaskActivity;
  /** After a task's values changed (search index). */
  onTaskChanged?: (taskId: string) => void | Promise<void>;
  /** Automatic rules (16 Dec 2026): after a task's values changed — which fields, from and to (never awaited by the save's outcome). */
  onFieldsChanged?: (taskId: string, changes: { field: TaskFieldRecord; from: string | null; to: string | null }[], actorId: string) => void | Promise<void>;
}

export function createTaskFieldService(deps: TaskFieldServiceDeps) {
  const { prisma } = deps;

  async function liveProject(projectId: string) {
    const p = await prisma.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } });
    if (!p) throw new NotFoundError('Project not found.');
    return p;
  }

  async function fieldOf(projectId: string, fieldId: string) {
    const f = await prisma.projectTaskField.findFirst({ where: { id: fieldId, projectId } });
    if (!f) throw new NotFoundError('That field isn’t there any more.');
    return f;
  }

  async function list(projectId: string, opts: { usage?: boolean } = {}): Promise<TaskFieldRecord[]> {
    await liveProject(projectId);
    const rows = await prisma.projectTaskField.findMany({
      where: { projectId },
      orderBy: ORDER,
      ...(opts.usage ? { include: { _count: { select: { values: true } } } } : {}),
    });
    return rows.map((r) => toFieldRecord(r, opts.usage ? (r as ProjectTaskField & { _count: { values: number } })._count.values : undefined));
  }

  /** Many projects' fields in one read (offline snapshot, lists across projects). */
  async function listMany(projectIds: string[]): Promise<Map<string, TaskFieldRecord[]>> {
    const out = new Map<string, TaskFieldRecord[]>(projectIds.map((id) => [id, []]));
    if (!projectIds.length) return out;
    // Review fix (Dec 2026): a deleted project's fields are left out, as its own list (liveProject) refuses it.
    const rows = await prisma.projectTaskField.findMany({ where: { projectId: { in: projectIds }, project: { deletedAt: null } }, orderBy: ORDER });
    for (const r of rows) out.get(r.projectId)?.push(toFieldRecord(r));
    return out;
  }

  function definitionOrRefuse(input: FieldInput) {
    const check = checkFieldDefinition(input);
    if (!check.ok) throw new ValidationError(check.problem, { fields: { name: check.problem } });
    return check.field;
  }

  async function assertUniqueName(db: Db, projectId: string, name: string, exceptId?: string) {
    const clash = await db.projectTaskField.findFirst({ where: { projectId, nameKey: fieldNameKey(name).slice(0, 160), ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (clash) throw new ConflictError(FIELD_WORDS.duplicate, FIELD_CODES.duplicate);
  }

  async function assertCardRoom(db: Db, projectId: string, exceptId?: string) {
    const shown = await db.projectTaskField.count({ where: { projectId, showOnCard: true, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (shown >= MAX_CARD_FIELDS) throw new ConflictError(`Cards show up to ${MAX_CARD_FIELDS} fields. Untick “Show on cards” on another field first.`, FIELD_CODES.cardsFull);
  }

  async function create(projectId: string, input: FieldInput, actorId: string): Promise<TaskFieldRecord> {
    await liveProject(projectId);
    const def = definitionOrRefuse(input);
    try {
      const made = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`;
        const existing = await tx.projectTaskField.findMany({ where: { projectId }, select: { position: true } });
        if (existing.length >= MAX_PROJECT_FIELDS) throw new ConflictError(FIELD_WORDS.full, FIELD_CODES.full);
        await assertUniqueName(tx, projectId, def.name);
        if (input.showOnCard) await assertCardRoom(tx, projectId);
        const position = existing.reduce((top, e) => Math.max(top, e.position + 1), 0);
        return tx.projectTaskField.create({
          data: {
            projectId,
            name: def.name,
            nameKey: fieldNameKey(def.name).slice(0, 160),
            type: def.type,
            options: jsonOptions(def.options),
            currency: def.currency,
            helpText: def.helpText,
            required: Boolean(input.required),
            showOnCard: Boolean(input.showOnCard),
            clientVisible: Boolean(input.clientVisible),
            position,
            createdById: actorId,
          },
        });
      });
      return toFieldRecord(made, 0);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ConflictError(FIELD_WORDS.duplicate, FIELD_CODES.duplicate);
      throw err;
    }
  }

  /** Change a field (its type stays), archive it or use it again. Renamed dropdown options rename the values. */
  async function update(projectId: string, fieldId: string, input: FieldInput): Promise<TaskFieldRecord> {
    const before = toFieldRecord(await fieldOf(projectId, fieldId));
    const merged: FieldInput = {
      name: input.name !== undefined ? input.name : before.name,
      type: before.type,
      options: input.options !== undefined ? input.options : before.options,
      currency: input.currency !== undefined ? input.currency : before.currency,
      helpText: input.helpText !== undefined ? input.helpText : before.helpText,
    };
    if (input.type !== undefined && input.type !== null && input.type !== before.type) throw new ValidationError('A field’s kind can’t be changed. Add a new field instead.');
    const def = definitionOrRefuse(merged);
    if (def.name !== before.name) await assertUniqueName(prisma, projectId, def.name, fieldId);
    const willShow = input.showOnCard ?? before.showOnCard;
    const willArchive = input.archived ?? before.archived;
    if (willShow && !willArchive && (!before.showOnCard || before.archived)) await assertCardRoom(prisma, projectId, fieldId);
    // Dropdown: a renamed option renames the values; a removed one in use is refused.
    const renames: { from: string; to: string }[] = [];
    if (before.type === 'DROPDOWN') {
      const next = new Map((def.options ?? []).map((o) => [o.id, o.label]));
      for (const o of before.options ?? []) {
        const now = next.get(o.id);
        if (now === undefined) {
          const used = await prisma.taskFieldValue.count({ where: { fieldId, value: o.label } });
          if (used > 0) throw new ConflictError(`${used} task${used === 1 ? '' : 's'} use “${o.label}”. Rename it instead, or change those tasks first.`, FIELD_CODES.optionInUse);
        } else if (now !== o.label) renames.push({ from: o.label, to: now });
      }
    }
    const reformat = before.type === 'MONEY' && def.currency !== before.currency;
    try {
      const after = await prisma.$transaction(async (tx) => {
        const row = await tx.projectTaskField.update({
          where: { id: fieldId },
          data: {
            name: def.name,
            nameKey: fieldNameKey(def.name).slice(0, 160),
            options: jsonOptions(def.options),
            currency: def.currency,
            helpText: def.helpText,
            ...(input.required !== undefined ? { required: input.required } : {}),
            ...(input.showOnCard !== undefined ? { showOnCard: input.showOnCard } : {}),
            ...(input.clientVisible !== undefined ? { clientVisible: input.clientVisible } : {}),
            ...(input.archived !== undefined ? { archivedAt: input.archived ? (before.archivedAt ?? new Date()) : null } : {}),
          },
        });
        // Two-step rename (through a placeholder) so swapping two options' names never mixes their values.
        for (const [i, r] of renames.entries()) await tx.taskFieldValue.updateMany({ where: { fieldId, value: r.from }, data: { value: `\u0000rename${i}` } });
        for (const [i, r] of renames.entries()) await tx.taskFieldValue.updateMany({ where: { fieldId, value: `\u0000rename${i}` }, data: { value: r.to } });
        if (reformat) {
          const field = toFieldRecord(row);
          for (const v of await tx.taskFieldValue.findMany({ where: { fieldId }, select: { id: true, value: true } })) {
            const p = parseFieldValue(field, v.value);
            if (p.ok && p.value !== null && p.value !== v.value) await tx.taskFieldValue.update({ where: { id: v.id }, data: { value: p.value } });
          }
        }
        return row;
      });
      if (def.name !== before.name || renames.length || reformat || input.archived !== undefined) await touchTasksOf(fieldId);
      return toFieldRecord(after);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ConflictError(FIELD_WORDS.duplicate, FIELD_CODES.duplicate);
      throw err;
    }
  }

  async function touchTasksOf(fieldId: string): Promise<void> {
    if (!deps.onTaskChanged) return;
    const rows = await prisma.taskFieldValue.findMany({ where: { fieldId }, select: { taskId: true }, take: 5000 });
    for (const r of rows) {
      try {
        await deps.onTaskChanged(r.taskId);
      } catch {
        /* saved */
      }
    }
  }

  async function reorder(projectId: string, orderedIds: string[]): Promise<TaskFieldRecord[]> {
    await liveProject(projectId);
    const rows = await prisma.projectTaskField.findMany({ where: { projectId }, orderBy: ORDER, select: { id: true } });
    const known = new Set(rows.map((r) => r.id));
    const order = [...new Set(orderedIds.filter((id) => known.has(id))), ...rows.map((r) => r.id).filter((id) => !orderedIds.includes(id))];
    await prisma.$transaction(order.map((id, position) => prisma.projectTaskField.update({ where: { id }, data: { position } })));
    return list(projectId);
  }

  /** Delete an archived field and every value it has (the website asks first). */
  async function remove(projectId: string, fieldId: string): Promise<{ removedValues: number }> {
    const f = await fieldOf(projectId, fieldId);
    if (!f.archivedAt) throw new ConflictError('Archive the field first: archiving hides it and keeps its values.', FIELD_CODES.notArchived);
    const taskIds = (await prisma.taskFieldValue.findMany({ where: { fieldId }, select: { taskId: true } })).map((r) => r.taskId);
    await prisma.projectTaskField.delete({ where: { id: fieldId } });
    for (const taskId of taskIds) {
      try {
        await deps.onTaskChanged?.(taskId);
      } catch {
        /* removed */
      }
    }
    return { removedValues: taskIds.length };
  }

  /** "Copy fields from another project": its live fields not here by name are added at the end (never values). */
  async function copyFrom(projectId: string, fromProjectId: string, actorId: string): Promise<{ added: string[]; skipped: string[]; fields: TaskFieldRecord[] }> {
    await liveProject(projectId);
    await liveProject(fromProjectId);
    const source = (await fieldsOfProject(prisma, fromProjectId)).filter((f) => !f.archived);
    const added: string[] = [];
    const skipped: string[] = [];
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`;
      const here = await tx.projectTaskField.findMany({ where: { projectId }, select: { nameKey: true, position: true, showOnCard: true, archivedAt: true } });
      const keys = new Set(here.map((h) => h.nameKey));
      let position = here.reduce((top, e) => Math.max(top, e.position + 1), 0);
      let count = here.length;
      let onCards = here.filter((h) => h.showOnCard && !h.archivedAt).length;
      for (const f of source) {
        const key = fieldNameKey(f.name).slice(0, 160);
        if (keys.has(key) || count >= MAX_PROJECT_FIELDS) {
          skipped.push(f.name);
          continue;
        }
        const showOnCard = f.showOnCard && onCards < MAX_CARD_FIELDS;
        await tx.projectTaskField.create({
          data: { projectId, name: f.name, nameKey: key, type: f.type, options: jsonOptions(f.options), currency: f.currency, helpText: f.helpText, required: f.required, showOnCard, clientVisible: f.clientVisible, position: position++, createdById: actorId },
        });
        if (showOnCard) onCards += 1;
        keys.add(key);
        count += 1;
        added.push(f.name);
      }
    });
    return { added, skipped, fields: await list(projectId) };
  }

  /**
   * Fill a task's fields: only the ones sent change (null or '' clears). Each value is checked against its type; a
   * field of another project, or an archived one being given a value, is refused. One history line per change.
   */
  async function setForTask(taskId: string, values: Record<string, unknown>, actorId: string): Promise<Record<string, string>> {
    const task = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null, project: { is: { deletedAt: null } } }, select: { id: true, projectId: true } });
    if (!task) throw new NotFoundError('Task not found.');
    const fields = new Map((await fieldsOfProject(prisma, task.projectId)).map((f) => [f.id, f]));
    const before = await valuesOfTask(prisma, taskId);
    const problems: Record<string, string> = {};
    const changes: { field: TaskFieldRecord; from: string | null; to: string | null }[] = [];
    for (const [fieldId, raw] of Object.entries(values)) {
      const field = fields.get(fieldId);
      if (!field) {
        problems[fieldId] = 'That field isn’t in this task’s project.';
        continue;
      }
      const parsed = parseFieldValue(field, raw);
      if (!parsed.ok) {
        problems[fieldId] = parsed.problem;
        continue;
      }
      if (field.archived && parsed.value !== null) {
        problems[fieldId] = `${field.name} is archived.`;
        continue;
      }
      const from = before[fieldId] ?? null;
      if (from !== parsed.value) changes.push({ field, from, to: parsed.value });
    }
    if (Object.keys(problems).length) throw new ValidationError(Object.values(problems)[0]!, { fields: problems });
    if (changes.length === 0) return before;
    await prisma.$transaction(async (tx) => {
      for (const c of changes) {
        if (c.to === null) await tx.taskFieldValue.deleteMany({ where: { taskId, fieldId: c.field.id } });
        else await tx.taskFieldValue.upsert({ where: { taskId_fieldId: { taskId, fieldId: c.field.id } }, create: { taskId, fieldId: c.field.id, value: c.to, updatedById: actorId }, update: { value: c.to, updatedById: actorId } });
      }
      // The task changed: lists and the offline copy (changes since) read it again. Its version stays (an open form keeps saving).
      await tx.task.update({ where: { id: taskId }, data: { updatedAt: new Date() } });
    });
    for (const c of changes) {
      await noteActivity(deps.recordActivity, { taskId, userId: actorId, action: 'FIELD_CHANGED', meta: { fieldId: c.field.id, name: c.field.name, type: c.field.type, from: c.from, to: c.to, text: fieldChangeText(c.field, c.from, c.to) } });
    }
    try {
      await deps.onTaskChanged?.(taskId);
    } catch {
      /* saved */
    }
    try {
      await deps.onFieldsChanged?.(taskId, changes, actorId);
    } catch {
      /* saved */
    }
    return valuesOfTask(prisma, taskId);
  }

  return { list, listMany, create, update, reorder, remove, copyFrom, setForTask, valuesOf: (taskId: string) => valuesOfTask(prisma, taskId) };
}

export type TaskFieldService = ReturnType<typeof createTaskFieldService>;
