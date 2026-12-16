import type { BulkMoveResult, MovePerson, MovePreview, MoveResult, MoveTargets, TaskMovePreview } from '../api/tasks';
import { dayText } from './i18n/day-words-l10n';
import { plural, t } from './i18n';

/** t(), for where `t` names a task. */
const tx = t;

/**
 * Moving tasks to another project, in words: who may (the menus disable the action and say why),
 * what a move will change (the dialog's "What will change"), and what happened after it.
 * The rule is the server's: administrators, or someone who manages both projects, may move a task
 * into an open project.
 */

export interface MoveAvailability {
  canMove: boolean;
  /** Why not, in words (null when it can). */
  reason: string | null;
}

/**
 * May the signed-in person move a task of `projectId`? `targets` is undefined while it loads and
 * null when it couldn't be loaded.
 */
export function moveAvailability(projectId: string, targets: MoveTargets | null | undefined, projectName: string | undefined): MoveAvailability {
  if (targets === undefined) return { canMove: false, reason: t('Checking where it can go…') };
  if (targets === null) return { canMove: false, reason: t('Couldn’t check where it can go. Try again later.') };
  if (!targets.managesAll && !targets.managedProjectIds.includes(projectId)) {
    return { canMove: false, reason: projectName ? t('To move it, you need to manage both {project} and the project it goes to.', { project: projectName }) : t('To move it, you need to manage both its project and the project it goes to.') };
  }
  if (!targets.projects.some((p) => p.id !== projectId)) {
    return { canMove: false, reason: targets.managesAll ? t('There’s no other open project to move it to.') : t('There’s no other open project you manage to move it to.') };
  }
  return { canMove: true, reason: null };
}

/** May the signed-in person move several tasks (each is checked in the dialog)? */
export function bulkMoveAvailability(targets: MoveTargets | null | undefined): MoveAvailability {
  if (targets === undefined) return { canMove: false, reason: t('Checking where they can go…') };
  if (targets === null) return { canMove: false, reason: t('Couldn’t check where they can go. Try again later.') };
  if (targets.projects.length === 0) {
    return { canMove: false, reason: targets.managesAll ? t('There’s no open project to move tasks to.') : t('You don’t manage an open project to move tasks to.') };
  }
  return { canMove: true, reason: null };
}

/** "A", "A and B", "A, B and C", "A, B, C and 2 more". */
function names(people: MovePerson[], shown = 3): string {
  const all = people.map((p) => p.name);
  if (all.length <= 1) return all[0] ?? '';
  const sep = t(', ', undefined, 'list');
  if (all.length > shown + 1) return plural(all.length - shown, { one: '{names} and {count} more', other: '{names} and {count} more' }, { names: all.slice(0, shown).join(sep) });
  return t('{names} and {last}', { names: all.slice(0, -1).join(sep), last: all[all.length - 1] });
}

/** "Tue 27 Oct" (with the year when it isn't this year's). */
function dayWords(day: string, today: string): string {
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return dayText(day, { weekday: 'short', year: !sameYear });
}

/**
 * The dialog's "What will change", for the tasks that can move: their new numbers (the old ones still
 * find them), whether they will be completed or reopened (a Done column completes a task, an open one
 * reopens a completed task), milestones cleared, due dates given by the new project's setting,
 * repeats, and what goes along. `today` is the company's day ('YYYY-MM-DD'); `columnId` is the column
 * chosen in the dialog (else each task's suggested one).
 */
