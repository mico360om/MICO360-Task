import { describe, it, expect } from 'vitest';
import { browserText, detailText, groupNote, interactionWords, triesText, isNewSince, KIND_FILTERS, KIND_WORDS, lastTimeText, pageTimeNote, partsText, peopleText, personText, placeText, slowTimingText, timesText, topFrameText } from './error-log-words';

// 1.23.3 — where a slow request's time went: the server's own time, the database's part of it when the
// server's part matters (a second or more), and the network when the server's part is under half the whole.
describe('Error log words: where a slow request’s time went', () => {
  it('in the database', () => {
    expect(slowTimingText({ totalMs: 10_200, serverMs: 9900, dbMs: 9700 })).toBe('server 9.9 s · in the database 9.7 s');
    expect(slowTimingText({ totalMs: 10_200, serverMs: 9900, dbMs: 200 })).toBe('server 9.9 s · in the database 0.2 s'); // the server's own work
  });

  it('the network', () => {
    expect(slowTimingText({ totalMs: 12_000, serverMs: 100, dbMs: 40 })).toBe('server 0.1 s · the rest was the network');
    expect(slowTimingText({ totalMs: 12_000, serverMs: 30, dbMs: 10 })).toBe('server under 0.1 s · the rest was the network');
    expect(slowTimingText({ totalMs: 10_200, serverMs: 4000, dbMs: 3900 })).toBe('server 4.0 s · in the database 3.9 s · the rest was the network');
    expect(slowTimingText({ totalMs: 10_200, serverMs: 1500, dbMs: 20 })).toBe('server 1.5 s · in the database under 0.1 s · the rest was the network');
  });

  it('only what is known', () => {
    expect(slowTimingText({ totalMs: 10_200, serverMs: 9900, dbMs: null })).toBe('server 9.9 s');
    expect(slowTimingText({ totalMs: null, serverMs: 100, dbMs: 40 })).toBe('server 0.1 s');
    expect(slowTimingText(null)).toBe('');
    expect(slowTimingText(undefined)).toBe('');
  });

  it('a row says it of the last time, with that time’s whole wait', () => {
    expect(lastTimeText({ totalMs: 10_200, serverMs: 9900, dbMs: 9700 })).toBe('Last time 10.2 s: server 9.9 s · in the database 9.7 s');
    expect(lastTimeText({ totalMs: null, serverMs: 9900, dbMs: 9700 })).toBe('Last time: server 9.9 s · in the database 9.7 s');
    expect(lastTimeText(null)).toBe('');
  });
});

describe('Error log words', () => {
  it('counts and people', () => {
    expect(timesText(1)).toBe('1 time');
    expect(timesText(1234)).toBe('1,234 times');
    expect(peopleText({ people: 1, kind: 'ERROR' })).toBe('1 person');
    expect(peopleText({ people: 3, kind: 'ERROR' })).toBe('3 people');
    expect(peopleText({ people: 0, kind: 'ERROR' })).toBe('No one signed in');
    expect(peopleText({ people: 0, kind: 'SERVER' })).toBe('No one in particular');
    expect(peopleText({ people: 500, kind: 'SLOW' })).toBe('500+ people');
  });

  it('new since the last visit: first seen, or back after being fixed, after it; never on a first visit', () => {
    const prev = '2026-11-05T08:00:00.000Z';
    expect(isNewSince({ firstSeenAt: '2026-11-05T09:00:00.000Z', reopenedAt: null }, prev)).toBe(true);
    expect(isNewSince({ firstSeenAt: '2026-11-01T09:00:00.000Z', reopenedAt: '2026-11-05T09:00:00.000Z' }, prev)).toBe(true);
    expect(isNewSince({ firstSeenAt: '2026-11-01T09:00:00.000Z', reopenedAt: null }, prev)).toBe(false);
    expect(isNewSince({ firstSeenAt: '2026-11-05T09:00:00.000Z', reopenedAt: null }, null)).toBe(false);
  });

  it('who, where, the browser and the top frame', () => {
    expect(personText({ person: { id: 'u1', name: 'Sara Ali' }, kind: 'ERROR', job: null })).toBe('Sara Ali');
    expect(personText({ person: { id: 'u1', name: null }, kind: 'ERROR', job: null })).toBe('Someone no longer here');
    expect(personText({ person: null, kind: 'ERROR', job: null })).toBe('Not signed in');
    expect(personText({ person: null, kind: 'SERVER', job: 'nightly-backup' })).toBe('Background job');
    expect(placeText({ page: '/board', job: null })).toBe('/board');
    expect(placeText({ page: null, job: 'nightly-backup' })).toBe('nightly-backup');
    expect(browserText({ browser: 'Chrome 130', system: 'Windows' })).toBe('Chrome 130 on Windows');
    expect(browserText({ browser: null, system: null })).toBe('');
    expect(topFrameText({ topFile: 'src/pages/BoardPage.tsx', topLine: 42, topFunction: 'loadBoard' })).toBe('src/pages/BoardPage.tsx:42 (loadBoard)');
    expect(topFrameText({ topFile: 'BoardPage.js', topLine: null, topFunction: null })).toBe('BoardPage.js');
    expect(topFrameText({ topFile: null, topLine: null, topFunction: null })).toBe('');
    expect(detailText('chunk')).toMatch(/didn’t load/);
    expect(detailText(null)).toBe('');
  });
});

