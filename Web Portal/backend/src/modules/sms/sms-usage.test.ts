import { describe, expect, it } from 'vitest';
import { createMemorySmsStore } from './memory-sms-store';
import { monthRange, summarizeUsage, usageCounts } from './sms-usage';
import type { SmsRow, SmsStatus } from './sms-store';

// Owner (12 Dec 2026): SMS usage on System Settings → SMS — what was given to the gateway (what the SIM pays for), with
// delivered / failed / not-sent counts beside it; months in the company time zone.
const TZ = 'Asia/Muscat';
const row = (p: Partial<SmsRow> & { status: SmsStatus }): SmsRow =>
  ({ id: Math.random().toString(36), kind: 'ASSIGNED', taskId: 't1', userId: 'u1', acceptedAt: null, failedAt: null, deliveredAt: null, createdAt: new Date('2026-12-05T06:00:00Z'), ...p }) as SmsRow;

describe('SMS usage', () => {
  it('a month in the company time zone', () => {
    expect(monthRange('2026-12', TZ)).toEqual({ from: new Date('2026-11-30T20:00:00Z'), to: new Date('2026-12-31T20:00:00Z') });
  });

  it('counts given to the gateway (accepted), delivered, failed and not sent (blocked) in a period', () => {
    const from = new Date('2026-12-01T00:00:00Z');
    const to = new Date('2026-12-02T00:00:00Z');
    const at = new Date('2026-12-01T08:00:00Z');
    const rows = [
      row({ status: 'DELIVERED', acceptedAt: at, deliveredAt: at }),
      row({ status: 'SENT', acceptedAt: at }),
      row({ status: 'FAILED', acceptedAt: at, failedAt: at }),
      row({ status: 'FAILED', failedAt: at }), // refused by the gateway: never accepted
      row({ status: 'BLOCKED', createdAt: at }),
      row({ status: 'DELIVERED', acceptedAt: new Date('2026-12-03T08:00:00Z') }), // another day
    ];
    expect(usageCounts(rows, from, to)).toEqual({ accepted: 3, delivered: 1, failed: 2, blocked: 1 });
  });

  it('a month by day, by person (top 20) and by project; test messages on their own line', () => {
    const d = (iso: string) => new Date(iso);
    const rows = [
      row({ status: 'DELIVERED', acceptedAt: d('2026-12-01T05:00:00Z'), userId: 'u1', taskId: 't1' }),
      row({ status: 'DELIVERED', acceptedAt: d('2026-12-01T21:00:00Z'), userId: 'u2', taskId: 't2' }), // 2 Dec in Muscat
      row({ status: 'SENT', acceptedAt: d('2026-12-02T06:00:00Z'), userId: 'u1', taskId: 't2' }),
      row({ status: 'SENT', acceptedAt: d('2026-12-02T07:00:00Z'), kind: 'TEST', userId: null, taskId: null }),
    ];
    const s = summarizeUsage({
      rows,
      month: '2026-12',
      timeZone: TZ,
      names: new Map([['u1', 'Sara Ali'], ['u2', 'Omar Said']]),
      projects: new Map([['t1', { id: 'p1', name: 'Contoso tower' }], ['t2', { id: 'p2', name: 'Fabrikam depot' }]]),
    });
    expect(s.byDay.find((x) => x.day === '2026-12-01')).toMatchObject({ accepted: 1, delivered: 1 });
    expect(s.byDay.find((x) => x.day === '2026-12-02')).toMatchObject({ accepted: 3, delivered: 1 });
    expect(s.byDay).toHaveLength(31);
    expect(s.byPerson).toEqual([
      { key: 'u1', name: 'Sara Ali', accepted: 2, delivered: 1, failed: 0, blocked: 0 },
      { key: 'u2', name: 'Omar Said', accepted: 1, delivered: 1, failed: 0, blocked: 0 },
      { key: 'TEST', name: 'Test messages', accepted: 1, delivered: 0, failed: 0, blocked: 0 },
    ]);
    expect(s.byProject.map((p) => [p.name, p.accepted])).toEqual([
      ['Fabrikam depot', 2],
      ['Contoso tower', 1],
      ['Test messages', 1],
    ]);
  });

  it('the store reads a period’s rows: accepted, failed or made in it', async () => {
    const store = createMemorySmsStore(() => new Date('2026-12-12T06:00:00Z'));
    const base = { taskId: 't1', userId: 'u1', kind: 'ASSIGNED' as const, beforeMinutes: null, dueDay: null, phone: '+96891234567', text: 'x', nextAttemptAt: new Date() };
    await store.insert({ ...base, dedupeKey: 'in', status: 'BLOCKED', createdAt: new Date('2026-12-05T06:00:00Z') });
    const acc = await store.insert({ ...base, dedupeKey: 'acc', status: 'SENT', createdAt: new Date('2026-11-30T19:00:00Z') });
    await store.update(acc!.id, { acceptedAt: new Date('2026-12-01T06:00:00Z') });
    await store.insert({ ...base, dedupeKey: 'out', status: 'BLOCKED', createdAt: new Date('2026-11-05T06:00:00Z') });
    const got = await store.usageRows(new Date('2026-11-30T20:00:00Z'), new Date('2026-12-31T20:00:00Z'));
    expect(got.map((r) => r.dedupeKey).sort()).toEqual(['acc', 'in']);
  });
});
