import { describe, expect, it } from 'vitest';
import { projectRag, type HealthFacts } from '../management/management-rules';
import { projectRisks, type RiskFacts } from './risks';
import { healthCardsIn, healthDetailIn, reasonsIn, riskIn } from './health-lang';
import type { CardHealth, ProjectHealthDetail } from './health-service';

// Arabic version, stage E (Dec 2026): the cached English health put in the reader's language at read time.

const facts = (over: Partial<RiskFacts> = {}): RiskFacts => ({
  status: 'ACTIVE',
  ownerId: 'owner',
  managerId: 'boss',
  managerMemberIds: [],
  lateMilestones: [],
  milestonesAtRisk: [],
  workload: null,
  blockedLong: [],
  overdue: [],
  unassignedSoon: [],
  idleDays: 0,
  lastActivityDay: '2026-11-20',
  ...over,
});
const t = (id: string, assigneeIds: string[] = []) => ({ id, key: id.toUpperCase(), title: `Task ${id}`, assigneeIds });
const now = new Date('2026-12-10T08:00:00Z');
const rag = (over: Partial<HealthFacts>) =>
  projectRag({ status: 'ACTIVE', open: 10, late: 0, lateMilestones: [], missingChecks: 0, lastActivityAt: now, ...over }, { now, timeZone: 'Asia/Muscat' }).reasons;