// 1.23.14 — where a slow request's time went, from the browser's own timing: the biggest part said in plain
// words (the owner's example: "waited 9.8 s before the server started answering; the server itself took …").
describe('Error log words: where the time went, from the browser (1.23.14)', () => {
  const t = (over: Record<string, number | null>) => ({ totalMs: 10_550, serverMs: 48, dbMs: 12, queueMs: 0, connectMs: 30, waitMs: 10_400, downloadMs: 120, ...over });

  it('waiting for the first byte while the server itself was quick: the hold-up was on the way', () => {
    // 1.34.2: said plainly to be outside the site's own work.
    expect(slowTimingText(t({}))).toBe('waited 10.4 s before the server started answering; the server itself took under 0.1 s — the hold-up was on the way between the browser and the server (the person’s connection or the hosting’s front door), not the site’s own work');
    expect(slowTimingText(t({ serverMs: null, dbMs: null }))).toBe('waited 10.4 s before the server started answering (the server didn’t say its own time)');
  });

  it('the server itself, a slow download, a slow connection, or no free connection', () => {
    expect(slowTimingText(t({ serverMs: 10_300, dbMs: 9_800 }))).toBe('the server took 10.3 s · in the database 9.8 s');
    expect(slowTimingText(t({ waitMs: 400, downloadMs: 10_100 }))).toBe('downloading the answer took 10.1 s');
    expect(slowTimingText(t({ waitMs: 300, connectMs: 10_200 }))).toBe('connecting to the server took 10.2 s (a slow or changing connection)');
    // 1.24.7: the site answers over HTTP/2 and HTTP/3 — one connection for every request, so it was never "no free connection".
    expect(slowTimingText(t({ waitMs: 300, queueMs: 10_200 }))).toBe('the browser waited 10.2 s before sending it (getting a connection to the site ready: the person’s network or the way to the hosting, not the site’s own work)');
  });

  // 1.24.7: an HTTP/3 connection that stopped answering: a long wait, then the request went over HTTP/2.
  const p = (over: Record<string, unknown>) => ({ ...t({ waitMs: 200, connectMs: 400, queueMs: 10_100 }), ...over });
  it('the protocol: an HTTP/3 connection that stopped answering, said in plain words', () => {
    expect(slowTimingText(p({ protocol: 'h2', priorProtocol: 'h3' }))).toBe('the browser waited 10.1 s before sending it (its HTTP/3 connection had stopped answering, so it went over HTTP/2 instead)');
    expect(slowTimingText(p({ protocol: 'h3', priorProtocol: 'h3' }))).toBe('the browser waited 10.1 s before sending it (getting a connection to the site ready: the person’s network or the way to the hosting, not the site’s own work)');
    expect(partsText(p({ protocol: 'h2', priorProtocol: 'h3' }))).toBe('Waiting for a connection 10.1 s · connecting 0.4 s · waiting for the first byte 0.2 s · downloading 0.1 s · over HTTP/2 (the request before it: HTTP/3)');
    expect(partsText(p({ protocol: 'http/1.1' }))).toMatch(/ · over HTTP\/1\.1$/);
  });

  it('the row: the last time’s whole wait first; the occurrence: each part', () => {
    expect(lastTimeText(t({ waitMs: 400, downloadMs: 10_100 }))).toBe('Last time 10.6 s: downloading the answer took 10.1 s');
    expect(partsText(t({}))).toBe('Waiting for a connection under 0.1 s · connecting under 0.1 s · waiting for the first byte 10.4 s · downloading 0.1 s');
    expect(partsText({ totalMs: 10_200, serverMs: 9900, dbMs: 9700 })).toBe(''); // an older report: no parts
  });
});

