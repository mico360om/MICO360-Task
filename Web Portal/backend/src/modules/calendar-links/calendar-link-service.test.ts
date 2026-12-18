import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createSecretBox } from '../settings/secret-box';
import { createMemoryCalendarLinkStore } from './calendar-link-store';
import { createCalendarLinkService } from './calendar-link-service';
import { LinkProblem } from './ical-fetch';

// Calendar integration: pasted calendar links — the person's own, encrypted, shown again only as a host.
const NOW = new Date('2027-01-10T08:00:00Z');
const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:x1', 'SUMMARY:Dentist', 'DTSTART:20270112T060000Z', 'DTEND:20270112T070000Z', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:x2', 'SUMMARY:Leave', 'DTSTART;VALUE=DATE:20270115', 'DTEND;VALUE=DATE:20270117', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const GOOD = 'https://calendar.example.com/calendar/ical/secret-abc/basic.ics';

function setup(fetchText = vi.fn(async (_url: string) => ICS)) {
  const mem = createMemoryCalendarLinkStore();
  const box = createSecretBox([{ material: 'calint-test-key', info: 'mico360/secrets/v1' }]);
  let clock = NOW;
  const service = createCalendarLinkService({ store: mem.store, box, fetchText, timeZone: 'Asia/Muscat', now: () => clock });
  return { service, mem, box, fetchText, setClock: (d: Date) => (clock = d) };
}

describe('calendar link service', () => {
  it('adds a link: encrypted, shown as its host only, read at once', async () => {
    const { service, mem, box, fetchText } = setup();
    const v = await service.add('u1', { name: 'Personal', color: '#1E88E5', url: `  ${GOOD.replace('https://', 'webcal://')} ` });
    expect(v).toMatchObject({ name: 'Personal', color: '#1e88e5', hint: 'calendar.example.com/…', status: 'ok', problem: null, eventCount: 2 });
    expect(JSON.stringify(v)).not.toContain('secret-abc');
    const row = [...mem.links.values()][0]!;
    expect(row.urlEnc.startsWith('enc:v1:')).toBe(true);
    expect(row.urlEnc).not.toContain('secret-abc');
    expect(box.decrypt(row.urlEnc)).toBe(GOOD);
    expect(fetchText).toHaveBeenCalledWith(GOOD);
    expect(JSON.stringify(await service.list('u1'))).not.toContain('secret-abc');
  });

  it('at most 3 links; a name, a colour and an https link are needed', async () => {
    const { service } = setup();
    for (const n of ['A', 'B', 'C']) await service.add('u1', { name: n, color: '#000000', url: GOOD });
    await expect(service.add('u1', { name: 'D', color: '#000000', url: GOOD })).rejects.toThrow('up to 3');
    await expect(service.add('u2', { name: '', color: '#000000', url: GOOD })).rejects.toThrow('name');
    await expect(service.add('u2', { name: 'X', color: 'blue', url: GOOD })).rejects.toThrow('colour');
    await expect(service.add('u2', { name: 'X', color: '#000000', url: 'http://calendar.example.com/a.ics' })).rejects.toThrow('calendar link');
    await expect(service.add('u2', { name: 'X', color: '#000000', url: 'https://192.168.1.10/a.ics' })).rejects.toThrow('can’t be used');
  });

  it('a link that cannot be read is kept with its problem and its old events; a later good read clears it', async () => {
    const fetchText = vi.fn(async (_url: string) => ICS);
    const { service, mem, setClock } = setup(fetchText);
    const v = await service.add('u1', { name: 'Work', color: '#43a047', url: GOOD });
    fetchText.mockRejectedValueOnce(new LinkProblem('NO_ACCESS'));
    const failed = await service.refresh('u1', v.id);
    expect(failed).toMatchObject({ status: 'error', problem: 'NO_ACCESS', eventCount: 2 });
    expect(mem.events).toHaveLength(2);
    fetchText.mockResolvedValueOnce('<html>sign in</html>');
    expect((await service.refresh('u1', v.id)).problem).toBe('NOT_ICAL');
    setClock(new Date(NOW.getTime() + 60_000));
    expect((await service.refresh('u1', v.id)).status).toBe('ok');
  });

  it('another person cannot see, change, refresh or remove my link, nor read my events', async () => {
    const { service } = setup();
    const v = await service.add('u1', { name: 'Mine', color: '#000000', url: GOOD });
    await expect(service.update('u2', v.id, { name: 'X' })).rejects.toThrow('not found');
    await expect(service.refresh('u2', v.id)).rejects.toThrow('not found');
    await expect(service.remove('u2', v.id)).rejects.toThrow('not found');
    expect(await service.list('u2')).toEqual([]);
    expect(await service.eventsFor('u2', new Date('2027-01-01'), new Date('2027-02-01'))).toEqual([]);
    const mine = await service.eventsFor('u1', new Date('2027-01-01'), new Date('2027-02-01'));
    expect(mine.map((e) => [e.title, e.allDay, e.start, e.end, e.calendarName])).toEqual([
      ['Dentist', false, '2027-01-12T06:00:00.000Z', '2027-01-12T07:00:00.000Z', 'Mine'],
      ['Leave', true, '2027-01-15', '2027-01-16', 'Mine'],
    ]);
  });

  it('removing a link removes its events', async () => {
    const { service, mem } = setup();
    const v = await service.add('u1', { name: 'Mine', color: '#000000', url: GOOD });
    await service.remove('u1', v.id);
    expect(mem.events).toHaveLength(0);
    expect(await service.list('u1')).toEqual([]);
  });

  it('test: a count, or what is wrong — nothing saved', async () => {
    const fetchText = vi.fn(async (_url: string) => ICS);
    const { service, mem } = setup(fetchText);
    expect(await service.test(GOOD)).toEqual({ ok: true, count: 2 });
    fetchText.mockRejectedValueOnce(new LinkProblem('TIMEOUT'));
    expect(await service.test(GOOD)).toEqual({ ok: false, problem: 'TIMEOUT' });
    expect(await service.test('https://localhost/a.ics')).toEqual({ ok: false, problem: 'NOT_ALLOWED' });
    expect(mem.links.size).toBe(0);
  });

  it('the sweep reads links not read for 30 minutes', async () => {
    const fetchText = vi.fn(async (_url: string) => ICS);
    const { service, setClock } = setup(fetchText);
    await service.add('u1', { name: 'A', color: '#000000', url: GOOD });
    fetchText.mockClear();
    setClock(new Date(NOW.getTime() + 10 * 60_000));
    expect(await service.refreshDue()).toBe(0);
    setClock(new Date(NOW.getTime() + 31 * 60_000));
    expect(await service.refreshDue()).toBe(1);
    expect(fetchText).toHaveBeenCalledTimes(1);
  });
});

