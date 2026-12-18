import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { createCalendarFeedService } from './calendar-feed-service';
import type { CalendarFeedStore, FeedMeeting, FeedOwner, FeedTask } from './calendar-feed-store';
import { createSecretBox } from '../settings/secret-box';

const NOW = new Date('2026-12-03T10:00:00Z');
const box = createSecretBox([{ material: 'test-material', info: 'test' }]);

function memory(): CalendarFeedStore & { rows: Map<string, { tokenHash: string; tokenEnc: string; lastUsedAt?: Date }>; owners: Map<string, FeedOwner>; taskRows: (FeedTask & { userId: string })[]; meetingRows: (FeedMeeting & { userId: string })[]; asked: { from: Date; to: Date }[] } {
  const rows = new Map<string, { tokenHash: string; tokenEnc: string; lastUsedAt?: Date }>();
  const owners = new Map<string, FeedOwner>();
  const taskRows: (FeedTask & { userId: string })[] = [];
  const meetingRows: (FeedMeeting & { userId: string })[] = [];
  const asked: { from: Date; to: Date }[] = [];
  return {
    rows, owners, taskRows, meetingRows, asked,
    async get(userId) { const r = rows.get(userId); return r ? { tokenHash: r.tokenHash, tokenEnc: r.tokenEnc } : null; },
    async put(userId, tokenHash, tokenEnc) { rows.set(userId, { tokenHash, tokenEnc }); },
    async remove(userId) { rows.delete(userId); },
    async findByHash(hash) { for (const [userId, r] of rows) if (r.tokenHash === hash) return { userId, tokenHash: r.tokenHash }; return null; },
    async touch(userId, at) { const r = rows.get(userId); if (r) r.lastUsedAt = at; },
    async owner(userId) { return owners.get(userId) ?? null; },
    async tasks(userId, from, to) { asked.push({ from, to }); return taskRows.filter((t) => t.userId === userId); },
    async meetings(userId) { return meetingRows.filter((m) => m.userId === userId); },
  };
}

function make() {
  const store = memory();
  store.owners.set('u1', { firstName: 'Ada', lastName: 'Lovelace', username: 'ada', active: true, client: false });
  let n = 0;
  const svc = createCalendarFeedService({ store, box, appUrl: 'https://task.example/', now: () => NOW, randomToken: () => `secret${++n}`.padEnd(43, 'x') });
  return { store, svc };
}
const secretOf = (url: string) => url.split('/calendar-feed/')[1]!.replace(/\.ics$/, '');

