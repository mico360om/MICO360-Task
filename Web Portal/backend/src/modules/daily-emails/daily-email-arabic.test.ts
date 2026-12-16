import { describe, it, expect } from 'vitest';
import { dailyEmail, type DailyEmailInput, type DailyProject, type DailyTask } from './daily-email-content';
import { DEFAULT_DAILY_EMAILS } from '../notifications/notification-preferences';
import { createDailyEmailService } from './daily-email-service';
import type { DailyEmailRepository } from './daily-email-repository';

// Arabic version (Dec 2026): the daily email in its reader's language — every fixed word in Arabic, days in Arabic,
// right to left; what people typed (titles, project names) as written; English exactly as before.
const TZ = 'Asia/Muscat';
const NOW = new Date('2026-11-04T02:00:00Z'); // 06:00 on Wed 4 Nov 2026 in Muscat
const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
const RIG: DailyProject = { id: 'p-rig', code: 'RIG', name: 'Rig Inspection', number: '2026-014', clientName: 'Acme Drilling', managerName: null, status: 'ACTIVE', color: '#3A6EA5', imageUrl: null, targetDate: null };
const task = (key: string, extra: Partial<DailyTask> = {}): DailyTask => ({
  id: key.toLowerCase(),
  key,
  title: `Task ${key}`,
  project: RIG,
  priority: 'NORMAL',
  dueDate: null,
  statusLabel: 'To Do',
  statusKind: 'TODO',
  completedAt: null,
  ...extra,
});
const input = (extra: Partial<DailyEmailInput> = {}): DailyEmailInput => ({
  name: 'Ada',
  timeZone: TZ,
  now: NOW,
  appUrl: 'https://task.example',
  time: '06:00',
  weekStart: 0,
  parts: { ...DEFAULT_DAILY_EMAILS },
  tasks: [
    task('RIG-1', { dueDate: day('2026-11-01'), priority: 'URGENT' }),
    task('RIG-2', { dueDate: day('2026-11-04'), statusLabel: 'In Progress', statusKind: 'IN_PROGRESS' }),
    task('RIG-3', { dueDate: day('2026-11-06') }),
  ],
  meetings: [{ id: 'm1', title: 'Site walk', startAt: new Date('2026-11-04T05:00:00Z'), endAt: new Date('2026-11-04T06:00:00Z'), location: null, online: true, projectName: null, organizer: true, response: null, status: 'SCHEDULED' }],
  completed: [],
  completedSince: new Date('2026-11-03T02:00:00Z'),
  awaitingApproval: 2,
  managed: [],
  week: { due: [], completions: [new Date('2026-11-02T08:00:00Z')] },
  projects: [],
  ...extra,
});

describe('the daily email in Arabic', () => {
  const ar = dailyEmail(input(), { locale: 'ar' })!;

  it('is right to left, with its subject, greeting and headings in Arabic', () => {
    expect(ar.html).toContain('dir="rtl"');
    expect(ar.subject).toMatch(/^اليوم: /);
    expect(ar.subject).toContain('متأخرة: 1');
    expect(ar.subject).toContain('اجتماع واحد');
    expect(ar.subject).not.toMatch(/overdue|meeting|Today/);
    for (const s of ['صباح الخير، Ada', 'متأخرة', 'تستحق اليوم', 'القادمة', 'اجتماعات اليوم', 'فتح لوحة المعلومات', 'إعدادات البريد اليومي', 'مهمتان بانتظار اعتمادك.']) {
      expect(ar.text, s).toContain(s);
    }
  });

  it('says days in Arabic and keeps what people typed as written', () => {
    expect(ar.text).toContain('متأخرة 3 أيام');
    expect(ar.text).toContain('نوفمبر');
    expect(ar.text).toContain('Task RIG-1');
    expect(ar.text).toContain('Rig Inspection (Acme Drilling)');
    // Built-in words: the priority and the column's name.
    expect(ar.text).toContain('عاجلة');
    expect(ar.text).toContain('قيد التنفيذ');
    expect(ar.text).toContain('أنت المنظِّم');
  });

  it('leaves no English fixed words in the plain text (beyond names, keys and links)', () => {
    const words = ar.text
      .replace(/https?:\/\/\S+/g, '')
      .replace(/Task RIG-\d|RIG-\d|Rig Inspection|Acme Drilling|Ada|Site walk|Asia\/Muscat/g, '')
      .replace(/MICO360 Tasks/gi, '');
    const english = words.match(/\b[A-Za-z]{4,}\b/g) ?? [];
    // The email layout's own footer is another part's (modules/email); none of the daily email's words are English.
    expect(english.filter((w) => /overdue|today|meeting|tasks?|dashboard|approval|week|settings|coming|progress/i.test(w))).toEqual([]);
  });

  it('is exactly the English email without a language, or with English', () => {
    const plain = dailyEmail(input())!;
    const en = dailyEmail(input(), { locale: 'en' })!;
    expect(en).toEqual(plain);
    expect(plain.subject).toBe('Today: 1 overdue, 1 due, 1 meeting — Wed 4 Nov');
    expect(plain.text).toContain('Good morning, Ada');
    expect(plain.text).toContain('2 tasks are waiting for your approval.');
  });
});

describe('the daily email service: each person in their own language', () => {
  const service = (locale: string | null) =>
    createDailyEmailService({
      repo: { find: async () => null, list: async () => [], lastSent: async () => null } as unknown as DailyEmailRepository,
      people: {
        list: async () => [],
        find: async (id) => ({ id, name: 'Ada', username: 'ada', email: 'ada@x.test', timeZone: TZ, locale, prefs: { muted: [] }, createdAt: new Date('2026-01-01T00:00:00Z') }),
      },
      tasks: { pending: async () => [task('RIG-1', { dueDate: day('2026-11-04') })], completedBetween: async () => [] },
      send: async () => 'sent',
      isConfigured: () => true,
      companyTimeZone: TZ,
      appUrl: 'https://task.example',
      now: () => NOW,
    });

  it('an Arabic account gets the Arabic email; an English one (or none stored) the English', async () => {
    const ar = await service('ar').previewOwn('ada');
    expect(ar!.subject).toMatch(/^اليوم: تستحق: 1 — /);
    expect(ar!.html).toContain('dir="rtl"');
    for (const locale of ['en', null]) {
      const en = await service(locale).previewOwn('ada');
      expect(en!.subject).toBe('Today: 1 due — Wed 4 Nov');
      expect(en!.html).not.toContain('dir="rtl"');
    }
  });
});
