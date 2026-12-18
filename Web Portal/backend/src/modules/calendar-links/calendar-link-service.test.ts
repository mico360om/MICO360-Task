import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app';
import { createTokenService } from '../auth/token-service';
import { createAuthService } from '../auth/auth-service';
import { createSecretBox } from '../settings/secret-box';
import { createMemoryCalendarLinkStore } from './calendar-link-store';
import { createCalendarLinkService } from './calendar-link-service';
import { LinkProblem } from './ical-fetch';
import { IcalBusy, IcalTooBig, parseIcal } from './ical-parse';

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
    expect(await service.test('u1', GOOD)).toEqual({ ok: true, count: 2 });
    fetchText.mockRejectedValueOnce(new LinkProblem('TIMEOUT'));
    expect(await service.test('u1', GOOD)).toEqual({ ok: false, problem: 'TIMEOUT' });
    expect(await service.test('u1', 'https://localhost/a.ics')).toEqual({ ok: false, problem: 'NOT_ALLOWED' });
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

describe('calendar link reads (review, 18 Dec 2026)', () => {
  it('a calendar too big to read says so (the parse runs with a budget, in a worker on the server)', async () => {
    const mem = createMemoryCalendarLinkStore();
    const box = createSecretBox([{ material: 'calint-test-key', info: 'mico360/secrets/v1' }]);
    const service = createCalendarLinkService({ store: mem.store, box, fetchText: async () => ICS, timeZone: 'Asia/Muscat', now: () => NOW, parse: async () => { throw new IcalTooBig(); } });
    expect(await service.test('u1', GOOD)).toEqual({ ok: false, problem: 'TOO_BIG' });
  });

  it('the sweep reads 4 links at a time and keeps taking more while it has time', async () => {
    let inFlight = 0;
    let most = 0;
    const fetchText = vi.fn(async (_url: string) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return ICS;
    });
    const { service, mem, setClock } = setup(fetchText);
    for (let i = 0; i < 30; i++) await mem.store.add({ userId: `u${i}`, name: 'A', color: '#000000', urlEnc: (await import('../settings/secret-box')).createSecretBox([{ material: 'calint-test-key', info: 'mico360/secrets/v1' }]).encrypt(GOOD), urlHint: 'x' });
    setClock(new Date(NOW.getTime() + 31 * 60_000));
    expect(await service.refreshDue({ pageSize: 10, timeBudgetMs: 60_000 })).toBe(30);
    expect(most).toBe(4);
    expect([...mem.links.values()].every((l) => l.status === 'ok')).toBe(true);
    // Out of time: only the first four are started.
    setClock(new Date(NOW.getTime() + 62 * 60_000));
    expect(await service.refreshDue({ pageSize: 10, timeBudgetMs: 0 })).toBe(4);
  });

  it('a failing link waits longer each time (1 h, 4 h, 24 h); a good read or Refresh starts again', async () => {
    const fetchText = vi.fn(async (_url: string): Promise<string> => { throw new LinkProblem('NOT_FOUND'); });
    const { service, mem, setClock } = setup(fetchText);
    const made = await service.add('u1', { name: 'A', color: '#000000', url: GOOD });
    const at = (min: number) => setClock(new Date(NOW.getTime() + min * 60_000));
    const nextTry = () => mem.links.get(made.id)!.nextTryAt?.getTime();
    expect(nextTry()).toBe(NOW.getTime() + 60 * 60_000);
    at(31);
    expect(await service.refreshDue()).toBe(0);
    at(61);
    expect(await service.refreshDue()).toBe(1);
    expect(nextTry()).toBe(NOW.getTime() + (61 + 240) * 60_000);
    at(61 + 241);
    expect(await service.refreshDue()).toBe(1);
    expect(nextTry()).toBe(NOW.getTime() + (61 + 241 + 1440) * 60_000);
    // Refresh: the wait starts again (a failure → 1 hour).
    at(400);
    await service.refresh('u1', made.id);
    expect(nextTry()).toBe(NOW.getTime() + (400 + 60) * 60_000);
    // A good read clears it: back to every 30 minutes.
    fetchText.mockImplementation(async () => ICS);
    at(461);
    expect(await service.refreshDue()).toBe(1);
    expect(mem.links.get(made.id)).toMatchObject({ status: 'ok', failures: 0, nextTryAt: null });
  });

  it('one link is read once at a time (a lease); a database error never marks the link broken', async () => {
    let release: (v: string) => void = () => undefined;
    const fetchText = vi.fn(() => new Promise<string>((r) => (release = r)));
    const { service, mem } = setup(fetchText as never);
    const row = await mem.store.add({ userId: 'u1', name: 'A', color: '#000000', urlEnc: createSecretBox([{ material: 'calint-test-key', info: 'mico360/secrets/v1' }]).encrypt(GOOD), urlHint: 'x' });
    const first = service.refresh('u1', row.id);
    await new Promise((r) => setTimeout(r, 5));
    expect(await service.refreshDue()).toBe(0); // the first read still holds the link: the sweep leaves it
    await expect(service.refresh('u1', row.id)).rejects.toMatchObject({ status: 429 }); // one read a person at a time
    expect(fetchText).toHaveBeenCalledTimes(1);
    release(ICS);
    await first;
    expect(mem.links.get(row.id)!.status).toBe('ok');
    mem.store.replaceEvents = async () => { throw new Error('Deadlock found when trying to get lock'); };
    fetchText.mockImplementation(async () => ICS);
    await service.refresh('u1', row.id);
    expect(mem.links.get(row.id)).toMatchObject({ status: 'ok', problem: null });
    expect(mem.links.get(row.id)!.readingUntil).toBeNull();
  });
});

