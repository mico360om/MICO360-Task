import { describe, it, expect } from 'vitest';
import { createActionItemUpdateRule } from './action-item-access';
import type { ActionItemRecord } from './action-item-repository';

// Security review (Dec 2026): one rule for "may this person change this action item", used by
// PATCH /action-items/:id and when a board task done closes the items its action items were copied from.
const item = (over: Partial<ActionItemRecord> = {}): ActionItemRecord =>
  ({ id: 'a1', meetingId: 'm1', createdById: 'u1', assigneeId: null, status: 'OPEN', ...over }) as ActionItemRecord;

describe('action item update rule', () => {
  const rule = createActionItemUpdateRule({
    canViewMeeting: async (userId, _roles, meetingId) => userId === 'viewer' && meetingId === 'm1',
    ownItemOpen: async (userId) => userId !== 'gone',
  });

  it('its creator or assignee while its meeting is still theirs to reach; an administrator always', async () => {
    expect(await rule({ id: 'u1', roles: ['EMPLOYEE'] }, item())).toBe(true);
    expect(await rule({ id: 'u2', roles: ['EMPLOYEE'] }, item({ assigneeId: 'u2' }))).toBe(true);
    expect(await rule({ id: 'gone', roles: ['EMPLOYEE'] }, item({ createdById: 'gone' }))).toBe(false);
    expect(await rule({ id: 'boss', roles: ['ADMIN'] }, item())).toBe(true);
  });

  it('anyone else only with the meeting’s full view; an item of no meeting, no one else', async () => {
    expect(await rule({ id: 'viewer', roles: ['EMPLOYEE'] }, item())).toBe(true);
    expect(await rule({ id: 'stranger', roles: ['EMPLOYEE'] }, item())).toBe(false);
    expect(await rule({ id: 'viewer', roles: ['EMPLOYEE'] }, item({ meetingId: null }))).toBe(false);
  });

  it('a check that refuses with an error (an invitee) passes it on, for the route’s own answer', async () => {
    const strict = createActionItemUpdateRule({ canViewMeeting: async () => { throw new Error('INVITEE_ONLY'); } });
    await expect(strict({ id: 'x', roles: ['EMPLOYEE'] }, item())).rejects.toThrow('INVITEE_ONLY');
  });
});
