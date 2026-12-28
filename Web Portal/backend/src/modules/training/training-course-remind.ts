import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { formatDay } from '../../lib/export-format';
import type { Lang } from '../../lib/export-i18n';
import { HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { cleanNote, REMIND_NOTE_MAX } from '../tasks/task-remind';
import { isManager, reportScope } from './training-access';
import { courseFacts, forbidden, managerOf, type TrainingContext } from './training-context';
import { canLearn } from './training-access';
import { finishedUnsettled } from './training-finish';
import { loadStates, pairKey } from './training-read';
import { personInReportScope } from './training-report-service';
import type { TrainingTracking } from './training-tracking';
import type { RemindPreview, RemindProgress, RemindSkip, TrackRow } from './training-types';

/**
 * Learning Hub tracking (owner, approved 28 Dec 2026): a reminder sent by hand to people with unfinished assigned
 * courses. Owner's decisions: administrators and Training managers (their own companies) send; only courses someone
 * assigned; bell, phone and email straight away; the same person and course once a day.
 *
 * Each person × course is written down first (QUEUED) and sent in the background, a few people at a time: one notice
 * and one email per person, naming all their courses. A person's rows are claimed in one step (QUEUED → SENDING), so
 * two servers never send twice; what a restart left behind is taken up by `resume` (every few minutes).
 */
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TICKED = 2000;
const AT_ONCE = 3;
/** A claim older than this belongs to a server that stopped: its rows failed (they may have gone, so never again by themselves). */
const STUCK_MS = 10 * 60_000;
/** Rows waiting longer than this were left by a restart. */
const LEFT_MS = 2 * 60_000;

const bodySchema = z
  .object({
    rows: z.array(z.object({ userId: z.string().regex(ID), courseId: z.string().regex(ID) })).min(1, 'Choose who to remind.').max(MAX_TICKED).optional(),
    /** "Select all": the list's filters (every page). */
    filter: z.record(z.string(), z.unknown()).optional(),
    note: z.string().max(2000).nullable().optional(),
  })
  .refine((b) => (b.rows === undefined) !== (b.filter === undefined), 'Choose who to remind.');

export interface CourseReminderItem {
  courseTitle: string;
  dueDay: string | null;
  overdue: boolean;
}

/** The bell notice. One catalog sentence per shape (locales/ar/j-tracking.json), so an Arabic reader gets it whole. */
export function courseReminderNotice(p: { senderName: string; courses: readonly CourseReminderItem[]; note: string | null }): { title: string; body: string | null } {
  const note = p.note ? p.note.replace(/\s+/g, ' ') : null;
  if (p.courses.length === 1) {
    const c = p.courses[0]!;
    const due = c.dueDay ? `${c.overdue ? 'It was due' : 'It is due'} ${formatDay(c.dueDay)}.` : null;
    return { title: `Reminder from ${p.senderName}: finish “${c.courseTitle}”`, body: due && note ? `${due} Note: ${note}` : (due ?? (note ? `Note: ${note}` : null)) };
  }
  const shown = p.courses.slice(0, 5).map((c) => c.courseTitle).join(', ') + (p.courses.length > 5 ? '…' : '');
  return { title: `Reminder from ${p.senderName}: ${p.courses.length} courses to finish`, body: note ? `Courses: ${shown}. Note: ${note}` : `Courses: ${shown}.` };
}

export function createCourseReminders(ctx: TrainingContext, tracking: TrainingTracking) {
  const { prisma } = ctx;
  const emailOn = () => ctx.courseReminderEmail?.ready() ?? false;
  /** Sends this server is doing now (tests wait for them). */
  const running = new Set<Promise<void>>();

  async function chosen(actorId: string, raw: unknown, lang: Lang): Promise<{ rows: TrackRow[]; note: string | null }> {
    const body = bodySchema.parse(raw ?? {});
    const note = cleanNote(body.note);
    if (note && [...note].length > REMIND_NOTE_MAX) throw new ValidationError('A note is at most 300 characters.');
    await managerOf(ctx, actorId);
    if (body.filter) return { rows: (await tracking.rowsOf(actorId, body.filter, lang)).rows, note };
    const wanted = new Set(body.rows!.map((r) => pairKey(r.userId, r.courseId)));
    const oneCourse = new Set(body.rows!.map((r) => r.courseId));
    const onePerson = new Set(body.rows!.map((r) => r.userId));
    const loaded = await tracking.load(actorId, { by: 'person', dates: 'got', ...(oneCourse.size === 1 ? { courseId: [...oneCourse][0]! } : {}), ...(onePerson.size === 1 ? { userId: [...onePerson][0]! } : {}) }, lang);
    return { rows: loaded.rows.filter((r) => wanted.has(pairKey(r.userId, r.courseId))), note };
  }

  const summary = (rows: readonly TrackRow[]): RemindPreview => {
    const skipped = new Map<RemindSkip, number>();
    const go = rows.filter((r) => !r.skip);
    for (const r of rows) if (r.skip) skipped.set(r.skip, (skipped.get(r.skip) ?? 0) + 1);
    return { people: new Set(go.map((r) => r.userId)).size, courses: go.length, emailOn: emailOn(), skipped: [...skipped].map(([reason, count]) => ({ reason, count })) };
  };

  async function preview(actorId: string, raw: unknown, lang: Lang = 'en'): Promise<RemindPreview> {
    return summary((await chosen(actorId, raw, lang)).rows);
  }

  async function send(actorId: string, raw: unknown, ip: string | null, lang: Lang = 'en'): Promise<RemindProgress> {
    const { rows, note } = await chosen(actorId, raw, lang);
    const go = rows.filter((r) => !r.skip);
    if (go.length === 0) throw new HttpError('Nobody on this list can be reminded now.', 'NOBODY_TO_REMIND', 409);
    const batchId = `trb_${randomBytes(12).toString('hex')}`;
    const day = ctx.today();
    const ids = [...new Set(go.map((r) => r.userId))];
    try {
      for (let n = 0; n < ids.length; n += 500) {
      const part = new Set(ids.slice(n, n + 500));
      const mine = go.filter((r) => part.has(r.userId));
      // One that failed (or wasn't needed) earlier today may be tried again.
      await prisma.trainingCourseReminder.deleteMany({ where: { day, kind: 'MANUAL', state: { in: ['FAILED', 'SKIPPED'] }, userId: { in: [...part] }, courseId: { in: [...new Set(mine.map((r) => r.courseId))] }, OR: chunkPairs(mine) } });
      await prisma.trainingCourseReminder.createMany({ data: mine.map((r) => ({ userId: r.userId, courseId: r.courseId, day, kind: 'MANUAL', state: 'QUEUED', batchId, sentById: actorId, note })), skipDuplicates: true });
    }
    } catch (err) {
      // The sender is told it failed: nothing already written may go out later.
      await prisma.trainingCourseReminder.updateMany({ where: { batchId, state: 'QUEUED' }, data: { state: 'FAILED' } }).catch(() => {});
      throw err;
    }
    const queued = await prisma.trainingCourseReminder.findMany({ where: { batchId }, select: { userId: true, courseId: true } });
    // Someone else pressed Send for the same people a moment before.
    if (queued.length === 0) throw new HttpError('Nobody on this list can be reminded now.', 'NOBODY_TO_REMIND', 409);
    const people = [...new Set(queued.map((r) => r.userId))];
    const nameOf = new Map(go.map((r) => [r.userId, r.name]));
    const titleOf = new Map(go.map((r) => [r.courseId, r.courseTitle]));
    // A failed log line is no reason to say the reminders failed.
    await Promise.resolve(ctx.audit?.({ userId: actorId, ip, action: 'training.reminder.send', entityId: batchId, newValue: { people: people.length, courses: [...new Set(queued.map((r) => r.courseId))].map((id) => titleOf.get(id) ?? '').slice(0, 20), names: people.slice(0, 20).map((id) => nameOf.get(id) ?? ''), ...(note ? { note } : {}) } })).catch((err) => ctx.logger?.warn('training: a course reminder’s activity line failed', { batchId, error: err instanceof Error ? err.message : String(err) }));
    run(batchId);
    return progress(actorId, batchId);
  }

  function run(batchId: string): void {
    const job = deliver(batchId).catch((err) => ctx.logger?.warn('training: sending course reminders stopped', { batchId, error: err instanceof Error ? err.message : String(err) }));
    running.add(job);
    void job.finally(() => running.delete(job));
  }

  async function deliver(batchId: string): Promise<void> {
    const waiting = await prisma.trainingCourseReminder.findMany({ where: { batchId, state: 'QUEUED' }, select: { userId: true }, distinct: ['userId'], orderBy: { userId: 'asc' } });
    const next = waiting.map((w) => w.userId);
    const worker = async () => {
      for (let userId = next.shift(); userId; userId = next.shift()) {
        await one(batchId, userId).catch(async (err) => {
          ctx.logger?.warn('training: a course reminder failed', { batchId, userId, error: err instanceof Error ? err.message : String(err) });
          await prisma.trainingCourseReminder.updateMany({ where: { batchId, userId, state: 'SENDING' }, data: { state: 'FAILED' } }).catch(() => {});
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, next.length) }, worker));
  }

  /** One person: claimed, looked at again (finished or gone meanwhile: skipped), then one notice and one email. */
  async function one(batchId: string, userId: string): Promise<void> {
    const mine = { batchId, userId };
    const claimed = await prisma.trainingCourseReminder.updateMany({ where: { ...mine, state: 'QUEUED' }, data: { state: 'SENDING' } });
    if (claimed.count === 0) return;
    const rows = await prisma.trainingCourseReminder.findMany({ where: { ...mine, state: 'SENDING' }, select: { id: true, courseId: true, sentById: true, note: true } });
    const [person, sender, courses] = await Promise.all([
      ctx.person(userId),
      rows[0]?.sentById ? ctx.person(rows[0].sentById) : null,
      prisma.trainingCourse.findMany({ where: { id: { in: rows.map((r) => r.courseId) } }, select: { id: true, title: true, audience: true, moduleKey: true, roleKeys: true, companyIds: true, status: true } }),
    ]);
    // The sender may have lost the right (or this person) since: a restart can leave a sending waiting.
    const scope = sender?.active && isManager(sender) ? reportScope(sender) : null;
    if (!sender || !scope || (person && !personInReportScope(scope, sender, person))) {
      await prisma.trainingCourseReminder.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { state: 'FAILED' } });
      return;
    }
    const courseOf = new Map(courses.map((c) => [c.id, c]));
    const states = person ? await loadStates(ctx, rows.map((r) => ({ userId, courseId: r.courseId })), new Map([[userId, person]])) : new Map();
    const items: (CourseReminderItem & { id: string; courseId: string })[] = [];
    for (const r of rows) {
      const course = courseOf.get(r.courseId);
      const s = states.get(pairKey(userId, r.courseId));
      const still = person && person.active && !person.client && course && canLearn(courseFacts(course), person) && s?.enrolment && !s.enrolment.withdrawnAt && s.state.assigned && s.state.status !== 'COMPLETED' && !finishedUnsettled(s);
      if (still) items.push({ id: r.id, courseId: r.courseId, courseTitle: course.title, dueDay: s.state.dueDay, overdue: s.state.overdue });
    }
    const keep = new Set(items.map((i) => i.id));
    const drop = rows.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (drop.length) await prisma.trainingCourseReminder.updateMany({ where: { id: { in: drop } }, data: { state: 'SKIPPED' } });
    if (!person || items.length === 0) return;
    items.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.dueDay ?? '9999').localeCompare(b.dueDay ?? '9999') || a.courseTitle.localeCompare(b.courseTitle));

    const senderName = sender?.name ?? 'Learning Hub';
    const note = rows[0]?.note ?? null;
    const notice = courseReminderNotice({ senderName, courses: items, note });
    const single = items.length === 1 ? items[0]!.courseId : null;
    const bell = await ctx
      .notify({ userId, type: 'TRAINING_REMINDER', title: notice.title, body: notice.body, entityType: single ? 'training-course' : 'training-my', entityId: single, projectId: null }, { noEmail: true })
      // Null: they turned these notices off, so nothing reached them in the app.
      .then((stored) => stored !== null)
      .catch((err) => {
        ctx.logger?.warn('training: a course reminder’s notice failed', { userId, error: err instanceof Error ? err.message : String(err) });
        return false;
      });
    const email = emailOn()
      ? await ctx.courseReminderEmail!.send({ userId, email: person.email }, { senderName, courses: items.map(({ courseTitle, dueDay, overdue }) => ({ courseTitle, dueDay, overdue })), note, link: single ? `/training/courses/${encodeURIComponent(single)}` : '/training' }).catch(() => 'failed' as const)
      : ('none' as const);
    const went = bell || email === 'sent' || email === 'queued';
    await prisma.trainingCourseReminder.updateMany({ where: { id: { in: [...keep] } }, data: { state: went ? 'SENT' : 'FAILED', email } });
  }

  /** How a sending is going: its sender and administrators only. */
  async function progress(actorId: string, rawBatch: unknown): Promise<RemindProgress> {
    const actor = await ctx.person(actorId);
    if (!actor || !actor.active || !isManager(actor)) throw forbidden();
    if (typeof rawBatch !== 'string' || !ID.test(rawBatch)) throw new NotFoundError('Reminder not found.');
    const rows = await prisma.trainingCourseReminder.findMany({ where: { batchId: rawBatch }, select: { userId: true, state: true, email: true, sentById: true } });
    if (rows.length === 0 || (!actor.admin && rows[0]!.sentById !== actorId)) throw new NotFoundError('Reminder not found.');
    const by = new Map<string, { states: Set<string>; email: string | null }>();
    for (const r of rows) {
      const p = by.get(r.userId) ?? { states: new Set<string>(), email: null };
      p.states.add(r.state);
      if (r.state === 'SENT') p.email = r.email;
      by.set(r.userId, p);
    }
    const people = [...by];
    const failed = people.filter(([, p]) => p.states.has('FAILED')).map(([id]) => id);
    const names = failed.length ? await ctx.people(failed.slice(0, 20)) : new Map<string, { name: string }>();
    return {
      batchId: rawBatch,
      people: people.length,
      done: !rows.some((r) => r.state === 'QUEUED' || r.state === 'SENDING'),
      sent: people.filter(([, p]) => p.states.has('SENT')).length,
      skipped: people.filter(([, p]) => [...p.states].every((s) => s === 'SKIPPED')).length,
      failed: failed.length,
      emailFailed: people.filter(([, p]) => p.states.has('SENT') && (p.email === 'failed' || p.email === 'suppressed')).length,
      failedNames: failed.slice(0, 20).map((id) => names.get(id)?.name ?? '').filter(Boolean),
    };
  }

  /** Every few minutes, on one server: what a restart left waiting goes out; what was cut off or is from an earlier day is marked failed. */
  async function resume(): Promise<void> {
    const now = ctx.clock().getTime();
    await prisma.trainingCourseReminder.updateMany({ where: { state: 'SENDING', updatedAt: { lt: new Date(now - STUCK_MS) } }, data: { state: 'FAILED' } });
    await prisma.trainingCourseReminder.updateMany({ where: { state: 'QUEUED', day: { not: ctx.today() }, updatedAt: { lt: new Date(now - LEFT_MS) } }, data: { state: 'FAILED' } });
    const left = await prisma.trainingCourseReminder.findMany({ where: { state: 'QUEUED', batchId: { not: null }, updatedAt: { lt: new Date(now - LEFT_MS) } }, select: { batchId: true }, distinct: ['batchId'] });
    for (const b of left) await deliver(b.batchId!);
  }

  const idle = async () => {
    while (running.size) await Promise.all([...running]);
  };
  return { preview, send, progress, resume, idle };
}

/** `(userId, courseId)` pairs as Prisma conditions, one per person. */
function chunkPairs(rows: readonly { userId: string; courseId: string }[]) {
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(r.userId, [...(by.get(r.userId) ?? []), r.courseId]);
  return [...by].map(([userId, courseIds]) => ({ userId, courseId: { in: courseIds } }));
}

export type CourseReminders = ReturnType<typeof createCourseReminders>;
