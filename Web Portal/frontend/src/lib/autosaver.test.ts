import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutosaver, type AutosaveState } from './autosaver';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function world() {
  const calls: { value: string; done: () => void; fail: (why: string) => void }[] = [];
  const states: AutosaveState[] = [];
  const saver = createAutosaver<string>({
    save: (value) => new Promise<void>((resolve, reject) => calls.push({ value, done: resolve, fail: (why) => reject(new Error(why)) })),
    reason: (e) => (e as Error).message,
    onState: (s) => states.push(s),
    delayMs: 1000,
  });
  return { saver, calls, states, last: () => states.at(-1) };
}
const tick = () => vi.advanceTimersByTimeAsync(0);

describe('createAutosaver', () => {
  it('saves a moment after the last change, once', async () => {
    const w = world();
    w.saver.later('a');
    await vi.advanceTimersByTimeAsync(600);
    w.saver.later('ab');
    await vi.advanceTimersByTimeAsync(600);
    expect(w.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(w.calls.map((c) => c.value)).toEqual(['ab']);
    w.calls[0]!.done();
    await tick();
    expect(w.states).toEqual([{ status: 'saving' }, { status: 'saved' }]);
  });
  it('two quick changes are never saved out of order: the second waits for the first, and the newest wins', async () => {
    const w = world();
    void w.saver.now('first');
    void w.saver.now('second');
    void w.saver.now('third');
    await tick();
    expect(w.calls.map((c) => c.value)).toEqual(['first']);
    w.calls[0]!.done();
    await tick();
    expect(w.calls.map((c) => c.value)).toEqual(['first', 'third']);
    expect(w.last()).toEqual({ status: 'saving' });
    w.calls[1]!.done();
    await tick();
    expect(w.last()).toEqual({ status: 'saved' });
  });
  it('a failed save says why and is sent again by retry; flush says it isn’t saved', async () => {
    const w = world();
    const first = w.saver.now('a');
    await tick();
    w.calls[0]!.fail('No connection');
    expect(await first).toBe(false);
    expect(w.last()).toEqual({ status: 'error', problem: 'No connection' });
    expect(await w.saver.flush()).toBe(false);
    const again = w.saver.retry();
    await tick();
    expect(w.calls[1]!.value).toBe('a');
    w.calls[1]!.done();
    expect(await again).toBe(true);
  });
  it('a value that stops being valid is not saved; flush sends what was waiting at once', async () => {
    const w = world();
    w.saver.later('a');
    w.saver.cancel();
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.calls).toHaveLength(0);
    expect(await w.saver.flush()).toBe(true);
    w.saver.later('b');
    const f = w.saver.flush();
    await tick();
    expect(w.calls.map((c) => c.value)).toEqual(['b']);
    w.calls[0]!.done();
    expect(await f).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.calls).toHaveLength(1);
  });
});
