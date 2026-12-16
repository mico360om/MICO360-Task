import { describe, expect, it } from 'vitest';
import type { NotificationPolicy } from '../notify-policy/policy';
import type { PersonDeliveryPrefs } from '../notify-policy/delivery';
import type { Lang } from '../../lib/i18n-core';
import { alertParams } from '../whatsapp/whatsapp-text';
import type { GatewayClient } from './gateway-client';
import { createMemorySmsStore } from './memory-sms-store';
import { DEFAULT_SMS_REMINDERS } from './sms-config';
import { extrasWorld } from './sms-extras-harness';
import { DEFAULT_SMS_KIND_SETTINGS, planApprovalSms, planMeetingSms, planUrgentOverdueSms, type MeetingFacts } from './sms-kinds';
import { createSmsNotDeliveredAlerts, NOT_DELIVERED_WORDS } from './sms-not-delivered';
import { deadlineOf } from './sms-plan';
import { createSmsService, type SmsTaskFacts } from './sms-service';
import { createSmsSignIn } from './sms-signin';
import type { SmsRow } from './sms-store';
import { createSystemSource, SYSTEM_WORDS } from './sms-system';
import {
  buildSmsText,
  fitsOne,
  isGsm7,
  meetingSmsText,
  roomApprovalSmsText,
  ruleSmsText,
  signInSmsText,
  smsFits,
  SMS_LIMIT,
  systemSmsText,
  taskApprovalSmsText,
  testSmsText,
  urgentOverdueSmsText,
} from './sms-text';

// Arabic version, stage E (Dec 2026): every SMS / WhatsApp text is in its RECIPIENT's language (User.locale); English
// stays exactly as it was; only people's words (a title, a room) are ever cut to fit, never the fixed words.

const TZ = 'Asia/Muscat';
const LINK = 'https://task.mico360.com/tasks/ckabc123';
const base = { key: 'PMP-482', title: 'Pump check', dueDay: '2026-12-12', now: new Date('2026-12-11T08:00:00Z'), timeZone: TZ, link: LINK };

describe('task alerts (Super Urgent) in Arabic', () => {
  it('one whole Arabic sentence per kind, with the task, the day in Arabic and the link', () => {
    expect(buildSmsText({ ...base, kind: 'ASSIGNED', lang: 'ar' })).toBe(`MICO360 عاجل جدًا: #PMP-482 Pump check - تاريخ الاستحقاق 12 ديسمبر. ${LINK}`);
    expect(buildSmsText({ ...base, kind: 'BECAME', lang: 'ar' })).toBe(`MICO360 عاجل جدًا: #PMP-482 Pump check - تاريخ الاستحقاق 12 ديسمبر. ${LINK}`);
    expect(buildSmsText({ ...base, kind: 'BEFORE', lang: 'ar' })).toBe(`MICO360 تذكير عاجل جدًا: #PMP-482 Pump check - تاريخ الاستحقاق 12 ديسمبر. ${LINK}`);
    expect(buildSmsText({ ...base, kind: 'OVERDUE', lang: 'ar' })).toBe(`MICO360 عاجل جدًا ومتأخرة: #PMP-482 Pump check - كان تاريخ استحقاقها 12 ديسمبر. ${LINK}`);
    expect(buildSmsText({ ...base, kind: 'OVERDUE', dueDay: null, lang: 'ar' })).toBe(`MICO360 عاجل جدًا ومتأخرة: #PMP-482 Pump check - بدون تاريخ استحقاق. ${LINK}`);
    expect(buildSmsText({ ...base, kind: 'ASSIGNED', dueDay: '2027-01-03', lang: 'ar' })).toContain('3 يناير 2027');
  });

  it('English is unchanged, with or without lang', () => {
    for (const kind of ['ASSIGNED', 'BECAME', 'BEFORE', 'OVERDUE'] as const) {
      expect(buildSmsText({ ...base, kind, lang: 'en' })).toBe(buildSmsText({ ...base, kind }));
    }
    expect(buildSmsText({ ...base, kind: 'OVERDUE', lang: 'en' })).toBe(`MICO360 SUPER URGENT, OVERDUE: #PMP-482 Pump check - was due 12 Dec. ${LINK}`);
    expect(buildSmsText({ ...base, kind: 'ASSIGNED', dueDay: null, lang: 'en' })).toBe(`MICO360 SUPER URGENT: #PMP-482 Pump check - no due date. ${LINK}`);
  });

  it('Arabic is Unicode (UCS-2): a long title is cut so it fits two parts (134), the fixed words and link kept whole', () => {
    const text = buildSmsText({ ...base, kind: 'BEFORE', title: 'Replace the main pump seal and check the pressure '.repeat(6), lang: 'ar' });
    expect(isGsm7(text)).toBe(false);
    expect(text.length).toBeLessThanOrEqual(SMS_LIMIT.ucs2);
    expect(text.startsWith('MICO360 تذكير عاجل جدًا: #PMP-482 Replace')).toBe(true);
    expect(text.endsWith(`... - تاريخ الاستحقاق 12 ديسمبر. ${LINK}`)).toBe(true);
    expect(smsFits(text)).toBe(true);
  });
});

