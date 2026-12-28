import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { Prisma, type PrismaClient } from '@prisma/client';
import { isRichEmpty, parseRichHtml, sanitizeRichHtml } from '../../lib/rich-text';
import { LEGACY_STARTER_KEYS, RETIRED_VIDEO_COURSES, STARTER_COURSES, STARTER_REVISION, USER_TRAINING_KEY } from './starter/starter-courses';
import type { StarterCourse, StarterLesson, StarterModule, StarterQuestion, StarterStep } from './starter/starter-types';
import { checkTrainingUpload, type TrainingFileStore } from './training-files';
import { LIMITS } from './training-types';
import { normaliseVideoLink } from './training-video';
import { isRetryableTxError } from '../../lib/sentinel-lock';
import { withoutSaveRetry } from '../../lib/save-retry';

/**
 * Starter content (R17): the shipped courses (starter/starter-courses.ts) loaded once by the server at
 * boot — a course per main module (published) and the video courses (drafts until the owner adds the
 * links). Each is marked with its starterKey, so an administrator can tell it apart, edit it, unpublish
 * it or delete it: once every starter course has been loaded the site-level flag
 * `training.starterLoadedAt` is set and nothing is ever loaded again (a deleted one never comes back).
 * The pictures and downloads are copied from assets/training/starter into the private training folder.
 * The first run also stamps `training.launchedAt` (R15: the first-time tour is only for accounts made
 * after the Training Center launched).
 *
 * 12 Nov (R1, R4, R5): a later release brings new starter content (STARTER_REVISION). A site that loaded an
 * earlier revision gets it at boot, once, for the starter courses nobody has edited — written row by row (never
 * through Publish), as a small fix: the course and lesson rows keep their ids (so everyone's progress, attempts,
 * certificates and assignments stay as they are), new pictures are copied in and the old ones no step uses are
 * removed, and everything is stamped as published with no change since. Edited courses are left alone; a deleted
 * one never comes back; a new starter course is loaded. `training.starterRevision` notes the revision and every
 * key loaded so far. Afterwards anyone who has now done every lesson left is finished (R3).
 *
 * 1.23.30 (revision 3): a course can have modules (training_modules, found again by their starterKey); loading and
 * updating write them with the lessons (applyStarterLessons, which the one-course conversion uses too). The eleven
 * short courses become one course, "MICO360 Tasks User Training": a site that loaded them gets it from the
 * conversion (`convert`, run first in the update, once), never loaded fresh beside them.
 */

export const STARTER_LOADED_KEY = 'training.starterLoadedAt';
export const LAUNCHED_KEY = 'training.launchedAt';
export const STARTER_REVISION_KEY = 'training.starterRevision';
/** The revision that brought the one course (1.23.30): a site on an earlier one is converted (`convert`) first. */
export const ONE_COURSE_REVISION = 3;

/**
 * Revision 17 (the owner, 26 Dec 2026: "Yes, update + add videos"): this one time an edited built-in course is brought
 * up to date too. Words and lessons people changed in it are replaced; pasted video links, everyone's progress and
 * certificates, and whether a module is switched on, stay. Later revisions leave an edited course alone again.
 */
export const ADOPT_REVISION = 17;

/**
 * Revision 18 (26 Dec 2026): this one time every built-in video lesson gets the video of the new playlist, also where an
 * older link had been pasted (each old link is written in the log). Only the link changes: the words of an edited course,
 * people's progress and the lesson's own stamps stay. A link pasted after this is kept again.
 */
export const NEW_VIDEOS_REVISION = 18;

/** assets/training/starter next to the server (its working folder) or the source / compiled file; null: none. */
export function starterAssetsDir(): string | null {
  const candidates = [
    resolve(process.cwd(), 'assets', 'training', 'starter'),
    // src/modules/training (tsx, tests) → backend/assets
    resolve(__dirname, '../../../assets/training/starter'),
    // dist/src/modules/training (compiled) → backend/assets
    resolve(__dirname, '../../../../assets/training/starter'),
  ];
  return candidates.find((c) => existsSync(c) && statSync(c).isDirectory()) ?? null;
}

const PICTURE_TYPES: Record<string, string> = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };

/** A starter picture's type from its file name's extension; null when it isn't a picture. */
export function pictureMimeOf(file: string): string | null {
  return PICTURE_TYPES[extname(file).toLowerCase()] ?? null;
}

type Warn = (message: string) => void;

/**
 * One starter asset's bytes (`assetsDir`/`file`), checked like an upload; null (with a warning) when there is no
 * folder, or the file is missing or not what it says. Used by the loader and by the one-course conversion.
 */
