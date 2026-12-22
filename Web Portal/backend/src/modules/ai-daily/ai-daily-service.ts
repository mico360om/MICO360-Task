import { HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { aiErrorReported } from '../ai/ai-reported';
import { todayKey } from '../../lib/due-date';
import type { Logger } from '../../lib/logger';
import { BRIEF_SCHEMA, CATCH_UP_SCHEMA, INBOX_SCHEMA, REPLY_SCHEMA } from '../ai/ai-schemas';
import type { AnswerSchema } from '../ai/ai-completion';
import { ProviderRefusedError } from '../ai/ai-completion';
import { AiTimeoutError } from '../ai/ai-network';
import { AiBusyError, AiRateLimitedError } from '../ai/ai-limits';
import { matchProject, parseJsonObject } from '../ai/ai-feature-service';
import type { AiJobError, AiJobRecord, NewAiJob } from '../ai-jobs/ai-job-store';
import type { AiJobHandler } from '../ai-jobs/ai-job-runner';
import type { MicoAiDataPort, Viewer } from '../mico-ai/mico-ai-data';
import type { MicoAiTools } from '../mico-ai/mico-ai-tools';
import { parseFieldValue, type TaskFieldDef } from '../tasks/task-fields';
import { groundsOf, ungrounded } from './ai-daily-grounding';
import {
  briefFactsText,
  briefIsEmpty,
  catchUpFactsOf,
  catchUpFactsText,
  gatherBrief,
  plainCatchUp,
  plainSplit,
  type BriefFacts,
  type CatchUpFacts,
} from './ai-daily-facts';

/**
 * AI for the working day (Dec 2026, lane A): Morning brief, Inbox to tasks, Smart reply and Catch me up.
 * Owner rules: facts gathered with the person's own permissions and only those reach the AI; strict JSON schemas;
 * numbers and task numbers in AI words must come from the facts; a deterministic answer when AI is off or slow;
 * AI never saves anything by itself; each feature has its own switch (AI Management → AI features).
 */

export const AI_DAILY_FEATURES = ['morningBrief', 'inboxToTasks', 'smartReply', 'catchUp'] as const;
export type AiDailyFeature = (typeof AI_DAILY_FEATURES)[number];
export const FEATURE_SETTING: Record<AiDailyFeature, string> = {
  morningBrief: 'aiFeatures.morningBrief',
  inboxToTasks: 'aiFeatures.inboxToTasks',
  smartReply: 'aiFeatures.smartReply',
  catchUp: 'aiFeatures.catchUp',
};
const FEATURE_NAME: Record<AiDailyFeature, string> = { morningBrief: 'Morning brief', inboxToTasks: 'Inbox to tasks', smartReply: 'Smart reply', catchUp: 'Catch me up' };

export class AiFeatureOffError extends HttpError {
  constructor(feature: AiDailyFeature) {
    super(`${FEATURE_NAME[feature]} is switched off in AI Management.`, 'AI_FEATURE_OFF', 403);
  }
}

export const BRIEF_JOB = 'morning-brief' as const;
/** A brief may be written again ("Refresh") once the last one is this old. */
export const BRIEF_REFRESH_AFTER_MS = 10 * 60_000;
export const MAX_INBOX_TASKS = 30;
const MAX_PROMPT_PEOPLE = 200;
const MAX_PROMPT_PROJECTS = 100;
/** Owner (16 Dec 2026): what each person's AI words are written in; numbers stay Western digits. */
const LANGUAGE = {
  ar: 'Write in Modern Standard Arabic, keeping numbers, dates and task numbers in Western digits (0-9).',
  en: 'Write in English.',
} as const;

/** A meeting's prep brief from the meetings lane (feat/ai-meetings). */
export interface PrepBrief {
  meetingId: string;
  title: string;
  /** 'HH:MM', company time. */
  time: string;
  brief: string | null;
}

export type DailyViewer = Viewer & { pick: string | null };

export interface AiDailyModel {
  /** A chat model is set up and usable. */
  ready(): Promise<boolean>;
  /** One call held to `schema`, counted against the person's limits. */
  ask(call: { system: string; prompt: string; maxTokens: number; schema: AnswerSchema; feature: string; background?: boolean; signal?: AbortSignal }, requester: { userId: string; roles: string[]; pick?: string | null }): Promise<string>;
  /** A picture reader (OCR) is set up. */
  photoReady(): Promise<boolean>;
  /** The writing in a photo or scan. */
  readPhoto(doc: { data: Buffer; mimeType: string; filename: string }, opts?: { signal?: AbortSignal }): Promise<string>;
  /** Throws (429) when the person has used up their AI requests (counts nothing). */
  checkLimits(userId: string): Promise<void>;
}

export interface InboxProject {
  id: string;
  code: string;
  number: string | null;
  name: string;
}

export interface CommentLike {
  id: string;
  userId: string;
  body: string;
  parentId: string | null;
  createdAt: Date;
  fromClient?: boolean;
  clientAuthor?: { name: string } | null;
}

export interface AiDailyDeps {
  model: AiDailyModel;
  tools: Pick<MicoAiTools, 'run'>;
  data: Pick<MicoAiDataPort, 'accessibleProjectIds' | 'meetings' | 'activity' | 'memberships' | 'people' | 'findTask'>;
  /** The four switches (on unless an administrator turned one off). */
  switches(): Promise<Record<AiDailyFeature, boolean>>;
  /** Background jobs (the morning brief). Without them, no AI sentence. */
  jobs?: {
    enqueue(job: NewAiJob): Promise<{ job: AiJobRecord; joined: boolean }>;
    latest(kind: typeof BRIEF_JOB, subjectId: string): Promise<AiJobRecord | null>;
  };
  /** The projects the person may add tasks to (archived ones left out), in the picked company. */
  projectsFor(viewer: DailyViewer): Promise<InboxProject[]>;
  /** A project's custom fields (archived left out). */
  projectFields?(projectId: string): Promise<TaskFieldDef[]>;
  /** The project's first column (new tasks go there). */
  firstColumn(projectId: string): Promise<string | null>;
  /** Create one task through the New task pipeline, as the person (access, assignees, notices, live boards). */
  createTask(actor: { id: string; roles: string[] }, body: { title: string; description?: string; projectId: string; columnId: string; priority?: string; dueDate?: string; assigneeIds: string[] }): Promise<{ id: string; key: string; title: string; projectId: string }>;
  /** Fill custom field values (whoever may edit the task). */
  setFields?(taskId: string, values: Record<string, string>, actorId: string): Promise<unknown>;
  /** The app's own rule for opening a task. */
  canViewTask(viewer: Viewer, taskId: string): Promise<boolean>;
  comments(taskId: string): Promise<CommentLike[]>;
  /**
   * The meetings lane (feat/ai-meetings): the prep brief of each of the person's meetings on `day` (company time), when
   * written. Shown under Today's meetings in the Morning brief and the daily email; absent: the facts-only list.
   */
  prepBriefsForUserOnDate?(userId: string, day: string): Promise<PrepBrief[]>;
  userNames(ids: string[]): Promise<Map<string, string>>;
  /** The person's language (User.locale): 'ar' writes Arabic, anything else English. */
  localeOf?(userId: string): Promise<string | null>;
  audit?: { record(entry: { userId: string | null; ip?: string | null; module: string; action: string; entityId?: string | null; oldValue?: unknown; newValue?: unknown }): Promise<unknown> };
  logger?: Pick<Logger, 'error'> & { warn?(m: string, meta?: Record<string, unknown>): void };
  timeZone: string;
  now?: () => Date;
}

/** What went wrong with AI, in plain English, and whether the Error log should hear of it. */
function aiTrouble(err: unknown): { note: string; log: boolean } {
  if (err instanceof AiRateLimitedError) return { note: err.message, log: false };
  if (err instanceof AiBusyError) return { note: 'AI is busy right now — here are the facts. Try again in a moment.', log: false };
  if (err instanceof AiTimeoutError) return { note: 'AI took too long — here are the facts.', log: true };
  if (err instanceof ProviderRefusedError) return { note: 'AI couldn’t answer just now — here are the facts.', log: err.providerStatus !== 429 };
  if (err instanceof ValidationError && /not configured|AI Management/i.test(err.message)) return { note: 'AI isn’t set up — here are the facts.', log: false };
  if (err instanceof Error && err.name === 'AbortError') return { note: 'Stopped.', log: false };
  return { note: 'AI couldn’t answer just now — here are the facts.', log: true };
}

const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const strings = (v: unknown, max: number, len: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => cut(x.trim(), len)).slice(0, max) : [];

export interface BriefAnswer {
  facts: BriefFacts;
  /** The AI's one or two sentences (null: none — off, not ready, failed, or not grounded). */
  sentence: string | null;
  state: 'ready' | 'working' | 'off' | 'empty' | 'failed' | 'none';
  madeAt: string | null;
  note: string | null;
  canRefresh: boolean;
}

export interface ProposedTask {
  title: string;
  description: string | null;
  projectId: string | null;
  assigneeIds: string[];
  dueDate: string | null;
  priority: string | null;
  /** Custom field values by field id (the default project's fields only). */
  fields: Record<string, string>;
  /** "Check the numbers: 3" — words the person should look at before saving. */
  warnings: string[];
}

export interface InboxProposal {
  source: 'ai' | 'plain';
  /** The text the tasks came from (a photo: what was read). */
  text: string;
  note: string | null;
  tasks: ProposedTask[];
  /** What the review list may choose from: the person's projects and who each may be assigned to. */
  projects: InboxProject[];
  people: { id: string; name: string; projectIds: string[] }[];
  fields: { id: string; name: string; type: string; options: string[] }[];
}

export interface InboxRow {
  title: string;
  description?: string | null;
  projectId: string;
  assigneeIds: string[];
  dueDate?: string | null;
  priority?: string | null;
  fields?: Record<string, string>;
}

export function createAiDailyService(deps: AiDailyDeps) {
  const { model, tools, data, timeZone } = deps;
  const now = deps.now ?? (() => new Date());
  const logError = (feature: string, err: unknown) => {
    // 1.51.1: a failure MICO360 AI's connection already wrote to the Error log is not written twice.
    if (aiErrorReported(err)) return;
    try {
      deps.logger?.error(`AI ${feature} failed`, { err, feature });
    } catch {
      // Logging must never be what fails.
    }
  };

  async function on(feature: AiDailyFeature): Promise<boolean> {
    return (await deps.switches())[feature];
  }
  async function need(feature: AiDailyFeature): Promise<void> {
    if (!(await on(feature))) throw new AiFeatureOffError(feature);
  }

  /** Which helpers this person can use now: the switch on and a chat model set up (photos: a reader too). */
  async function status(): Promise<Record<AiDailyFeature, boolean> & { photos: boolean; aiReady: boolean }> {
    const [s, ready, photos] = await Promise.all([deps.switches(), model.ready().catch(() => false), model.photoReady().catch(() => false)]);
    return {
      // The brief's facts show without AI; its switch says whether an AI sentence is added.
      morningBrief: s.morningBrief,
      // Inbox to tasks works without AI too (each line becomes a task).
      inboxToTasks: s.inboxToTasks,
      smartReply: s.smartReply && ready,
      catchUp: s.catchUp,
      photos: s.inboxToTasks && photos,
      aiReady: ready,
    };
  }

  // ── Morning brief ────────────────────────────────────────────────────────

  // 16 Dec 2026 (owner: an English user got an Arabic summary after trying Arabic): the cached sentence belongs to one
  // language, so a person who switches gets a new one in their language. Every key now ends in ':en' or ':ar', so a
  // summary cached before this fix (no language in its key) is never shown again; it is simply written again once.
  const briefSubject = (userId: string, day: string, pick: string | null, language: 'ar' | 'en') =>
    `${userId}:${day}:${pick ?? 'all'}:${language}`;

  /** Owner (16 Dec 2026): AI words are in the person's own language — 'ar' Modern Standard Arabic, else English. */
  async function languageOf(userId: string): Promise<'ar' | 'en'> {
    const locale = deps.localeOf ? await deps.localeOf(userId).catch(() => null) : null;
    return locale && /^ar\b/i.test(locale) ? 'ar' : 'en';
  }

  /** The meetings lane's prep briefs put beside today's meetings (none, or a failure: the facts-only list). */
  async function withPrep(userId: string, facts: BriefFacts): Promise<BriefFacts> {
    if (!deps.prepBriefsForUserOnDate || !facts.meetings.length) return facts;
    try {
      const prep = new Map((await deps.prepBriefsForUserOnDate(userId, facts.day)).map((p) => [p.meetingId, p.brief]));
      return { ...facts, meetings: facts.meetings.map((m) => ({ ...m, prep: prep.get(m.id) ? cut(prep.get(m.id)!.trim(), 600) : null })) };
    } catch (err) {
      logError('morning brief (meeting prep)', err);
      return facts;
    }
  }

  /** Ask for today's AI sentence in the background (one job per person, day and company pick). */
  async function startBrief(viewer: DailyViewer, facts: BriefFacts): Promise<void> {
    if (!deps.jobs) return;
    const language = await languageOf(viewer.userId);
    await deps.jobs.enqueue({
      kind: BRIEF_JOB,
      subjectId: briefSubject(viewer.userId, facts.day, viewer.pick, language),
      requestedById: viewer.userId,
      input: { facts: briefFactsText(facts), roles: viewer.roles, pick: viewer.pick, day: facts.day, language },
      watched: true,
    });
  }

  /** The daily email: the prep briefs of the person's meetings on `day`, by meeting id (none without the meetings lane). */
  async function prepByMeeting(userId: string, day: string): Promise<Record<string, string>> {
    if (!deps.prepBriefsForUserOnDate) return {};
    try {
      const out: Record<string, string> = {};
      for (const p of await deps.prepBriefsForUserOnDate(userId, day)) if (p.brief?.trim()) out[p.meetingId] = cut(p.brief.trim(), 600);
      return out;
    } catch (err) {
      logError('daily email (meeting prep)', err);
      return {};
    }
  }

  /**
   * The daily email's Today's meetings: each of the person's meetings today with its prep brief when written
   * (prepBriefsForUserOnDate), else the facts-only list (title and time).
   */
  async function todaysMeetingsFor(userId: string, roles: string[]): Promise<{ meetingId: string; title: string; time: string; brief: string | null }[]> {
    const facts = await withPrep(userId, await gatherBrief({ tools, data, timeZone }, { userId, roles, pick: null }, now()));
    return facts.meetings.map((m) => ({ meetingId: m.id, title: m.title, time: m.time, brief: m.prep ?? null }));
  }

  /**
   * The person's day: the facts now (always), and the AI's sentence once written — made early each morning by
   * the sweep (prepareBriefs), or now in the background when it wasn't (the page asks again while it is "working").
   */
  async function brief(viewer: DailyViewer, opts: { refresh?: boolean } = {}): Promise<BriefAnswer> {
    const facts = await withPrep(viewer.userId, await gatherBrief({ tools, data, timeZone }, viewer, now()));
    const base: BriefAnswer = { facts, sentence: null, state: 'none', madeAt: null, note: null, canRefresh: false };
    if (!(await on('morningBrief'))) return { ...base, state: 'off' };
    if (briefIsEmpty(facts)) return { ...base, state: 'empty' };
    if (!deps.jobs || !(await model.ready().catch(() => false))) return { ...base, state: 'off', note: 'AI isn’t set up — here are the facts.' };
    const subject = briefSubject(viewer.userId, facts.day, viewer.pick, await languageOf(viewer.userId));
    let job = await deps.jobs.latest(BRIEF_JOB, subject);
    const age = job?.finishedAt ? now().getTime() - job.finishedAt.getTime() : 0;
    const ended = !!job && (job.status === 'DONE' || job.status === 'FAILED' || job.status === 'CANCELLED');
    if (!job || (opts.refresh && ended && age >= BRIEF_REFRESH_AFTER_MS)) {
      await startBrief(viewer, facts);
      job = await deps.jobs.latest(BRIEF_JOB, subject);
    }
    return { ...base, ...briefState(job), canRefresh: ended && age >= BRIEF_REFRESH_AFTER_MS };
  }

  function briefState(job: AiJobRecord | null): Pick<BriefAnswer, 'sentence' | 'state' | 'madeAt' | 'note'> {
    if (!job || job.status === 'QUEUED' || job.status === 'RUNNING') return { sentence: null, state: 'working', madeAt: null, note: job?.error ? 'AI is slow today — trying again. Here are the facts meanwhile.' : null };
    if (job.status === 'DONE') {
      const r = (job.result ?? {}) as { sentence?: string | null };
      return r.sentence
        ? { sentence: r.sentence, state: 'ready', madeAt: job.finishedAt?.toISOString() ?? null, note: null }
        : { sentence: null, state: 'none', madeAt: job.finishedAt?.toISOString() ?? null, note: 'AI’s summary didn’t match the facts, so only the facts are shown.' };
    }
    return { sentence: null, state: 'failed', madeAt: null, note: job.error?.message ?? 'AI couldn’t write the summary — here are the facts.' };
  }

  /** Just the sentence's state (the page asks every few seconds while it is being written). */
  async function briefSentence(viewer: DailyViewer): Promise<Pick<BriefAnswer, 'sentence' | 'state' | 'madeAt' | 'note'>> {
    if (!deps.jobs) return { sentence: null, state: 'off', madeAt: null, note: null };
    return briefState(await deps.jobs.latest(BRIEF_JOB, briefSubject(viewer.userId, todayKey(timeZone, now()), viewer.pick, await languageOf(viewer.userId))));
  }

  /** The daily email: today's AI sentence for all the person's companies, when it is written (else null). */
  async function sentenceFor(userId: string, day: string): Promise<string | null> {
    if (!deps.jobs || !(await on('morningBrief'))) return null;
    const job = await deps.jobs.latest(BRIEF_JOB, briefSubject(userId, day, null, await languageOf(userId)));
    const r = job?.status === 'DONE' ? ((job.result ?? {}) as { sentence?: string | null }) : null;
    return r?.sentence ?? null;
  }

  /**
   * Owner (16 Dec 2026): early each morning, every active staff member's brief is written before their daily email.
   * One small batch per call (the sweep calls it every few minutes): people whose brief for today is not asked for
   * yet get their facts gathered and a background job queued — a slow provider never holds the sweep up (the jobs
   * run on their own, each with its tries). Returns how many were queued.
   */
  /** Who the morning sweep already looked at today (nothing to say needs no second look). */
  const looked = new Map<string, string>();
  async function prepareBriefs(people: { id: string; roles: string[] }[], opts: { batch?: number } = {}): Promise<number> {
    if (!deps.jobs || !(await on('morningBrief')) || !(await model.ready().catch(() => false))) return 0;
    const day = todayKey(timeZone, now());
    let queued = 0;
    for (const p of people) {
      if (queued >= (opts.batch ?? 20)) break;
      const subject = briefSubject(p.id, day, null, await languageOf(p.id));
      if (looked.get(p.id) === day || (await deps.jobs.latest(BRIEF_JOB, subject))) continue;
      const viewer: DailyViewer = { userId: p.id, roles: p.roles, pick: null };
      try {
        const facts = await withPrep(p.id, await gatherBrief({ tools, data, timeZone }, viewer, now()));
        looked.set(p.id, day);
        if (briefIsEmpty(facts)) continue;
        await startBrief(viewer, facts);
        queued++;
      } catch (err) {
        logError('morning brief (preparing)', err);
      }
    }
    return queued;
  }

  /** The background job that writes a brief's sentence; its result is the day's cache. */
  const briefJobHandler: AiJobHandler = {
    async run(job, signal) {
      const input = job.input as { facts: string; roles?: string[]; pick?: string | null; day: string; language?: string };
      const text = await model.ask(
        {
          system: [
            'You write a short "Your day" summary for a person at work, from the facts given, in one or two plain sentences (at most 45 words).',
            'Say what matters most first (overdue or due today, meetings, blocked work, what changed). Use only names, task numbers and numbers that appear in the facts.',
            `${LANGUAGE[input.language === 'ar' ? 'ar' : 'en']} Reply with ONLY JSON: {"sentence": string}.`,
          ].join(' '),
          prompt: input.facts,
          maxTokens: 300,
          schema: BRIEF_SCHEMA,
          feature: 'morning brief',
          background: true,
          signal,
        },
        { userId: job.requestedById, roles: input.roles ?? [], pick: input.pick ?? null },
      );
      const sentence = typeof parseJsonObject(text).sentence === 'string' ? (parseJsonObject(text).sentence as string).trim() : '';
      const off = ungrounded(sentence, groundsOf([input.facts]));
      return { sentence: sentence && off.length === 0 ? cut(sentence, 400) : null, ungrounded: off };
    },
    async save() {
      return { outcome: 'SAVED' };
    },
    describe(err): AiJobError {
      const t = aiTrouble(err);
      if (t.log) logError('morning brief', err);
      return { message: t.note, code: err instanceof HttpError ? err.code : null, status: err instanceof HttpError ? err.status : 500 };
    },
  };

  // ── Inbox to tasks ───────────────────────────────────────────────────────

  async function inboxScope(viewer: DailyViewer, defaultProjectId: string | null) {
    const projects = (await deps.projectsFor(viewer)).slice().sort((a, b) => a.name.localeCompare(b.name));
    const ids = projects.map((p) => p.id);
    const [memberships, people] = await Promise.all([ids.length ? data.memberships(ids) : Promise.resolve([]), data.people(viewer)]);
    const active = new Map(people.filter((p) => p.active).map((p) => [p.id, p]));
    const byPerson = new Map<string, Set<string>>();
    for (const m of memberships) {
      if (!active.has(m.userId) || !ids.includes(m.projectId)) continue;
      if (!byPerson.has(m.userId)) byPerson.set(m.userId, new Set());
      byPerson.get(m.userId)!.add(m.projectId);
    }
    const assignable = [...byPerson].map(([id, set]) => {
      const p = active.get(id)!;
      return { id, name: `${p.firstName} ${p.lastName}`.trim() || p.username, username: p.username, projectIds: [...set] };
    });
    assignable.sort((a, b) => a.name.localeCompare(b.name));
    const defaultProject = defaultProjectId && ids.includes(defaultProjectId) ? defaultProjectId : null;
    const fields = defaultProject && deps.projectFields ? (await deps.projectFields(defaultProject)).filter((f) => !f.archived) : [];
    return { projects, assignable, defaultProject, fields };
  }

  async function proposeInbox(viewer: DailyViewer, input: { text?: string | null; photo?: { data: Buffer; mimeType: string; filename: string } | null; projectId?: string | null }, signal?: AbortSignal): Promise<InboxProposal> {
    await need('inboxToTasks');
    const scope = await inboxScope(viewer, input.projectId ?? null);
    let text = (input.text ?? '').trim();
    if (input.photo) {
      if (!(await model.photoReady().catch(() => false))) throw new ValidationError('No picture reader is set up in AI Management — paste the text instead.');
      await model.checkLimits(viewer.userId);
      let read: string;
      try {
        read = (await model.readPhoto(input.photo, { signal })).trim();
      } catch (err) {
        const t = aiTrouble(err);
        if (t.log) logError('inbox to tasks (reading the photo)', err);
        throw new ValidationError(err instanceof AiTimeoutError ? 'Reading the photo took too long. Try a clearer photo, or paste the text.' : 'The photo couldn’t be read just now. Try again, or paste the text.');
      }
      text = [text, read].filter(Boolean).join('\n\n');
      if (!text) throw new ValidationError('No writing could be read in the photo.');
    }
    if (!text) throw new ValidationError('Paste a message or add a photo first.');
    text = text.slice(0, 8000);
    const base = {
      text,
      projects: scope.projects,
      people: scope.assignable.map(({ id, name, projectIds }) => ({ id, name, projectIds })),
      fields: scope.fields.map((f) => ({ id: f.id, name: f.name, type: f.type, options: (f.options ?? []).map((o) => o.label) })),
    };
    const plain = (note: string): InboxProposal => ({
      ...base,
      source: 'plain',
      note,
      tasks: plainSplit(text, MAX_INBOX_TASKS).map((title) => ({ title, description: null, projectId: scope.defaultProject, assigneeIds: [], dueDate: null, priority: null, fields: {}, warnings: [] })),
    });
    if (!(await model.ready().catch(() => false))) return plain('AI isn’t set up — each line became a task. Check them before creating.');

    const today = todayKey(timeZone, now());
    const language = await languageOf(viewer.userId);
    const projectsListed = scope.projects.slice(0, MAX_PROMPT_PROJECTS);
    const peopleListed = scope.assignable.slice(0, MAX_PROMPT_PEOPLE);
    const codeOf = new Map(scope.projects.map((p) => [p.id, p.code]));
    const system = [
      `Turn the message (an email, a chat message or notes) into the separate tasks it asks for. Today is ${today} (company time).`,
      'Reply with ONLY JSON: {"tasks": [{"title": string, "description": string|null, "assigneeIds": string[], "dueDate": "YYYY-MM-DD"|null, "priority": "LOW"|"NORMAL"|"HIGH"|"URGENT"|null, "project": string|null, "fields": [{"field": string, "value": string}]}]}.',
      `Title: short and clear. ${LANGUAGE[language]} Description: only details the message gives beyond the title, else null.`,
      'assigneeIds: ids from the people list for people the message names as doing the task; never guess between two people with the same name; [] if nobody is named.',
      'dueDate: resolve "tomorrow", "Sunday", "by the 20th" against today; null if no date is given. priority: only if the message says it is urgent or important.',
      `project: the code of a project from the list that the message names; null if none is named.`,
      scope.fields.length ? 'fields: only for values the message clearly states; field = the field name from the list.' : 'fields: [].',
      `At most ${MAX_INBOX_TASKS} tasks. Nothing that is not a task (greetings, signatures, news).`,
      `\nProjects (code | name):\n${projectsListed.map((p) => `${p.code} | ${p.name}`).join('\n') || '(none)'}`,
      `\nPeople (id | name | username | projects):\n${peopleListed.map((p) => `${p.id} | ${p.name} | ${p.username} | ${p.projectIds.map((id) => codeOf.get(id)).join(' ')}`).join('\n') || '(none)'}`,
      scope.fields.length ? `\nFields (name | type | choices):\n${scope.fields.map((f) => `${f.name} | ${f.type} | ${(f.options ?? []).map((o) => o.label).join(', ')}`).join('\n')}` : '',
    ].join('\n');
    let answer: string;
    try {
      answer = await model.ask({ system, prompt: text, maxTokens: 2500, schema: INBOX_SCHEMA, feature: 'inbox to tasks', signal }, viewer);
    } catch (err) {
      const t = aiTrouble(err);
      if (t.log) logError('inbox to tasks', err);
      if (err instanceof AiRateLimitedError) throw err;
      return plain(`${err instanceof AiTimeoutError ? 'AI took too long' : 'AI couldn’t answer just now'} — each line became a task instead. Check them before creating.`);
    }
    const grounds = groundsOf([text, today]);
    const raw = Array.isArray(parseJsonObject(answer).tasks) ? (parseJsonObject(answer).tasks as unknown[]) : [];
    const tasks: ProposedTask[] = [];
    for (const r of raw.slice(0, MAX_INBOX_TASKS)) {
      if (!r || typeof r !== 'object') continue;
      const o = r as Record<string, unknown>;
      const title = typeof o.title === 'string' ? cut(o.title.replace(/\s+/g, ' ').trim(), 300) : '';
      if (!title) continue;
      const description = typeof o.description === 'string' && o.description.trim() ? cut(o.description.trim(), 4000) : null;
      const said = typeof o.project === 'string' ? o.project : null;
      const match = said ? matchProject(text, said, scope.projects) : null;
      const projectId = match?.id ?? scope.defaultProject;
      // Only people who may be assigned on that project (any of theirs while no project is chosen yet).
      const ids = [...new Set(strings(o.assigneeIds, 20, 64))];
      const assigneeIds = ids.filter((id) => scope.assignable.some((p) => p.id === id && (projectId ? p.projectIds.includes(projectId) : true)));
      const dueDate = isDay(o.dueDate) ? o.dueDate : null;
      const priority = typeof o.priority === 'string' && PRIORITIES.includes(o.priority) ? o.priority : null;
      const fields: Record<string, string> = {};
      const saidValues: string[] = [];
      if (projectId && projectId === scope.defaultProject && Array.isArray(o.fields)) {
        for (const fv of o.fields as unknown[]) {
          const f = fv as { field?: unknown; value?: unknown };
          const def = scope.fields.find((x) => typeof f.field === 'string' && (x.name.toLowerCase() === f.field.trim().toLowerCase() || x.id === f.field));
          if (!def || typeof f.value !== 'string') continue;
          const checked = parseFieldValue(def, f.value);
          if (checked.ok && checked.value !== null) {
            fields[def.id] = checked.value;
            saidValues.push(f.value);
          }
        }
      }
      const off = ungrounded(`${title}\n${description ?? ''}\n${saidValues.join('\n')}`, grounds);
      tasks.push({ title, description, projectId, assigneeIds, dueDate, priority, fields, warnings: off.length ? [`Check the numbers: ${off.slice(0, 5).join(', ')} isn’t in the message.`] : [] });
    }
    if (!tasks.length) return plain('AI found no tasks in it — each line became a task instead. Check them before creating.');
    return { ...base, source: 'ai', note: null, tasks };
  }

  /** Create the ticked rows, each through the New task pipeline as the person; one that fails doesn't stop the rest. */
  async function createFromInbox(viewer: DailyViewer, input: { source: 'text' | 'photo'; tasks: InboxRow[] }, ip?: string | null) {
    await need('inboxToTasks');
    const actor = { id: viewer.userId, roles: viewer.roles };
    const created: { id: string; key: string; title: string; projectId: string }[] = [];
    const failed: { index: number; title: string; message: string }[] = [];
    const note = input.source === 'photo' ? 'Created from a photo with AI' : 'Created from pasted text with AI';
    // Only the person's open projects (an archived project is read-only; one they can't see is refused too).
    const open = new Set((await deps.projectsFor(viewer)).map((p) => p.id));
    for (const [index, row] of input.tasks.slice(0, MAX_INBOX_TASKS).entries()) {
      try {
        if (!open.has(row.projectId)) throw new ValidationError('Choose one of your open projects.');
        const columnId = await deps.firstColumn(row.projectId);
        if (!columnId) throw new ValidationError('This project has no columns yet.');
        const task = await deps.createTask(actor, {
          title: row.title.trim(),
          ...(row.description ? { description: row.description } : {}),
          projectId: row.projectId,
          columnId,
          ...(row.priority && PRIORITIES.includes(row.priority) ? { priority: row.priority } : {}),
          ...(row.dueDate && isDay(row.dueDate) ? { dueDate: row.dueDate } : {}),
          assigneeIds: row.assigneeIds,
        });
        created.push(task);
        if (row.fields && Object.keys(row.fields).length && deps.setFields) {
          await deps.setFields(task.id, row.fields, viewer.userId).catch((err) => logError('inbox to tasks (custom fields)', err));
        }
        await deps.audit
          ?.record({ userId: viewer.userId, ip: ip ?? null, module: 'ai', action: 'ai.inbox.create', entityId: task.id, oldValue: null, newValue: { note, key: task.key, title: task.title, projectId: task.projectId } })
          .catch((err) => logError('inbox to tasks (audit)', err));
      } catch (err) {
        if (!(err instanceof HttpError)) logError('inbox to tasks (creating a task)', err);
        failed.push({ index, title: row.title, message: err instanceof HttpError ? err.message : 'This task couldn’t be created. Try again.' });
      }
    }
    return { created, failed };
  }

  // ── Smart reply ──────────────────────────────────────────────────────────

  async function smartReply(viewer: DailyViewer, taskId: string, commentId: string, signal?: AbortSignal): Promise<{ text: string | null; source: 'ai' | 'none'; note: string | null }> {
    await need('smartReply');
    if (!(await deps.canViewTask(viewer, taskId))) throw new NotFoundError('Task not found.');
    const all = await deps.comments(taskId);
    const target = all.find((c) => c.id === commentId);
    if (!target) throw new NotFoundError('Comment not found.');
    if (!(await model.ready().catch(() => false))) return { text: null, source: 'none', note: 'AI isn’t set up — write your reply.' };
    const rootId = target.parentId ?? target.id;
    const thread = all.filter((c) => c.id === rootId || c.parentId === rootId).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const upTo = thread.slice(0, thread.findIndex((c) => c.id === commentId) + 1).slice(-8);
    const names = await deps.userNames([...new Set([...upTo.map((c) => c.userId), viewer.userId])]);
    const who = (c: CommentLike) => (c.fromClient && c.clientAuthor ? `${c.clientAuthor.name} (client)` : names.get(c.userId) || 'Someone');
    const details = catchUpFactsOf(await tools.run(viewer, 'task_details', { task: `task:${taskId}` }));
    if (!details) throw new NotFoundError('Task not found.');
    const facts = [
      `Task: ${details.key} ${details.title}; status ${details.status ?? 'unknown'}${details.due ? `; due ${details.due}` : ''}; assigned to ${details.assignees || 'nobody'}`,
      `Checklist: ${details.checklist.done} of ${details.checklist.total} done`,
      `Conversation (oldest first):\n${upTo.map((c) => `${c.id === commentId ? '>>> ' : '- '}${who(c)}: ${cut(c.body, 1200)}`).join('\n')}`,
    ].join('\n');
    try {
      const answer = await model.ask(
        {
          system: [
            `You suggest a reply for ${names.get(viewer.userId) || 'the person'} to the comment marked >>> on a work task.`,
            'One to three short, polite sentences. Reply in the SAME language as the marked comment (Arabic stays Arabic).',
            'Use only facts given; never promise dates, numbers or task numbers that are not in them. No greeting line and no signature.',
            'Reply with ONLY JSON: {"reply": string}.',
          ].join(' '),
          prompt: facts,
          maxTokens: 400,
          schema: REPLY_SCHEMA,
          feature: 'smart reply',
          signal,
        },
        viewer,
      );
      const reply = typeof parseJsonObject(answer).reply === 'string' ? (parseJsonObject(answer).reply as string).trim() : '';
      if (!reply) return { text: null, source: 'none', note: 'AI had no suggestion — write your reply.' };
      const off = ungrounded(reply, groundsOf([facts, todayKey(timeZone, now())]));
      if (off.length) return { text: null, source: 'none', note: 'AI’s suggestion named numbers that aren’t on the task — write your reply.' };
      return { text: cut(reply, 2000), source: 'ai', note: null };
    } catch (err) {
      const t = aiTrouble(err);
      if (t.log) logError('smart reply', err);
      if (err instanceof AiRateLimitedError) throw err;
      return { text: null, source: 'none', note: t.note.replace('here are the facts', 'write your reply') };
    }
  }

  // ── Catch me up ──────────────────────────────────────────────────────────

  async function catchUp(viewer: DailyViewer, taskId: string, signal?: AbortSignal): Promise<{ where: string; next: string[]; risks: string[]; source: 'ai' | 'facts'; note: string | null; facts: CatchUpFacts }> {
    await need('catchUp');
    if (!(await deps.canViewTask(viewer, taskId))) throw new NotFoundError('Task not found.');
    const facts = catchUpFactsOf(await tools.run(viewer, 'task_details', { task: `task:${taskId}` }));
    if (!facts) throw new NotFoundError('Task not found.');
    const plain = (note: string | null) => ({ ...plainCatchUp(facts), source: 'facts' as const, note, facts });
    if (!(await model.ready().catch(() => false))) return plain('AI isn’t set up — here are the facts.');
    const today = todayKey(timeZone, now());
    const language = await languageOf(viewer.userId);
    const text = catchUpFactsText(facts, today);
    try {
      const answer = await model.ask(
        {
          system: [
            'Catch a colleague up on a work task: "Where are we and what\'s next?".',
            'where: two or three sentences on where it stands. next: up to 5 short next steps. risks: up to 3 short risks (empty if none).',
            'Use only the facts given; every name, number and task number must come from them. ' + LANGUAGE[language] + '',
            'Reply with ONLY JSON: {"where": string, "next": string[], "risks": string[]}.',
          ].join(' '),
          prompt: text,
          maxTokens: 700,
          schema: CATCH_UP_SCHEMA,
          feature: 'catch me up',
          signal,
        },
        viewer,
      );
      const o = parseJsonObject(answer);
      const where = typeof o.where === 'string' ? cut(o.where.trim(), 1200) : '';
      const next = strings(o.next, 5, 300);
      const risks = strings(o.risks, 3, 300);
      if (!where) return plain('AI had nothing to add — here are the facts.');
      if (ungrounded([where, ...next, ...risks].join('\n'), groundsOf([text])).length) return plain('AI’s summary named numbers that aren’t on the task, so here are the facts.');
      return { where, next, risks, source: 'ai', note: null, facts };
    } catch (err) {
      const t = aiTrouble(err);
      if (t.log) logError('catch me up', err);
      return plain(t.note);
    }
  }

  return { status, brief, briefSentence, sentenceFor, prepByMeeting, todaysMeetingsFor, prepareBriefs, briefJobHandler, proposeInbox, createFromInbox, smartReply, catchUp };
}

export type AiDailyService = ReturnType<typeof createAiDailyService>;

/** The four switches from system settings: on unless set to false. */
export async function readSwitches(get: (key: string) => Promise<unknown>): Promise<Record<AiDailyFeature, boolean>> {
  const out = {} as Record<AiDailyFeature, boolean>;
  await Promise.all(AI_DAILY_FEATURES.map(async (f) => (out[f] = (await get(FEATURE_SETTING[f]).catch(() => undefined)) !== false)));
  return out;
}