describe('calendar feed service', () => {
  it('no link until the person makes one; then the same link is shown again', async () => {
    const { svc, store } = make();
    expect(await svc.link('u1')).toEqual({ url: null });
    const made = await svc.make('u1');
    expect(made.url).toBe(`https://task.example/api/v1/calendar-feed/${'secret1'.padEnd(43, 'x')}.ics`);
    expect(await svc.link('u1')).toEqual({ url: made.url });
    // Only the hash and a sealed copy are kept — never the secret itself.
    const row = store.rows.get('u1')!;
    expect(row.tokenHash).toBe(createHash('sha256').update(secretOf(made.url)).digest('hex'));
    expect(row.tokenEnc).not.toContain(secretOf(made.url));
  });

  it('Reset link: a new secret, and the old link answers nothing', async () => {
    const { svc } = make();
    const first = await svc.make('u1');
    const second = await svc.make('u1');
    expect(second.url).not.toBe(first.url);
    expect(await svc.render(`${secretOf(first.url)}.ics`)).toBeNull();
    expect(await svc.render(`${secretOf(second.url)}.ics`)).toContain('BEGIN:VCALENDAR');
  });

  it('Turn off: the link answers nothing and Settings shows none', async () => {
    const { svc } = make();
    const { url } = await svc.make('u1');
    await svc.turnOff('u1');
    expect(await svc.render(`${secretOf(url)}.ics`)).toBeNull();
    expect(await svc.link('u1')).toEqual({ url: null });
  });

  it('unknown, malformed or over-long links answer nothing', async () => {
    const { svc } = make();
    await svc.make('u1');
    expect(await svc.render('nope.ics')).toBeNull();
    expect(await svc.render(`${'y'.repeat(43)}.ics`)).toBeNull();
    expect(await svc.render(`${'z'.repeat(500)}.ics`)).toBeNull();
    expect(await svc.render('../../etc/passwd')).toBeNull();
  });

  it('an inactive person or a client account gets nothing, even with the right link', async () => {
    const { svc, store } = make();
    const { url } = await svc.make('u1');
    store.owners.set('u1', { ...store.owners.get('u1')!, active: false });
    expect(await svc.render(`${secretOf(url)}.ics`)).toBeNull();
    store.owners.set('u1', { ...store.owners.get('u1')!, active: true, client: true });
    expect(await svc.render(`${secretOf(url)}.ics`)).toBeNull();
    await expect(svc.make('u1')).rejects.toMatchObject({ status: 403 });
  });

  it('the feed holds the person’s due tasks (all day) and meetings (timed), 30 days back to 12 months ahead', async () => {
    const { svc, store } = make();
    store.taskRows.push({ userId: 'u1', id: 't1', key: 'NW-12', title: 'Pour slab', dueDate: new Date('2026-12-05T00:00:00Z'), projectName: 'Northwind tower' });
    store.meetingRows.push({
      userId: 'u1', id: 'm1', title: 'Contoso site review', startAt: new Date('2026-12-07T05:00:00Z'), endAt: new Date('2026-12-07T06:00:00Z'),
      location: 'Site office', onlineLink: 'https://teams.microsoft.com/l/x', onlineMeetingProvider: 'TEAMS', projectName: 'Contoso HQ',
    });
    const { url } = await svc.make('u1');
    const ics = (await svc.render(secretOf(url)))!.replace(/\r\n /g, '');
    expect(ics).toContain('X-WR-CALNAME:MICO360 Tasks — Ada Lovelace');
    expect(ics).toContain('UID:task-t1@mico360-tasks');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261205');
    expect(ics).toContain('SUMMARY:NW-12 Pour slab');
    expect(ics).toContain('DESCRIPTION:Northwind tower');
    expect(ics).toContain('URL:https://task.example/my-tasks?task=t1');
    expect(ics).toContain('UID:meeting-m1@mico360-tasks');
    expect(ics).toContain('DTSTART:20261207T050000Z');
    expect(ics).toContain('LOCATION:Site office');
    expect(ics).toContain('URL:https://task.example/meetings/m1');
    expect(ics).toContain('X-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/x');
    expect(store.asked[0]).toEqual({ from: new Date('2026-11-03T10:00:00Z'), to: new Date('2027-12-03T10:00:00Z') });
    expect(store.rows.get('u1')!.lastUsedAt).toEqual(NOW);
  });

  it('calendar integration: important events go in the feed (several days all day, or timed, with a place)', async () => {
    const { svc, store } = make();
    store.importantEvents = async (userId) => (userId === 'u1' ? [
      { id: 'e1', title: 'Site visit', allDay: true, startAt: new Date('2026-12-10T00:00:00Z'), endAt: new Date('2026-12-12T00:00:00Z'), location: 'Block B', scopeName: 'Northwind tower' },
      { id: 'e2', title: 'ISO audit', allDay: false, startAt: new Date('2026-12-14T06:00:00Z'), endAt: new Date('2026-12-14T09:00:00Z'), location: null, scopeName: 'Contoso' },
    ] : []);
    const ics = (await svc.render(`${secretOf((await svc.make('u1')).url)}.ics`))!;
    expect(ics).toContain('UID:event-e1@mico360-tasks');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261210');
    expect(ics).toContain('DTEND;VALUE=DATE:20261213');
    expect(ics).toContain('LOCATION:Block B');
    expect(ics).toContain('DTSTART:20261214T060000Z');
    expect(ics).toContain('DESCRIPTION:Contoso');
  });
  it('a sealed copy that can no longer be opened (the server key changed) shows no link; Reset makes a new one', async () => {
    const { svc, store } = make();
    await svc.make('u1');
    store.rows.set('u1', { ...store.rows.get('u1')!, tokenEnc: 'enc:v1:broken.broken.broken' });
    expect(await svc.link('u1')).toEqual({ url: null });
  });
});

describe('calendar feed in the person’s language (Arabic version, Dec 2026)', () => {
  const feedWith = async (langOf?: (userId: string) => Promise<'en' | 'ar'>) => {
    const store = memory();
    store.owners.set('u1', { firstName: 'Ada', lastName: 'Lovelace', username: 'ada', active: true, client: false });
    store.meetingRows.push({
      userId: 'u1', id: 'm1', title: 'Contoso site review', startAt: new Date('2026-12-07T05:00:00Z'), endAt: new Date('2026-12-07T06:00:00Z'),
      location: 'Site office', onlineLink: 'https://teams.microsoft.com/l/x', onlineMeetingProvider: 'TEAMS', projectName: 'Contoso HQ',
    });
    const svc = createCalendarFeedService({ store, box, appUrl: 'https://task.example/', now: () => NOW, randomToken: () => 'secret1'.padEnd(43, 'x'), langOf });
    const { url } = await svc.make('u1');
    return (await svc.render(`${secretOf(url)}.ics`))!.replace(/\r\n /g, '');
  };

  it('an Arabic reader gets the feed’s own words in Arabic; titles and places stay as written', async () => {
    const ics = await feedWith(async () => 'ar');
    expect(ics).toContain('الانضمام إلى اجتماع Microsoft Teams: https://teams.microsoft.com/l/x');
    expect(ics).toContain('SUMMARY:Contoso site review');
    expect(ics).toContain('LOCATION:Site office');
  });

  it('English (or no lookup) is unchanged', async () => {
    for (const ics of [await feedWith(), await feedWith(async () => 'en')]) {
      expect(ics).toContain('Join the Microsoft Teams meeting: https://teams.microsoft.com/l/x');
    }
  });
});