export async function readStarterAsset(
  assetsDir: string | null,
  courseKey: string,
  file: string,
  mimeType: string | null,
  kind: 'IMAGE' | 'RESOURCE',
  name: string,
  warn: (message: string, meta?: Record<string, unknown>) => void,
): Promise<{ content: Buffer; mimeType: string; name: string } | null> {
  if (!assetsDir) {
    warn(`Training starter: no starter assets folder; ${file} is left out.`, { course: courseKey });
    return null;
  }
  if (!mimeType || basename(file) !== file) {
    warn(`Training starter: ${file} is not a file the starter content can use; it is left out.`, { course: courseKey });
    return null;
  }
  let content: Buffer;
  try {
    content = await readFile(join(assetsDir, file));
  } catch {
    warn(`Training starter: ${file} is missing from the starter assets; it is left out.`, { course: courseKey });
    return null;
  }
  try {
    const checked = checkTrainingUpload({ filename: name, mimeType, content }, kind);
    return { content, mimeType: checked.mimeType, name: checked.name };
  } catch (err) {
    warn(`Training starter: ${file} was refused (${(err as Error).message}); it is left out.`, { course: courseKey });
    return null;
  }
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

/**
 * A starter course as it will be stored: rich text cleaned, words cut to the API's limits and numbers
 * kept in range (the live database is MariaDB in non-strict mode and would cut silently) — each cut
 * said in a warning. ORDER questions: every option is part of the answer (positions are the order).
 */
export function normalizeStarterCourse(course: StarterCourse, warn: Warn): StarterCourse {
  const at = (where: string) => `${course.key}: ${where}`;
  const cut = (s: string, max: number, where: string): string => {
    const chars = [...s];
    if (chars.length <= max) return s;
    warn(`${at(where)} is longer than ${max} characters and was cut.`);
    return chars.slice(0, max).join('');
  };
  const cutOpt = (s: string | undefined, max: number, where: string): string | undefined => (s === undefined ? undefined : cut(s, max, where));
  const rich = (html: string | undefined, max: number, where: string): string => {
    if (html === undefined) return '';
    let clean = sanitizeRichHtml(html);
    if (isRichEmpty(parseRichHtml(clean))) return '';
    if (clean.length > max) {
      warn(`${at(where)} is longer than ${max} characters and was cut.`);
      for (let i = 0; i < 5 && clean.length > max; i++) clean = sanitizeRichHtml(clean.slice(0, Math.floor(max * 0.9)));
      if (clean.length > max) clean = '';
    }
    return clean;
  };
  const range = (n: number, min: number, max: number, where: string): number => {
    const v = clamp(Number.isFinite(n) ? n : min, min, max);
    if (v !== n) warn(`${at(where)} (${n}) was set to ${v}.`);
    return v;
  };
  const few = <T,>(items: readonly T[], max: number, where: string): T[] => {
    if (items.length <= max) return [...items];
    warn(`${at(where)}: only the first ${max} of ${items.length} are loaded.`);
    return items.slice(0, max);
  };

  const step = (s: StarterStep, where: string): StarterStep => ({
    title: cut(s.title, LIMITS.stepTitle, `${where} title`),
    body: rich(s.body, LIMITS.stepBody, `${where} text`),
    ...(s.image ? { image: s.image } : {}),
    ...(s.alt !== undefined ? { alt: cut(s.alt, LIMITS.imageAlt, `${where} picture description`) } : {}),
  });
  const question = (q: StarterQuestion, where: string): StarterQuestion => {
    const explanation = cutOpt(q.explanation, LIMITS.questionExplanation, `${where} explanation`);
    return {
      kind: q.kind,
      prompt: cut(q.prompt, LIMITS.questionPrompt, `${where} question`),
      ...(explanation !== undefined ? { explanation } : {}),
      options: few(q.options, LIMITS.optionsPerQuestion, `${where} options`).map((o, i) => {
        const feedback = cutOpt(o.feedback, LIMITS.optionFeedback, `${where} option ${i + 1} feedback`);
        return { text: cut(o.text, LIMITS.optionText, `${where} option ${i + 1}`), correct: q.kind === 'ORDER' ? true : o.correct, ...(feedback !== undefined ? { feedback } : {}) };
      }),
    };
  };
  const modules = course.modules ? few(course.modules, LIMITS.modulesPerCourse, 'modules').map((m, i): StarterModule => ({ ...m, title: cut(m.title, LIMITS.moduleTitle, `module ${i + 1} title`) })) : undefined;
  const moduleKeys = new Set((modules ?? []).map((m) => m.key));
  const lesson = (l: StarterLesson, i: number): StarterLesson => {
    const where = `lesson ${i + 1}`;
    if (l.module !== undefined && !moduleKeys.has(l.module)) warn(`${at(where)} names ${l.module}, a module the course doesn't have; it is in no module.`);
    const common = {
      ...(l.was ? { was: [...l.was] } : {}),
      ...(l.module !== undefined && moduleKeys.has(l.module) ? { module: l.module } : {}),
      title: cut(l.title, LIMITS.lessonTitle, `${where} title`),
      minutes: range(l.minutes, 1, LIMITS.minutesMax, `${where} minutes`),
      ...(l.body !== undefined ? { body: rich(l.body, LIMITS.lessonBody, `${where} introduction`) } : {}),
    };
    if (l.kind === 'GUIDE') return { kind: 'GUIDE', ...common, steps: few(l.steps, LIMITS.stepsPerLesson, `${where} steps`).map((s, j) => step(s, `${where} step ${j + 1}`)) };
    if (l.kind === 'VIDEO') {
      let videoUrl = l.videoUrl;
      try {
        if (videoUrl) normaliseVideoLink(videoUrl);
      } catch {
        warn(`${at(where)} has a link that isn't a YouTube or Vimeo video; it is left out.`);
        videoUrl = null;
      }
      return { kind: 'VIDEO', ...common, videoUrl };
    }
    const questions = few(l.quiz.questions, LIMITS.questionsPerQuiz, `${where} questions`).map((q, j) => question(q, `${where} question ${j + 1}`));
    const draw = l.quiz.drawCount;
    return {
      kind: 'QUIZ',
      ...common,
      quiz: {
        passMark: range(l.quiz.passMark, 0, 100, `${where} pass mark`),
        maxAttempts: l.quiz.maxAttempts === null ? null : range(l.quiz.maxAttempts, 1, LIMITS.maxAttemptsMax, `${where} attempts`),
        shuffle: l.quiz.shuffle,
        timeLimitMinutes: l.quiz.timeLimitMinutes === null ? null : range(l.quiz.timeLimitMinutes, 1, LIMITS.timeLimitMax, `${where} time limit`),
        // A draw of the whole bank (or more) is every question.
        drawCount: draw === null || draw < 1 || draw >= questions.length ? null : Math.round(draw),
        questions,
      },
    };
  };

  return {
    ...course,
    title: cut(course.title, LIMITS.courseTitle, 'title'),
    summary: cut(course.summary, LIMITS.courseSummary, 'summary'),
    certificateMonths: course.certificateMonths === null ? null : range(course.certificateMonths, 1, LIMITS.certificateMonthsMax, 'certificate months'),
    ...(course.resources ? { resources: course.resources.map((r) => ({ ...r, name: cut(r.name, LIMITS.fileName, `download ${r.file} name`) })) } : {}),
    ...(modules ? { modules } : {}),
    lessons: few(course.lessons, LIMITS.lessonsPerCourse, 'lessons').map(lesson),
  };
}

export interface TrainingStarterDeps {
  prisma: PrismaClient;
  files: TrainingFileStore;
  courses?: readonly StarterCourse[];
  assetsDir?: string | null;
  now?: () => Date;
  logger?: { info(msg: string, meta?: Record<string, unknown>): void; warn(msg: string, meta?: Record<string, unknown>): void };
  /** The content's revision (STARTER_REVISION). */
  revision?: number;
  /** The keys a site that never noted a revision has loaded (revision 1: LEGACY_STARTER_KEYS). */
  legacyKeys?: readonly string[];
  /** R4: earlier courses folded into another course (RETIRED_VIDEO_COURSES). */
  retired?: readonly { key: string; into: string }[];
  /** R3: finish anyone who has now done every lesson of these courses (training-finish.ts). */
  recheck?: (courseIds: string[]) => Promise<unknown>;
  /** The combined course's starter key (USER_TRAINING_KEY; tests use their own). */
  userTrainingKey?: string;
  /**
   * 1.23.30: the one-course conversion (training-one-course.ts), run first in an update from a revision before
   * ONE_COURSE_REVISION: it builds the combined course from the short courses' own lessons and answers its id
   * (null: nothing to convert, so the combined course is loaded fresh). A throw is a failure: warned, the revision
   * not noted, tried again at the next start.
   */
  convert?: () => Promise<{ courseId: string } | null>;
}

/** What a run did: `updated` (starter courses brought to the new revision) only when there were some. */
export interface StarterRun {
  loaded: number;
  skipped: number;
  already: boolean;
  updated?: number;
}

/** R1: nobody has edited it since it was loaded — the only starter courses an update may change. */
/** `baseVersion`: the version it had when an update last brought it to the built-in content (1 unless ADOPT_REVISION did). */
export function untouchedStarter(c: { updatedById: string | null; version: number; status: string; publishedAt: Date | null }, lessons: readonly { updatedAt: Date }[], baseVersion = 1): boolean {
  if (c.updatedById !== null || c.version !== baseVersion || c.status !== 'PUBLISHED' || !c.publishedAt) return false;
  const at = c.publishedAt.getTime();
  return lessons.every((l) => l.updatedAt.getTime() <= at);
}

/** A lesson of the new content matching a lesson row: the same kind and its title (now or before). */
export function sameLesson(row: { kind: string; title: string }, l: Pick<StarterLesson, 'kind' | 'title' | 'was'>): boolean {
  return row.kind === l.kind && (row.title === l.title || (l.was ?? []).includes(row.title));
}

/** A lesson row with its quiz, questions and options: what applyStarterLessons matches the content against. */
export type LessonRowWithQuiz = Prisma.TrainingLessonGetPayload<{ include: { quiz: { include: { questions: { include: { options: true } } } } } }>;
const WITH_QUIZ = { quiz: { include: { questions: { include: { options: true } } } } } as const;

/** A video lesson's link as its row keeps it; nothing for any other lesson, or a video with no link. */
function linkOf(l: StarterLesson): { videoProvider?: string; videoId?: string; videoHash?: string | null; videoUrl?: string } {
  if (l.kind !== 'VIDEO' || !l.videoUrl) return {};
  const v = normaliseVideoLink(l.videoUrl);
  return { videoProvider: v.provider, videoId: v.videoId, videoHash: v.hash, videoUrl: l.videoUrl };
}

const versionsOf = (raw: unknown): Record<string, number> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === 'number')) : {};