describe('the other texts in Arabic', () => {
  const START = new Date('2026-12-13T06:30:00Z'); // 10:30 Muscat
  it('meeting starting soon (with and without a place, and the fallback name)', () => {
    const m = { title: 'Contoso site review', startAt: START, timeZone: TZ, where: 'Room 2', link: 'https://x/meetings/m1' };
    expect(meetingSmsText({ ...m, lang: 'ar' })).toBe('MICO360: يبدأ Contoso site review الساعة 10:30 (Room 2). https://x/meetings/m1');
    expect(meetingSmsText({ ...m, where: null, lang: 'ar' })).toBe('MICO360: يبدأ Contoso site review الساعة 10:30. https://x/meetings/m1');
    expect(meetingSmsText({ ...m, title: '', where: null, lang: 'ar' })).toBe('MICO360: يبدأ اجتماعك الساعة 10:30. https://x/meetings/m1');
    expect(meetingSmsText({ ...m, lang: 'en' })).toBe('MICO360: Contoso site review starts at 10:30 (Room 2). https://x/meetings/m1');
    expect(meetingSmsText({ ...m, title: '', where: null })).toBe('MICO360: Your meeting starts at 10:30. https://x/meetings/m1');
  });

  it('a short Arabic meeting text stays one Unicode SMS (70) when it can', () => {
    const text = meetingSmsText({ title: 'Site review', startAt: START, timeZone: TZ, where: null, link: 'https://x.om/m/1', lang: 'ar' });
    expect(text.length).toBeLessThanOrEqual(70);
    expect(fitsOne(text)).toBe(true);
  });

  it('Arabic aims for two Unicode parts (134), cutting only a long title, never the fixed words', () => {
    const text = meetingSmsText({ title: 'Fabrikam quarterly planning and budget review '.repeat(5), startAt: START, timeZone: TZ, where: 'Online', link: 'https://task.example.com/meetings/m1', lang: 'ar' });
    expect(text.length).toBeLessThanOrEqual(SMS_LIMIT.ucs2);
    expect(text).toMatch(/^MICO360: يبدأ Fabrikam .*\.\.\. الساعة 10:30 \(Online\)\. https:\/\/task\.example\.com\/meetings\/m1$/);
  });

  it('the sign-in code, with Arabic counting of minutes', () => {
    expect(signInSmsText('123456', 10, 'ar')).toBe('MICO360: رمز تسجيل الدخول 123456. صالح لمدة 10 دقائق. لا تشاركه مع أحد.');
    expect(signInSmsText('123456', 15, 'ar')).toBe('MICO360: رمز تسجيل الدخول 123456. صالح لمدة 15 دقيقة. لا تشاركه مع أحد.');
    expect(signInSmsText('123456', 10)).toBe('MICO360 sign-in code: 123456. It works for 10 minutes. Never share it.');
    expect(signInSmsText('123456', 1, 'en')).toBe('MICO360 sign-in code: 123456. It works for 1 minutes. Never share it.');
  });

  it('approval waiting (task and room booking), hours counted the Arabic way', () => {
    expect(taskApprovalSmsText({ key: 'PMP-482', title: 'Pump check', hours: 24, link: LINK, lang: 'ar' })).toBe(`MICO360: بانتظار موافقتك منذ 24 ساعة: #PMP-482 Pump check. ${LINK}`);
    expect(taskApprovalSmsText({ key: 'PMP-482', title: 'Pump check', hours: 8, link: LINK, lang: 'ar' })).toBe(`MICO360: بانتظار موافقتك منذ 8 ساعات: #PMP-482 Pump check. ${LINK}`);
    expect(taskApprovalSmsText({ key: 'PMP-482', title: 'Pump check', hours: 24, link: LINK })).toBe(`MICO360: waiting for your approval for 24 h: #PMP-482 Pump check. ${LINK}`);
    const room = { room: 'Room 2', startAt: new Date('2026-12-14T06:30:00Z'), timeZone: TZ, hours: 4, link: 'https://x/admin/room-approvals', now: base.now };
    expect(roomApprovalSmsText({ ...room, lang: 'ar' })).toBe('MICO360: حجز قاعة بانتظار موافقتك منذ 4 ساعات: Room 2، 14 ديسمبر 10:30. https://x/admin/room-approvals');
    expect(roomApprovalSmsText({ ...room, room: '', lang: 'ar' })).toContain('موافقتك منذ 4 ساعات: قاعة، 14 ديسمبر');
    expect(roomApprovalSmsText(room)).toBe('MICO360: room booking waiting for your approval for 4 h: Room 2, 14 Dec 10:30. https://x/admin/room-approvals');
  });

  it('overdue Urgent task', () => {
    expect(urgentOverdueSmsText({ ...base, lang: 'ar' })).toBe(`MICO360 عاجلة ومتأخرة: #PMP-482 Pump check - كان تاريخ استحقاقها 12 ديسمبر. ${LINK}`);
    expect(urgentOverdueSmsText(base)).toBe(`MICO360 URGENT, OVERDUE: #PMP-482 Pump check - was due 12 Dec. ${LINK}`);
  });

  it('system alerts: the alert itself translated from the catalog (an unknown one stays English)', () => {
    expect(systemSmsText(SYSTEM_WORDS.backupFailed, 'https://x/admin/settings', 'ar')).toBe('MICO360 تنبيه: فشل النسخ الاحتياطي الليلي. https://x/admin/settings');
    expect(systemSmsText("the SMS phone 'Main' has been offline for over 30 minutes.", 'https://x/admin/sms', 'ar')).toBe("MICO360 تنبيه: هاتف SMS 'Main' غير متصل منذ أكثر من 30 دقيقة. https://x/admin/sms");
    expect(systemSmsText('Something new happened.', 'https://x', 'ar')).toBe('MICO360 تنبيه: Something new happened. https://x');
    expect(systemSmsText(SYSTEM_WORDS.backupFailed, 'https://x/admin/settings')).toBe('MICO360 alert: the nightly backup failed. https://x/admin/settings');
  });

  it('rule texts: the rule’s own words as written; only the fallback follows the reader', () => {
    expect(ruleSmsText('Check the pump', 'https://x/t', 'ar')).toBe('MICO360: Check the pump https://x/t');
    expect(ruleSmsText('', 'https://x/t', 'ar')).toBe('MICO360: تم تشغيل قاعدة تلقائية. https://x/t');
    expect(ruleSmsText('', 'https://x/t')).toBe('MICO360: An automatic rule ran. https://x/t');
  });

  it('the test message', () => {
    expect(testSmsText('ar')).toBe('MICO360 Tasks: رسالة تجريبية. يمكن أن تصل تنبيهات SMS للمهام العاجلة جدًا إلى هذا الهاتف.');
    expect(testSmsText('en')).toBe(testSmsText());
  });

  it('WhatsApp: {{1}} of an Arabic alert drops the brand as it does for English', () => {
    const [words, link] = alertParams(buildSmsText({ ...base, kind: 'ASSIGNED', lang: 'ar' }), 'https://task.mico360.com');
    expect(words).toBe('عاجل جدًا: #PMP-482 Pump check - تاريخ الاستحقاق 12 ديسمبر.');
    expect(link).toBe(LINK);
    expect(alertParams(systemSmsText(SYSTEM_WORDS.backupFailed, 'https://x/a', 'ar'), 'https://x')[0]).toBe('تنبيه: فشل النسخ الاحتياطي الليلي.');
  });

  it('planned messages carry the text in English and a maker for the reader’s language', () => {
    const meeting: MeetingFacts = { id: 'm1', title: 'Review', startAt: START, status: 'SCHEDULED', deleted: false, timeZone: TZ, where: null, organizerId: 'boss', acceptedIds: [], declinedIds: [] };
    const [p] = planMeetingSms({ now: new Date('2026-12-13T06:20:00Z'), meetings: [meeting], appUrl: 'https://x' });
    expect(p!.text).toBe('MICO360: Review starts at 10:30. https://x/meetings/m1');
    expect(p!.textIn!('ar')).toBe('MICO360: يبدأ Review الساعة 10:30. https://x/meetings/m1');
    const [a] = planApprovalSms({ now: base.now, hours: 24, waited: () => 30, appUrl: 'https://x', approvals: [{ ref: 'task:t1', kind: 'TASK', taskId: 't1', key: 'PMP-1', title: 'Pump', startAt: null, requestedAt: new Date('2026-12-10T06:00:00Z'), open: true, approverIds: ['boss'], companyId: null, timeZone: TZ }] });
    expect(a!.textIn!('ar')).toContain('بانتظار موافقتك منذ 24 ساعة: #PMP-1 Pump.');
    const [u] = planUrgentOverdueSms({ now: new Date('2026-12-13T06:00:00Z'), timeZone: TZ, overdueAt: '09:00', tasks: [{ id: 't1', key: 'PMP-1', title: 'Pump', dueDay: '2026-12-12', assigneeIds: ['u1'] }], superSent: () => false, appUrl: 'https://x' });
    expect(u!.textIn!('ar')).toContain('MICO360 عاجلة ومتأخرة: #PMP-1 Pump - كان تاريخ استحقاقها 12 ديسمبر.');
  });
});

