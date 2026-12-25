/**
 * The task activity timeline: turns raw activity rows (newest first) into short readable lines —
 * "moved this task To Do → In Progress", "assigned Omar Ahmed", "changed priority from Normal to
 * High" — and collapses repetitive runs by one person (several quick moves, people assigned at once,
 * successive edits) into a single line. A change the person made through MICO AI (meta.via
 * "mico-ai") ends "via MICO AI", and never folds into a line they made by hand.
 */
import { dayText as dayWords } from './day-words';
import { msg, plural, t as tx } from './i18n';

export interface FeedEntry {
  id: string;
  action: string;
  actorName: string;
  createdAt?: string;
  meta?: Record<string, unknown> | null;
}

export type TimelineKind =
  | 'created'
  | 'moved'
  | 'completed'
  | 'reopened'
  | 'assigned'
  | 'unassigned'
  | 'updated'
  | 'checklist'
  | 'comment'
  | 'file'
  | 'blocker'
  | 'external'
  | 'other';

export interface TimelineItem {
  /** The newest entry's id. */
  id: string;
  kind: TimelineKind;
  actorName: string;
  /** What they did, to follow their name ("assigned Omar Ahmed"). */
  text: string;
  /** For status changes: the statuses the task went through, oldest first. */
  path?: string[];
  /** When the newest entry happened. */
  createdAt?: string;
  /** How many raw entries this line stands for. */
  count: number;
  /** 1.23.3: a deleted checklist item or checklist — its Restore (while it can still be restored). */
  batchId?: string;
}

/** Entries by one person this close together (or closer) read as one action. */
const MERGE_WINDOW_MS = 30 * 60_000;
/** 1.23.3: checklist items added one by one to one checklist read as one line within a couple of minutes. */
const ADD_WINDOW_MS = 2 * 60_000;

const KIND_OF: Record<string, TimelineKind> = {
  CREATED: 'created',
  'task.created': 'created',
  MOVED: 'moved',
  'task.moved': 'moved',
  COMPLETED: 'completed',
  'task.completed': 'completed',
  // Task approvals: an approval completes the task (the request, a send-back and a withdrawal are lines of their own).
  APPROVED: 'completed',
  REOPENED: 'reopened',
  'task.reopened': 'reopened',
  ASSIGNED: 'assigned',
  'assignee.added': 'assigned',
  UNASSIGNED: 'unassigned',
  'assignee.removed': 'unassigned',
  UPDATED: 'updated',
  'task.updated': 'updated',
  CHECKLIST_ADDED: 'checklist',
  CHECKLIST_DONE: 'checklist',
  CHECKLIST_REOPENED: 'checklist',
  CHECKLIST_RENAMED: 'checklist',
  CHECKLIST_REMOVED: 'checklist',
  CHECKLIST_REORDERED: 'checklist',
  // 1.23.3 nested checklists: people, dates, moves, copies, restores and whole checklists.
  CHECKLIST_ASSIGNED: 'checklist',
  CHECKLIST_UNASSIGNED: 'checklist',
  CHECKLIST_DUE: 'checklist',
  CHECKLIST_MOVED: 'checklist',
  CHECKLIST_DUPLICATED: 'checklist',
  CHECKLIST_RESTORED: 'checklist',
  CHECKLIST_LIST_ADDED: 'checklist',
  CHECKLIST_LIST_RENAMED: 'checklist',
  CHECKLIST_LIST_DUPLICATED: 'checklist',
  CHECKLIST_LIST_REMOVED: 'checklist',
  COMMENTED: 'comment',
  ATTACHED: 'file',
  ATTACHMENT_REMOVED: 'file',
  BLOCKER_ADDED: 'blocker',
  BLOCKER_REMOVED: 'blocker',
  EXTERNAL_CONTACT_ADDED: 'external',
  EXTERNAL_CONTACT_CHANGED: 'external',
  EXTERNAL_CONTACT_REMOVED: 'external',
};
/** "started this task before MICO-12 and MICO-14 were finished" — earlier tasks the reader can't open are only counted. */
function startedEarlyText(entry: FeedEntry): string {
  const list = Array.isArray(entry.meta?.earlier) ? (entry.meta.earlier as unknown[]) : [];
  const keys = list.map((e) => (e && typeof e === 'object' ? str((e as Record<string, unknown>).key) : null)).filter((k): k is string => Boolean(k));
  const hidden = typeof entry.meta?.hidden === 'number' ? entry.meta.hidden : 0;
  if (keys.length && hidden) return plural(hidden, { one: 'started this task before {keys} and {count} earlier task you can’t see were finished', other: 'started this task before {keys} and {count} earlier tasks you can’t see were finished' }, { keys: listText(keys) });
  // Keys only: "was" for one, "were" for more (the keys are named, so no count is said).
  if (keys.length) return keys.length === 1 ? tx('started this task before {keys} was finished', { keys: listText(keys) }) : tx('started this task before {keys} were finished', { keys: listText(keys) });
  return plural(hidden || 1, { one: 'started this task before {count} earlier task was finished', other: 'started this task before {count} earlier tasks were finished' });
}

