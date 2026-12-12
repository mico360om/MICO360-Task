import { describe, expect, it } from 'vitest';
import { createSmsNotDeliveredAlerts, NOT_DELIVERED_WORDS } from './sms-not-delivered';
import type { SmsRow } from './sms-store';

// Owner (12 Dec 2026): a Super Urgent SMS that wasn't delivered — the task's managers get a bell and the person an email.
function world(opts: { emailOn?: boolean; email?: string | null; active?: boolean; superUrgentById?: string | null } = {}) {
  const bells: { userId: string; title: string; taskId: string }[] = [];
  const emails: { to: string; heading: string; message: string; actionLink?: string }[] = [];
  const people = new Map([
    ['u1', { name: 'Sara Ali', email: opts.email === undefined ? 'sara@contoso.example' : opts.email, active: opts.active ?? true }],
    ['pm1', { name: 'Omar Said', email: 'omar@contoso.example', active: true }],
    ['pm2', { name: 'Old manager', email: 'old@contoso.example', active: false }],
    ['boss', { name: 'Huda Nasser', email: 'huda@contoso.example', active: true }],
  ]);
  const alerts = createSmsNotDeliveredAlerts({
    appUrl: 'https://task.example.com',
    task: async () => ({ key: 'ACME-7', title: 'Pump check', projectId: 'p1', superUrgentById: opts.superUrgentById === undefined ? 'boss' : opts.superUrgentById }),
    projectManagerIds: async () => ['pm1', 'pm2', 'u1'],
    person: async (id) => people.get(id) ?? null,
    notify: async (n) => void bells.push(n),
    email: { isConfigured: () => opts.emailOn ?? true, send: async (to, p) => void emails.push({ to, ...p }) },
  });
  return { alerts, bells, emails };
}

const row = { id: 'r1', taskId: 't1', userId: 'u1', kind: 'BEFORE', text: 'MICO360 SUPER URGENT: #ACME-7 Pump check - due 15 Dec. https://task.example.com/tasks/t1' } as SmsRow;

describe('“not delivered” alerts', () => {
  it('bells the project managers and whoever made it Super Urgent (never the person, nor inactive people); emails the person', async () => {
    const w = world();
    const r = await w.alerts.notDelivered({ row, reason: 'No delivery report within 10 minutes.' });
    expect(r).toEqual({ told: 2, emailed: true });
    expect(w.bells.map((b) => b.userId).sort()).toEqual(['boss', 'pm1']);
    expect(w.bells[0]).toMatchObject({ title: 'SMS to Sara Ali about ACME-7 wasn’t delivered (No delivery report within 10 minutes).', taskId: 't1' });
    expect(w.emails).toEqual([
      { to: 'sara@contoso.example', heading: NOT_DELIVERED_WORDS.emailHeading, message: row.text, actionLabel: 'Open the task', actionLink: 'https://task.example.com/tasks/t1' },
    ]);
  });

  it('no email when email isn’t set up, the person has no address or isn’t active', async () => {
    for (const o of [{ emailOn: false }, { email: null }, { active: false }]) {
      const w = world(o);
      expect((await w.alerts.notDelivered({ row, reason: 'x' })).emailed).toBe(false);
      expect(w.emails).toEqual([]);
    }
  });

  it('the person who made it Super Urgent is told once even when also a manager, and not when they are the person', async () => {
    const w = world({ superUrgentById: 'pm1' });
    expect((await w.alerts.notDelivered({ row, reason: 'x' })).told).toBe(1);
    const self = world({ superUrgentById: 'u1' });
    expect((await self.alerts.notDelivered({ row, reason: 'x' })).told).toBe(1);
  });
});