const langs = (m: Record<string, Lang>) => async (userId: string): Promise<Lang> => m[userId] ?? 'en';

describe('the sweep sends each person their own language', () => {
  it('meeting texts: Arabic for an Arabic reader, English for the others, in the same run', async () => {
    const START = new Date('2026-12-13T06:30:00Z');
    const meeting: MeetingFacts = { id: 'm1', title: 'Contoso site review', startAt: START, status: 'SCHEDULED', deleted: false, timeZone: TZ, where: 'Room 2', organizerId: 'boss', acceptedIds: ['u1'], declinedIds: [] };
    const w = extrasWorld({
      start: '2026-12-13T06:20:00Z',
      kinds: { meeting: true },
      langOf: langs({ u1: 'ar' }),
      sources: () => [{ kind: 'MEETING', plan: async (at) => planMeetingSms({ now: at, meetings: [meeting], appUrl: 'https://task.example.com' }), stop: async () => new Map() }],
    });
    await w.service.run();
    const byPhone = new Map(w.sent.map((s) => [s.phone, s.text]));
    expect(byPhone.get('+96891234567')).toBe('MICO360: يبدأ Contoso site review الساعة 10:30 (Room 2). https://task.example.com/meetings/m1');
    expect(byPhone.get('+96899998888')).toBe('MICO360: Contoso site review starts at 10:30 (Room 2). https://task.example.com/meetings/m1');
    // The log keeps the text as sent.
    expect(w.store.rows.find((r) => r.userId === 'u1')!.text).toContain('يبدأ');
  });

  it('system alerts: each administrator in their language', async () => {
    const sys = createSystemSource({ admins: async () => ['boss', 'u1'], appUrl: 'https://task.example.com' });
    const w = extrasWorld({ kinds: { system: true }, langOf: langs({ boss: 'ar' }), sources: () => [sys] });
    w.state.people.set('u1', { ...w.state.people.get('u1')!, admin: true });
    sys.raise({ key: 'b1', what: SYSTEM_WORDS.backupFailed });
    await w.service.run();
    const byPhone = new Map(w.sent.map((s) => [s.phone, s.text]));
    expect(byPhone.get('+96899998888')).toBe('MICO360 تنبيه: فشل النسخ الاحتياطي الليلي. https://task.example.com/admin/settings');
    expect(byPhone.get('+96891234567')).toBe('MICO360 alert: the nightly backup failed. https://task.example.com/admin/settings');
  });

  it('Super Urgent task alerts: made and (re)built at sending in the person’s language', async () => {
    const clock = new Date('2026-12-13T06:00:00Z');
    const store = createMemorySmsStore(() => clock);
    const sent: { phone: string; text: string }[] = [];
    const gateway: GatewayClient = {
      async health() {
        return { ok: true, online: true, lastSeen: null, reason: null };
      },
      async send(_cfg, msg) {
        sent.push({ phone: msg.phone, text: msg.text });
        return { ok: true, state: 'Pending' };
      },
      async status() {
        return { ok: true, state: 'Processed', error: null };
      },
      async listWebhooks() {
        return { ok: true, hooks: [] };
      },
      async registerWebhook() {
        return { ok: true, id: 'w' };
      },
    };
    const task: SmsTaskFacts = { key: 'PMP-482', title: 'Pump check', deleted: false, merged: false, archived: false, projectArchived: false, done: false, superUrgent: true, dueDay: '2026-12-15', deadline: deadlineOf('2026-12-15', '17:00', TZ), assigneeIds: ['u1', 'u2'] };
    const people = new Map([
      ['u1', { active: true, smsUrgent: true, phone: '+96891234567' }],
      ['u2', { active: true, smsUrgent: true, phone: '+96871234567' }],
    ]);
    const policy = { quietHours: { mode: 'workingHours', start: '18:00', end: '07:00', meetings: true, mentions: true } } as unknown as NotificationPolicy;
    const service = createSmsService({
      store,
      gateway,
      timeZone: TZ,
      appUrl: 'https://task.example.com/',
      now: () => clock,
      langOf: langs({ u1: 'ar' }),
      config: { isOn: async () => true, gatewayConfig: async () => ({ serverUrl: 'https://gw', username: 'u', password: 'p' }), reminders: async () => DEFAULT_SMS_REMINDERS, allowedCountries: async () => ['OM'], kinds: async () => DEFAULT_SMS_KIND_SETTINGS },
      person: async (_u, at) => ({ prefs: { muted: [] } as unknown as PersonDeliveryPrefs, ctx: { now: at, policy, calendar: { workingDays: [0, 1, 2, 3, 4], holidays: [] }, hours: { start: '08:00', end: '17:00' }, companyZone: TZ, personZone: TZ } }),
      facts: {
        async stampSuperUrgent() {},
        async superUrgentTasks() {
          return [{ id: 't1', dueDay: task.dueDay, deadline: task.deadline, superUrgentAt: new Date('2026-12-13T05:59:00Z'), superUrgentById: 'boss', assignees: task.assigneeIds.map((userId) => ({ userId, assignedAt: new Date('2026-12-01T06:00:00Z'), assignedById: 'boss' })) }];
        },
        async tasks(ids) {
          return new Map(ids.filter((i) => i === 't1').map((i) => [i, { ...task }]));
        },
        async people(ids) {
          return new Map(ids.filter((i) => people.has(i)).map((i) => [i, { ...people.get(i)! }]));
        },
      },
    });
    await service.run();
    const byPhone = new Map(sent.map((s) => [s.phone, s.text]));
    expect(byPhone.get('+96891234567')).toBe('MICO360 عاجل جدًا: #PMP-482 Pump check - تاريخ الاستحقاق 15 ديسمبر. https://task.example.com/tasks/t1');
    expect(byPhone.get('+96871234567')).toBe('MICO360 SUPER URGENT: #PMP-482 Pump check - due 15 Dec. https://task.example.com/tasks/t1');
    expect(store.rows.find((r) => r.userId === 'u1')!.text).toContain('عاجل جدًا');
  });
});

