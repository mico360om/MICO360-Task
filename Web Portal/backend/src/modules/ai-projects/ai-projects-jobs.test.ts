import { describe, expect, it, vi } from 'vitest';
import type { AiJobRecord } from '../ai-jobs/ai-job-store';
import { createAiProjectsJobs } from './ai-projects-jobs';
import { planFrame } from './plan';
import type { StatusFacts } from './status-report';
import { createWeeklyRiskNotice } from './weekly-notice';
import type { AiProjectsSource } from './ai-projects-source';

const facts: StatusFacts = {
  today: '2027-01-20',
  project: { id: 'p1', name: 'Northwind', code: 'NW', number: null, status: 'ACTIVE', startDate: null, targetDate: null },
  rag: 'GREEN',
  reasons: [],
  completion: { pct: 50, done: 2, total: 4, mode: 'COUNT' },
  open: 2,
  overdue: 0,
  timeUsedPct: null,
  risks: [],
  late: [],
  next: [],
  doneLately: [],
};
const job = (kind: AiJobRecord['kind'], input: unknown): AiJobRecord => ({ id: 'j1', kind, requestedById: 'u1', input } as unknown as AiJobRecord);
const cal = { workingDays: [0, 1, 2, 3, 4], holidays: [] };

describe('AI for projects jobs', () => {
  it('Team update: the AI is asked in the viewer’s language and only checked parts are kept', async () => {
    const chat = vi.fn(async () => JSON.stringify({ headline: 'نورثويند: تم إنجاز 50%', progress: 'Half done: 2 of 4.', risks: [], late: [], nextSteps: ['Do 13 things'] }));
    const { status } = createAiProjectsJobs({ chat });
    const out = (await status.run(job('project-status', { facts, lang: 'ar' }), new AbortController().signal)) as { report: { headline: string; nextSteps: string[] }; aiParts: number };
    expect((chat.mock.calls[0] as unknown as [{ system: string }])[0].system).toContain('Modern Standard Arabic');
    expect(out.report.headline).toBe('نورثويند: تم إنجاز 50%');
    expect(out.report.nextSteps).toEqual(['لا يوجد عمل مفتوح بانتظار التنفيذ حاليًا.']);
    expect(out.aiParts).toBeGreaterThan(0);
  });

  it('an answer with nothing usable fails the job (the plain version stays)', async () => {
    const { status, plan } = createAiProjectsJobs({ chat: async () => 'sorry' });
    await expect(status.run(job('project-status', { facts, lang: 'en' }), new AbortController().signal)).rejects.toThrow('couldn’t be used');
    const frame = planFrame('Fit-out, 2 weeks, start 2027-01-03', '2026-12-16', cal);
    await expect(plan.run(job('project-plan', { text: 'Fit-out', frame, calendar: cal, lang: 'en' }), new AbortController().signal)).rejects.toThrow();
  });

  it('plan: the AI phases are dated with the calendar', async () => {
    const chat = async () => JSON.stringify({ phases: [{ title: 'Design', startDay: 0, days: 3, tasks: [{ title: 'Measure', description: '', startDay: 0, days: 1, priority: 'HIGH' }] }] });
    const { plan } = createAiProjectsJobs({ chat });
    const frame = planFrame('Fit-out, 2 weeks, start 2027-01-03', '2026-12-16', cal);
    const out = (await plan.run(job('project-plan', { text: 'Fit-out, 2 weeks', frame, calendar: cal, lang: 'en' }), new AbortController().signal)) as { draft: { items: { title: string; due: string }[] } };
    expect(out.draft.items.map((i) => [i.title, i.due])).toEqual([['Measure', '2027-01-03'], ['Design done', '2027-01-05']]);
  });
});

describe('weekly early-warning notice', () => {
  const source: AiProjectsSource = {
    project: async () => ({ id: 'p1', name: 'Northwind', code: 'NW', status: 'ACTIVE', idleDays: 12, managerIds: ['pm', 'pm2'], teamIds: ['pm', 'pm2'], tasks: [] }),
    people: async (ids) => ids.map((id) => ({ id, name: id, lang: id === 'pm2' ? ('ar' as const) : ('en' as const) })),
    openDueCounts: async () => new Map(),
    doneLately: async () => [],
    liveProjectIds: async () => ['p1'],
  };
  const make = (at: string, enabled = true) => {
    let week: string | null = null;
    const notify = vi.fn(async () => null);
    const n = createWeeklyRiskNotice({ source, enabled: async () => enabled, weekStart: async () => 0, dailyLimit: async () => 5, mark: { get: async () => week, set: async (w) => void (week = w) }, notify, timeZone: 'Asia/Muscat', now: () => new Date(at) });
    return { n, notify };
  };

  it('on the week-start day after 08:00, once, in each manager’s language', async () => {
    const { n, notify } = make('2027-01-17T05:00:00Z'); // Sunday 09:00 in Muscat
    expect(await n.tick()).toBe(2);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'pm', title: 'Early warnings for Northwind: 1', body: 'Top: No updates in 12 days' }));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ userId: 'pm2', title: 'تنبيهات مبكرة لمشروع Northwind: 1', body: 'أهمها: لا تحديثات منذ 12 يومًا' }));
    expect(await n.tick()).toBe(0);
  });

  it('not before 08:00, not on other days, not when switched off', async () => {
    expect(await make('2027-01-17T03:00:00Z').n.tick()).toBe(0);
    expect(await make('2027-01-18T05:00:00Z').n.tick()).toBe(0);
    expect(await make('2027-01-17T05:00:00Z', false).n.tick()).toBe(0);
  });
});
