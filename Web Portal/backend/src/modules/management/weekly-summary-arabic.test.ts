import { describe, it, expect } from 'vitest';
import { weeklySummaryEmail } from './weekly-summary-content';
import type { WeeklyDigest } from './management-service';

// Arabic version (Dec 2026): the weekly management summary in its reader's language; English exactly as before.
const DIGEST: WeeklyDigest = {
  scope: 'RUN',
  projects: 3,
  red: 1,
  amber: 1,
  green: 1,
  worst: [
    { id: 'rig', code: 'RIG', name: 'Rig Inspection Portal', rag: 'RED', reasons: [{ code: 'MANY_LATE', level: 'RED', text: '4 of 6 open tasks are late' }] },
    { id: 'ops', code: 'OPS', name: 'Operations', rag: 'AMBER', reasons: [{ code: 'NO_ACTIVITY', level: 'AMBER', text: 'Something we have no words for' }] },
  ],
  lateTasks: 5,
  missingChecks: 3,
  lastWeek: { start: '2026-10-18', end: '2026-10-24' },
  doneLateLastWeek: 1,
  passRateLastWeek: 80,
  mostLate: [{ id: 'zara', name: 'Zara Ahmed', lateTasks: 2 }],
  approvals: { total: 2, projects: [{ id: 'rig', code: 'RIG', name: 'Rig Inspection Portal', count: 2 }] },
};
const make = (locale?: 'en' | 'ar', digest: WeeklyDigest = DIGEST) => weeklySummaryEmail({ name: 'Sara Ahmed', digest, week: '2026-10-25', appUrl: 'https://task.mico360.com/' }, locale ? { locale } : {});

describe('the weekly summary in Arabic', () => {
  const ar = make('ar');

  it('is right to left, with its subject, greeting and figures in Arabic', () => {
    expect(ar.html).toContain('dir="rtl"');
    expect(ar.subject).toBe('الملخص الأسبوعي: حمراء 1، صفراء 1 · 5 مهام متأخرة');
    expect(ar.html).toContain('أسبوع الأحد، 25 أكتوبر');
    for (const s of ['مرحبًا، Sara Ahmed', 'إليك وضع المشاريع التي تديرها (3 مشاريع).', 'المهام المتأخرة', 'الفحوصات الفائتة', 'نسبة النجاح الأسبوع الماضي', 'Zara Ahmed: مهمتان متأخرتان', 'Rig Inspection Portal (RIG): مهمتان', 'مراجعتها', 'فتح لوحة المعلومات']) {
      expect(ar.text, s).toContain(s);
    }
    expect(ar.text).toContain('فحوصات أُنجزت متأخرة الأسبوع الماضي (18 أكتوبر – 24 أكتوبر)');
  });

  it('draws a project’s reasons in Arabic when the catalog knows them, else as written', () => {
    expect(ar.text).toContain('أحمر: Rig Inspection Portal (RIG): 4 من أصل 6 من المهام المفتوحة متأخرة');
    expect(ar.text).toContain('أصفر: Operations (OPS): Something we have no words for');
  });

  it('every project on track: a whole Arabic subject', () => {
    const calm = make('ar', { ...DIGEST, red: 0, amber: 0, green: 3, worst: [] });
    expect(calm.subject).toBe('الملخص الأسبوعي: جميع المشاريع (3) تسير وفق الخطة');
    expect(calm.text).toContain('كل المشاريع تسير وفق الخطة.');
  });

  it('English is exactly as before', () => {
    const en = make('en');
    expect(make()).toEqual(en);
    expect(en.subject).toBe('Weekly summary: 1 red, 1 amber · 5 late tasks');
    expect(en.text).toContain('Red: Rig Inspection Portal (RIG): 4 of 6 open tasks are late');
    expect(en.text).toContain('Here is how the projects you run (3 projects) are doing.');
    expect(make('en', { ...DIGEST, red: 0, amber: 0, worst: [], projects: 1 }).subject).toBe('Weekly summary: all 1 project on track');
  });
});