/** For the server's log: the lessons an edited course lost, and the videos that stay different from the built-in ones. */
function adoptionNotes(course: StarterCourse, rows: readonly LessonRowWithQuiz[], removedIds: readonly string[]): string {
  const removed = rows.filter((r) => removedIds.includes(r.id)).map((r) => r.title);
  const other = course.lessons.filter((l) => l.kind === 'VIDEO' && l.videoUrl && rows.some((r) => sameLesson(r, l) && r.videoId && r.videoId !== linkOf(l).videoId)).map((l) => l.title);
  return `; lessons removed: ${removed.join(' | ') || 'none'}; videos kept as they were pasted: ${other.join(' | ') || 'none'}`;
}

/**
 * Writes a course's lessons (and its modules) to match `course`, in the caller's transaction: used to load a starter
 * course, to bring an untouched one up to date (R1, R5) and by the one-course conversion (1.23.30).
 * - Modules are found by their starter key (made when missing); their title, feature, groups and place come from the
 *   content. Whether a module is switched on (and why not) is the site's own and never changed here. A built-in
 *   module the content no longer has is removed once no lesson is left in it.
 * - Lessons are matched among `rows` only (the caller's: the course's own, or lessons it has just moved in from other
 *   courses) by kind and title (now or before): a match keeps its id, so everyone's progress stays. Each lesson goes
 *   into its module. A guide's steps and a quiz's questions are rewritten (a question, or an option, that stays keeps
 *   its id: attempts keep their own copy, R3); a saved place is never past a guide's last step (R3).
 * - Rows the content no longer has are removed (their progress rows stay, ignored: R10), except a video lesson with a
 *   pasted link (review M3), kept at the end. Every row written carries `at` (published with nothing changed since).
 * `fileIds`: picture file name to its training_files row (a picture not there leaves its step text-only).
 */
