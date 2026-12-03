import { isUnpaired } from './door-api';
import type { DoorStatus } from './door-types';

/**
 * The door's status loop (read now, then again after `delay`), alive only while its screen is: once stopped, a
 * read still in flight changes nothing, never polls again, and an old token's "unpaired" (from the read, the
 * heartbeat or the socket) can't unpair a newer pairing.
 */
export interface DoorPollerDeps {
  fetchStatus(): Promise<DoorStatus>;
  onStatus(s: DoorStatus): void;
  onOk(): void;
  onFail(): void;
  onUnpaired(): void;
  /** The wait before the next read, from the failures in a row. */
  delay(failures: number): number;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
}

export function createDoorPoller(d: DoorPollerDeps) {
  const timers = d.timers ?? { set: (fn: () => void, ms: number) => setTimeout(fn, ms), clear: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  let alive = true;
  let timer: unknown = null;
  let failures = 0;
  const disarm = () => {
    if (timer != null) timers.clear(timer);
    timer = null;
  };

  /** Unpaired: only once, and only while this screen is still the one showing. */
  function unpaired(): void {
    if (!alive) return;
    stop();
    d.onUnpaired();
  }

  async function load(): Promise<void> {
    if (!alive) return;
    disarm();
    try {
      const s = await d.fetchStatus();
      if (!alive) return;
      d.onStatus(s);
      failures = 0;
      d.onOk();
    } catch (err) {
      if (!alive) return;
      if (isUnpaired(err)) return unpaired();
      failures += 1;
      d.onFail();
    }
    if (!alive) return;
    disarm();
    timer = timers.set(() => void load(), d.delay(failures));
  }

  function stop(): void {
    alive = false;
    disarm();
  }

  return { load, stop, unpaired, isAlive: () => alive };
}
