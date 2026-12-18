import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LinkProblem, fetchCalendar, linkHint, normalizeCalendarUrl } from './ical-fetch';

// Calendar integration: the pasted link is read with SSRF guards. Only a local stub server and stand-in DNS answers.
const problem = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'none';
  } catch (err) {
    return err instanceof LinkProblem ? err.code : `other: ${String(err)}`;
  }
};
const ICS = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';

let server: Server;
let base = '';
beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === '/cal.ics') return void res.writeHead(200, { 'content-type': 'text/calendar' }).end(ICS);
    if (url === '/hop') return void res.writeHead(302, { location: '/cal.ics' }).end();
    if (url === '/to-localhost') return void res.writeHead(302, { location: `http://localhost:${(server.address() as AddressInfo).port}/cal.ics` }).end();
    if (url === '/to-metadata') return void res.writeHead(301, { location: 'https://169.254.169.254/latest/meta-data' }).end();
    if (url === '/loop') return void res.writeHead(302, { location: '/loop' }).end();
    if (url === '/big') return void res.writeHead(200).end('X'.repeat(3000));
    if (url === '/big-stream') {
      res.writeHead(200);
      res.write('X'.repeat(1500));
      res.write('X'.repeat(1500));
      return void res.end();
    }
    if (url === '/slow') return void setTimeout(() => res.writeHead(200).end(ICS), 1500);
    if (url === '/private') return void res.writeHead(403).end();
    if (url === '/gone') return void res.writeHead(404).end();
    if (url === '/broken') return void res.writeHead(500).end();
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** The stub's own address is the only private host these tests let through. */
const onlyStub = { allowPrivateHosts: (host: string) => host === '127.0.0.1' };

describe('normalizeCalendarUrl', () => {
  it('takes https (webcal is read as https) and refuses everything else', () => {
    expect(normalizeCalendarUrl('  webcal://calendar.example.com/a/basic.ics ')).toBe('https://calendar.example.com/a/basic.ics');
    expect(normalizeCalendarUrl('https://outlook.example.com/owa/calendar/x/reachcalendar.ics')).toBe('https://outlook.example.com/owa/calendar/x/reachcalendar.ics');
    for (const bad of ['http://calendar.example.com/a.ics', 'ftp://x.example.com/a', 'file:///etc/passwd', 'not a link', '', 'https://user:pw@calendar.example.com/a.ics', `https://calendar.example.com/${'a'.repeat(2100)}`]) {
      expect(() => normalizeCalendarUrl(bad), bad).toThrow(LinkProblem);
    }
  });

  // Review, 18 Dec 2026: only the https port — a link can't be used to probe other ports (a redirect neither).
  it('only port 443: any other port is refused, a webcal link too', () => {
    expect(normalizeCalendarUrl('https://calendar.example.com:443/a.ics')).toBe('https://calendar.example.com/a.ics');
    for (const bad of ['https://calendar.example.com:8443/a.ics', 'https://calendar.example.com:22/a', 'webcal://calendar.example.com:6379/a.ics', 'https://calendar.example.com:80/a.ics']) {
      expect(() => normalizeCalendarUrl(bad), bad).toThrow(expect.objectContaining({ code: 'NOT_ALLOWED' }));
    }
  });

  it('refuses internal hosts by their form', () => {
    for (const bad of ['https://127.0.0.1/a.ics', 'https://[::1]/a.ics', 'https://localhost/a.ics', 'https://intranet/a.ics', 'https://169.254.169.254/latest', 'https://10.1.2.3/a', 'https://files.corp/a.ics', 'https://[::ffff:127.0.0.1]/a']) {
      expect(() => normalizeCalendarUrl(bad), bad).toThrow(expect.objectContaining({ code: 'NOT_ALLOWED' }));
    }
  });

  it('a hint shows the host only, never the private part', () => {
    expect(linkHint('https://calendar.example.com/calendar/ical/secret-part/basic.ics')).toBe('calendar.example.com/…');
  });
});

describe('fetchCalendar', () => {
  it('reads a calendar from the stub, following a redirect', async () => {
    expect(await fetchCalendar(`${base}/cal.ics`, onlyStub)).toBe(ICS);
    expect(await fetchCalendar(`${base}/hop`, onlyStub)).toBe(ICS);
  });

  it('a public-looking name whose DNS answer is private is refused (before any connection)', async () => {
    const lookup = async () => [{ address: '10.0.0.5' }];
    expect(await problem(fetchCalendar('https://calendar.example.com/a.ics', { lookup }))).toBe('NOT_ALLOWED');
    const mixed = async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }];
    expect(await problem(fetchCalendar('https://calendar.example.com/a.ics', { lookup: mixed }))).toBe('NOT_ALLOWED');
    const v6 = async () => [{ address: 'fe80::1' }];
    expect(await problem(fetchCalendar('https://calendar.example.com/a.ics', { lookup: v6 }))).toBe('NOT_ALLOWED');
    const none = async () => {
      throw new Error('ENOTFOUND');
    };
    expect(await problem(fetchCalendar('https://nowhere.example.com/a.ics', { lookup: none }))).toBe('UNREACHABLE');
  });

  it('a redirect to an internal address is refused', async () => {
    expect(await problem(fetchCalendar(`${base}/to-localhost`, onlyStub))).toBe('NOT_ALLOWED');
    expect(await problem(fetchCalendar(`${base}/to-metadata`, onlyStub))).toBe('NOT_ALLOWED');
    expect(await problem(fetchCalendar(`${base}/loop`, onlyStub))).toBe('UNREACHABLE');
  });

  it('size and time limits, and plain answers for refused, missing and broken links', async () => {
    expect(await problem(fetchCalendar(`${base}/big`, { ...onlyStub, maxBytes: 2000 }))).toBe('TOO_BIG');
    expect(await problem(fetchCalendar(`${base}/big-stream`, { ...onlyStub, maxBytes: 2000 }))).toBe('TOO_BIG');
    expect(await problem(fetchCalendar(`${base}/slow`, { ...onlyStub, timeoutMs: 300 }))).toBe('TIMEOUT');
    expect(await problem(fetchCalendar(`${base}/private`, onlyStub))).toBe('NO_ACCESS');
    expect(await problem(fetchCalendar(`${base}/gone`, onlyStub))).toBe('NOT_FOUND');
    expect(await problem(fetchCalendar(`${base}/broken`, onlyStub))).toBe('UNREACHABLE');
  });

  it('without the test switch, the stub itself (loopback, plain http) is refused', async () => {
    expect(await problem(fetchCalendar(`${base}/cal.ics`))).toBe('NOT_ALLOWED');
    expect(await problem(fetchCalendar('http://calendar.example.com/a.ics'))).toBe('BAD_LINK');
    expect(await problem(fetchCalendar(`${base.replace('http:', 'https:')}/cal.ics`))).toBe('NOT_ALLOWED');
  });
});
