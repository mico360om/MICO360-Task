import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { ConflictError, ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/http-errors';
import { todayKey } from '../../lib/due-date';
import type { AiJobHandler, AiJobRunner } from '../ai-jobs/ai-job-runner';
import type { AiJobError, AiJobRecord, AiJobStore } from '../ai-jobs/ai-job-store';
import type { ChatCall } from '../ai/ai-feature-service';
import { parseJsonObject } from '../ai/ai-feature-service';
import { ACTION_ITEMS_SCHEMA, PREP_BRIEF_SCHEMA, SCHEDULE_REQUEST_SCHEMA } from '../ai/ai-schemas';
import { actionSuggestionPrompt, readAiSuggestions, ruleSuggestions, type ActionSuggestion } from './action-suggestions';
import { foldedWords } from './meeting-ai-words';
import type { MeetingAiSettings } from './meeting-ai-settings';
import type { MeetingScheduler } from './meeting-scheduler';
import { PREP_BRIEF_JOB, localeOf, prepBriefPrompt, readBriefSummary, type BriefLocale, type BriefReader, type PrepBriefs, type PrepFacts } from './prep-brief';
import type { SuggestionData } from './prisma-ai-meetings';

/**
 * AI for meetings (lane C, 16 Dec 2026; docs/superpowers/specs/2026-12-16-ai-meetings-design.md): action items from
 * notes, the prep brief, smart scheduling. Facts are gathered with the asker's own permissions; the AI answers in
 * strict schemas and is checked again; rules answer when AI is off or fails; slow AI work runs as background AI jobs;
 * nothing is saved without a click; every AI run and every item made from a suggestion is in the meeting's History.
 */

export const MEETING_ACTIONS_JOB = 'meeting-actions' as const;
const FAILED = 'The AI couldn’t finish. Try again, or use the suggestions below.';

export interface AiMeetingsAi {
  chat(input: ChatCall, requester?: { userId: string; roles?: string[] }): Promise<string>;
  chatReady(): Promise<boolean>;
  checkLimits(userId: string): Promise<void>;
}

export interface CreateFromSuggestion {
  text: string;
  ownerId: string | null;
  due: string | null;
  noteId: string | null;
  makeTask: boolean;
}

export interface AiMeetingsDeps {
  guard: AuthGuard;
  settings(): Promise<MeetingAiSettings>;
  /** 'full' (may work on its notes), 'invitee' or null (can't open it). */
  viewOf(userId: string, roles: string[], meetingId: string): Promise<'full' | 'invitee' | null>;
  suggestionData(meetingId: string): Promise<SuggestionData | null>;
  /** Make the action item (and its task): see createSuggestedAction. */
  createAction(viewer: { id: string; roles: string[] }, data: SuggestionData, input: CreateFromSuggestion): Promise<{ actionItem: { id: string }; task: { id: string; key: string } | null; taskError?: string }>;
  ai: AiMeetingsAi;
  jobs: Pick<AiJobRunner, 'register' | 'enqueue' | 'watch'>;
  jobStore: Pick<AiJobStore, 'latest' | 'active'>;
  prepBriefs: PrepBriefs;
  reader(userId: string): Promise<BriefReader | null>;
  scheduler: MeetingScheduler;
  /** The meeting's History (audit log). */
  history?: { record(entry: { meetingId: string; actorId: string; action: string; newValue?: unknown }): Promise<void> };
  audit?: { record(entry: { userId: string; action: string; module: string; entityId?: string | null; newValue?: unknown }): Promise<unknown> };
  timeZone: string;
  now?: () => Date;
}

const id = z.string().min(1).max(64);
const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const createBody = z.object({
  text: z.string().trim().min(3).max(300),
  ownerId: id.nullable().optional(),
  due: dayString.nullable().optional(),
  noteId: id.nullable().optional(),
  makeTask: z.boolean().optional(),
});
const scheduleBody = z.object({
  text: z.string().trim().max(500),
  peopleIds: z.array(id).max(50).default([]),
  minutes: z.number().int().min(5).max(720).optional(),
  projectId: id.optional(),
  companyId: id.optional(),
  excludeMeetingId: id.optional(),
});

const describe = (err: unknown): AiJobError =>
  err instanceof HttpError && err.status < 500 ? { message: err.message, code: err.code, status: err.status } : { message: FAILED, code: null, status: 500 };

/** A job as the page reads it. */
function jobView(job: AiJobRecord | null) {
  if (!job) return null;
  return { id: job.id, status: job.status, error: job.status === 'FAILED' ? (job.error?.message ?? FAILED) : null, finishedAt: job.finishedAt?.toISOString() ?? null };
}

export async function registerAiMeetingRoutes(app: FastifyInstance, deps: AiMeetingsDeps): Promise<void> {
  const { guard } = deps;
  const now = deps.now ?? (() => new Date());
  const viewer = (req: FastifyRequest) => ({ id: req.user!.id, roles: req.user!.roles ?? [] });
  const keep = (meetingId: string, actorId: string, action: string, newValue?: unknown) => deps.history?.record({ meetingId, actorId, action, newValue }).catch(() => {});

  async function fullView(req: FastifyRequest, meetingId: string): Promise<void> {
    const v = viewer(req);
    const view = await deps.viewOf(v.id, v.roles, meetingId);
    if (!view) throw new NotFoundError('Meeting not found.');
    if (view !== 'full') throw new ForbiddenError('You do not have access to this meeting.');
  }
  async function switchedOn(which: keyof Pick<MeetingAiSettings, 'actionItems' | 'prepBrief' | 'smartScheduling'>): Promise<void> {
    if (!(await deps.settings())[which]) throw new HttpError('An administrator has turned this off (System Settings → AI).', 'FEATURE_OFF', 403);
  }
  async function aiReady(userId: string): Promise<void> {
    if (!(await deps.ai.chatReady())) throw new ValidationError('AI is not configured yet — an admin needs to add a provider and enable a chat model in AI Management.');
    await deps.ai.checkLimits(userId);
  }

  // ── Background jobs ──
  deps.jobs.register(MEETING_ACTIONS_JOB, {
    async run(job, signal) {
      const data = job.input.data as SuggestionData;
      const { system, prompt } = actionSuggestionPrompt(data);
      const text = await deps.ai.chat(
        { system, prompt, maxTokens: 1500, schema: ACTION_ITEMS_SCHEMA, signal, idempotencyKey: `tasks-actions-${job.id}`, feature: 'meeting action items' },
        { userId: job.requestedById, roles: (job.input.roles as string[]) ?? [] },
      );
      return { items: readAiSuggestions(parseJsonObject(text), data) };
    },
    async save() {
      return { outcome: 'OFFERED' };
    },
    describe,
  } satisfies AiJobHandler);

  deps.jobs.register(PREP_BRIEF_JOB, {
    async run(job, signal) {
      const facts = job.input.facts as PrepFacts;
      const locale = localeOf(job.input.locale as string);
      const { system, prompt } = prepBriefPrompt(facts, locale);
      // The morning sweep's jobs are the site's own (no one's daily limit); one asked for on the page counts for its asker.
      const who = job.input.morning ? undefined : { userId: job.requestedById, roles: (job.input.roles as string[]) ?? [] };
      const text = await deps.ai.chat({ system, prompt, maxTokens: 500, schema: PREP_BRIEF_SCHEMA, signal, idempotencyKey: `tasks-brief-${job.id}`, user: job.requestedById, feature: 'prep brief' }, who);
      const summary = readBriefSummary(parseJsonObject(text));
      if (!summary) throw new ValidationError('The AI didn’t write a summary. The facts below are complete.');
      return { summary };
    },
    async save() {
      return { outcome: 'OFFERED' };
    },
    describe,
  } satisfies AiJobHandler);

  /** The AI suggestions job of a meeting and person: its view and (done) its items still not on the meeting. */
  async function aiSuggestions(meetingId: string, userId: string, existing: string[]) {
    const job = await deps.jobStore.latest(MEETING_ACTIONS_JOB, `${meetingId}:${userId}`);
    const there = new Set(existing.map(foldedWords));
    const items = job?.status === 'DONE' ? (((job.result as { items?: ActionSuggestion[] })?.items ?? []).filter((s) => !there.has(foldedWords(s.text)))) : [];
    return { job: jobView(job), items };
  }

  // ── Which features are on (any signed-in person: the pages ask before showing a button) ──
  app.get('/meetings/ai-features', { preHandler: guard.authenticate }, async () => {
    const s = await deps.settings();
    return { data: { actionItems: s.actionItems, prepBrief: s.prepBrief, smartScheduling: s.smartScheduling, aiReady: await deps.ai.chatReady().catch(() => false) } };
  });

  // ── 9 · Action items from notes ──
  app.get('/meetings/:id/action-suggestions', { preHandler: guard.authenticate }, async (req) => {
    const { id: meetingId } = req.params as { id: string };
    await fullView(req, meetingId);
    await switchedOn('actionItems');
    const data = await deps.suggestionData(meetingId);
    if (!data) throw new NotFoundError('Meeting not found.');
    return { data: { rules: ruleSuggestions(data), ai: await aiSuggestions(meetingId, req.user!.id, data.existing), people: data.people.map((p) => ({ id: p.id, name: p.name })), canMakeTasks: !!data.meeting.projectId } };
  });

  app.post('/meetings/:id/action-suggestions/ai', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id: meetingId } = req.params as { id: string };
    await fullView(req, meetingId);
    await switchedOn('actionItems');
    const data = await deps.suggestionData(meetingId);
    if (!data) throw new NotFoundError('Meeting not found.');
    if (!data.notes.some((n) => n.text.trim())) throw new ValidationError('There are no notes to read yet.');
    await aiReady(req.user!.id);
    const v = viewer(req);
    const { job, joined } = await deps.jobs.enqueue({ kind: MEETING_ACTIONS_JOB, subjectId: `${meetingId}:${v.id}`, meetingId, requestedById: v.id, input: { data, roles: v.roles }, watched: true });
    if (!joined) await keep(meetingId, v.id, 'ai.actions.suggested', { notes: data.notes.length });
    return reply.status(202).send({ data: jobView(job) });
  });

  app.get('/meetings/:id/action-suggestions/ai', { preHandler: guard.authenticate }, async (req) => {
    const { id: meetingId } = req.params as { id: string };
    await fullView(req, meetingId);
    const data = await deps.suggestionData(meetingId);
    if (!data) throw new NotFoundError('Meeting not found.');
    await deps.jobs.watch(MEETING_ACTIONS_JOB, `${meetingId}:${req.user!.id}`);
    return { data: await aiSuggestions(meetingId, req.user!.id, data.existing) };
  });

  app.post('/meetings/:id/action-suggestions/create', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id: meetingId } = req.params as { id: string };
    await fullView(req, meetingId);
    await switchedOn('actionItems');
    const body = createBody.parse(req.body);
    const data = await deps.suggestionData(meetingId);
    if (!data) throw new NotFoundError('Meeting not found.');
    if (body.ownerId && !data.people.some((p) => p.id === body.ownerId)) throw new ValidationError('The owner must be someone in this meeting.');
    if (body.noteId && !data.notes.some((n) => n.id === body.noteId)) throw new ValidationError('That note isn’t on this meeting.');
    if (data.existing.some((e) => foldedWords(e) === foldedWords(body.text))) throw new ConflictError('This is already one of the meeting’s action items.', 'ALREADY_ADDED');
    const v = viewer(req);
    const made = await deps.createAction(v, data, { text: body.text, ownerId: body.ownerId ?? null, due: body.due ?? null, noteId: body.noteId ?? null, makeTask: body.makeTask !== false });
    await keep(meetingId, v.id, 'action.added', { description: body.text, assigneeId: body.ownerId ?? null, fromSuggestion: true, taskKey: made.task?.key ?? null });
    return reply.status(201).send({ data: made });
  });

  // ── 10 · Prep brief ──
  async function briefOf(req: FastifyRequest, meetingId: string) {
    const v = viewer(req);
    const r = await deps.reader(v.id);
    const reader: BriefReader = { id: v.id, roles: v.roles, locale: r?.locale ?? 'en' };
    const brief = await deps.prepBriefs.briefFor(reader, meetingId);
    if (!brief) throw new NotFoundError('There is no prep brief for this meeting.');
    const job = await deps.jobStore.latest(PREP_BRIEF_JOB, brief.subject);
    return { brief, reader, job };
  }

  app.get('/meetings/:id/prep-brief', { preHandler: guard.authenticate }, async (req) => {
    const { id: meetingId } = req.params as { id: string };
    await fullView(req, meetingId);
    await switchedOn('prepBrief');
    const { brief, job } = await briefOf(req, meetingId);
    return { data: { ...brief, ai: jobView(job) } };
  });

  app.post('/meetings/:id/prep-brief/ai', { preHandler: guard.authenticate }, async (req, reply) => {
    const { id: meetingId } = req.params as { id: string };
    await fullView(req, meetingId);
    await switchedOn('prepBrief');
    const { brief, reader } = await briefOf(req, meetingId);
    if (brief.empty) throw new ValidationError('There is nothing open to summarize.');
    if (brief.summary) return reply.status(200).send({ data: { status: 'DONE' } });
    await aiReady(reader.id);
    const { job, joined } = await deps.jobs.enqueue({ kind: PREP_BRIEF_JOB, subjectId: brief.subject, meetingId, requestedById: reader.id, input: { facts: brief.facts, locale: reader.locale, roles: reader.roles }, watched: true });
    if (!joined) await keep(meetingId, reader.id, 'ai.brief.summary', { locale: reader.locale });
    return reply.status(202).send({ data: jobView(job) });
  });

  /** For the Morning brief / daily email lane: my prep briefs for a day (default today, company calendar). */
  app.get('/me/prep-briefs', { preHandler: guard.authenticate }, async (req) => {
    const q = z.object({ date: dayString.optional() }).parse(req.query ?? {});
    if (!(await deps.settings()).prepBrief) return { data: [] };
    return { data: await deps.prepBriefs.prepBriefsForUserOnDate(req.user!.id, q.date ?? todayKey(deps.timeZone, now())) };
  });

  // ── 12 · Smart scheduling ──
  app.post('/meetings/schedule-suggest', { preHandler: guard.authenticate, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    await switchedOn('smartScheduling');
    const body = scheduleBody.parse(req.body);
    const v = viewer(req);
    if (body.excludeMeetingId && (await deps.viewOf(v.id, v.roles, body.excludeMeetingId)) !== 'full') throw new NotFoundError('Meeting not found.');
    const result = await deps.scheduler.suggest(v, { ...body, peopleIds: body.peopleIds });
    await deps.audit
      ?.record({ userId: v.id, action: 'ai.schedule.suggested', module: 'ai', entityId: body.excludeMeetingId ?? null, newValue: { parsedBy: result.parsedBy, people: result.people.length, options: result.options.length, room: result.roomWanted } })
      .catch(() => {});
    return { data: result };
  });
}

