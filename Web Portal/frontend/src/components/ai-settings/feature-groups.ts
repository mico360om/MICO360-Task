import type { SettingIconName } from '../settings-hub/SettingIcon';
import { msg } from '../../lib/i18n';

/**
 * 1.41.0: AI Management → "AI features" — every AI switch the lanes added, in ONE place, grouped by where it is used:
 * Daily work, Projects, Meetings, Rooms, Language & files. Each switch is on or off for everyone (System Settings keys,
 * saved at once); each feature also needs a chat model above. Meetings keeps its own value (one object, per company).
 */
export interface FeatureRow {
  key: string;
  label: string;
  hint: string;
  /** The value while nobody has changed it. */
  def: boolean;
}
export interface FeatureGroup {
  id: string;
  title: string;
  icon: SettingIconName;
  intro: string;
  rows: FeatureRow[];
  /** Kept for the lanes' end-to-end checks and links. */
  attrs?: Record<string, string>;
}

export const AI_FEATURE_GROUPS: [FeatureGroup, FeatureGroup, FeatureGroup, FeatureGroup] = [
  {
    id: 'daily',
    title: msg('Daily work'),
    icon: 'clock',
    intro: msg('Helpers for each person’s day. They read only what the person may see, and nothing is saved without their click.'),
    rows: [
      { key: 'aiFeatures.morningBrief', label: msg('Morning brief'), hint: msg('A “Your day” card on the Dashboard and in the daily email: what is due, blocked, today’s meetings and what changed overnight, with a short summary written early each morning. Off: the card keeps the plain facts.'), def: true },
      { key: 'aiFeatures.inboxToTasks', label: msg('Inbox to tasks'), hint: msg('Paste an email or chat, or take a photo of handwritten notes; suggested tasks are checked by the person before they are made.'), def: true },
      { key: 'aiFeatures.smartReply', label: msg('Smart reply'), hint: msg('A suggested short answer in a comment’s reply box, in the comment’s language. Never sent by itself.'), def: true },
      { key: 'aiFeatures.catchUp', label: msg('Catch me up'), hint: msg('A button on a task: where it stands and what is next, from the task’s own history.'), def: true },
      { key: 'aiFeature.courseHelper', label: msg('Ask about this course'), hint: msg('A question box under a Learning Hub lesson, for staff: short answers from that course’s lessons only, with links to them. Never in quizzes, and questions aren’t kept.'), def: true },
    ],
  },
  {
    id: 'projects',
    title: msg('Projects'),
    icon: 'projects',
    intro: msg('The facts always come from the project; the AI only words them. Nothing changes until a person confirms.'),
    attrs: { 'data-ai-projects-switches': '' },
    rows: [
      { key: 'aiProjects.status', label: msg('Team update'), hint: msg('A plain-English update for the team (progress, risks, late items, next steps) to copy or download as a PDF. Anyone who sees the project.'), def: true },
      { key: 'aiProjects.warnings', label: msg('Early warnings'), hint: msg('Slipping, quiet or overloaded work on the project page, with one-click actions that always ask first. Project managers, Managers and administrators.'), def: true },
      { key: 'aiProjects.workload', label: msg('Workload suggestions'), hint: msg('Who could take over tasks when someone has too much or is away. The manager approves each move.'), def: true },
      { key: 'aiProjects.plan', label: msg('Plan with AI'), hint: msg('A project’s milestones and tasks from a sentence, dated on working days, checked before saving.'), def: true },
      { key: 'aiProjects.weeklyNotice', label: msg('Weekly early-warning notice'), hint: msg('On the first day of the company’s week, each project manager gets a notice of their projects’ warnings (needs Early warnings on).'), def: false },
    ],
  },
  {
    id: 'rooms',
    title: msg('Rooms'),
    icon: 'rooms',
    intro: msg('Find a room by typing, the right-size hint and Rooms › Insights use the chat model when rooms are in use.'),
    rows: [
      { key: 'rooms.insightsEmail', label: msg('Monthly room usage email'), hint: msg('On the first of each month, administrators and Managers get last month’s room usage in plain English.'), def: false },
    ],
  },
  {
    id: 'language-files',
    title: msg('Language & files'),
    icon: 'language',
    intro: msg('Each runs only when someone presses it.'),
    rows: [
      { key: 'aiFeature.translate', label: msg('Translate with AI'), hint: msg('A “Translate” button under comments, task descriptions and meeting notes, and a translation in the minutes PDF, for people whose language is Arabic.'), def: true },
      { key: 'aiFeature.readFiles', label: msg('Read files with AI'), hint: msg('A “Read this file” button on a task’s PDFs and photos: amounts, invoice and PO numbers, dates and the supplier, and the task fields they could fill.'), def: true },
    ],
  },
];
