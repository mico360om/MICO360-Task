import { describe, expect, it, vi } from 'vitest';
import { DoorRequestError } from './door-api';
import type { DoorStatus } from './door-types';
import { createDoorPoller } from './door-poller';

const unpairedError = () => new DoorRequestError('This screen isn’t paired.', 'DOOR_UNPAIRED', 401);
const status = { state: 'FREE' } as DoorStatus;

function harness(fetchStatus: () => Promise<DoorStatus>) {
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  const calls = { status: 0, ok: 0, fail: 0, unpaired: 0 };
  const poller = createDoorPoller({
    fetchStatus,
    onStatus: () => void calls.status++,
    onOk: () => void calls.ok++,
    onFail: () => void calls.fail++,
    onUnpaired: () => void calls.unpaired++,
    delay: () => 30_000,
    timers: {
      set: (fn, ms) => {
        const t = { fn, ms, cleared: false };
        timers.push(t);
        return t;
      },
      clear: (h) => void ((h as { cleared: boolean }).cleared = true),
    },
  });
  const armed = () => timers.filter((t) => !t.cleared).length;
  return { poller, calls, armed };
}

describe('the door’s polling stops with the screen', () => {
  it('a read that finishes after the screen closed changes nothing and doesn’t poll again', async () => {
    let finish!: (s: DoorStatus) => void;
    const h = harness(() => new Promise((r) => (finish = r)));
    const loading = h.poller.load();
    h.poller.stop();
    finish(status);
    await loading;
    expect(h.calls).toEqual({ status: 0, ok: 0, fail: 0, unpaired: 0 });
    expect(h.armed()).toBe(0);
  });
  it('an old token’s "unpaired" after the screen closed never unpairs the new session', async () => {
    let fail!: (e: unknown) => void;
    const h = harness(() => new Promise((_r, j) => (fail = j)));
    const loading = h.poller.load();
    h.poller.stop();
    fail(unpairedError());
    await loading;
    h.poller.unpaired(); // the heartbeat's or the socket's late "unpaired"
    expect(h.calls.unpaired).toBe(0);
  });
  it('while open: polls again, counts failures, and an unpaired answer unpairs once', async () => {
    const fetchStatus = vi.fn<() => Promise<DoorStatus>>().mockResolvedValueOnce(status).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(unpairedError());
    const h = harness(fetchStatus);
    await h.poller.load();
    expect(h.calls).toMatchObject({ status: 1, ok: 1 });
    expect(h.armed()).toBe(1);
    await h.poller.load();
    expect(h.calls.fail).toBe(1);
    expect(h.armed()).toBe(1);
    await h.poller.load();
    h.poller.unpaired();
    expect(h.calls.unpaired).toBe(1);
    expect(h.armed()).toBe(0);
  });
});