/** The scheduling request, read by the AI into SCHEDULE_REQUEST_SCHEMA (the scheduler checks it and matches names). */
export function scheduleReader(ai: AiMeetingsAi) {
  return async (text: string, ctx: { today: string; weekStart: number; weekday: string; viewer: { id: string; roles: string[] } }, signal: AbortSignal): Promise<unknown> => {
    if (!(await ai.chatReady())) throw new Error('AI off');
    const system = [
      'You read a request to find a meeting time. Reply with ONLY JSON matching the schema; never invent anything the request does not say.',
      'people: the names of people as written (any language). minutes: the length when said, else null.',
      `fromDay/toDay: the days to look in, YYYY-MM-DD, counted from today ${ctx.today} (${ctx.weekday}); the company week starts on ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][ctx.weekStart]}. null when not said.`,
      'earliest/latest: HH:MM limits when said ("morning" = latest 12:00, "afternoon" = earliest 12:00). weekdays: 0=Sunday … 6=Saturday when said, else null.',
      'room: true when a room is wanted. equipment: what the room must have, in English single words (screen, projector, whiteboard, camera, phone). seats: when a number of seats or people is said.',
    ].join('\n');
    const answer = await ai.chat({ system, prompt: `Request: ${text}`, maxTokens: 400, schema: SCHEDULE_REQUEST_SCHEMA, signal, feature: 'schedule a meeting' }, { userId: ctx.viewer.id, roles: ctx.viewer.roles });
    return parseJsonObject(answer);
  };
}