/** Older rows from before the timeline had details. */
const OTHER_TEXT: Record<string, string> = {
  'comment.added': msg('left a comment'),
  'attachment.added': msg('added an attachment'),
  'checklist.added': msg('added a checklist item'),
};

const isMove = (k: TimelineKind) => k === 'moved' || k === 'completed' || k === 'reopened';
/**
 * What a run is "of" — entries with the same key, by one person, close together, become one line:
 * any status moves; assignments; edits; and each kind of checklist, comment, file, blocker or
 * external-contact change.
 */
function mergeKey(entry: FeedEntry): string | null {
  const key = runKey(entry);
  return key !== null && viaMicoAi(entry) ? `${key}|mico-ai` : key;
}
function runKey(entry: FeedEntry): string | null {
  const kind = KIND_OF[entry.action] ?? 'other';
  if (isMove(kind)) return 'move';
  if (kind === 'assigned' || kind === 'unassigned' || kind === 'updated') return kind;
  if (kind === 'checklist') return checklistRunKey(entry);
  if (kind === 'comment' || kind === 'file' || kind === 'blocker' || kind === 'external') return entry.action;
  return null;
}
/**
 * Checklist runs (1.23.3): items added to one checklist; ticks; unticks; renames; old reorders and
 * old deletes. A delete that can be restored, and every other new kind, is a line of its own.
 */
function checklistRunKey(entry: FeedEntry): string | null {
  switch (entry.action) {
    case 'CHECKLIST_ADDED': {
      const list = str(entry.meta?.listTitle);
      return list ? `CHECKLIST_ADDED|${list}` : entry.action;
    }
    case 'CHECKLIST_REMOVED':
      return str(entry.meta?.batchId) ? null : entry.action;
    case 'CHECKLIST_DONE':
    case 'CHECKLIST_REOPENED':
    case 'CHECKLIST_RENAMED':
    case 'CHECKLIST_REORDERED':
      return entry.action;
    default:
      return null;
  }
}
/** How close together two of a person's entries must be to read as one line. */
const windowOf = (entry: FeedEntry) => (entry.action === 'CHECKLIST_ADDED' && str(entry.meta?.listTitle) ? ADD_WINDOW_MS : MERGE_WINDOW_MS);
/** Made through MICO AI (the person confirmed it there). */
const viaMicoAi = (entry: FeedEntry) => entry.meta?.via === 'mico-ai';

/**
 * How a day key is written: the website's day words ("12 Oct 2026") unless the page set its own — the website, 1.42.0,
 * sets the reader's language (Arabic month names); the server's copy keeps the English words.
 */
let dayFormat: (key: string) => string = (key) => dayWords(key);
export function setActivityDayFormat(format: (key: string) => string): void {
  dayFormat = format;
}