export function moveChanges(preview: MovePreview, today: string, columnId?: string): string[] {
  const movable = preview.tasks.filter((t) => t.canMove);
  const project = preview.project.name;
  if (movable.length === 0) return [];
  const intoDone = (t: TaskMovePreview) => preview.columns.find((c) => c.id === (columnId || t.columnId))?.category === 'DONE';
  const completes = movable.filter((t) => !t.completed && intoDone(t)).length;
  const reopens = movable.filter((t) => t.completed && !intoDone(t)).length;
  if (movable.length === 1) {
    const t = movable[0]!;
    const lines = [tx('Becomes {newKey}. Searching for {key} still finds it.', { newKey: t.newKey, key: t.key })];
    if (completes) lines.push(tx('It will be marked complete.'));
    if (reopens) lines.push(tx('It will be reopened.'));
    if (t.milestoneCleared) lines.push(tx('It stops being a milestone: milestones belong to their project.'));
    if (t.dueDate) {
      lines.push(
        t.dueDate === today
          ? tx('It gets today as its due date, as new tasks in {project} do.', { project })
          : tx('It gets {day}, the day it’s on the board for, as its due date, as new tasks in {project} do.', { day: dayWords(t.dueDate, today), project }),
      );
    }
    if (t.repeat === 'SERIES') lines.push(tx('It repeats: its next copies will be made in {project}.', { project }));
    if (t.repeat === 'COPY') lines.push(tx('It’s an earlier copy of a repeating task: only this copy moves.'));
    lines.push(tx('Its comments, files, checklist, history, watchers and blockers go with it.'));
    return lines;
  }
  const first = movable[0]!.newKey;
  const last = movable[movable.length - 1]!.newKey;
  const lines = [t('They get the next {code} numbers, {first} to {last}. Searching for their old numbers still finds them.', { code: preview.project.code, first, last })];
  if (completes) lines.push(plural(completes, { one: 'One of them will be marked complete.', other: '{count} of them will be marked complete.' }));
  if (reopens) lines.push(plural(reopens, { one: 'One of them will be reopened.', other: '{count} of them will be reopened.' }));
  const milestones = movable.filter((t) => t.milestoneCleared).length;
  if (milestones > 0) lines.push(plural(milestones, { one: 'One of them stops being a milestone: milestones belong to their project.', other: '{count} of them stop being milestones: milestones belong to their project.' }));
  const dated = movable.filter((t) => t.dueDate).length;
  if (dated > 0) lines.push(plural(dated, { one: 'One without a due date gets one, as new tasks in {project} do.', other: '{count} without a due date get one, as new tasks in {project} do.' }, { project }));
  const series = movable.filter((t) => t.repeat === 'SERIES').length;
  if (series > 0) lines.push(plural(series, { one: 'One repeats: its next copies will be made in {project}.', other: '{count} repeat: their next copies will be made in {project}.' }, { project }));
  const copies = movable.filter((t) => t.repeat === 'COPY').length;
  if (copies > 0) lines.push(plural(copies, { one: 'One is an earlier copy of a repeating task: only that copy moves.', other: '{count} are earlier copies of repeating tasks: only those copies move.' }));
  lines.push(t('Their comments, files, checklists, history, watchers and blockers go with them.'));
  return lines;
}

/** "Sara Al Balushi isn’t on the Operations team." / "A and B aren’t on the Operations team." */
export function notOnTeamText(people: MovePerson[], projectName: string): string {
  return people.length === 1 ? t('{names} isn’t on the {project} team.', { names: names(people), project: projectName }) : t('{names} aren’t on the {project} team.', { names: names(people), project: projectName });
}

/** The two answers to "not on the team", by name when it is one person. */
export function assigneeChoiceLabels(people: MovePerson[]): { add: string; unassign: string } {
  if (people.length === 1) return { add: t('Add {name} to the team', { name: people[0]!.name }), unassign: t('Unassign {name}', { name: people[0]!.name }) };
  return { add: t('Add them to the team'), unassign: t('Unassign them') };
}

/** "Moved to Operations as OPS-17". */
export function movedText(result: Pick<MoveResult, 'to'>): string {
  return t('Moved to {project} as {key}', { project: result.to.name, key: result.to.key });
}

/** "Moved 3 tasks to Operations." / "Moved 2 of 3 tasks to Operations. 1 couldn’t be moved." */
export function bulkMovedText(result: Pick<BulkMoveResult, 'moved' | 'failed'>, projectName: string): string {
  const total = result.moved + result.failed;
  if (result.moved === 0) return plural(total, { one: 'None of the {count} tasks could be moved to {project}.', other: 'None of the {count} tasks could be moved to {project}.' }, { project: projectName });
  if (result.failed === 0) return plural(result.moved, { one: 'Moved {count} task to {project}.', other: 'Moved {count} tasks to {project}.' }, { project: projectName });
  return t('Moved {moved} of {total} tasks to {project}. {failed} couldn’t be moved.', { moved: result.moved, total, project: projectName, failed: result.failed });
}