export interface SuggestedActionDeps {
  actionItems: { addItem(meetingId: string | null, createdById: string, input: { description: string; assigneeId?: string | null; dueDate?: Date | null; sourceNoteId?: string | null; projectId?: string | null; taskId?: string | null; priority?: 'NORMAL' }): Promise<{ id: string }> };
  taskService: { createTask(input: { title: string; description?: string | null; projectId: string; columnId: string; createdById: string; meetingId?: string | null; dueDate?: Date | null }): Promise<{ id: string; key: string; dueDate?: Date | null }> };
  columnService: { listColumns(projectId: string): Promise<Array<{ id: string; position: number; enabled: boolean }>> };
  assignees?: { assignUsers(taskId: string, userIds: string[], actorId?: string): Promise<unknown> };
  /** May this person add tasks to this project? */
  canUseProject(viewer: { id: string; roles: string[] }, projectId: string): Promise<boolean>;
}

/**
 * Create from a suggestion (one click): a board task in the meeting's project — linked to the meeting (tasks.meetingId),
 * assigned to the owner, due on the day — when the meeting has a project the person may add tasks to and they want one;
 * then the meeting's action item, linked to the task. A task that can't be made never stops the action item.
 */
export function createSuggestedAction(deps: SuggestedActionDeps) {
  return async (viewer: { id: string; roles: string[] }, data: SuggestionData, input: CreateFromSuggestion) => {
    const dueDate = input.due ? new Date(`${input.due}T00:00:00.000Z`) : null;
    const projectId = data.meeting.projectId;
    let task: { id: string; key: string } | null = null;
    let taskError: string | undefined;
    if (input.makeTask && projectId) {
      if (!(await deps.canUseProject(viewer, projectId))) taskError = 'You can’t add tasks to this meeting’s project, so only the action item was made.';
      else {
        const columns = (await deps.columnService.listColumns(projectId)).filter((c) => c.enabled).sort((a, b) => a.position - b.position);
        if (!columns[0]) taskError = 'The project has no column for new tasks, so only the action item was made.';
        else {
          const made = await deps.taskService.createTask({
            title: input.text,
            description: `From the meeting “${data.meeting.title}” (suggested from its notes).`,
            projectId,
            columnId: columns[0].id,
            createdById: viewer.id,
            meetingId: data.meeting.id,
            dueDate,
          });
          task = { id: made.id, key: made.key };
          if (input.ownerId && deps.assignees) await deps.assignees.assignUsers(made.id, [input.ownerId], viewer.id).catch(() => { taskError = 'The task was made but couldn’t be assigned.'; });
        }
      }
    }
    const actionItem = await deps.actionItems.addItem(data.meeting.id, viewer.id, {
      description: input.text,
      assigneeId: input.ownerId,
      dueDate,
      sourceNoteId: input.noteId,
      projectId,
      taskId: task?.id ?? null,
      priority: 'NORMAL',
    });
    return { actionItem: { id: actionItem.id }, task, ...(taskError ? { taskError } : {}) };
  };
}