/** "2026-10-12" → "12 Oct 2026" (in the format set above); anything else as it came. */
function dayText(key: unknown): string {
  return dayFormat(String(key ?? '')) || String(key ?? '');
}
const PRIORITY_NAME: Record<string, string> = { LOW: msg('Low'), NORMAL: msg('Normal'), HIGH: msg('High'), URGENT: msg('Urgent'), SUPER_URGENT: msg('Super Urgent') };
const titleCase = (s: unknown) => {
  const t = String(s ?? '');
  // SMS alerts (11 Dec 2026): the one priority of two words.
  if (PRIORITY_NAME[t]) return tx(PRIORITY_NAME[t]!);
  return t.charAt(0) + t.slice(1).toLowerCase();
};
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** "a", "a and b", "a, b and c". */
function listText(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return tx('{names} and {last}', { names: parts.slice(0, -1).join(SEP()), last: parts[parts.length - 1] });
}
/** The list separator (", "; Arabic "، "). */
function SEP(): string {
  return tx(', ', undefined, 'list');
}
const andMore = (names: string[], more: number) => plural(more, { one: '{names} and {count} more', other: '{names} and {count} more' }, { names: names.join(SEP()) });
/** Some of `total` names when only a few are known: "“A”, “B”, “C” and 4 more". */
function someOfTotal(names: string[], total: number, shown = 3): string {
  return names.length === total && total <= shown + 1 ? listText(names) : andMore(names.slice(0, shown), total - Math.min(shown, names.length));
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** A few names, then "and N more": "“A”, “B”, “C” and 2 more". */
function someOf(names: string[], shown = 3): string {
  return names.length <= shown + 1 ? listText(names) : andMore(names.slice(0, shown), names.length - shown);
}
const quote = (s: string) => `“${s}”`;
/** An external contact as a line names them: "Ahmed Al Said (Acme)", or just the name. */
const contactName = (e: FeedEntry): string | null => {
  const name = str(e.meta?.name);
  const company = str(e.meta?.company);
  return name ? (company ? `${name} (${company})` : name) : null;
};
const blockerName = (e: FeedEntry) => [str(e.meta?.key), str(e.meta?.title) ? quote(str(e.meta?.title)!) : null].filter(Boolean).join(' ') || '';

/** A project and the task's key in it: "Rig Inspection (RIG-4)" (either alone when the other is missing). */
function projectAndKey(project: unknown, key: unknown): string | null {
  const name = str(project);
  const k = str(key);
  return name && k ? `${name} (${k})` : name ?? k;
}
/** "moved this task from Rig Inspection (RIG-4) to Operations (OPS-17)" — a move to another project. */
function projectMoveText(e: FeedEntry): string {
  const from = projectAndKey(e.meta?.fromProject, e.meta?.fromKey);
  const to = projectAndKey(e.meta?.toProject, e.meta?.toKey);
  if (from && to) return tx('moved this task from {from} to {to}', { from, to });
  return to ? tx('moved this task to {to}', { to }) : tx('moved this task to another project');
}
/** 1.23.1: the numbers named on a merge line ("MICO-14 and MICO-15"). */
function keysOf(e: FeedEntry): string[] {
  const keys = e.meta?.keys;
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string' && k !== '') : [];
}
/** "merged MICO-14 and MICO-15 into this task" (moving it, and the people left off, when that happened). */
function mergedText(e: FeedEntry): string {
  const keys = keysOf(e);
  const what = keys.length ? someOf(keys) : tx('other tasks');
  const toProject = str(e.meta?.toProject);
  const mainKey = str(e.meta?.mainKey);
  const merged =
    toProject && str(e.meta?.fromKey)
      ? mainKey
        ? tx('merged {tasks} into this task, moving it to {project} as {key}', { tasks: what, project: toProject, key: mainKey })
        : tx('merged {tasks} into this task, moving it to {project} as a new number', { tasks: what, project: toProject })
      : tx('merged {tasks} into this task', { tasks: what });
  const leftOff = Array.isArray(e.meta?.leftOff) ? (e.meta!.leftOff as unknown[]).filter((n): n is string => typeof n === 'string') : [];
  return leftOff.length ? tx('{merged}; left {people} off (not on the team)', { merged, people: someOf(leftOff) }) : merged;
}
/** An undone merge, on the main task ("undid the merge of MICO-14") or on a task it gave back. */
function mergeUndoneText(e: FeedEntry): string {
  const main = str(e.meta?.mainKey);
  if (e.meta?.fromMain) return main ? tx('undid its merge into {key}: this is a separate task again', { key: main }) : tx('undid its merge into another task: this is a separate task again');
  const keys = keysOf(e);
  return keys.length ? tx('undid the merge of {tasks}', { tasks: someOf(keys) }) : tx('undid a merge');
}
/** An inspection named in a task's history: "the inspection “Rig daily check”", or "an inspection". */
function inspectionName(e: FeedEntry): string {
  const name = str(e.meta?.inspection);
  return name ? tx('the inspection {name}', { name: quote(name) }) : tx('an inspection');
}
/** "finished the inspection “Rig daily check”: 2 items failed" (or ": passed"). */
function inspectionFinishedText(e: FeedEntry): string {
  const failed = typeof e.meta?.failed === 'number' ? e.meta.failed : null;
  const name = inspectionName(e);
  if (failed === null) return tx('finished {inspection}', { inspection: name });
  if (failed === 0) return tx('finished {inspection}: passed', { inspection: name });
  return plural(failed, { one: 'finished {inspection}: {count} item failed', other: 'finished {inspection}: {count} items failed' }, { inspection: name });
}
/** "made this a follow-up of “Guard rails fitted” in the inspection “Rig daily check”". */
function followUpText(e: FeedEntry): string {
  const item = str(e.meta?.item);
  return item && str(e.meta?.inspection) ? tx('made this a follow-up of {item} in {inspection}', { item: quote(item), inspection: inspectionName(e) }) : tx('made this a follow-up of {inspection}', { inspection: inspectionName(e) });
}

/** The old project's line: "moved RIG-4 to Operations (OPS-17)" — by the key the task had there. */
function movedOutText(e: FeedEntry): string {
  const to = projectAndKey(e.meta?.toProject, e.meta?.toKey);
  const key = str(e.meta?.key);
  if (key) return to ? tx('moved {key} to {to}', { key, to }) : tx('moved {key} to another project', { key });
  return to ? tx('moved a task to {to}', { to }) : tx('moved a task to another project');
}

/** Company names in a line's details (anything else left out). */
const companyNames = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n): n is string => typeof n === 'string' && n !== '') : []);
/**
 * A project's companies changed (its history): "changed this project’s companies — added Beta Co;
 * removed Gamma Co; main company now Alpha Co". Parts with nothing in them are left out.
 */
