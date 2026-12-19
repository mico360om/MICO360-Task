import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { dueDayKey } from '../../lib/due-date';
import type { Lang } from '../../lib/i18n-core';
import type { RecordTaskActivity } from '../activity/task-activity';
import { isClientRoles } from '../clients/client-kind';
import { ProjectArchivedError, TaskArchivedError } from '../companies/archive-guard';
import { isValidE164, phoneAllowed } from '../sms/phone';
import type { RemindSmsResult } from '../sms/sms-service';
import { dueDayWords, taskRemindSmsText } from '../sms/sms-text';
import {
  createDoubleClickGuard,
  DOUBLE_CLICK_MS,
  emailOutcome,
  onTheTask,
  REMIND_CODES,
  REMIND_NOTE_MAX,
  REMIND_WORDS,
  remindNotice,
  remindSchema,
  reminderActivityMeta,
  REMINDER_SENT,
  sameChannels,
  smsOutcome,
  TASK_REMINDER_MANUAL,
  type EmailOutcome,
  type RemindBody,
  type RemindChannel,
  type RemindResult,
  type SmsOutcome,
} from './task-remind';

/**
 * Send reminder (owner, approved 20 Dec 2026): the dialog's choices (GET /tasks/:id/remind) and the sending (POST).
 * Email and SMS go straight away, whatever the person's own switches and quiet hours say (owner, decision 3); the
 * existing limits stay — the SMS rules of sms-service (on, allowed countries, one per task per person per hour) and the
 * email service's blocked addresses and retry. Each recipient also gets the bell notice (TASK_REMINDER_MANUAL), and the
 * task's activity one REMINDER_SENT line. The task's company decides its time zone (the due day in the texts).
 */

export interface RemindViewer {
  id: string;
  roles: string[];
}

export interface RemindTaskFacts {
  id: string;
  key: string;
  title: string;
  projectId: string;
  projectName: string | null;
  dueDate: Date | null;
  createdById: string;
  assigneeIds: string[];
  watcherIds: string[];
  /** In the Recycle Bin. */
  deleted: boolean;
  merged: boolean;
  archived: boolean;
  /** Its project is archived (its own status, or all its companies). */
  projectArchived: boolean;
}

export interface RemindPerson {
  id: string;
  name: string;
  email: string | null;
  /** The mobile number for SMS (+E.164), or null. */
  phone: string | null;
  /** An active staff account (not deleted, disabled or a client). */
  active: boolean;
  avatarUrl: string | null;
}

export interface TaskRemindDeps {
  task(taskId: string): Promise<RemindTaskFacts | null>;
  canView(viewer: RemindViewer, taskId: string): Promise<boolean>;
  /** Runs the task's project: its owner, manager or a MANAGER member, or a company Manager of its companies. */
  runsProject(viewer: RemindViewer, projectId: string): Promise<boolean>;
  people(ids: string[]): Promise<Map<string, RemindPerson>>;
  email: {
    isConfigured(): boolean;
    send(to: string, params: { senderName: string; taskTitle: string; taskKey: string; projectName: string | null; dueDate: string | null; note: string | null; link: string }, taskId: string, lang: Lang): Promise<'sent' | 'queued' | 'suppressed'>;
  };
  sms: {
    isOn(): Promise<boolean>;
    allowedCountries(): Promise<string[]>;
    send(input: { taskId: string; userId: string; phone: string; text: string }): Promise<RemindSmsResult>;
  };
  langOf(userId: string): Promise<Lang>;
  /** The time zone of the task's company. */
  timeZone(projectId: string): Promise<string>;
  notify(n: { userId: string; type: string; title: string; body: string | null; entityType: string; entityId: string }): Promise<unknown>;
  recordActivity: RecordTaskActivity;
  /** REMINDER_SENT lines by this sender on this task since `since` (a reminder sent through another server). */
  recentlySent(taskId: string, senderId: string, since: Date): Promise<{ meta: unknown }[]>;
  appUrl: string;
  now?: () => Date;
  logger?: { warn?(msg: string, meta?: Record<string, unknown>): void };
}

export interface RemindOptions {
  canSend: boolean;
  /** Why not (canSend false). */
  reason: string | null;
  channels: Record<RemindChannel, { available: boolean; reason: string | null }>;
  /** The task's assignees but the viewer, in the task's order. */
  recipients: { id: string; name: string; avatarUrl: string | null; active: boolean; hasEmail: boolean; hasPhone: boolean; phoneAllowed: boolean }[];
  noteMax: number;
}

