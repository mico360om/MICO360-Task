import { describe, expect, it } from 'vitest';
import { firstChannels, noteLength, onTheTask, othersAssigned, reachedCount, recipientNote, resultLines } from './task-remind';

const base = { myId: 'me', isClient: false, isAdmin: false, runsProject: false, createdById: 'x', assigneeIds: ['a'], watcherIds: [] as string[] };

describe('who is on the task (Send reminder)', () => {
  it('creator, assignee, watcher, whoever runs the project, admins — never a client', () => {
    expect(onTheTask(base)).toBe(false);
    expect(onTheTask({ ...base, createdById: 'me' })).toBe(true);
    expect(onTheTask({ ...base, assigneeIds: ['me', 'a'] })).toBe(true);
    expect(onTheTask({ ...base, watcherIds: ['me'] })).toBe(true);
    expect(onTheTask({ ...base, runsProject: true })).toBe(true);
    expect(onTheTask({ ...base, isAdmin: true })).toBe(true);
    expect(onTheTask({ ...base, isAdmin: true, isClient: true })).toBe(false);
    expect(onTheTask({ ...base, myId: null, isAdmin: true })).toBe(false);
  });

  it('needs someone else assigned', () => {
    expect(othersAssigned(['me'], 'me')).toBe(false);
    expect(othersAssigned([], 'me')).toBe(false);
    expect(othersAssigned(['me', 'a'], 'me')).toBe(true);
  });
});

describe('the dialog’s words', () => {
  const p = { id: 'a', name: 'A', avatarUrl: null, active: true, hasEmail: true, hasPhone: true, phoneAllowed: true };
  it('says why someone can’t get it by a chosen channel', () => {
    expect(recipientNote(p, { email: true, sms: true })).toBeNull();
    expect(recipientNote({ ...p, hasEmail: false }, { email: true, sms: false })).toBe('No email address');
    expect(recipientNote({ ...p, hasEmail: false }, { email: false, sms: true })).toBeNull();
    expect(recipientNote({ ...p, hasPhone: false, phoneAllowed: false }, { email: false, sms: true })).toBe('No mobile number');
    expect(recipientNote({ ...p, phoneAllowed: false }, { email: true, sms: true })).toBe('Number not in allowed countries');
    expect(recipientNote({ ...p, active: false }, { email: true, sms: true })).toBe('Account not active');
  });

  it('results in this screen’s words, with a tone', () => {
    expect(resultLines({ userId: 'a', name: 'A', email: { status: 'sent', text: 'x' }, sms: { status: 'limit', text: 'x' } })).toEqual([
      { channel: 'email', text: 'Email sent', tone: 'ok' },
      { channel: 'sms', text: 'SMS limit reached (one SMS per task per person per hour)', tone: 'bad' },
    ]);
    expect(resultLines({ userId: 'a', name: 'A', sms: { status: 'retrying', text: 'x' } })[0]!.tone).toBe('warn');
    expect(reachedCount([{ userId: 'a', name: 'A', email: { status: 'noEmail', text: '' }, sms: { status: 'retrying', text: '' } }, { userId: 'b', name: 'B', email: { status: 'failed', text: '' } }])).toBe(1);
  });

  it('ticks every available channel first; counts a note in characters', () => {
    expect(firstChannels({ canSend: true, reason: null, channels: { email: { available: true, reason: null }, sms: { available: false, reason: 'off' } }, recipients: [], noteMax: 300 })).toEqual({ email: true, sms: false });
    expect(noteLength('  hi 👍  ')).toBe(4);
  });
});