/** Department Management (20 Dec 2026): "changed this project's departments — added Engineering; removed Sales". */
function departmentsChangedText(e: FeedEntry): string {
  const added = companyNames(e.meta?.added);
  const removed = companyNames(e.meta?.removed);
  const parts = [added.length ? tx('added {names}', { names: listText(added) }) : null, removed.length ? tx('removed {names}', { names: listText(removed) }) : null].filter((p): p is string => p !== null);
  return parts.length ? tx('changed this project’s departments — {changes}', { changes: parts.join(tx('; ', undefined, 'list')) }) : tx('changed this project’s departments');
}

function companiesChangedText(e: FeedEntry): string {
  const added = companyNames(e.meta?.added);
  const removed = companyNames(e.meta?.removed);
  const main = str(e.meta?.main);
  const parts = [added.length ? tx('added {names}', { names: listText(added) }) : null, removed.length ? tx('removed {names}', { names: listText(removed) }) : null, main ? tx('main company now {name}', { name: main }) : null].filter(
    (p): p is string => p !== null,
  );
  return parts.length ? tx('changed this project’s companies — {changes}', { changes: parts.join(tx('; ', undefined, 'list')) }) : tx('changed this project’s companies');
}

interface Change {
  field: string;
  from?: unknown;
  to?: unknown;
  /** Why it changed, when it wasn't edited directly ('moved': the task moved to another project). */
  reason?: unknown;
}

function changeText(c: Change): string | null {
  const from = str(c.from);
  const to = str(c.to);
  switch (c.field) {
    case 'title':
      return to ? tx('renamed it to “{title}”', { title: to }) : tx('renamed it');
    case 'description':
      return tx('edited the description');
    case 'priority':
      return from && to ? tx('changed priority from {from} to {to}', { from: titleCase(from), to: titleCase(to) }) : tx('changed the priority');
    case 'dueDate':
      if (!from && to) return tx('set the due date to {day}', { day: dayText(to) });
      if (from && !to) return tx('removed the due date');
      return tx('moved the due date from {from} to {to}', { from: dayText(from), to: dayText(to) });
    case 'repeat': {
      // The server words a repeat as "Repeats every week on Mon"; say "made it repeat every week on Mon".
      const rule = (to ?? '').replace(/^repeats\s+/i, '');
      if (!from && to) return tx('made it repeat {rule}', { rule });
      if (from && !to) return tx('stopped the repeat');
      return tx('changed the repeat to {rule}', { rule });
    }
    case 'milestone':
      return c.to ? tx('made it a milestone') : tx('cleared its milestone');
    case 'clientVisible':
      if (c.to) return tx('made this visible to the client');
      return c.reason === 'moved' ? tx('hid this from the client (moved to another project)') : tx('hid this from the client');
    // A scheduled check: the inspection form it is carried out with (ids, not named), and where.
    case 'inspectionForm':
      if (!from && to) return tx('gave it an inspection form');
      if (from && !to) return tx('took off its inspection form');
      return tx('changed its inspection form');
    case 'needsApproval':
      return c.to ? tx('turned on Needs approval') : tx('turned off Needs approval');
    case 'inspectionPlace':
      if (!from && to) return tx('set the place to {place}', { place: quote(to) });
      if (from && !to) return tx('removed the place');
      return tx('changed the place to {place}', { place: quote(to ?? '') });
    default:
      return null;
  }
}

const changesOf = (e: FeedEntry): Change[] => (Array.isArray(e.meta?.changes) ? (e.meta!.changes as Change[]) : []);

/** Successive edits, oldest first, folded per field: the first old value and the last new one. */
function foldChanges(chronological: FeedEntry[]): Change[] {
  const byField = new Map<string, Change>();
  for (const entry of chronological) {
    for (const c of changesOf(entry)) {
      const seen = byField.get(c.field);
      byField.set(c.field, seen ? { field: c.field, from: seen.from, to: c.to, ...(c.reason !== undefined ? { reason: c.reason } : {}) } : { ...c });
    }
  }
  // A value changed and changed back again is no change at all (descriptions carry no values).
  return [...byField.values()].filter((c) => c.field === 'description' || (c.from ?? null) !== (c.to ?? null));
}

function statusPath(chronological: FeedEntry[]): string[] | undefined {
  const path: string[] = [];
  for (const entry of chronological) {
    const from = str(entry.meta?.from);
    const to = str(entry.meta?.to);
    if (from && path[path.length - 1] !== from) path.push(from);
    if (to && path[path.length - 1] !== to) path.push(to);
  }
  return path.length > 0 ? path : undefined;
}

/** A status line's words: "moved this task", "approved this task", "completed this task (approved)". */
function moveText(kind: TimelineKind, newest: FeedEntry): string {
  if (newest.action === 'APPROVED') return tx('approved this task');
  if (kind === 'completed' && newest.meta?.approved === true) return tx('completed this task (approved)');
  if (kind === 'completed') return tx('completed this task');
  if (kind === 'reopened') return tx('reopened this task');
  return tx('moved this task');
}