const SMS_STATUS: Record<RemindSmsResult['status'], SmsOutcome> = { sent: 'sent', retrying: 'retrying', failed: 'failed', blocked: 'country', limit: 'limit', off: 'failed' };

export function createTaskRemindService(deps: TaskRemindDeps) {
  const now = deps.now ?? (() => new Date());
  const guard = createDoubleClickGuard(() => now().getTime());
  const linkOf = (taskId: string) => `${deps.appUrl.replace(/\/+$/, '')}/tasks/${encodeURIComponent(taskId)}`;
  const langOf = (userId: string) => deps.langOf(userId).catch((): Lang => 'en');

  /** The task as the viewer may act on it: 404 when they can't see it, 409 when it can't be changed now. */
  async function taskFor(viewer: RemindViewer, taskId: string): Promise<RemindTaskFacts> {
    const task = await deps.task(taskId);
    if (!task || task.deleted || !(await deps.canView(viewer, taskId))) throw new NotFoundError('Task not found.');
    return task;
  }

  function writable(task: RemindTaskFacts): void {
    if (task.merged) throw new ConflictError('This task was merged into another task.', 'TASK_MERGED');
    if (task.projectArchived) throw new ProjectArchivedError();
    if (task.archived) throw new TaskArchivedError();
  }

  /** Why the viewer can't send (null: they can). */
  async function refusal(viewer: RemindViewer, task: RemindTaskFacts): Promise<string | null> {
    if (isClientRoles(viewer.roles)) return REMIND_WORDS.clients;
    const runs = await deps.runsProject(viewer, task.projectId).catch(() => false);
    return onTheTask({ viewerId: viewer.id, roles: viewer.roles, task, runsProject: runs, client: false }) ? null : REMIND_WORDS.notOnTask;
  }

  async function channels(): Promise<RemindOptions['channels']> {
    const email = deps.email.isConfigured();
    const sms = await deps.sms.isOn().catch(() => false);
    return { email: { available: email, reason: email ? null : REMIND_WORDS.emailOff }, sms: { available: sms, reason: sms ? null : REMIND_WORDS.smsOff } };
  }

  async function options(viewer: RemindViewer, taskId: string): Promise<RemindOptions> {
    const task = await taskFor(viewer, taskId);
    const ids = task.assigneeIds.filter((id) => id !== viewer.id);
    const [people, allowed, chans, why] = await Promise.all([deps.people(ids), deps.sms.allowedCountries().catch(() => [] as string[]), channels(), refusal(viewer, task)]);
    const reason = why ?? (task.merged || task.archived || task.projectArchived ? (task.projectArchived ? new ProjectArchivedError().message : task.archived ? new TaskArchivedError().message : 'This task was merged into another task.') : ids.length === 0 ? REMIND_WORDS.noOne : null);
    return {
      canSend: reason === null,
      reason,
      channels: chans,
      recipients: ids
        .map((id) => people.get(id))
        .filter((p): p is RemindPerson => !!p)
        .map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatarUrl, active: p.active, hasEmail: !!p.email, hasPhone: isValidE164(p.phone), phoneAllowed: isValidE164(p.phone) && phoneAllowed(p.phone, allowed) })),
      noteMax: REMIND_NOTE_MAX,
    };
  }

  function parse(raw: unknown): RemindBody {
    const r = remindSchema.safeParse(raw);
    if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? 'Invalid input.', r.error.issues);
    return r.data;
  }

  async function emailTo(p: RemindPerson, input: { sender: string; task: RemindTaskFacts; note: string | null; tz: string }): Promise<EmailOutcome> {
    if (!p.email) return 'noEmail';
    try {
      const lang = await langOf(p.id);
      const day = dueDayKey(input.task.dueDate, input.tz);
      const r = await deps.email.send(
        p.email,
        { senderName: input.sender, taskTitle: input.task.title, taskKey: input.task.key, projectName: input.task.projectName, dueDate: day ? dueDayWords(day, now(), input.tz, lang) : null, note: input.note, link: linkOf(input.task.id) },
        input.task.id,
        lang,
      );
      return r === 'suppressed' ? 'blocked' : r;
    } catch (err) {
      deps.logger?.warn?.('send reminder: the email failed', { taskId: input.task.id, userId: p.id, err: String(err) });
      return 'failed';
    }
  }

  async function smsTo(p: RemindPerson, input: { sender: string; task: RemindTaskFacts; note: string | null; tz: string }): Promise<SmsOutcome> {
    if (!isValidE164(p.phone)) return 'noPhone';
    try {
      const text = taskRemindSmsText({ sender: input.sender, key: input.task.key, title: input.task.title, dueDay: dueDayKey(input.task.dueDate, input.tz), note: input.note, now: now(), timeZone: input.tz, link: linkOf(input.task.id), lang: await langOf(p.id) });
      return SMS_STATUS[(await deps.sms.send({ taskId: input.task.id, userId: p.id, phone: p.phone, text })).status];
    } catch (err) {
      deps.logger?.warn?.('send reminder: the SMS failed', { taskId: input.task.id, userId: p.id, err: String(err) });
      return 'failed';
    }
  }

  async function send(viewer: RemindViewer, taskId: string, raw: unknown): Promise<{ results: RemindResult[] }> {
    const body = parse(raw);
    // Claimed before anything is awaited: of two clicks at once only one goes on. A request that is refused anyway
    // (not allowed, not an assignee…) says why rather than "just sent".
    const claimed = guard.claim(viewer.id, taskId, body.channels);
    let sending = false;
    try {
      const task = await taskFor(viewer, taskId);
      writable(task);
      const why = await refusal(viewer, task);
      if (why) throw new ForbiddenError(why);
      if (body.userIds.includes(viewer.id)) throw new ValidationError(REMIND_WORDS.self);
      if (body.userIds.some((id) => !task.assigneeIds.includes(id))) throw new ValidationError(REMIND_WORDS.notAssignee);
      const chans = await channels();
      for (const c of body.channels) if (!chans[c].available) throw new ValidationError(chans[c].reason ?? REMIND_WORDS.notAssignee);
      if (!claimed) throw new ConflictError(REMIND_WORDS.justSent, REMIND_CODES.justSent);
      // One sent through another server (or before a restart) within the 10 seconds.
      const recent = await deps.recentlySent(taskId, viewer.id, new Date(now().getTime() - DOUBLE_CLICK_MS));
      if (recent.some((r) => sameChannels((r.meta as { channels?: unknown } | null)?.channels, body.channels))) {
        sending = true; // a real reminder went: this one keeps its claim
        throw new ConflictError(REMIND_WORDS.justSent, REMIND_CODES.justSent);
      }
      sending = true;

      const people = await deps.people([viewer.id, ...body.userIds]);
      const sender = people.get(viewer.id)?.name ?? 'Someone';
      const tz = await deps.timeZone(task.projectId).catch(() => 'UTC');
      const input = { sender, task, note: body.note, tz };
      const results: RemindResult[] = [];
      for (const id of task.assigneeIds.filter((a) => body.userIds.includes(a))) {
        const p = people.get(id);
        const name = p?.name ?? 'Someone';
        const r: RemindResult = { userId: id, name };
        if (!p || !p.active) {
          if (body.channels.includes('email')) r.email = emailOutcome('inactive');
          if (body.channels.includes('sms')) r.sms = smsOutcome('inactive');
          results.push(r);
          continue;
        }
        if (body.channels.includes('email')) r.email = emailOutcome(await emailTo(p, input));
        if (body.channels.includes('sms')) r.sms = smsOutcome(await smsTo(p, input));
        results.push(r);
        // The bell, as any notice (its own type: shown under Due on the Notifications page).
        const day = dueDayKey(task.dueDate, tz);
        const notice = remindNotice({ senderName: sender, task, dueWords: day ? dueDayWords(day, now(), tz, await langOf(id)) : null, note: body.note });
        await deps.notify({ userId: id, type: TASK_REMINDER_MANUAL, title: notice.title, body: notice.body, entityType: 'task', entityId: task.id }).catch((err) => deps.logger?.warn?.('send reminder: the bell failed', { taskId, userId: id, err: String(err) }));
      }
      await deps.recordActivity({ taskId, userId: viewer.id, action: REMINDER_SENT, meta: reminderActivityMeta({ channels: body.channels, results, note: body.note }) });
      return { results };
    } catch (err) {
      if (claimed && !sending) guard.release(viewer.id, taskId, body.channels);
      throw err;
    }
  }

  return { options, send };
}

export type TaskRemindService = ReturnType<typeof createTaskRemindService>;