export async function applyStarterLessons(
  tx: Prisma.TransactionClient,
  courseId: string,
  course: StarterCourse,
  rows: readonly LessonRowWithQuiz[],
  fileIds: ReadonlyMap<string, string>,
  at: Date,
): Promise<{ removedLessonIds: string[] }> {
  const existingModules = await tx.trainingModule.findMany({ where: { courseId }, select: { id: true, starterKey: true } });
  const moduleIds = new Map<string, string>();
  for (const [i, m] of (course.modules ?? []).entries()) {
    const words = { position: i, title: m.title, moduleKey: m.moduleKey, roleKeys: m.roleKeys && m.roleKeys.length ? [...m.roleKeys] : Prisma.DbNull, updatedAt: at };
    const row = existingModules.find((x) => x.starterKey === m.key);
    const id = row
      ? (await tx.trainingModule.update({ where: { id: row.id }, data: words, select: { id: true } })).id
      : (await tx.trainingModule.create({ data: { courseId, starterKey: m.key, ...words }, select: { id: true } })).id;
    moduleIds.set(m.key, id);
  }

  const taken = new Set<string>();
  /** R3: guides kept (their rows) → their last step: saved places past it are brought back once every lesson is written. */
  const lastStep = new Map<string, number>();
  for (const [i, l] of course.lessons.entries()) {
    const row = rows.find((r) => !taken.has(r.id) && sameLesson(r, l));
    const fields = { position: i, title: l.title, minutes: l.minutes, body: l.body ? l.body : null, moduleId: l.module ? (moduleIds.get(l.module) ?? null) : null };
    let lessonId: string;
    if (row) {
      taken.add(row.id);
      lessonId = row.id;
      // A video lesson keeps the link it has (an administrator may have pasted another one); one without gets the content's.
      await tx.trainingLesson.update({ where: { id: row.id }, data: { ...fields, ...(row.videoId ? {} : linkOf(l)), updatedAt: at } });
    } else {
      lessonId = (await tx.trainingLesson.create({ data: { courseId, kind: l.kind, changedVersion: 1, ...fields, ...linkOf(l), updatedAt: at }, select: { id: true } })).id;
    }
    if (l.kind === 'GUIDE') {
      if (row) await tx.trainingStep.deleteMany({ where: { lessonId } });
      await tx.trainingStep.createMany({
        data: l.steps.map((st, j) => {
          const imageFileId = st.image ? (fileIds.get(st.image) ?? null) : null;
          return { lessonId, position: j, title: st.title || null, body: st.body || null, imageFileId, imageAlt: imageFileId ? (st.alt ?? null) : null };
        }),
      });
      // R3: a saved place never past the guide's last step (below).
      if (row) lastStep.set(lessonId, Math.max(0, l.steps.length - 1));
    } else if (l.kind === 'QUIZ') {
      const settings = { passMark: l.quiz.passMark, maxAttempts: l.quiz.maxAttempts, shuffle: l.quiz.shuffle, timeLimitMinutes: l.quiz.timeLimitMinutes, drawCount: l.quiz.drawCount };
      const quiz = await tx.trainingQuiz.upsert({ where: { lessonId }, create: { lessonId, ...settings }, update: settings });
      // Attempts keep their own copy of the questions (R3): rewriting them never changes a mark.
      const free = new Map((row?.quiz?.questions ?? []).map((q) => [q.id, q]));
      for (const [j, q] of l.quiz.questions.entries()) {
        const match = [...free.values()].find((e) => e.kind === q.kind && e.prompt === q.prompt);
        if (!match) {
          const qid = (await tx.trainingQuestion.create({ data: { quizId: quiz.id, position: j, kind: q.kind, prompt: q.prompt, explanation: q.explanation ?? null }, select: { id: true } })).id;
          await tx.trainingOption.createMany({ data: q.options.map((o, k) => ({ questionId: qid, position: k, text: o.text, correct: o.correct, feedback: o.feedback ?? null })) });
          continue;
        }
        free.delete(match.id);
        await tx.trainingQuestion.update({ where: { id: match.id }, data: { position: j, explanation: q.explanation ?? null } });
        const oldOptions = new Map(match.options.map((o) => [o.id, o]));
        for (const [k, o] of q.options.entries()) {
          const om = [...oldOptions.values()].find((e) => e.text === o.text);
          if (om) {
            oldOptions.delete(om.id);
            await tx.trainingOption.update({ where: { id: om.id }, data: { position: k, correct: o.correct, feedback: o.feedback ?? null } });
          } else await tx.trainingOption.create({ data: { questionId: match.id, position: k, text: o.text, correct: o.correct, feedback: o.feedback ?? null } });
        }
        if (oldOptions.size) await tx.trainingOption.deleteMany({ where: { id: { in: [...oldOptions.keys()] } } });
      }
      if (free.size) await tx.trainingQuestion.deleteMany({ where: { id: { in: [...free.keys()] } } });
    }
  }

  // R3: saved places past a kept guide's last step. Progress has no index that starts with the lesson, so an UPDATE by
  // lesson would scan and lock every row (every learner's save waits; MariaDB refuses it with 1020): the rows are read
  // without a lock, once, and brought back by id.
  if (lastStep.size) {
    const past = (await tx.trainingProgress.findMany({ where: { lessonId: { in: [...lastStep.keys()] }, stepIndex: { gt: 0 } }, select: { id: true, lessonId: true, stepIndex: true } })).filter(
      (x) => x.stepIndex > lastStep.get(x.lessonId)!,
    );
    const byLast = new Map<number, string[]>();
    for (const x of past) {
      const last = lastStep.get(x.lessonId)!;
      byLast.set(last, [...(byLast.get(last) ?? []), x.id]);
    }
    for (const [last, ids] of byLast) {
      for (let i = 0; i < ids.length; i += 300) await tx.trainingProgress.updateMany({ where: { id: { in: ids.slice(i, i + 300) }, stepIndex: { gt: last } }, data: { stepIndex: last } });
    }
  }

  // Lessons the new content no longer has (their progress rows stay and are ignored: R10). Review M3: a video lesson
  // with a pasted link is never removed (a later revision that forgot its title keeps it, at the end, in its module).
  const left = rows.filter((r) => !taken.has(r.id));
  // (Revision 17) … unless it is only another copy of a video the content has in its own lesson.
  const own = new Set(course.lessons.map((l) => linkOf(l).videoId).filter((x): x is string => !!x));
  const kept = left.filter((r) => r.kind === 'VIDEO' && r.videoId && !own.has(r.videoId));
  const gone = left.filter((r) => !kept.includes(r)).map((r) => r.id);
  if (gone.length) await tx.trainingLesson.deleteMany({ where: { id: { in: gone } } });
  for (const [k, r] of kept.entries()) {
    await tx.trainingLesson.update({ where: { id: r.id }, data: { position: course.lessons.length + k, updatedAt: at } });
  }

  // Built-in modules the content no longer has, once nothing is left in them (a module people made is never touched).
  const dropped = existingModules.filter((m) => m.starterKey !== null && !moduleIds.has(m.starterKey)).map((m) => m.id);
  if (dropped.length) {
    const used = new Set((await tx.trainingLesson.findMany({ where: { moduleId: { in: dropped } }, select: { moduleId: true } })).map((l) => l.moduleId));
    const empty = dropped.filter((id) => !used.has(id));
    if (empty.length) await tx.trainingModule.deleteMany({ where: { id: { in: empty } } });
  }
  return { removedLessonIds: gone };
}

/** A file copied into the private folder for one course, ready for its training_files row. */
interface CopiedFile {
  kind: 'IMAGE' | 'RESOURCE';
  name: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
}

/** Review M1: an administrator edited the course between the check and the write — it is left alone. */
class EditedMeanwhile extends Error {}