// 1.34.2 (live Error log, 10 Dec 2026): the server stuck on other work is named (it is the site's to fix); a wait on the
// way says it is outside the site; HTTP/1.1 (an antivirus or proxy) says why requests queued; Network rows say what they mean.
describe('Error log words: the server stuck on other work, and waits outside the site (1.34.2)', () => {
  const t = (over: Record<string, unknown>) => ({ totalMs: 12_100, serverMs: 300, dbMs: 20, queueMs: 0, connectMs: 30, waitMs: 12_000, downloadMs: 70, ...over });

  it('a request that waited behind other work on the server says so', () => {
    expect(slowTimingText(t({ stallMs: 9800 }))).toBe('waited 12.0 s before the server started answering: the server was busy with other work for 9.8 s before it could read it (see “The server was stuck on other work” in this log)');
    // A short stretch doesn't explain the wait: the network words stay.
    expect(slowTimingText(t({ stallMs: 400 }))).toMatch(/the hold-up was on the way/);
  });

  it('a server time made long by other work says how much of it', () => {
    expect(slowTimingText(t({ waitMs: 11_400, serverMs: 11_300, dbMs: 1300, busyMs: 9800 }))).toBe('the server took 11.3 s · in the database 1.3 s · busy with other work 9.8 s');
    expect(slowTimingText({ totalMs: 11_600, serverMs: 11_300, dbMs: 1300, busyMs: 9800 })).toBe('server 11.3 s · in the database 1.3 s · busy with other work 9.8 s');
    expect(slowTimingText({ totalMs: 11_600, serverMs: 11_300, dbMs: 1300, busyMs: 300 })).toBe('server 11.3 s · in the database 1.3 s');
  });

  it('waiting to send over HTTP/1.1: only 6 requests at a time (an antivirus or a proxy)', () => {
    expect(slowTimingText(t({ waitMs: 200, queueMs: 11_900, protocol: 'http/1.1' }))).toBe('the browser waited 11.9 s before sending it: it was using HTTP/1.1, which sends only 6 requests at a time (an antivirus or a company proxy usually causes this)');
  });

  it('Network rows and the live connection say what they mean, and that the site tries again', () => {
    expect(groupNote({ kind: 'NETWORK', title: 'A request didn’t reach the server (blocked on the way?)' })).toBe(
      'These requests never reached the site: something between the person’s device and the hosting stopped them (their Wi-Fi or mobile data, a VPN, an antivirus or firewall, or the hosting’s front door). The site tried each one again by itself. Only failures seen on screen, with the device online, are counted.',
    );
    expect(groupNote({ kind: 'NETWORK', title: 'The live connection couldn’t connect for over a minute' })).toBe(
      'Live updates couldn’t connect for over a minute while the page was on screen. The pages still work; changes from others show when the person refreshes. Usually the person’s network, a VPN or a firewall.',
    );
    expect(groupNote({ kind: 'SLOW', title: 'Slow to show the page' })).toBe(pageTimeNote({ kind: 'SLOW', title: 'Slow to show the page' }));
    expect(groupNote({ kind: 'ERROR', title: 'TypeError: x' })).toBe('');
    expect(groupNote({ kind: 'SERVER', title: 'The server was stuck on other work for 10.2 s and answered no one meanwhile' })).toBe(
      'The server answers everyone on one line of work: while one job holds it, every other request waits. “Running then” in each time below names what was running, longest first: the first is usually the cause.',
    );
  });
});

