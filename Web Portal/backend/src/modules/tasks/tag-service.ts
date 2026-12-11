import { NotFoundError, ValidationError } from '../../lib/http-errors';
import type { TagRecord, TagRepository } from './tag-repository';
import type { TaskLookup } from './assignee-repository';
import { mergeSet, type MergeClash } from '../offline/merge-set';

/** A task can carry at most this many tags — keeps the UI and the join table sane. */
export const MAX_TAGS_PER_TASK = 10;
const MAX_TAG_LENGTH = 40;

export interface TagServiceDeps {
  repo: TagRepository;
  taskLookup: TaskLookup;
  /** After a change to the words of a task (the task search index re-reads it). */
  onChanged?: (taskId: string) => void | Promise<void>;
}

/** Trim, collapse internal whitespace and cap the length of a tag name. */
function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_TAG_LENGTH);
}

/**
 * Validate a task's tag names: normalized, de-duplicated case-insensitively, none blank, at most
 * MAX_TAGS_PER_TASK. Throws a ValidationError, so callers can check before writing anything.
 */
export function normalizeTagNames(names: string[]): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of names) {
    const name = normalizeName(raw);
    if (!name) throw new ValidationError('Tag names cannot be blank.');
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(name);
  }
  if (clean.length > MAX_TAGS_PER_TASK) {
    throw new ValidationError(`A task can have at most ${MAX_TAGS_PER_TASK} tags.`);
  }
  return clean;
}

export function createTagService({ repo, taskLookup, onChanged }: TagServiceDeps) {
  async function ensureTask(taskId: string): Promise<void> {
    if (!(await taskLookup.exists(taskId))) throw new NotFoundError('Task not found.');
  }

  async function listCatalog(): Promise<TagRecord[]> {
    return repo.listCatalog();
  }

  async function getTaskTags(taskId: string): Promise<TagRecord[]> {
    await ensureTask(taskId);
    return repo.listForTask(taskId);
  }

  /**
   * Replace a task's tags with these names (find-or-create each). Names are
   * normalized and de-duplicated case-insensitively; an empty list clears them.
   */
  async function setTaskTags(taskId: string, names: string[]): Promise<TagRecord[]> {
    await ensureTask(taskId);
    const clean = normalizeTagNames(names);

    const tags: TagRecord[] = [];
    for (const name of clean) tags.push(await repo.findOrCreateByName(name));
    await repo.setForTask(taskId, tags.map((t) => t.id));
    await onChanged?.(taskId);
    return repo.listForTask(taskId);
  }

  /**
   * Offline app (design §6): tags added and removed offline merge tag by tag (tags are named by their words, matched
   * as the catalog does: ignoring case). `base` is the tags on the task as the person saw it. A tag someone changed the
   * other way meanwhile is a clash (reported, left alone); the rest is saved.
   */
  async function mergeTaskTags(
    taskId: string,
    change: { add: string[]; remove: string[]; base: string[] },
  ): Promise<{ tags: TagRecord[]; clashes: MergeClash[]; applied: string[] }> {
    await ensureTask(taskId);
    const key = (n: string): string => normalizeName(n).toLowerCase();
    const shown = new Map<string, string>(); // key -> the words to keep
    const current = await repo.listForTask(taskId);
    for (const t of current) shown.set(key(t.name), t.name);
    for (const n of change.add) if (!shown.has(key(n))) shown.set(key(n), normalizeName(n));
    const keys = (names: string[]): string[] => names.map(key).filter((k) => k !== '');
    const { next, clashes } = mergeSet(current.map((t) => key(t.name)), keys(change.base), keys(change.add), keys(change.remove));
    const before = new Set(current.map((t) => key(t.name)));
    const applied = [...next.filter((k) => !before.has(k)), ...[...before].filter((k) => !next.includes(k))];
    if (applied.length > 0) {
      const names = normalizeTagNames(next.map((k) => shown.get(k) ?? k));
      const tags: TagRecord[] = [];
      for (const name of names) tags.push(await repo.findOrCreateByName(name));
      await repo.setForTask(taskId, tags.map((t) => t.id));
      await onChanged?.(taskId);
    }
    const nameOf = (k: string): string => shown.get(k) ?? k;
    return {
      tags: await repo.listForTask(taskId),
      clashes: clashes.map((c) => ({ ...c, id: nameOf(c.id), changedBy: null, changedAt: null })),
      applied: applied.map(nameOf),
    };
  }

  async function removeTaskTag(taskId: string, tagId: string): Promise<void> {
    await ensureTask(taskId);
    await repo.removeFromTask(taskId, tagId);
    await onChanged?.(taskId);
  }

  return { listCatalog, getTaskTags, setTaskTags, mergeTaskTags, removeTaskTag };
}

export type TagService = ReturnType<typeof createTagService>;
