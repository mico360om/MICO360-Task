import type { MovePreview, TaskMoveExtras, TaskMovePreview } from '../api/tasks';
import { moveChanges } from './task-move';
import { plural, t as tx } from './i18n';

/**
 * 1.24: the Move dialog's "What will change" with the categories a task drops (its new project has none of
 * the same name) and the guests copied onto the new project's company list — on top of lib/task-move.ts's
 * lines (that file is the Android app's too, byte for byte), just before the last line ("… go with it/them").
 */
export function moveChangesWithExtras(preview: MovePreview, today: string, columnId?: string): string[] {
  const lines = moveChanges(preview, today, columnId);
  const movable = preview.tasks.filter((t) => t.canMove) as (TaskMovePreview & TaskMoveExtras)[];
  if (lines.length === 0 || movable.length === 0) return lines;
  const project = preview.project.name;
  const extra: string[] = [];
  if (movable.length === 1) {
    const t = movable[0]!;
    const dropped = t.categoriesDropped ?? [];
    if (dropped.length) extra.push(dropped.length === 1 ? tx('Drops category: {names} — {project} has none of that name.', { names: dropped.join(SEP()), project }) : tx('Drops categories: {names} — {project} has none of those names.', { names: dropped.join(SEP()), project }));
    if ((t.guestsCopied ?? 0) > 0) extra.push(plural(t.guestsCopied!, { one: 'Copies {count} guest to the new company’s list.', other: 'Copies {count} guests to the new company’s list.' }));
    const fields = t.fieldsDropped ?? [];
    if (fields.length) extra.push(fields.length === 1 ? tx('Drops task field: {names} — {project} has no field of the same name and type, so its value is left behind.', { names: fields.join(SEP()), project }) : tx('Drops task fields: {names} — {project} has no field of the same name and type, so their values are left behind.', { names: fields.join(SEP()), project }));
  } else {
    for (const t of movable) {
      const dropped = t.categoriesDropped ?? [];
      const copied = t.guestsCopied ?? 0;
      const cats = dropped.length ? (dropped.length === 1 ? tx('{key} drops category: {names}', { key: t.key, names: dropped.join(SEP()) }) : tx('{key} drops categories: {names}', { key: t.key, names: dropped.join(SEP()) })) : '';
      if (dropped.length && copied > 0) extra.push(plural(copied, { one: '{text}, and copies {count} guest to the new company’s list.', other: '{text}, and copies {count} guests to the new company’s list.' }, { text: cats }));
      else if (dropped.length) extra.push(`${cats}.`);
      else if (copied > 0) extra.push(plural(copied, { one: '{key} copies {count} guest to the new company’s list.', other: '{key} copies {count} guests to the new company’s list.' }, { key: t.key }));
      if (t.fieldsDropped?.length) extra.push(t.fieldsDropped.length === 1 ? tx('{key} drops task field: {names}.', { key: t.key, names: t.fieldsDropped.join(SEP()) }) : tx('{key} drops task fields: {names}.', { key: t.key, names: t.fieldsDropped.join(SEP()) }));
    }
  }
  return [...lines.slice(0, -1), ...extra, lines[lines.length - 1]!];
}

/** The list separator (", "; Arabic "، "). */
const SEP = () => tx(', ', undefined, 'list');
