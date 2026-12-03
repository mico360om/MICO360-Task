import { describe, it, expect, vi } from 'vitest';
import { createPushFanOut } from './push-fan-out';

describe('push fan-out (1.28: phone FCM and the installed website)', () => {
  it('sends each notice through every sender and counts what went', async () => {
    const fcm = { sendToUser: vi.fn(async () => 2) };
    const web = { sendToUser: vi.fn(async () => 1) };
    const push = createPushFanOut([fcm, undefined, web]);
    const n = { title: 'Task due today', entityType: 'task', entityId: 't1' };
    expect(await push.sendToUser('u1', n)).toBe(3);
    expect(fcm.sendToUser).toHaveBeenCalledWith('u1', n);
    expect(web.sendToUser).toHaveBeenCalledWith('u1', n);
  });

  it('one sender failing never stops the other', async () => {
    const push = createPushFanOut([{ sendToUser: async () => { throw new Error('fcm down'); } }, { sendToUser: async () => 1 }]);
    expect(await push.sendToUser('u1', { title: 'x' })).toBe(1);
  });
});