describe('sign-in code and “not delivered” email in the person’s language', () => {
  it('the code SMS is in the person’s language (English without a lookup)', async () => {
    const texts: string[] = [];
    const make = (langOf?: (u: string) => Promise<Lang>) =>
      createSmsSignIn({
        isOn: async () => true,
        kinds: async () => DEFAULT_SMS_KIND_SETTINGS,
        anyPhoneOnline: async () => true,
        person: async () => ({ phone: '+96899998888', codeBy: 'SMS' }),
        saveChoice: async () => undefined,
        send: async (_u, _p, text) => {
          texts.push(text);
          return { ok: true, blocked: false };
        },
        langOf,
      });
    await make(async () => 'ar').deliver('boss', '654321', 10);
    await make().deliver('boss', '654321', 10);
    expect(texts).toEqual(['MICO360: رمز تسجيل الدخول 654321. صالح لمدة 10 دقائق. لا تشاركه مع أحد.', 'MICO360 sign-in code: 654321. It works for 10 minutes. Never share it.']);
  });

  it('the email to the person: heading and button in their language; the bell keeps its English sentence', async () => {
    const emails: { heading: string; actionLabel?: string; message: string }[] = [];
    const bells: string[] = [];
    const alerts = (langOf?: (u: string) => Promise<Lang>) =>
      createSmsNotDeliveredAlerts({
        appUrl: 'https://task.example.com',
        task: async () => ({ key: 'ACME-7', title: 'Pump check', projectId: 'p1', superUrgentById: 'boss' }),
        projectManagerIds: async () => [],
        person: async (id) => ({ name: id === 'u1' ? 'Sara Ali' : 'Huda', email: `${id}@contoso.example`, active: true }),
        notify: async (n) => void bells.push(n.title),
        email: { isConfigured: () => true, send: async (_to, p) => void emails.push(p) },
        langOf,
      });
    const row = { id: 'r1', taskId: 't1', userId: 'u1', kind: 'BEFORE', text: 'MICO360 تذكير عاجل جدًا: #ACME-7' } as SmsRow;
    await alerts(async () => 'ar').notDelivered({ row, reason: 'x.' });
    await alerts().notDelivered({ row, reason: 'x.' });
    expect(emails[0]).toMatchObject({ heading: 'لم تصلك رسالة SMS عاجلة جدًا', actionLabel: 'فتح المهمة', message: row.text });
    expect(emails[1]).toMatchObject({ heading: NOT_DELIVERED_WORDS.emailHeading, actionLabel: NOT_DELIVERED_WORDS.openTask });
    expect(bells[0]).toBe('SMS to Sara Ali about ACME-7 wasn’t delivered (x).');
  });
});