function toItem(kind: TimelineKind, entries: FeedEntry[]): TimelineItem | null {
  const item = lineOf(kind, entries);
  return item && viaMicoAi(entries[0]!) ? { ...item, text: tx('{text} via MICO AI', { text: item.text }) } : item;
}

function lineOf(kind: TimelineKind, entries: FeedEntry[]): TimelineItem | null {
  const newest = entries[0]!;
  const chronological = [...entries].reverse();
  const base = { id: newest.id, kind, actorName: newest.actorName, createdAt: newest.createdAt, count: entries.length };
  switch (kind) {
    case 'created': {
      // 16 Dec 2026: the next copy of a repeating task names the task it repeats.
      const source = newest.action === 'CREATED' ? str(newest.meta?.sourceKey) : null;
      return { ...base, text: source ? tx('created this task because {key} repeats', { key: source }) : tx('created this task') };
    }
    case 'moved':
    case 'completed':
    case 'reopened':
      return { ...base, text: moveText(kind, newest), path: statusPath(chronological) };
    case 'assigned':
    case 'unassigned': {
      const names = chronological.map((e) => str(e.meta?.assignee)).filter((n): n is string => Boolean(n));
      if (names.length > 0) return { ...base, text: kind === 'assigned' ? tx('assigned {names}', { names: listText(names) }) : tx('unassigned {names}', { names: listText(names) }) };
      return { ...base, text: kind === 'assigned' ? tx('assigned a teammate') : tx('removed an assignee') };
    }
    case 'updated': {
      const phrases = foldChanges(chronological).map(changeText).filter((t): t is string => Boolean(t));
      // Older rows have no details; a run whose changes cancelled out says nothing at all.
      if (phrases.length === 0) return changesOf(newest).length === 0 && entries.length === 1 ? { ...base, text: tx('updated this task') } : null;
      return { ...base, text: listText(phrases) };
    }
    case 'checklist':
      return { ...base, ...checklistLine(entries, chronological) };
    case 'comment':
      return { ...base, text: entries.length === 1 ? tx('commented') : plural(entries.length, { one: 'left {count} comment', other: 'left {count} comments' }) };
    case 'file': {
      const files = chronological.map((e) => str(e.meta?.filename) ?? tx('a file'));
      return newest.action === 'ATTACHED'
        ? { ...base, text: tx('attached {files}', { files: someOf(files) }) }
        : { ...base, text: files.length === 1 ? tx('removed the file {name}', { name: files[0] }) : plural(files.length, { one: 'removed {count} file: {files}', other: 'removed {count} files: {files}' }, { files: someOf(files) }) };
    }
    case 'blocker': {
      const names = chronological.map(blockerName);
      const added = newest.action === 'BLOCKER_ADDED';
      // The server keeps only the other task's id (naming it could reveal a task you can't open).
      if (names.every((n) => n === '')) {
        if (names.length === 1) return { ...base, text: added ? tx('added a blocker') : tx('removed a blocker') };
        return { ...base, text: added ? plural(names.length, { one: 'added {count} blocker', other: 'added {count} blockers' }) : plural(names.length, { one: 'removed {count} blocker', other: 'removed {count} blockers' }) };
      }
      const shown = names.map((n) => n || tx('a task'));
      if (shown.length === 1) return { ...base, text: added ? tx('added the blocker {name}', { name: shown[0] }) : tx('removed the blocker {name}', { name: shown[0] }) };
      return { ...base, text: added ? tx('added the blockers {names}', { names: someOf(shown) }) : tx('removed the blockers {names}', { names: someOf(shown) }) };
    }
    case 'external': {
      // "added an external contact: Ahmed Al Said (Acme)"; a run names each person once.
      const verb = newest.action === 'EXTERNAL_CONTACT_ADDED' ? 'added' : newest.action === 'EXTERNAL_CONTACT_REMOVED' ? 'removed' : 'changed';
      const names = [...new Set(chronological.map(contactName).filter((n): n is string => Boolean(n)))];
      if (names.length <= 1) {
        const name = names[0];
        if (verb === 'added') return { ...base, text: name ? tx('added an external contact: {name}', { name }) : tx('added an external contact') };
        if (verb === 'removed') return { ...base, text: name ? tx('removed an external contact: {name}', { name }) : tx('removed an external contact') };
        return { ...base, text: name ? tx('changed an external contact: {name}', { name }) : tx('changed an external contact') };
      }
      const vars = { names: someOf(names) };
      if (verb === 'added') return { ...base, text: plural(names.length, { one: 'added {count} external contact: {names}', other: 'added {count} external contacts: {names}' }, vars) };
      if (verb === 'removed') return { ...base, text: plural(names.length, { one: 'removed {count} external contact: {names}', other: 'removed {count} external contacts: {names}' }, vars) };
      return { ...base, text: plural(names.length, { one: 'changed {count} external contact: {names}', other: 'changed {count} external contacts: {names}' }, vars) };
    }
    default:
      // A move to another project is a line of its own (never merged with status moves or edits).
      if (newest.action === 'PROJECT_CHANGED') return { ...base, text: projectMoveText(newest) };
      if (newest.action === 'PROJECT_MOVED_OUT') return { ...base, text: movedOutText(newest) };
      if (newest.action === 'PROJECT_COMPANIES_CHANGED') return { ...base, text: companiesChangedText(newest) };
      if (newest.action === 'PROJECT_DEPARTMENTS_CHANGED') return { ...base, text: departmentsChangedText(newest) };
      // 1.23.1 Merge tasks: on the main task, on each merged one, and an undo on both.
      if (newest.action === 'TASKS_MERGED') return { ...base, text: mergedText(newest) };
      if (newest.action === 'MERGED_INTO') return { ...base, text: str(newest.meta?.intoKey) ? tx('merged this task into {key}', { key: str(newest.meta?.intoKey) }) : tx('merged this task into another task') };
      if (newest.action === 'MERGE_UNDONE') return { ...base, text: mergeUndoneText(newest) };
      // Recycle Bin: deleted (with its whole series, when it went as one) and brought back.
      if (newest.action === 'DELETED') {
        if (typeof newest.meta?.batch === 'number' && newest.meta.batch > 1) return { ...base, text: plural(newest.meta.batch, { one: 'moved this task to the Recycle Bin with its series ({count} task)', other: 'moved this task to the Recycle Bin with its series ({count} tasks)' }) };
        return { ...base, text: tx('moved this task to the Recycle Bin') };
      }
      if (newest.action === 'RESTORED') return { ...base, text: tx('restored this task from the Recycle Bin') };
      // Task archive: hidden but kept, and brought back.
      if (newest.action === 'ARCHIVED') return { ...base, text: tx('archived this task') };
      if (newest.action === 'UNARCHIVED') return { ...base, text: tx('unarchived this task') };
      // Task dependencies (18 Dec 2026): started while earlier tasks were unfinished (those the reader can't open only counted).
      if (newest.action === 'STARTED_EARLY') return { ...base, text: startedEarlyText(newest) };
      // Send reminder (20 Dec 2026): "sent a reminder by SMS and email to Omar Said and Hana Noor".
      if (newest.action === 'REMINDER_SENT') return { ...base, text: reminderText(newest) };
      // Duplicate Task: on the copy, and on the original (a task the reader can't open isn't named: the server leaves its number out).
      if (newest.action === 'DUPLICATED_FROM') return { ...base, text: str(newest.meta?.fromKey) ? tx('duplicated this task from {key}', { key: str(newest.meta?.fromKey) }) : tx('duplicated this task from another task') };
      if (newest.action === 'DUPLICATED') return { ...base, text: str(newest.meta?.copyKey) ? tx('duplicated this task as {key}', { key: str(newest.meta?.copyKey) }) : tx('duplicated this task') };
      // Comment to task (25 Dec 2026): on the new task, and on the one the comment is on (named as for a duplicate).
      if (newest.action === 'FROM_COMMENT') return { ...base, text: str(newest.meta?.fromKey) ? tx('made this task from a comment on {key}', { key: str(newest.meta?.fromKey) }) : tx('made this task from a comment on another task') };
      if (newest.action === 'COMMENT_TO_TASK') return { ...base, text: str(newest.meta?.madeKey) ? tx('made task {key} from a comment', { key: str(newest.meta?.madeKey) }) : tx('made a task from a comment') };
      // Inspections: one carried out for this task, or the one whose failed item this task follows up.
      if (newest.action === 'INSPECTION_ATTACHED') return { ...base, text: tx('attached {inspection}', { inspection: inspectionName(newest) }) };
      if (newest.action === 'INSPECTION_FINISHED') return { ...base, text: inspectionFinishedText(newest) };
      if (newest.action === 'INSPECTION_FOLLOW_UP') return { ...base, text: followUpText(newest) };
      // Task approvals: asked for, sent back (with why), the request withdrawn.
      if (newest.action === 'APPROVAL_REQUESTED') return { ...base, text: tx('finished this task and asked for approval'), path: statusPath([newest]) };
      if (newest.action === 'SENT_BACK') {
        const reason = str(newest.meta?.reason);
        return { ...base, text: reason ? tx('sent this task back: {reason}', { reason: quote(reason) }) : tx('sent this task back'), path: statusPath([newest]) };
      }
      if (newest.action === 'APPROVAL_WITHDRAWN') return { ...base, text: tx('withdrew the approval request'), path: statusPath([newest]) };
      // 1.23: a client's sign-off in the Client portal (their name ends "(client)" from the server).
      if (newest.action === 'CLIENT_ACCEPTED') return { ...base, text: tx('accepted this task (client sign-off)') };
      // Automatic rules (15 Dec 2026): what a rule did that has no line of its own (notices, tags, watchers).
      if (newest.action === 'RULE_RAN') return { ...base, text: ruleRanText(newest) };
      // 16 Dec 2026 (owner): a repeating task finished made its next one.
      if (newest.action === 'NEXT_REPEAT_CREATED') return { ...base, text: str(newest.meta?.key) ? tx('created the next repeat {key}', { key: str(newest.meta?.key) }) : tx('created the next repeat') };
      if (newest.action === 'CLIENT_SENT_BACK') {
        const reason = str(newest.meta?.reason);
        return { ...base, text: reason ? tx('sent this task back: {reason}', { reason: quote(reason) }) : tx('sent this task back') };
      }
      return { ...base, text: OTHER_TEXT[newest.action] ? tx(OTHER_TEXT[newest.action]!) : (newest.action || '').toLowerCase().replace(/[._]/g, ' ') };
  }
}

