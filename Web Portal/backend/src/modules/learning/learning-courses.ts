import { COURSE, finishedUnsettled } from '../training/training-finish';
import { canLearn } from '../training/training-access';
import { courseFacts, type TrainingContext } from '../training/training-context';
import type { PersonRecord } from '../training/prisma-training-store';
import { resumeLesson } from '../training/training-learner';
import { lessonOutline } from '../training/training-state';
import { loadStates, pairKey, type PairState } from '../training/training-read';
import { STARTED_SECONDS, type LearningCourse } from './learning-rules';

export interface PersonCourses {
  person: PersonRecord;
  /** `sinceDay`: the day it last became theirs to do (given, started, to review or to take again). */
  courses: (LearningCourse & { sinceDay: string })[];
}

const STATE_CHUNK = 300;

/**
 * Staff and their unfinished courses the goal and the reminders are about: given to them, or started by themselves with
 * a finished lesson or 5 minutes of learning (owner's decision, 26 Dec 2026). A course with nothing left to do is left out.
 */
export async function unfinishedCourses(ctx: TrainingContext, seconds: (userIds: readonly string[]) => Promise<Map<string, number>>, only?: string): Promise<Map<string, PersonCourses>> {
  const { prisma } = ctx;
  const courses = await prisma.trainingCourse.findMany({ where: { status: 'PUBLISHED' }, select: { ...COURSE, inOrder: true } });
  const courseOf = new Map(courses.map((c) => [c.id, c]));
  const out = new Map<string, PersonCourses>();
  if (courses.length === 0) return out;
  const people = await ctx.people(only ? [only] : undefined);
  const enrolments = (await prisma.trainingEnrolment.findMany({ where: { withdrawnAt: null, courseId: { in: [...courseOf.keys()] }, ...(only ? { userId: only } : {}) }, select: { userId: true, courseId: true, createdAt: true } })).filter((e) => {
    const p = people.get(e.userId);
    return !!p && p.active && !p.client && canLearn(courseFacts(courseOf.get(e.courseId)!), p);
  });
  if (enrolments.length === 0) return out;
  const states = new Map<string, PairState>();
  for (let i = 0; i < enrolments.length; i += STATE_CHUNK) for (const [k, s] of await loadStates(ctx, enrolments.slice(i, i + STATE_CHUNK), people)) states.set(k, s);
  const givenAt = new Map<string, Date>();
  for (const a of await prisma.trainingAssignee.groupBy({ by: ['userId', 'courseId'], where: { withdrawnAt: null, courseId: { in: [...courseOf.keys()] }, ...(only ? { userId: only } : {}) }, _min: { assignedAt: true } })) if (a._min.assignedAt) givenAt.set(`${a.userId}|${a.courseId}`, a._min.assignedAt);
  const learned = await seconds([...new Set(enrolments.map((e) => e.userId))]);
  for (const e of enrolments) {
    const s = states.get(pairKey(e.userId, e.courseId));
    if (!s || s.state.status === 'COMPLETED' || s.lessons.length === 0 || finishedUnsettled(s)) continue;
    if (!s.state.assigned && s.done.size === 0 && (learned.get(`${e.userId}|${e.courseId}`) ?? 0) < STARTED_SECONDS) continue;
    const c = courseOf.get(e.courseId)!;
    const outline = lessonOutline({ lessons: s.lessons, inOrder: c.inOrder, enrolment: s.enrolment, done: s.done });
    const next = s.lessons.find((l) => l.id === resumeLesson(s, outline));
    const mine = out.get(e.userId) ?? { person: people.get(e.userId)!, courses: [] };
    const since = [e.createdAt, givenAt.get(`${e.userId}|${e.courseId}`), s.enrolment?.reviewFrom, s.enrolment?.retakeFrom].reduce<Date>((a, b) => (b && b > a ? b : a), e.createdAt);
    mine.courses.push({
      courseId: c.id,
      title: c.title,
      status: s.state.status,
      progressPct: s.state.progressPct,
      dueDay: s.state.dueDay,
      overdue: s.state.overdue,
      lastActivityAt: s.enrolment?.lastActivityAt ?? null,
      next: next ? { lessonId: next.id, title: next.title, minutes: next.minutes } : null,
      reviewLeft: outline.items.filter((i) => i.review).length,
      sinceDay: ctx.dayOf(since),
    });
    out.set(e.userId, mine);
  }
  return out;
}
