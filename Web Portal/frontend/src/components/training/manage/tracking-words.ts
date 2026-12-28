import type { RemindSkip, TrackList, TrackRow, TrackSort, TrackStatus } from '../../../api/training';
import { STATUS_CLASS } from '../../../lib/colour-classes';
import { msg } from '../../../lib/i18n';
import { wordMap } from './manage-ui';

/** Learning Hub tracking (28 Dec 2026): the words of the list, its filters and its reminders. */
export const SCOPE_LABELS = wordMap<TrackList['scope']>({ ALL: msg('All people'), COMPANIES: msg('Your companies'), TEAM: msg('People in projects you manage') });
export const TRACK_FILTER_LABELS = wordMap<TrackStatus>({
  assigned: msg('Assigned'),
  not_started: msg('Not started'),
  in_progress: msg('In progress'),
  completed: msg('Completed'),
  overdue: msg('Overdue'),
});
export const TRACK_STATUS_LABELS = wordMap<TrackRow['status']>({ NOT_STARTED: msg('Not started'), IN_PROGRESS: msg('In progress'), COMPLETED: msg('Completed') });
/** The one status colour scheme (lib/colour-classes), as the task lists and boards use it. */
export const TRACK_STATUS_CLASS: Record<TrackRow['status'], string> = { NOT_STARTED: STATUS_CLASS.TODO.chip, IN_PROGRESS: STATUS_CLASS.IN_PROGRESS.chip, COMPLETED: STATUS_CLASS.DONE.chip };
export const AGAIN_LABELS = wordMap<NonNullable<TrackRow['again']>>({ REVIEW: msg('Finished before; reviewing what changed'), RETAKE: msg('Finished before; taking it again') });
export const SORT_LABELS = wordMap<TrackSort>({
  attention: msg('Needs attention first'),
  name: msg('Person'),
  company: msg('Company'),
  department: msg('Department'),
  course: msg('Course'),
  status: msg('Status'),
  progress: msg('Progress'),
  lessonsLeft: msg('Lessons left'),
  due: msg('Due date'),
  lastActivity: msg('Last activity'),
  lastReminded: msg('Last reminded'),
});
/** Why a person isn't reminded, on their row ("Reminded today"). */
export const SKIP_ROW = wordMap<RemindSkip>({
  completed: msg('Completed'),
  notAssigned: msg('Started it themselves'),
  client: msg('Clients aren’t reminded'),
  inactive: msg('Account turned off'),
  courseOff: msg('Course isn’t published'),
  self: msg('This is you'),
  today: msg('Reminded today'),
});
/** The same, in the preview's list of who is left out. */
export const SKIP_REASON = wordMap<RemindSkip>({
  completed: msg('already completed the course'),
  notAssigned: msg('started it themselves (not assigned)'),
  client: msg('clients aren’t reminded'),
  inactive: msg('account turned off'),
  courseOff: msg('course isn’t published'),
  self: msg('you can’t remind yourself'),
  today: msg('already reminded today'),
});