describe('calendar link reads — busy readers (re-review, 18 Dec 2026)', () => {
  const box = createSecretBox([{ material: 'calint-test-key', info: 'mico360/secrets/v1' }]);
  const busySetup = () => {
    const mem = createMemoryCalendarLinkStore();
    const parse = vi.fn(async (): Promise<never> => { throw new IcalBusy(); });
    let clock = NOW;
    const service = createCalendarLinkService({ store: mem.store, box, fetchText: async () => ICS, timeZone: 'Asia/Muscat', now: () => clock, parse });
    return { mem, parse, service, setClock: (d: Date) => (clock = d) };
  };

  it('the sweep leaves a link for its next turn when every reader is busy (never marked failed)', async () => {
    const { mem, service, parse, setClock } = busySetup();
    const row = await mem.store.add({ userId: 'u1', name: 'A', color: '#000000', urlEnc: box.encrypt(GOOD), urlHint: 'x' });
    expect(await service.refreshDue()).toBe(1);
    expect(mem.links.get(row.id)).toMatchObject({ status: 'new', problem: null, failures: 0, nextTryAt: null, readingUntil: null });
    setClock(new Date(NOW.getTime() + 5 * 60_000));
    expect(await service.refreshDue()).toBe(1); // tried again on the next turn
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it('Add keeps the link (read later); Test and Refresh answer "try again shortly" (429)', async () => {
    const { mem, service } = busySetup();
    const made = await service.add('u1', { name: 'A', color: '#000000', url: GOOD });
    expect(made).toMatchObject({ status: 'new', problem: null });
    expect(mem.links.get(made.id)).toMatchObject({ failures: 0, readingUntil: null });
    await expect(service.test('u1', GOOD)).rejects.toMatchObject({ status: 429 });
    await expect(service.refresh('u1', made.id)).rejects.toMatchObject({ status: 429 });
  });

  it('one Test, Add or Refresh at a time for each person', async () => {
    const waiting: Array<(v: string) => void> = [];
    const fetchText = vi.fn(() => new Promise<string>((r) => waiting.push(r)));
    const { service } = setup(fetchText as never);
    const first = service.test('u1', GOOD);
    await new Promise((r) => setTimeout(r, 5));
    await expect(service.test('u1', GOOD)).rejects.toMatchObject({ status: 429 });
    await expect(service.add('u1', { name: 'A', color: '#000000', url: GOOD })).rejects.toMatchObject({ status: 429 });
    const other = service.test('u2', GOOD); // someone else is not held up
    await new Promise((r) => setTimeout(r, 5));
    expect(fetchText).toHaveBeenCalledTimes(2);
    for (const r of waiting) r(ICS);
    await Promise.all([first, other]);
    fetchText.mockImplementation(async () => ICS);
    expect(await service.test('u1', GOOD)).toEqual({ ok: true, count: 2 }); // free again afterwards
  });
});

describe('calendar link reads — fair readers (third review, 18 Dec 2026)', () => {
  const box = createSecretBox([{ material: 'calint-test-key', info: 'mico360/secrets/v1' }]);
  type Kind = 'sweep' | 'person';
  const readers = (busyFor: Kind[] = []) => {
    const log: string[] = [];
    return {
      log,
      acquire: vi.fn(async (kind: Kind) => {
        log.push(`acquire:${kind}`);
        if (busyFor.includes(kind)) throw new IcalBusy();
        return { parse: async (text: string, req: { from: Date; to: Date; now: Date; defaultTimeZone: string }) => (log.push('parse'), parseIcal(text, req)), release: () => log.push('release') };
      }),
    };
  };
  const make = (reader: ReturnType<typeof readers>, fetchText = vi.fn(async (_url: string) => ICS)) => {
    const mem = createMemoryCalendarLinkStore();
    let clock = NOW;
    const service = createCalendarLinkService({ store: mem.store, box, fetchText: async (u) => (reader.log.push('download'), fetchText(u)), timeZone: 'Asia/Muscat', now: () => clock, readers: reader });
    return { mem, service, fetchText, setClock: (d: Date) => (clock = d) };
  };

  it('the sweep asks for a reader before it downloads; when none is free it stops this turn without downloading', async () => {
    const ok = readers();
    const a = make(ok);
    await a.mem.store.add({ userId: 'u1', name: 'A', color: '#000000', urlEnc: box.encrypt(GOOD), urlHint: 'x' });
    expect(await a.service.refreshDue({ concurrency: 1 })).toBe(1);
    expect(ok.log).toEqual(['acquire:sweep', 'download', 'parse']);

    const busy = readers(['sweep']);
    const b = make(busy);
    for (let i = 0; i < 5; i++) await b.mem.store.add({ userId: `u${i}`, name: 'A', color: '#000000', urlEnc: box.encrypt(GOOD), urlHint: 'x' });
    await b.service.refreshDue({ concurrency: 1 });
    expect(b.fetchText).not.toHaveBeenCalled();
    expect(busy.acquire).toHaveBeenCalledTimes(1); // the turn ends at the first "busy"
    expect([...b.mem.links.values()].every((l) => l.status === 'new' && l.readingUntil === null && l.failures === 0)).toBe(true);
  });

  it('a person’s read downloads first, then asks for a reader; a failed download gives the reader no work', async () => {
    const r = readers();
    const { service } = make(r);
    expect(await service.test('u1', GOOD)).toEqual({ ok: true, count: 2 });
    expect(r.log).toEqual(['download', 'acquire:person', 'parse']);
  });

  it('after a calendar too big to read, that person waits a minute before the next read', async () => {
    const r = readers();
    const { service, setClock } = make(r, vi.fn(async () => { throw new LinkProblem('TOO_BIG'); }));
    expect(await service.test('u1', GOOD)).toEqual({ ok: false, problem: 'TOO_BIG' });
    await expect(service.test('u1', GOOD)).rejects.toMatchObject({ status: 429, code: 'CALENDAR_WAIT' });
    await expect(service.add('u1', { name: 'A', color: '#000000', url: GOOD })).rejects.toMatchObject({ status: 429 });
    expect(await service.test('u2', GOOD)).toEqual({ ok: false, problem: 'TOO_BIG' }); // someone else isn't held up
    setClock(new Date(NOW.getTime() + 61_000));
    expect(await service.test('u1', GOOD)).toEqual({ ok: false, problem: 'TOO_BIG' });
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

  it('Test is limited per person, not per address: two people behind one address each get their own 10 a minute', async () => {
    const { service } = setup();
    const app = await buildApp({ authService, tokenService, calendarLinks: { service } });
    const test = (who: string) => app.inject({ method: 'POST', url: '/api/v1/users/me/calendar-links/test', headers: as(who), payload: { url: GOOD }, remoteAddress: '203.0.113.7' });
    for (let i = 0; i < 10; i++) expect((await test('u1')).statusCode).toBe(200);
    expect((await test('u1')).statusCode).toBe(429);
    expect((await test('u2')).statusCode).toBe(200);
  });
});
