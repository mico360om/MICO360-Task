import { describe, it, expect, vi } from 'vitest';
import { createEventLoopWatch } from './event-loop-watch';

// 1.34.2 (live Error log, 10 Dec 2026): requests said "the server took 11.3 s · in the database 1.3 s" and
// "waited 12 s before the server started answering; the server itself took 0.3 s". Both fit the server being
// stuck on other work (its one thread busy): nothing measured it. The watch notices the server's own timer
// running late, keeps those stretches, and says how much of them fell on a request.

function manual(start = 1000) {
  const c = { t: start, now: () => c.t };
  return c;
}

describe('the event-loop watch', () => {
  it('a tick that runs late records the stretch the server was stuck, from when it was due to when it ran', () => {
    const clock = manual();
    const onStall = vi.fn();
    const watch = createEventLoopWatch({ now: clock.now, everyMs: 100, minStallMs: 500, onStall, timers: false });
    watch.start();
    clock.t += 100;
    watch.tick(); // on time
    clock.t += 100 + 2400; // due at 1200, ran at 3600
    watch.tick();
    expect(watch.stalls()).toEqual([{ start: 1200, end: 3600 }]);
    expect(onStall).toHaveBeenCalledTimes(1);
    expect(onStall).toHaveBeenCalledWith({ start: 1200, end: 3600 });
  });

  it('a little late is not a stall', () => {
    const clock = manual();
    const onStall = vi.fn();
    const watch = createEventLoopWatch({ now: clock.now, everyMs: 100, minStallMs: 500, onStall, timers: false });
    watch.start();
    clock.t += 100 + 300;
    watch.tick();
    expect(watch.stalls()).toEqual([]);
    expect(onStall).not.toHaveBeenCalled();
  });

  it('says how much of a stretch of time the server was stuck', () => {
    const clock = manual(0);
    const watch = createEventLoopWatch({ now: clock.now, everyMs: 100, minStallMs: 500, timers: false });
    watch.start();
    clock.t = 100 + 1000; // stuck 100 → 1100
    watch.tick();
    clock.t = 1200;
    watch.tick();
    clock.t = 1300 + 2000; // stuck 1300 → 3300
    watch.tick();
    expect(watch.stuckBetween(0, 5000)).toBe(3000);
    expect(watch.stuckBetween(600, 1400)).toBe(600); // 600 → 1100, 1300 → 1400
    expect(watch.stuckBetween(1100, 1300)).toBe(0);
  });

  it('the longest stretch that ended just before a moment (a request that arrived as the server came free waited behind it)', () => {
    const clock = manual(0);
    const watch = createEventLoopWatch({ now: clock.now, everyMs: 100, minStallMs: 500, timers: false });
    watch.start();
    clock.t = 100 + 9900; // stuck 100 → 10 000
    watch.tick();
    expect(watch.stuckJustBefore(10_050, 2000)).toBe(9900);
    expect(watch.stuckJustBefore(13_000, 2000)).toBe(0); // long after it ended: not this request's
    expect(watch.stuckJustBefore(5000, 2000)).toBe(0); // before it ended (counted while the request ran)
  });

  it('forgets old stretches', () => {
    const clock = manual(0);
    const watch = createEventLoopWatch({ now: clock.now, everyMs: 100, minStallMs: 500, keepMs: 60_000, timers: false });
    watch.start();
    clock.t = 100 + 1000;
    watch.tick();
    clock.t = 100_000;
    watch.tick();
    // The first stretch (ended at 1100) is over a minute old; the long wait before this tick is the one kept.
    expect(watch.stalls()).toEqual([{ start: 1200, end: 100_000 }]);
  });

  it('others can listen to each stretch (and stop listening)', () => {
    const clock = manual(0);
    const watch = createEventLoopWatch({ now: clock.now, everyMs: 100, minStallMs: 500, timers: false });
    const heard: number[] = [];
    const stop = watch.listen((s) => heard.push(s.end - s.start));
    watch.listen(() => {
      throw new Error('a broken listener');
    });
    watch.start();
    clock.t = 100 + 800;
    watch.tick();
    stop();
    clock.t = 1000 + 900;
    watch.tick();
    expect(heard).toEqual([800]);
    expect(watch.stalls()).toHaveLength(2);
  });

  it('a stop ends the timer; a listener that throws never stops the watch', () => {
    vi.useFakeTimers();
    try {
      const watch = createEventLoopWatch({ everyMs: 100, minStallMs: 1, onStall: () => {
        throw new Error('broken');
      } });
      watch.start();
      vi.advanceTimersByTime(1000);
      watch.stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