/** "notified Sara Ali; added the tag “Site”" — a rule's steps as it recorded them ("Notified Sara Ali."). */
export function ruleRanText(e: FeedEntry): string {
  const did = Array.isArray(e.meta?.did) ? e.meta.did.filter((d): d is string => typeof d === 'string' && d.trim() !== '') : [];
  const parts = did.map((d) => d.trim().replace(/\.$/, '')).map((d) => d.charAt(0).toLowerCase() + d.slice(1));
  return parts.length ? parts.join(tx('; ', undefined, 'list')) : tx('ran on this task');
}

/** A checklist line's words (and, for a delete that may be restored, its batch). */
function checklistLine(entries: FeedEntry[], chronological: FeedEntry[]): { text: string; batchId?: string } {
  const newest = entries[0]!;
  const n = entries.length;
  const m = newest.meta ?? {};
  const named = (e: FeedEntry) => quote(str(e.meta?.text) ?? tx('a step'));
  const steps = chronological.map(named);
  const it = named(newest);
  /** How many sub-items went with it (none: null). */
  const subItems = (count: number | null) => (count !== null && count > 1 ? count - 1 : null);
  switch (newest.action) {
    case 'CHECKLIST_ADDED': {
      const list = str(m.listTitle);
      if (!list) return { text: n === 1 ? tx('added the step {step}', { step: steps[0] }) : plural(n, { one: 'added {count} step: {steps}', other: 'added {count} steps: {steps}' }, { steps: someOf(steps) }) };
      // A batch names up to five; single adds name themselves.
      const texts = chronological.flatMap((e) => (num(e.meta?.count) !== null && Array.isArray(e.meta?.texts) ? (e.meta!.texts as unknown[]).map(str) : [str(e.meta?.text)])).filter((t): t is string => Boolean(t));
      const total = chronological.reduce((a, e) => a + (num(e.meta?.count) ?? 1), 0);
      const parent = n === 1 ? str(m.parentText) : null;
      if (total === 1 && texts.length === 1) return { text: parent ? tx('added {item} under {parent} in {list}', { item: quote(texts[0]!), parent: quote(parent), list }) : tx('added {item} to {list}', { item: quote(texts[0]!), list }) };
      const items = someOfTotal(texts.map(quote), total);
      return { text: parent ? plural(total, { one: 'added {count} item under {parent} in {list}: {items}', other: 'added {count} items under {parent} in {list}: {items}' }, { parent: quote(parent), list, items }) : plural(total, { one: 'added {count} item to {list}: {items}', other: 'added {count} items to {list}: {items}' }, { list, items }) };
    }
    case 'CHECKLIST_DONE':
      return { text: n === 1 ? tx('ticked {item}', { item: steps[0] }) : plural(n, { one: 'ticked {count} item: {items}', other: 'ticked {count} items: {items}' }, { items: someOf(steps) }) };
    case 'CHECKLIST_REOPENED':
      return { text: n === 1 ? tx('unticked {item}', { item: steps[0] }) : plural(n, { one: 'unticked {count} item: {items}', other: 'unticked {count} items: {items}' }, { items: someOf(steps) }) };
    case 'CHECKLIST_REMOVED': {
      const batchId = str(m.batchId);
      if (batchId) return { text: (subItems(num(m.count)) ? plural(subItems(num(m.count))!, { one: 'deleted {item} and its {count} sub-item', other: 'deleted {item} and its {count} sub-items' }, { item: it }) : tx('deleted {item}', { item: it })), batchId };
      return { text: n === 1 ? tx('removed the step {step}', { step: steps[0] }) : plural(n, { one: 'removed {count} step: {steps}', other: 'removed {count} steps: {steps}' }, { steps: someOf(steps) }) };
    }
    case 'CHECKLIST_RESTORED':
      return { text: subItems(num(m.count)) ? plural(subItems(num(m.count))!, { one: 'restored {item} and its {count} sub-item', other: 'restored {item} and its {count} sub-items' }, { item: it }) : tx('restored {item}', { item: it }) };
    case 'CHECKLIST_REORDERED':
      return { text: tx('reordered the checklist') };
    case 'CHECKLIST_ASSIGNED':
      return { text: str(m.assignee) ? tx('assigned {item} to {name}', { item: it, name: str(m.assignee) }) : tx('assigned {item}', { item: it }) };
    case 'CHECKLIST_UNASSIGNED':
      return { text: str(m.assignee) ? tx('took {name} off {item}', { item: it, name: str(m.assignee) }) : tx('took the person off {item}', { item: it }) };
    case 'CHECKLIST_DUE': {
      const from = str(m.from);
      const to = str(m.to);
      if (!from && to) return { text: tx('set {item} due on {day}', { item: it, day: dayText(to) }) };
      if (from && !to) return { text: tx('removed the due date of {item}', { item: it }) };
      return { text: tx('moved the due date of {item} from {from} to {to}', { item: it, from: dayText(from), to: dayText(to) }) };
    }
    case 'CHECKLIST_MOVED':
      switch (str(m.how)) {
        case 'indent':
          return { text: tx('indented {item}', { item: it }) };
        case 'outdent':
          return { text: tx('outdented {item}', { item: it }) };
        case 'up':
          return { text: tx('moved {item} up', { item: it }) };
        case 'down':
          return { text: tx('moved {item} down', { item: it }) };
        default:
          return { text: tx('moved {item}', { item: it }) };
      }
    case 'CHECKLIST_DUPLICATED':
      return { text: subItems(num(m.count)) ? plural(subItems(num(m.count))!, { one: 'duplicated {item} and its {count} sub-item', other: 'duplicated {item} and its {count} sub-items' }, { item: it }) : tx('duplicated {item}', { item: it }) };
    case 'CHECKLIST_LIST_ADDED':
      return { text: tx('added the checklist {name}', { name: quote(str(m.title) ?? tx('Checklist')) }) };
    case 'CHECKLIST_LIST_RENAMED':
      return { text: tx('renamed the checklist {from} to {to}', { from: quote(str(m.from) ?? ''), to: quote(str(m.to) ?? '') }) };
    case 'CHECKLIST_LIST_DUPLICATED': {
      const count = num(m.count);
      const name = quote(str(m.title) ?? tx('Checklist'));
      return { text: count ? plural(count, { one: 'duplicated the checklist {name} ({count} item)', other: 'duplicated the checklist {name} ({count} items)' }, { name }) : tx('duplicated the checklist {name}', { name }) };
    }
    case 'CHECKLIST_LIST_REMOVED': {
      const count = num(m.count);
      const batchId = str(m.batchId);
      const name = quote(str(m.title) ?? tx('Checklist'));
      const text = count ? plural(count, { one: 'deleted the checklist {name} ({count} item)', other: 'deleted the checklist {name} ({count} items)' }, { name }) : tx('deleted the checklist {name}', { name });
      return { text, ...(batchId ? { batchId } : {}) };
    }
    default:
      return { text: listText(chronological.map((e) => tx('renamed the step {from} to {to}', { from: quote(str(e.meta?.from) ?? ''), to: quote(str(e.meta?.to) ?? '') }))) };
  }
}