/** The morning sweep (owner's decision): today's prep briefs' AI summaries, written early, one job per facts + language. */
export async function runPrepBriefMorning(deps: {
  settings(): Promise<MeetingAiSettings>;
  ai: Pick<AiMeetingsAi, 'chatReady'>;
  prepBriefs: PrepBriefs;
  jobs: Pick<AiJobRunner, 'enqueue'>;
  jobStore: Pick<AiJobStore, 'latest'>;
  limit?: number;
}): Promise<number> {
  if (!(await deps.settings()).prepBrief || !(await deps.ai.chatReady().catch(() => false))) return 0;
  const work = await deps.prepBriefs.morningWork(deps.limit ?? 30, async (subject) => !!(await deps.jobStore.latest(PREP_BRIEF_JOB, subject)));
  for (const w of work) {
    await deps.jobs.enqueue({ kind: PREP_BRIEF_JOB, subjectId: w.subject, meetingId: w.facts.meeting.id, requestedById: w.userId, input: { facts: w.facts, locale: w.locale satisfies BriefLocale, morning: true } });
  }
  return work.length;
}

/** Is the prep brief on for a meeting of this company? */
export const prepBriefOnFor = (s: MeetingAiSettings, companyId: string | null) => s.prepBrief && !(companyId && s.prepBriefOffCompanies.includes(companyId));

/** The cached AI summary of a prep brief subject (a finished job). */
export const cachedBriefSummary = (store: Pick<AiJobStore, 'latest'>) => async (subject: string) => {
  const job = await store.latest(PREP_BRIEF_JOB, subject);
  return job?.status === 'DONE' ? readBriefSummary(job.result) : null;
};
