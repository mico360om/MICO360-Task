import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createAiJobRunner } from '../ai-jobs/ai-job-runner';
import { createMemoryAiJobStore } from '../ai-jobs/ai-job-store';
import { cachedBriefSummary, createSuggestedAction, prepBriefOnFor, runPrepBriefMorning, type AiMeetingsAi } from './ai-meetings-routes';
import { DEFAULT_MEETING_AI, type MeetingAiSettings } from './meeting-ai-settings';
import { createPrepBriefs, type PrepBriefStore } from './prep-brief';
import type { SuggestionData } from './prisma-ai-meetings';

const tokenService = createTokenService({
  accessSecret: 'aim-access',
  refreshSecret: 'aim-refresh',
  accessTtl: 900,
  refreshTtl: 1000,
  refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
});
const authService = createAuthService({
  users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
  maxAttempts: 5,
});

const data = (): SuggestionData => ({
  meeting: { id: 'm1', title: 'Site sync', projectId: 'p1', organizerId: 'u-org' },
  title: 'Site sync',
  meetingDay: '2026-12-15',
  people: [{ id: 'u-org', name: 'Hana Ali' }, { id: 'u-omar', name: 'Omar Haddad' }],
  notes: [{ id: 'n1', text: 'Omar – send the drawings – Thursday', type: 'DISCUSSION', taskId: null }],
  existing: ['Book the crane'],
  agenda: [],
});

const briefStore: PrepBriefStore = {
  meeting: async (id) => (id === 'm1' ? { id: 'm1', title: 'Site sync', startAt: new Date('2026-12-17T06:00:00Z'), timeZone: 'Asia/Muscat', status: 'SCHEDULED', projectId: 'p1', projectName: 'Tower A', organizerId: 'u-org', companyId: 'c1' } : null),
  previousMeeting: async () => ({ id: 'm0', title: 'Site sync', startAt: new Date('2026-12-10T06:00:00Z') }),
  openActionItems: async () => [{ id: 'a1', text: 'Send the drawings', assigneeId: null, dueDate: null }],
  decisions: async () => [],
  overdueTasks: async () => [],
  meetingsOf: async () => ['m1'],
  meetingsBetween: async () => [{ id: 'm1', userIds: ['u-org'] }],
  names: async () => new Map(),
};

async function makeApp(opts: { settings?: Partial<MeetingAiSettings>; view?: 'full' | 'invitee' | null; aiAnswer?: string; ready?: boolean } = {}) {
  const store = createMemoryAiJobStore();
  const jobs = createAiJobRunner({ store, retryDelaysMs: [] });
  const chat = vi.fn(async () => opts.aiAnswer ?? '{"items":[{"text":"Send the drawings","ownerId":"u-omar","due":"2026-12-17","noteNumber":1}]}');
  const ai: AiMeetingsAi = { chat, chatReady: async () => opts.ready ?? true, checkLimits: async () => {} };
  const settings = { ...DEFAULT_MEETING_AI, ...opts.settings };
  const createAction = vi.fn(async () => ({ actionItem: { id: 'ai1' }, task: { id: 't1', key: 'TWR-1' } }));
  const history = { record: vi.fn(async () => {}) };
  const audit = { record: vi.fn(async () => ({})) };
  const reader = async (id: string) => ({ id, roles: ['EMPLOYEE'], locale: 'en' as const });
  const prepBriefs = createPrepBriefs({
    store: briefStore,
    canViewMeeting: async () => true,
    canSeeProject: async () => true,
    reader,
    enabled: async (m) => prepBriefOnFor(settings, m.companyId),
    cachedSummary: cachedBriefSummary(store),
    timeZone: 'Asia/Muscat',
    now: () => new Date('2026-12-17T02:00:00Z'),
  });
  const scheduler = { suggest: vi.fn(async () => ({ parsedBy: 'rules' as const, request: {} as never, minutes: 60, people: [], unmatched: [], roomsOn: true, roomWanted: false, options: [], note: null })) };
  const app = await buildApp({
    authService,
    tokenService,
    aiMeetings: {
      settings: async () => settings,
      viewOf: async () => (opts.view === undefined ? 'full' : opts.view),
      suggestionData: async (id) => (id === 'm1' ? data() : null),
      createAction,
      ai,
      jobs,
      jobStore: store,
      prepBriefs,
      reader,
      scheduler,
      history,
      audit,
      timeZone: 'Asia/Muscat',
    },
  });
  const headers = { authorization: `Bearer ${(await tokenService.issueTokens({ id: 'u-org', roles: ['EMPLOYEE'] })).accessToken}` };
  return { app, headers, jobs, chat, createAction, history, audit, scheduler, store };
}