describe('calendar link routes', () => {
  const tokenService = createTokenService({
    accessSecret: 'links-access',
    refreshSecret: 'links-refresh',
    accessTtl: 900,
    refreshTtl: 1000,
    refreshStore: { async save() {}, async findValid() { return null; }, async revoke() {}, async revokeAllForUser() {} },
  });
  const authService = createAuthService({
    users: { async findByIdentifier() { return null; }, async findById() { return null; }, async applyFailedAttempt() {}, async resetFailedAttempts() {} },
    maxAttempts: 5,
  });
  const as = (id: string) => ({ authorization: `Bearer ${tokenService.issueAccessToken({ id, roles: ['EMPLOYEE'] })}` });

  it('add, list, rename, refresh, test and remove — own links only, audited without the address', async () => {
    const { service } = setup();
    const audit = { record: vi.fn(async () => undefined) };
    const app = await buildApp({ authService, tokenService, calendarLinks: { service }, auditService: audit as never });
    const add = await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-links', headers: as('u1'), payload: { name: 'Personal', color: '#112233', url: GOOD } });
    expect(add.statusCode).toBe(201);
    const id = add.json().data.id as string;
    expect(add.body).not.toContain('secret-abc');
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/calendar-links', headers: as('u1') })).json().data).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/calendar-links', headers: as('u2') })).json().data).toEqual([]);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/users/me/calendar-links/${id}`, headers: as('u2'), payload: { name: 'X' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/users/me/calendar-links/${id}`, headers: as('u1'), payload: { name: 'Home' } })).json().data.name).toBe('Home');
    expect((await app.inject({ method: 'POST', url: `/api/v1/users/me/calendar-links/${id}/refresh`, headers: as('u1') })).json().data.status).toBe('ok');
    expect((await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-links/test', headers: as('u1'), payload: { url: GOOD } })).json().data).toEqual({ ok: true, count: 2 });
    const bad = await app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-links', headers: as('u1'), payload: { name: 'X', color: '#112233', url: 'https://10.0.0.1/a.ics' } });
    expect(bad.statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/users/me/calendar-links/${id}`, headers: as('u2') })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/users/me/calendar-links/${id}`, headers: as('u1') })).statusCode).toBe(204);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('secret-abc');
    expect(audit.record.mock.calls.map((c) => (c as unknown as [{ action: string }])[0].action)).toEqual(['calendar_link.added', 'calendar_link.removed']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/users/me/calendar-links' })).statusCode).toBe(401);
  });
});