/** Send reminder (20 Dec 2026): who was reminded, and how. */
function reminderText(e: FeedEntry): string {
  const ch = Array.isArray(e.meta?.channels) ? (e.meta!.channels as unknown[]) : [];
  const names = Array.isArray(e.meta?.recipients) ? (e.meta!.recipients as unknown[]).filter((n): n is string => typeof n === 'string' && n !== '') : [];
  const email = ch.includes('email');
  const sms = ch.includes('sms');
  const vars = { names: someOf(names) };
  if (names.length === 0) return email && sms ? tx('sent a reminder by SMS and email') : sms ? tx('sent a reminder by SMS') : tx('sent a reminder by email');
  if (email && sms) return tx('sent a reminder by SMS and email to {names}', vars);
  if (sms) return tx('sent a reminder by SMS to {names}', vars);
  return tx('sent a reminder by email to {names}', vars);
}

const timeOf = (e: FeedEntry) => (e.createdAt ? new Date(e.createdAt).getTime() : NaN);

/** Readable timeline lines from activity rows given newest first. */
export function buildTimeline(entries: FeedEntry[]): TimelineItem[] {
  const groups: { kind: TimelineKind; entries: FeedEntry[] }[] = [];
  for (const entry of entries) {
    const kind = KIND_OF[entry.action] ?? 'other';
    const last = groups[groups.length - 1];
    const oldest = last?.entries[last.entries.length - 1];
    const close = oldest ? Math.abs(timeOf(oldest) - timeOf(entry)) <= windowOf(entry) : false;
    const key = mergeKey(entry);
    if (last && oldest && close && oldest.actorName === entry.actorName && key !== null && key === mergeKey(oldest)) {
      last.entries.push(entry);
    } else {
      groups.push({ kind, entries: [entry] });
    }
  }
  // A merged run of moves reads as its newest step (a run ending in "completed" completed the task).
  return groups
    .map((g) => toItem(isMove(g.kind) ? (KIND_OF[g.entries[0]!.action] ?? 'moved') : g.kind, g.entries))
    .filter((item): item is TimelineItem => item !== null);
}