// 1.23.29: a save conflict as lib/sentinel-lock reads it (MariaDB's 1020 too), or a unique clash.
const retryable = (err: unknown) => {
  const e = err as { code?: string; message?: string };
  return isRetryableTxError(err) || e?.code === 'P2034' || e?.code === 'P2002' || /deadlock|write conflict/i.test(e?.message ?? '');
};
const isUniqueClash = (err: unknown) => (err as { code?: string })?.code === 'P2002';

export function createTrainingStarter(deps: TrainingStarterDeps): { run(): Promise<StarterRun> } {
  const { prisma, files } = deps;
  const now = deps.now ?? (() => new Date());
  const courses = deps.courses ?? STARTER_COURSES;
  const revision = deps.revision ?? STARTER_REVISION;
  const legacyKeys = deps.legacyKeys ?? LEGACY_STARTER_KEYS;
  const retired = deps.retired ?? RETIRED_VIDEO_COURSES;
  const userTrainingKey = deps.userTrainingKey ?? USER_TRAINING_KEY;
  const positionOf = (c: StarterCourse, i: number) => c.position ?? i;
  const assetsDir = deps.assetsDir === undefined ? starterAssetsDir() : deps.assetsDir;
  const warn = (message: string, meta?: Record<string, unknown>) => deps.logger?.warn(message, meta);

  /** One asset's bytes, checked like an upload; null (with a warning) when missing or not what it says. */
  const asset = (courseKey: string, file: string, mimeType: string | null, kind: 'IMAGE' | 'RESOURCE', name: string) => readStarterAsset(assetsDir, courseKey, file, mimeType, kind, name, warn);

  /** Copies the course's pictures and downloads into the private folder (files left out are warned about). */
  async function copyFiles(course: StarterCourse, saved: string[]): Promise<{ pictures: Map<string, CopiedFile>; resources: CopiedFile[] }> {
    const pictures = new Map<string, CopiedFile>();
    const resources: CopiedFile[] = [];
    for (const l of course.lessons) {
      if (l.kind !== 'GUIDE') continue;
      for (const s of l.steps) {
        if (!s.image || pictures.has(s.image)) continue;
        const a = await asset(course.key, s.image, pictureMimeOf(s.image), 'IMAGE', s.image);
        if (!a) continue;
        const storageKey = await files.save(a.content, a.mimeType);
        saved.push(storageKey);
        pictures.set(s.image, { kind: 'IMAGE', name: a.name, mimeType: a.mimeType, sizeBytes: a.content.length, storageKey });
      }
    }
    for (const r of course.resources ?? []) {
      const a = await asset(course.key, r.file, r.mimeType, 'RESOURCE', r.name);
      if (!a) continue;
      const storageKey = await files.save(a.content, a.mimeType);
      saved.push(storageKey);
      resources.push({ kind: 'RESOURCE', name: a.name, mimeType: a.mimeType, sizeBytes: a.content.length, storageKey });
    }
    return { pictures, resources };
  }

  async function create(tx: Prisma.TransactionClient, course: StarterCourse, position: number, copied: { pictures: Map<string, CopiedFile>; resources: CopiedFile[] }, at: Date): Promise<void> {
    const c = await tx.trainingCourse.create({
      data: {
        title: course.title,
        summary: course.summary || null,
        moduleKey: course.moduleKey,
        audience: course.audience,
        ...(course.roleKeys && course.roleKeys.length ? { roleKeys: [...course.roleKeys] } : {}),
        difficulty: course.difficulty,
        status: course.status,
        completionRule: course.completionRule,
        inOrder: false,
        certificateOn: course.certificateOn,
        certificateMonths: course.certificateMonths,
        version: 1,
        starterKey: course.key,
        position,
        createdById: null,
        publishedAt: course.status === 'PUBLISHED' ? at : null,
      },
      select: { id: true },
    });
    const fileIds = new Map<string, string>();
    let filePosition = 0;
    for (const [image, f] of copied.pictures) {
      const row = await tx.trainingFile.create({ data: { courseId: c.id, ...f, position: filePosition++, starter: true }, select: { id: true } });
      fileIds.set(image, row.id);
    }
    for (const f of copied.resources) await tx.trainingFile.create({ data: { courseId: c.id, ...f, position: filePosition++, starter: true } });
    // Its modules and lessons (a video waits for the owner's YouTube / Vimeo link: hidden from learners until it has one, R2).
    await applyStarterLessons(tx, c.id, course, [], fileIds, at);
    // A published course reads as published with nothing changed since: its rows carry the publish moment
    // (the Learning Hub's "Changes not published" compares updatedAt with publishedAt; the lessons and modules were
    // written with it).
    if (course.status === 'PUBLISHED') await tx.trainingCourse.update({ where: { id: c.id }, data: { updatedAt: at } });
  }

  /** One course: 'loaded', 'skipped' (already there) or 'failed' (warned; tried again at the next start). */
  async function loadOne(raw: StarterCourse, position: number): Promise<'loaded' | 'skipped' | 'failed'> {
    const course = normalizeStarterCourse(raw, (w) => warn(`Training starter: ${w}`, { course: raw.key }));
    for (let attempt = 0; ; attempt++) {
      if ((await prisma.trainingCourse.count({ where: { starterKey: course.key } })) > 0) return 'skipped';
      const saved: string[] = [];
      try {
        const copied = await copyFiles(course, saved);
        const at = now();
        // 1.23.29: its tries are its own (each copies the files again): the server's retry layer stays out.
        await withoutSaveRetry(() => prisma.$transaction((tx) => create(tx, course, position, copied, at), { maxWait: 10_000, timeout: 60_000 }));
        return 'loaded';
      } catch (err) {
        await Promise.all(saved.map((k) => files.remove(k).catch(() => {})));
        if (attempt < 2 && retryable(err)) {
          await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
          continue;
        }
        warn('Training starter: a starter course could not be loaded; it is tried again at the next start.', { course: course.key, err: (err as Error)?.message ?? String(err) });
        return 'failed';
      }
    }
  }

  async function markOnce(key: string): Promise<void> {
    try {
      await prisma.systemSetting.upsert({ where: { key }, create: { key, value: now().toISOString() }, update: {} });
    } catch (err) {
      if (!isUniqueClash(err)) throw err; // another server wrote it at the same moment
    }
  }

  /** A course whose modules replace short courses this site has loaded (the one-course conversion builds it). */
  async function replacesLoaded(course: StarterCourse): Promise<boolean> {
    const from = [...new Set((course.modules ?? []).map((m) => m.from).filter((k): k is string => !!k))];
    if (from.length === 0 || (await prisma.trainingCourse.count({ where: { starterKey: course.key } })) > 0) return false;
    return (await prisma.trainingCourse.count({ where: { starterKey: { in: from } } })) > 0;
  }

  async function load(): Promise<{ loaded: number; skipped: number; already: boolean }> {
    await markOnce(LAUNCHED_KEY);
    if ((await prisma.systemSetting.count({ where: { key: STARTER_LOADED_KEY } })) > 0) return { loaded: 0, skipped: 0, already: true };
    let loaded = 0;
    let skipped = 0;
    let failed = 0;
    for (const [i, course] of courses.entries()) {
      // 1.23.30: a course made of modules that replace short courses this site has is the conversion's to build (in
      // update(), from their lessons): never loaded fresh beside them.
      if (await replacesLoaded(course)) {
        skipped++;
        warn('Training starter: the built-in short courses are on this site; the combined course waits for the conversion.', { course: course.key });
        continue;
      }
      const out = await loadOne(course, positionOf(course, i));
      if (out === 'loaded') loaded++;
      else {
        skipped++;
        if (out === 'failed') failed++;
      }
    }
    // Only once every starter course is there: a deleted one must never come back. A build without any
    // starter content (none written yet) leaves the flag for the release that has it.
    if (failed === 0 && courses.length > 0) {
      await markOnce(STARTER_LOADED_KEY);
      // Every course was loaded from this content just now: it is the newest revision (nothing to update).
      if (skipped === 0) await writeRevision(revision, courses.map((c) => c.key));
    }
    if (loaded) deps.logger?.info('Training starter content loaded', { loaded, skipped });
    return { loaded, skipped, already: false };
  }

  // ── R1: bringing an earlier revision up to date ─────────────────────────────────────────────────

  async function readRevision(): Promise<{ revision: number; keys: string[]; versions: Record<string, number> } | null> {
    const row = await prisma.systemSetting.findUnique({ where: { key: STARTER_REVISION_KEY } });
    const v = row?.value as { revision?: unknown; keys?: unknown; versions?: unknown } | null | undefined;
    if (!v || typeof v.revision !== 'number') return null;
    return { revision: v.revision, keys: Array.isArray(v.keys) ? v.keys.filter((k): k is string => typeof k === 'string') : [], versions: versionsOf(v.versions) };
  }

  /** `versions`: starter key → the version an edited course had when it was brought up to date (ADOPT_REVISION). */
  async function writeRevision(rev: number, keys: readonly string[], versions: Record<string, number> = {}): Promise<void> {
    const value = { revision: rev, keys: [...new Set(keys)], ...(Object.keys(versions).length ? { versions } : {}) };
    await prisma.systemSetting.upsert({ where: { key: STARTER_REVISION_KEY }, create: { key: STARTER_REVISION_KEY, value }, update: { value } });
  }

  const sameBytes = async (storageKey: string, content: Buffer) => {
    try {
      return (await files.read(storageKey)).equals(content);
    } catch {
      return false;
    }
  };

  /**
   * One untouched course brought to the new content (R1, R5), in one transaction: its modules and lessons through
   * applyStarterLessons (lessons keep their ids, and so everyone's progress; a video lesson keeps its link). Pictures
   * the same as before stay; new ones are copied in first, and starter pictures no step uses any more are removed
   * after. A picture the assets can't supply keeps the course's own copy with that name (as the one-course conversion
   * does): a picture the content still names is never removed unless another copy with that name is the one in use.
   * Every row is stamped as published with nothing changed since.
   */
  /** NEW_VIDEOS_REVISION: the content's video in every lesson that shows another one. */
  async function switchVideos(list: readonly StarterCourse[]): Promise<void> {
    for (const course of list) {
      const row = await prisma.trainingCourse.findUnique({ where: { starterKey: course.key }, include: { lessons: { where: { kind: 'VIDEO' } } } });
      if (!row) continue;
      const said: string[] = [];
      for (const l of course.lessons) {
        const link = linkOf(l);
        const r = row.lessons.find((x) => x.title === l.title);
        if (!link.videoId || !r?.videoId || r.videoId === link.videoId) continue;
        await prisma.trainingLesson.update({ where: { id: r.id }, data: { ...link, updatedAt: r.updatedAt } });
        said.push(`${l.title} (was ${r.videoUrl ?? r.videoId})`);
      }
      if (said.length) deps.logger?.info(`Learning Hub: “${course.title}” shows the new videos; changed: ${said.join(' | ')}`);
    }
  }

  async function bringUpToDate(courseId: string, course: StarterCourse, position: number, baseVersion: number, adopt: boolean): Promise<void> {
    const saved: string[] = [];
    let notes: string | null = null;
    try {
      const existing = await prisma.trainingFile.findMany({ where: { courseId, starter: true }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
      // The files this content needs: the same bytes under the same name are kept; anything else is copied in.
      const keepIds = new Map<string, string>();
      const toCreate: { name: string; file: CopiedFile }[] = [];
      const want: { name: string; kind: 'IMAGE' | 'RESOURCE'; mimeType: string | null; shown: string }[] = [];
      for (const l of course.lessons) if (l.kind === 'GUIDE') for (const st of l.steps) if (st.image && !want.some((w) => w.name === st.image)) want.push({ name: st.image, kind: 'IMAGE', mimeType: pictureMimeOf(st.image), shown: st.image });
      for (const r of course.resources ?? []) want.push({ name: r.file, kind: 'RESOURCE', mimeType: r.mimeType, shown: r.name });
      let stepPictures: Set<string> | null = null;
      for (const w of want) {
        const a = await asset(course.key, w.name, w.mimeType, w.kind, w.shown);
        if (!a) {
          // Can't be read here (no assets folder, or the file is missing; warned): the course's own copy with that name
          // stays and its steps keep it (the one a step shows, else the first). Only a picture it never had is left out.
          if (w.kind === 'IMAGE') {
            const copies = existing.filter((x) => x.kind === 'IMAGE' && x.name === w.shown);
            if (copies.length && !stepPictures) {
              stepPictures = new Set((await prisma.trainingStep.findMany({ where: { lesson: { courseId }, imageFileId: { not: null } }, select: { imageFileId: true } })).map((x) => x.imageFileId!));
            }
            const own = copies.find((x) => stepPictures!.has(x.id)) ?? copies[0];
            if (own) keepIds.set(w.name, own.id);
          }
          continue;
        }
        let kept: string | null = null;
        for (const f of existing.filter((x) => x.kind === w.kind && x.name === a.name && x.sizeBytes === a.content.length)) {
          if (await sameBytes(f.storageKey, a.content)) {
            kept = f.id;
            break;
          }
        }
        if (kept) keepIds.set(w.name, kept);
        else {
          const storageKey = await files.save(a.content, a.mimeType);
          saved.push(storageKey);
          toCreate.push({ name: w.name, file: { kind: w.kind, name: a.name, mimeType: a.mimeType, sizeBytes: a.content.length, storageKey } });
        }
      }

      const removedKeys = await prisma.$transaction(
        async (tx) => {
          // Review M1: checked again inside the write (an edit since the first check leaves the course alone).
          const c = await tx.trainingCourse.findUniqueOrThrow({ where: { id: courseId }, select: { publishedAt: true, updatedById: true, version: true, status: true, lessons: { select: { updatedAt: true } } } });
          const edited = !untouchedStarter(c, c.lessons, baseVersion);
          if (edited && !adopt) throw new EditedMeanwhile();
          const at = edited ? now() : (c.publishedAt ?? now());
          const fileIds = new Map(keepIds);
          let filePosition = ((await tx.trainingFile.findFirst({ where: { courseId }, orderBy: [{ position: 'desc' }], select: { position: true } }))?.position ?? -1) + 1;
          // In one go: a revision can bring hundreds of pictures, and this transaction has a time limit. Found again by
          // their storage keys, which are new and different for every copied file.
          if (toCreate.length) {
            await tx.trainingFile.createMany({ data: toCreate.map((f) => ({ courseId, ...f.file, position: filePosition++, starter: true })) });
            const created = await tx.trainingFile.findMany({ where: { courseId, storageKey: { in: toCreate.map((f) => f.file.storageKey) } }, select: { id: true, storageKey: true } });
            const byKey = new Map(created.map((f) => [f.storageKey, f.id]));
            for (const f of toCreate) fileIds.set(f.name, byKey.get(f.file.storageKey)!);
          }

          const rows = await tx.trainingLesson.findMany({ where: { courseId }, include: WITH_QUIZ, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
          const { removedLessonIds } = await applyStarterLessons(tx, courseId, course, rows, fileIds, at);
          if (edited) notes = adoptionNotes(course, rows, removedLessonIds);

          // Starter files nothing uses any more (an administrator's own uploads are never touched).
          const used = new Set([
            ...(await tx.trainingStep.findMany({ where: { lesson: { courseId }, imageFileId: { not: null } }, select: { imageFileId: true } })).map((x) => x.imageFileId!),
            ...(await tx.trainingLesson.findMany({ where: { courseId, fileId: { not: null } }, select: { fileId: true } })).map((x) => x.fileId!),
          ]);
          const resources = new Set((course.resources ?? []).map((r) => fileIds.get(r.file)).filter((x): x is string => !!x));
          const courseFiles = await tx.trainingFile.findMany({ where: { courseId }, select: { id: true, kind: true, name: true, starter: true, storageKey: true } });
          // A picture the content still names stays unless another copy with that name is the one in use.
          const named = new Set(want.filter((w) => w.kind === 'IMAGE').map((w) => w.shown));
          const namedInUse = new Set(courseFiles.filter((f) => f.kind === 'IMAGE' && used.has(f.id)).map((f) => f.name));
          const stale = courseFiles.filter(
            (f) => f.starter && !used.has(f.id) && !(f.kind === 'RESOURCE' && resources.has(f.id)) && !(f.kind === 'IMAGE' && named.has(f.name) && !namedInUse.has(f.name)),
          );
          if (stale.length) await tx.trainingFile.deleteMany({ where: { id: { in: stale.map((f) => f.id) } } });

          await tx.trainingCourse.update({
            where: { id: courseId },
            data: {
              title: course.title,
              summary: course.summary || null,
              moduleKey: course.moduleKey,
              audience: course.audience,
              roleKeys: course.roleKeys && course.roleKeys.length ? [...course.roleKeys] : Prisma.DbNull,
              difficulty: course.difficulty,
              completionRule: course.completionRule,
              certificateOn: course.certificateOn,
              certificateMonths: course.certificateMonths,
              position,
              updatedAt: at,
              // Revision 17: an edited course is the built-in one again, published with nothing changed since.
              ...(edited ? { status: 'PUBLISHED', publishedAt: at, updatedById: null } : {}),
            },
          });
          return stale.map((f) => f.storageKey);
        },
        { maxWait: 10_000, timeout: 60_000 },
      );
      for (const k of removedKeys) await files.remove(k).catch(() => {});
      if (notes) deps.logger?.info(`Learning Hub: “${course.title}” had been edited and was brought up to date${notes}`);
    } catch (err) {
      await Promise.all(saved.map((k) => files.remove(k).catch(() => {})));
      throw err;
    }
  }

  /** R4: an earlier draft video course — its link goes into the module course's video lesson; removed when it can go. */
  async function foldRetired(into: Map<string, string>): Promise<void> {
    for (const r of retired) {
      const v = await prisma.trainingCourse.findUnique({ where: { starterKey: r.key }, include: { lessons: true } });
      const target = into.get(r.into);
      // Its module course was edited (or deleted): the video has nowhere else to go, so the course stays.
      if (!v || !target) continue;
      const linked = v.lessons.find((l) => l.kind === 'VIDEO' && l.videoId);
      if (linked) {
        const lesson = await prisma.trainingLesson.findFirst({ where: { courseId: target, kind: 'VIDEO' }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
        // Shown at once, without counting as an edit (the lesson keeps its stamp).
        if (lesson && !lesson.videoId) {
          await prisma.trainingLesson.update({ where: { id: lesson.id }, data: { videoProvider: linked.videoProvider, videoId: linked.videoId, videoHash: linked.videoHash, videoUrl: linked.videoUrl, updatedAt: lesson.updatedAt } });
          deps.logger?.info('Learning Hub: a video link was moved into its course', { from: r.key, into: r.into });
        }
        continue; // kept: someone added a link to it (an administrator can remove it)
      }
      if (v.status !== 'DRAFT' || v.publishedAt || v.updatedById !== null) continue;
      // Review M2: a lesson an administrator changed (its stamp moved after it was made) counts as an edit too.
      if (v.lessons.some((l) => l.updatedAt.getTime() - l.createdAt.getTime() > 2_000)) continue;
      if ((await prisma.trainingEnrolment.count({ where: { courseId: v.id } })) > 0) continue;
      const own = await prisma.trainingFile.findMany({ where: { courseId: v.id }, select: { storageKey: true } });
      await prisma.$transaction([
        prisma.trainingCourseReminder.deleteMany({ where: { courseId: v.id } }),
        prisma.trainingFeedback.deleteMany({ where: { courseId: v.id } }),
        prisma.trainingAssignee.deleteMany({ where: { courseId: v.id } }),
        prisma.trainingAssignment.deleteMany({ where: { courseId: v.id } }),
        prisma.trainingFile.deleteMany({ where: { courseId: v.id } }),
        prisma.trainingCourse.delete({ where: { id: v.id } }),
      ]);
      for (const f of own) await files.remove(f.storageKey).catch(() => {});
      deps.logger?.info('Learning Hub: an unused draft video course was removed (its video is a lesson in its course now)', { key: r.key });
    }
  }

  async function update(): Promise<number> {
    if ((await prisma.systemSetting.count({ where: { key: STARTER_LOADED_KEY } })) === 0) return 0;
    const noted = await readRevision();
    const prev = noted ?? { revision: 1, keys: [...legacyKeys], versions: {} };
    if (prev.revision >= revision) return 0;
    if (prev.revision < NEW_VIDEOS_REVISION && revision >= NEW_VIDEOS_REVISION) await switchVideos(courses);
    const adopting = prev.revision < ADOPT_REVISION && revision >= ADOPT_REVISION;
    const versions = { ...prev.versions };
    let updated = 0;
    let failed = 0;
    /** Starter key → course id, for the courses now on the new content (updated or new). */
    const current = new Map<string, string>();
    // 1.23.30: from a revision before the one course, the short courses become it through the conversion, first. The
    // loop below never loads the combined course fresh beside them: it is left to the conversion (done, failed, or
    // not there: then it is owed, the revision is not noted and the next start tries again). The conversion finishes
    // people itself, quietly, so its course is not rechecked here.
    let leaveCombined = false;
    if (prev.revision < ONE_COURSE_REVISION && courses.some((c) => c.key === userTrainingKey)) {
      leaveCombined = true;
      if (!deps.convert) {
        failed++;
        warn('Training starter: the one-course conversion is not available; the short courses stay and the combined course is not loaded beside them.', { course: userTrainingKey });
      } else {
        try {
          const made = await deps.convert();
          if (made) updated++;
          // Nothing to convert (no short course was ever loaded here): the combined course is loaded like any new one.
          else leaveCombined = false;
        } catch (err) {
          failed++;
          warn('Training starter: the one-course conversion could not finish; it is tried again at the next start.', { course: userTrainingKey, err: (err as Error)?.message ?? String(err) });
        }
      }
    }
    for (const [i, raw] of courses.entries()) {
      if (leaveCombined && raw.key === userTrainingKey) continue;
      const course = normalizeStarterCourse(raw, (w) => warn(`Training starter: ${w}`, { course: raw.key }));
      const row = await prisma.trainingCourse.findUnique({ where: { starterKey: course.key }, include: { lessons: { select: { updatedAt: true } } } });
      if (!row) {
        // Deleted by an administrator: never comes back. A key never loaded before: a new starter course.
        if (prev.keys.includes(course.key)) {
          deps.logger?.info(`Learning Hub: the built-in course “${course.title}” was deleted on this site, so it is not brought back`);
          continue;
        }
        const out = await loadOne(raw, positionOf(raw, i));
        if (out === 'failed') failed++;
        else if (out === 'loaded') updated++;
        const made = await prisma.trainingCourse.findUnique({ where: { starterKey: course.key }, select: { id: true } });
        if (made) current.set(course.key, made.id);
        continue;
      }
      const base = versions[course.key] ?? 1;
      const edited = !untouchedStarter(row, row.lessons, base);
      // An archived course was put away on purpose: it stays so.
      const adopt = adopting && edited && row.status !== 'ARCHIVED';
      if (edited && !adopt) {
        deps.logger?.info(`Learning Hub: “${course.title}” was edited on this site (or put away), so it keeps its own version`);
        continue;
      }
      try {
        await bringUpToDate(row.id, course, positionOf(raw, i), base, adopt);
        if (adopt && row.version !== 1) versions[course.key] = row.version;
        current.set(course.key, row.id);
        updated++;
      } catch (err) {
        if (err instanceof EditedMeanwhile) continue;
        failed++;
        warn('Training starter: a starter course could not be brought up to date; it is tried again at the next start.', { course: course.key, err: (err as Error)?.message ?? String(err) });
      }
    }
    try {
      await foldRetired(current);
    } catch (err) {
      failed++;
      warn('Training starter: an earlier video course could not be folded in; it is tried again at the next start.', { err: (err as Error)?.message ?? String(err) });
    }
    if (deps.recheck && current.size) {
      try {
        await deps.recheck([...current.values()]);
      } catch (err) {
        warn('Training starter: finishing could not be checked again after the update.', { err: (err as Error)?.message ?? String(err) });
      }
    }
    if (failed === 0) await writeRevision(revision, [...prev.keys, ...courses.map((c) => c.key)], versions);
    if (updated) deps.logger?.info('Learning Hub: starter courses brought up to date', { updated, revision });
    return updated;
  }

  async function run(): Promise<StarterRun> {
    const out: StarterRun = await load();
    const updated = await update();
    return updated ? { ...out, updated } : out;
  }

  let running: Promise<StarterRun> | null = null;
  return {
    run() {
      if (!running) running = run().finally(() => (running = null));
      return running;
    },
  };
}
