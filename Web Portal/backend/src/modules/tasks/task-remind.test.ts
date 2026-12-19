import { describe, expect, it } from 'vitest';
import { cleanNote, createDoubleClickGuard, onTheTask, remindNotice, remindSchema, reminderActivityMeta, sameChannels } from './task-remind';
import { noticeIn, noticeKeys } from '../notifications/notice-text';
import { buildTimeline } from '../activity/activity-feed';
import { translateText } from '../../lib/server-i18n';

/** Send reminder (20 Dec 2026): the pure rules. */

describe('who is on the task', () => {
  const task = { createdById: 'c', assigneeIds: ['a'], watcherIds: ['w'] };
  it('creator, assignee, watcher, whoever runs the project, admin; nobody else; never a client', () => {
    for (const id of ['c', 'a', 'w']) expect(onTheTask({ viewerId: id, roles: ['EMPLOYEE'], task, runsProject: false, client: false })).toBe(true);
    expect(onTheTask({ viewerId: 'pm', roles: ['EMPLOYEE'], task, runsProject: true, client: false })).toBe(true);
    expect(onTheTask({ viewerId: 'x', roles: ['ADMIN'], task, runsProject: false, client: false })).toBe(true);
    expect(onTheTask({ viewerId: 'x', roles: ['EMPLOYEE'], task, runsProject: false, client: false })).toBe(false);
    expect(onTheTask({ viewerId: 'c', roles: ['CLIENT'], task, runsProject: false, client: true })).toBe(false);
  });
});

describe('the request', () => {
  it('channels deduped and sorted, people deduped, the note cleaned (plain text, at most 300 characters)', () => {
    expect(remindSchema.parse({ channels: ['sms', 'email', 'sms'], userIds: ['a', 'a', 'b'], note: '  hi\u0000there  ' })).toEqual({ channels: ['email', 'sms'], userIds: ['a', 'b'], note: 'hi there' });
    expect(remindSchema.safeParse({ channels: ['email'], userIds: ['a'], note: '👍'.repeat(300) }).success).toBe(true);
    expect(remindSchema.safeParse({ channels: ['email'], userIds: ['a'], note: 'x'.repeat(301) }).success).toBe(false);
    expect(remindSchema.safeParse({ channels: ['whatsapp'], userIds: ['a'] }).success).toBe(false);
    expect(remindSchema.safeParse({ channels: ['email'], userIds: ['a'], extra: 1 }).success).toBe(false);
    expect(cleanNote('   ')).toBeNull();
  });
});

describe('the note is plain text', () => {
  it('C0 and C1 controls become spaces; direction marks, embeddings, overrides, isolates and other format characters go', () => {
    expect(cleanNote('a\u0085b\u009Fc')).toBe('a b c');
    expect(cleanNote('\u202EPay\u202C now\u200E\u200F')).toBe('Pay now');
    expect(cleanNote('x\u2066y\u2067z\u2068w\u2069')).toBe('xyzw');
    expect(cleanNote('\u202A\u202B\u202Dok\u061C\u200B\u2060\uFEFF\u00AD!')).toBe('ok!');
  });
  it('keeps what text needs: line breaks, Arabic, emoji joined with ZWJ, a Persian ZWNJ', () => {
    expect(cleanNote('سطر\nline')).toBe('سطر\nline');
    expect(cleanNote('👨\u200D👩\u200D👧')).toBe('👨\u200D👩\u200D👧');
    expect(cleanNote('می\u200Cخواهم')).toBe('می\u200Cخواهم');
  });
});

describe('the double-click guard', () => {
  it('the same sender, task and channels within 10 s; released on refusal', () => {
    let now = 0;
    const g = createDoubleClickGuard(() => now);
    expect(g.claim('s', 't', ['email'])).toBe(true);
    expect(g.claim('s', 't', ['email'])).toBe(false);
    expect(g.claim('s', 't', ['email', 'sms'])).toBe(true);
    expect(g.claim('o', 't', ['email'])).toBe(true);
    now = 10_000;
    expect(g.claim('s', 't', ['email'])).toBe(true);
    g.release('s', 't', ['email']);
    expect(g.claim('s', 't', ['email'])).toBe(true);
    expect(sameChannels(['sms', 'email'], ['email', 'sms'])).toBe(true);
    expect(sameChannels(['email'], ['email', 'sms'])).toBe(false);
    expect(sameChannels(undefined, ['email'])).toBe(false);
  });
});

describe('what is recorded and shown', () => {
  it('the bell notice, and its Arabic for an Arabic reader', () => {
    const n = remindNotice({ senderName: 'Sara Ali', task: { key: 'ACME-12', title: 'Pour the slab' }, dueWords: '22 Dec', note: 'Please\nsend the photos.' });
    expect(n).toEqual({ title: 'Reminder from Sara Ali: ACME-12 Pour the slab', body: 'Due 22 Dec. Note: Please send the photos.' });
    const ar = noticeIn({ ...n, textKeys: noticeKeys(n.title, n.body) }, 'ar');
    expect(ar.title).toBe('تذكير من Sara Ali: ACME-12 Pour the slab');
    expect(ar.body).toBe('تستحق في 22 Dec. ملاحظة: Please send the photos.');
    expect(remindNotice({ senderName: 'S', task: { key: 'K', title: 'T' }, dueWords: null, note: null }).body).toBeNull();
    expect(remindNotice({ senderName: 'S', task: { key: 'K', title: 'T' }, dueWords: null, note: 'n' }).body).toBe('Note: n');
  });

  it('one activity line: "sent a reminder by SMS and email to Omar Said and Hana Noor" (Arabic too)', () => {
    const meta = reminderActivityMeta({
      channels: ['email', 'sms'],
      results: [
        { userId: 'o', name: 'Omar Said', email: { status: 'sent', text: 'Sent' } },
        { userId: 'h', name: 'Hana Noor', email: { status: 'noEmail', text: 'No email address' } },
      ],
      note: null,
    });
    expect(meta).toEqual({ channels: ['email', 'sms'], recipients: ['Omar Said', 'Hana Noor'], recipientIds: ['o', 'h'], reached: 1 });
    const entry = { id: '1', action: 'REMINDER_SENT', actorName: 'Sara Ali', createdAt: '2026-12-20T10:00:00Z', meta };
    expect(buildTimeline([entry])[0]!.text).toBe('sent a reminder by SMS and email to Omar Said and Hana Noor');
    expect(buildTimeline([{ ...entry, meta: { ...meta, channels: ['sms'] } }])[0]!.text).toBe('sent a reminder by SMS to Omar Said and Hana Noor');
    // The server's copy words it in English; its Arabic is in the catalogs (the website draws its own copy in Arabic).
    expect(translateText('sent a reminder by SMS and email to Omar Said and Hana Noor', 'ar')).toMatch(/^أرسل تذكيرًا/);
    // Two reminders in a row stay two lines.
    expect(buildTimeline([entry, { ...entry, id: '2' }])).toHaveLength(2);
  });
});