describe('Error log words: update restarts and page times (1.23.14)', () => {
  it('an update restart is its own calm kind, with the Server chip', () => {
    expect(KIND_WORDS.UPDATE).toEqual({ label: 'Update restart', tone: 'neutral' });
    expect(KIND_FILTERS.find((f) => f.key === 'server')!.hint).toBe('Failed requests and background jobs on the server, and update restarts');
    expect(peopleText({ people: 0, kind: 'UPDATE' })).toBe('No one in particular');
    expect(personText({ person: null, kind: 'UPDATE', job: 'daily-task-emails' })).toBe('Background job');
    expect(detailText('slow')).toBe('Request held up while the server started');
  });

  it('page-show rows say their times count only while the page is on screen; no other row does', () => {
    expect(pageTimeNote({ kind: 'SLOW', title: 'Slow to show the page' })).toBe('Counted only while the page is on screen — older entries may include time it spent in the background.');
    expect(pageTimeNote({ kind: 'SLOW', title: 'Slow page load' })).not.toBe('');
    expect(pageTimeNote({ kind: 'SLOW', title: 'Slow request: GET /api/v1/tasks' })).toBe('');
    expect(pageTimeNote({ kind: 'ERROR', title: 'Slow to show the page' })).toBe('');
  });

  it('a slow click or key press says what it was on', () => {
    expect(interactionWords({ detail: 'inp', resource: 'a click on a button' })).toBe('On a click on a button');
    expect(interactionWords({ detail: 'inp', resource: null })).toBe('');
    expect(interactionWords({ detail: 'api', resource: 'GET /api/v1/tasks' })).toBe('');
  });
});

describe('Error log words: a request held up by an update restart (1.23.14 review)', () => {
  it('says the server was starting, not a hold-up on the way', () => {
    const t = { totalMs: 15_900, serverMs: 7, dbMs: 4, queueMs: 0, connectMs: 0, waitMs: 15_900, downloadMs: 0 };
    expect(slowTimingText(t, 'UPDATE')).toBe('waited 15.9 s while the server started; the server itself then took under 0.1 s');
    expect(lastTimeText(t, 'UPDATE')).toBe('Last time 15.9 s: waited 15.9 s while the server started; the server itself then took under 0.1 s');
    expect(detailText('stopping')).toBe('While the server stopped');
    expect(detailText('starting')).toBe('While the server started (an update or a restart)');
  });
});

// 1.23.23: a read the site tried 3 times before it was logged says so on its occurrence.
describe('Error log words: a dropped request tried again (1.23.23)', () => {
  it('says how many tries a failed request took; nothing for other rows or older reports', () => {
    expect(triesText({ kind: 'NETWORK', detail: 'api', value: 3 })).toBe('Tried 3 times');
    expect(triesText({ kind: 'UPDATE', detail: 'api', value: 3 })).toBe('Tried 3 times');
    expect(triesText({ kind: 'NETWORK', detail: 'api', value: null })).toBe('');
    expect(triesText({ kind: 'NETWORK', detail: 'api', value: 1 })).toBe('');
    expect(triesText({ kind: 'NETWORK', detail: 'socket', value: 3 })).toBe('');
    expect(triesText({ kind: 'SLOW', detail: 'api', value: 10_550 })).toBe('');
    expect(triesText({ kind: 'UPDATE', detail: 'slow', value: 15_900 })).toBe('');
    expect(triesText({ kind: 'NETWORK', detail: 'api', value: 2.5 })).toBe('');
  });
});

// 15 Dec 2026: the two new rows say what they mean.
describe('Error log words: the rows of 15 Dec 2026', () => {
  it('a request held up before it was sent says it is the person’s connection, not the site', () => {
    expect(groupNote({ kind: 'NETWORK', title: 'Requests waited for the person’s connection before they were sent' })).toBe(
      'The browser held these requests back before sending them while it got a connection to the site ready; the server answered each one quickly once it came. That wait is the person’s network (Wi-Fi or mobile data, a VPN, an antivirus or a company proxy), not the site’s speed.',
    );
    expect(detailText('wait')).toBe('Waiting for the connection');
  });

  it('a page of an older version missing a file after an update', () => {
    expect(detailText('code')).toBe('A page still open on an older version');
  });
});