describe('AI for meetings routes', () => {
  it('says which features are on', async () => {
    const { app, headers } = await makeApp({ settings: { smartScheduling: false } });
    const r = await app.inject({ method: 'GET', url: '/api/v1/meetings/ai-features', headers });
    expect(r.json().data).toEqual({ actionItems: true, prepBrief: true, smartScheduling: false, aiReady: true });
    await app.close();
  });

  it('gives the rule suggestions, then the AI’s from a background job', async () => {
    const { app, headers, jobs, chat, history } = await makeApp();
    const r = await app.inject({ method: 'GET', url: '/api/v1/meetings/m1/action-suggestions', headers });
    expect(r.statusCode).toBe(200);
    expect(r.json().data.rules).toEqual([expect.objectContaining({ text: 'Send the drawings', ownerId: 'u-omar', due: '2026-12-17' })]);
    expect(r.json().data.ai).toEqual({ job: null, items: [] });

    const start = await app.inject({ method: 'POST', url: '/api/v1/meetings/m1/action-suggestions/ai', headers });
    expect(start.statusCode).toBe(202);
    await jobs.idle();
    expect(chat).toHaveBeenCalledTimes(1);
    const read = await app.inject({ method: 'GET', url: '/api/v1/meetings/m1/action-suggestions/ai', headers });
    expect(read.json().data.job.status).toBe('DONE');
    expect(read.json().data.items).toEqual([expect.objectContaining({ text: 'Send the drawings', ownerId: 'u-omar', source: 'ai', noteId: 'n1' })]);
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ai.actions.suggested', meetingId: 'm1' }));
    await app.close();
  });

  it('refuses the AI when it isn’t set up, an invitee, someone who can’t open it, and a switched-off feature', async () => {
    const off = await makeApp({ ready: false });
    expect((await off.app.inject({ method: 'POST', url: '/api/v1/meetings/m1/action-suggestions/ai', headers: off.headers })).statusCode).toBe(400);
    await off.app.close();
    const invitee = await makeApp({ view: 'invitee' });
    expect((await invitee.app.inject({ method: 'GET', url: '/api/v1/meetings/m1/action-suggestions', headers: invitee.headers })).statusCode).toBe(403);
    await invitee.app.close();
    const none = await makeApp({ view: null });
    expect((await none.app.inject({ method: 'GET', url: '/api/v1/meetings/m1/prep-brief', headers: none.headers })).statusCode).toBe(404);
    await none.app.close();
    const switched = await makeApp({ settings: { actionItems: false } });
    expect((await switched.app.inject({ method: 'GET', url: '/api/v1/meetings/m1/action-suggestions', headers: switched.headers })).statusCode).toBe(403);
    await switched.app.close();
  });

  it('creates from a suggestion only on a click, never twice, owner from the meeting', async () => {
    const { app, headers, createAction, history } = await makeApp();
    const ok = await app.inject({ method: 'POST', url: '/api/v1/meetings/m1/action-suggestions/create', headers, payload: { text: 'Send the drawings', ownerId: 'u-omar', due: '2026-12-17', noteId: 'n1' } });
    expect(ok.statusCode).toBe(201);
    expect(createAction).toHaveBeenCalledWith({ id: 'u-org', roles: ['EMPLOYEE'] }, expect.anything(), { text: 'Send the drawings', ownerId: 'u-omar', due: '2026-12-17', noteId: 'n1', makeTask: true });
    expect(history.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'action.added', newValue: expect.objectContaining({ fromSuggestion: true, taskKey: 'TWR-1' }) }));
    const dup = await app.inject({ method: 'POST', url: '/api/v1/meetings/m1/action-suggestions/create', headers, payload: { text: 'book the crane.' } });
    expect(dup.statusCode).toBe(409);
    const stranger = await app.inject({ method: 'POST', url: '/api/v1/meetings/m1/action-suggestions/create', headers, payload: { text: 'Call them', ownerId: 'u-x' } });
    expect(stranger.statusCode).toBe(400);
    await app.close();
  });

  it('serves the prep brief, writes its AI summary once, and the morning list', async () => {
    const { app, headers, jobs, chat } = await makeApp({ aiAnswer: '{"summary":"One action item is still open."}' });
    const r = await app.inject({ method: 'GET', url: '/api/v1/meetings/m1/prep-brief', headers });
    expect(r.statusCode).toBe(200);
    expect(r.json().data).toEqual(expect.objectContaining({ summary: null, empty: false, ai: null }));
    expect(r.json().data.text).toMatch(/1 open action item/);
    expect((await app.inject({ method: 'POST', url: '/api/v1/meetings/m1/prep-brief/ai', headers })).statusCode).toBe(202);
    await jobs.idle();
    const again = await app.inject({ method: 'GET', url: '/api/v1/meetings/m1/prep-brief', headers });
    expect(again.json().data.summary).toBe('One action item is still open.');
    expect((await app.inject({ method: 'POST', url: '/api/v1/meetings/m1/prep-brief/ai', headers })).statusCode).toBe(200);
    expect(chat).toHaveBeenCalledTimes(1);
    const mine = await app.inject({ method: 'GET', url: '/api/v1/me/prep-briefs?date=2026-12-17', headers });
    expect(mine.json().data.map((b: { meetingId: string }) => b.meetingId)).toEqual(['m1']);
    await app.close();
  });

  it('turns the prep brief off for a company', async () => {
    const { app, headers } = await makeApp({ settings: { prepBriefOffCompanies: ['c1'] } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/meetings/m1/prep-brief', headers })).statusCode).toBe(404);
    await app.close();
  });

  it('suggests times and keeps a note in the audit log', async () => {
    const { app, headers, scheduler, audit } = await makeApp();
    const r = await app.inject({ method: 'POST', url: '/api/v1/meetings/schedule-suggest', headers, payload: { text: 'next week', peopleIds: ['u-omar'], minutes: 45 } });
    expect(r.statusCode).toBe(200);
    expect(scheduler.suggest).toHaveBeenCalledWith({ id: 'u-org', roles: ['EMPLOYEE'] }, expect.objectContaining({ text: 'next week', peopleIds: ['u-omar'], minutes: 45 }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ai.schedule.suggested', module: 'ai' }));
    await app.close();
  });
});

describe('the morning sweep', () => {
  it('starts one summary job per facts and language, only while AI and the switch are on', async () => {
    const store = createMemoryAiJobStore();
    const enqueue = vi.fn(async (j: Parameters<typeof store.create>[0]) => store.create(j, new Date()));
    const prepBriefs = createPrepBriefs({
      store: briefStore, canViewMeeting: async () => true, canSeeProject: async () => true, reader: async (id) => ({ id, roles: [], locale: 'en' }),
      enabled: async () => true, cachedSummary: async () => null, timeZone: 'Asia/Muscat', now: () => new Date('2026-12-17T02:00:00Z'),
    });
    const run = (settings: MeetingAiSettings, ready = true) => runPrepBriefMorning({ settings: async () => settings, ai: { chatReady: async () => ready }, prepBriefs, jobs: { enqueue }, jobStore: store });
    expect(await run({ ...DEFAULT_MEETING_AI, prepBrief: false })).toBe(0);
    expect(await run(DEFAULT_MEETING_AI, false)).toBe(0);
    expect(await run(DEFAULT_MEETING_AI)).toBe(1);
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'prep-brief', input: expect.objectContaining({ morning: true, locale: 'en' }) }));
    expect(await run(DEFAULT_MEETING_AI)).toBe(0);
  });
});