describe('project health in the reader’s language', () => {
  it('English is returned untouched', () => {
    const reasons = rag({ late: 4, open: 10 });
    expect(reasonsIn(reasons, 'en')).toBe(reasons);
    const risk = projectRisks(facts({ idleDays: 12 }))[0]!;
    expect(riskIn(risk, 'en')).toBe(risk);
  });

  it('the mark’s reasons in Arabic (counts with their Arabic forms, titles as written)', () => {
    const ar = (over: Partial<HealthFacts>) => reasonsIn(rag(over), 'ar').map((r) => r.text);
    expect(ar({})).toEqual(['في المسار الصحيح']);
    expect(ar({ late: 1, open: 10 })).toEqual(['مهمة واحدة متأخرة']);
    expect(ar({ late: 2, open: 10 })).toEqual(['مهمتان متأخرتان']);
    expect(ar({ late: 5, open: 10 })).toEqual(['5 من أصل 10 من المهام المفتوحة متأخرة']);
    expect(ar({ lateMilestones: [{ title: 'Handover', daysLate: 3 }] })).toEqual(['تأخرت المرحلة الرئيسية «Handover» 3 أيام']);
    expect(ar({ lateMilestones: [{ title: 'Handover', daysLate: 1, working: true }] })).toEqual(['تأخرت المرحلة الرئيسية «Handover» يوم عمل واحد']);
    expect(ar({ progress: { donePct: 20, timeUsedPct: 70 } })).toEqual(['أُنجز 20%، واستُخدم 70% من الوقت']);
    expect(ar({ blockedLong: 6 })).toEqual(['6 مهام متوقفة منذ أكثر من 7 أيام']);
    expect(ar({ milestonesAtRisk: [{ title: 'Design', daysLeft: 1, open: 3, total: 4 }] })).toEqual(['المرحلة الرئيسية «Design» معرّضة للخطر: 3 من أصل 4 من المهام المرتبطة مفتوحة، وتستحق غدًا']);
    expect(ar({ workload: { name: 'Sara Ali', count: 9, openTotal: 12, pct: 75 } })).toEqual(['لدى Sara Ali 9 من أصل 12 من المهام المفتوحة (75%)']);
    expect(ar({ missingChecks: 11 })).toEqual(['11 فحصًا فائتًا']);
    expect(ar({ lastActivityAt: new Date('2026-11-20T08:00:00Z') })).toEqual(['لا نشاط منذ 20 يومًا']);
  });

  it('the automatic risks in Arabic, days in Arabic month names', () => {
    const [late] = projectRisks(facts({ lateMilestones: [{ ...t('m1', ['sara']), title: 'Handover', daysLate: 3, due: '2026-11-17' }] })).map((r) => riskIn(r, 'ar'));
    expect(late).toMatchObject({ code: 'MILESTONE_LATE', title: 'تأخرت المرحلة الرئيسية «Handover» 3 أيام', detail: 'كان موعد استحقاقها 17 نوفمبر ولم تكتمل بعد.', accountable: ['sara'] });
    const [blocked] = projectRisks(facts({ blockedLong: [{ ...t('a1'), days: 9 }] })).map((r) => riskIn(r, 'ar'));
    expect(blocked).toMatchObject({ title: 'مهمة واحدة متوقفة منذ أكثر من 7 أيام', detail: 'A1 متوقفة منذ 9 أيام.' });
    const [overdue] = projectRisks(facts({ overdue: [{ ...t('o1'), daysLate: 12 }, { ...t('o2'), daysLate: 8 }, { ...t('o3'), daysLate: 7 }] })).map((r) => riskIn(r, 'ar'));
    expect(overdue).toMatchObject({ title: '3 مهام متأخرة 7 أيام أو أكثر', detail: 'أقدمها O1، متأخرة 12 يومًا.' });
    const [idle] = projectRisks(facts({ idleDays: 12 })).map((r) => riskIn(r, 'ar'));
    expect(idle).toMatchObject({ title: 'لا نشاط منذ 12 يومًا', detail: 'لم يتغير شيء في المشروع منذ 20 نوفمبر.' });
  });

  it('the “no one assigned” list, part by part', () => {
    const tasks = [
      { ...t('u1'), daysLeft: -2 },
      { ...t('u2'), daysLeft: 0 },
      { ...t('u3'), daysLeft: 3 },
      { ...t('u4'), daysLeft: 5 },
    ];
    const [r] = projectRisks(facts({ unassignedSoon: tasks }));
    expect(r!.detail).toBe('U1 is 2 days late; U2 is due today; and 2 more.');
    expect(riskIn(r!, 'ar')).toMatchObject({ title: '4 مهام تستحق خلال 7 أيام غير مسندة لأحد', detail: 'U1 متأخرة يومين؛ U2 تستحق اليوم؛ و2 أخرى.' });
    const [one] = projectRisks(facts({ unassignedSoon: [{ ...t('u1'), daysLeft: 1 }] }));
    expect(riskIn(one!, 'ar')).toMatchObject({ title: 'مهمة واحدة تستحق خلال 7 أيام غير مسندة لأحد', detail: 'U1 تستحق غدًا.' });
  });

  it('the Overview and the Projects page cards', () => {
    const reasons = rag({ late: 1 });
    const risks = projectRisks(facts({ idleDays: 12 }));
    const detail = { projectId: 'p1', rag: 'AMBER', reasons, risks: risks.map((r) => ({ code: r.code, level: r.level, title: r.title, detail: r.detail, accountable: [], tasks: [] })) } as unknown as ProjectHealthDetail;
    expect(healthDetailIn(detail, 'en')).toBe(detail);
    const ar = healthDetailIn(detail, 'ar');
    expect(ar.reasons[0]!.text).toBe('مهمة واحدة متأخرة');
    expect(ar.risks[0]!.title).toBe('لا نشاط منذ 12 يومًا');
    expect(detail.reasons[0]!.text).toBe('1 late task');
    const cards = new Map<string, CardHealth>([['p1', { rag: 'AMBER', reasons, topRisk: { code: 'NO_ACTIVITY', level: 'AMBER', title: 'No activity for 12 days' }, riskCount: 1 } as unknown as CardHealth]]);
    expect(healthCardsIn(cards, 'en')).toBe(cards);
    const card = healthCardsIn(cards, 'ar').get('p1')!;
    expect(card.reasons[0]!.text).toBe('مهمة واحدة متأخرة');
    expect(card.topRisk!.title).toBe('لا نشاط منذ 12 يومًا');
  });
});