describe('createSuggestedAction', () => {
  const base = () => ({
    actionItems: { addItem: vi.fn(async () => ({ id: 'ai1' })) },
    taskService: { createTask: vi.fn(async () => ({ id: 't1', key: 'TWR-1' })) },
    columnService: { listColumns: vi.fn(async () => [{ id: 'c2', position: 2, enabled: true }, { id: 'c1', position: 1, enabled: true }, { id: 'c0', position: 0, enabled: false }]) },
    assignees: { assignUsers: vi.fn(async () => ({})) },
    canUseProject: vi.fn(async () => true),
  });
  const v = { id: 'u-org', roles: ['EMPLOYEE'] };
  it('makes a linked task in the first open column, assigns it, then the action item linked to it', async () => {
    const d = base();
    const out = await createSuggestedAction(d)(v, data(), { text: 'Send the drawings', ownerId: 'u-omar', due: '2026-12-17', noteId: 'n1', makeTask: true });
    expect(d.taskService.createTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Send the drawings', projectId: 'p1', columnId: 'c1', meetingId: 'm1', dueDate: new Date('2026-12-17T00:00:00.000Z') }));
    expect(d.assignees.assignUsers).toHaveBeenCalledWith('t1', ['u-omar'], 'u-org');
    expect(d.actionItems.addItem).toHaveBeenCalledWith('m1', 'u-org', expect.objectContaining({ description: 'Send the drawings', assigneeId: 'u-omar', taskId: 't1', sourceNoteId: 'n1', projectId: 'p1' }));
    expect(out).toEqual({ actionItem: { id: 'ai1' }, task: { id: 't1', key: 'TWR-1' } });
  });
  it('makes only the action item without a usable project', async () => {
    const d = { ...base(), canUseProject: vi.fn(async () => false) };
    const out = await createSuggestedAction(d)(v, data(), { text: 'X y z', ownerId: null, due: null, noteId: null, makeTask: true });
    expect(d.taskService.createTask).not.toHaveBeenCalled();
    expect(out.task).toBeNull();
    expect(out.taskError).toMatch(/only the action item/);
    const d2 = base();
    await createSuggestedAction(d2)(v, { ...data(), meeting: { ...data().meeting, projectId: null } }, { text: 'X y z', ownerId: null, due: null, noteId: null, makeTask: true });
    expect(d2.taskService.createTask).not.toHaveBeenCalled();
  });
});
