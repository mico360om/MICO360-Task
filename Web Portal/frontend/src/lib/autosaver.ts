/**
 * Saves a value by itself (Complete your profile, 21 Dec 2026): a moment after the last change, or at once. One save is
 * on its way at a time and the newest value goes next, so two quick changes can never be saved out of order. A failed
 * save keeps the value and says why; retry() sends it again.
 */
export type AutosaveState = { status: 'idle' | 'saving' | 'saved' } | { status: 'error'; problem: string };

export interface Autosaver<T> {
  /** Save this a moment from now (a newer value replaces it). */
  later(value: T): void;
  /** Keep this until flush() (the person left the fields, the page or the tab). */
  hold(value: T): void;
  /** Save this now. */
  now(value: T): Promise<boolean>;
  /** Not valid (or emptied) any more: forget what was waiting. */
  cancel(): void;
  /** Send what is waiting and wait for everything: true when nothing is left unsaved. */
  flush(): Promise<boolean>;
  retry(): Promise<boolean>;
}

export function createAutosaver<T>(d: { save: (value: T) => Promise<unknown>; reason: (err: unknown) => string; onState: (s: AutosaveState) => void; delayMs?: number }): Autosaver<T> {
  const delay = d.delayMs ?? 1200;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { value: T } | null = null;
  let failed: { value: T } | null = null;
  let running: Promise<void> | null = null;

  const stopTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  async function drain(): Promise<void> {
    while (waiting) {
      const mine = waiting;
      waiting = null;
      failed = null;
      d.onState({ status: 'saving' });
      try {
        await d.save(mine.value);
        if (!waiting) d.onState({ status: 'saved' });
      } catch (err) {
        // A newer value is already waiting: that one is sent instead.
        if (!waiting) {
          failed = mine;
          d.onState({ status: 'error', problem: d.reason(err) });
        }
      }
    }
  }
  function send(): Promise<void> {
    stopTimer();
    running ??= drain().finally(() => {
      running = null;
    });
    return running;
  }
  async function flush(): Promise<boolean> {
    if (waiting || running) await send();
    // Something typed while the last save was finishing.
    if (waiting) await send();
    return failed === null;
  }
  return {
    later(value) {
      waiting = { value };
      stopTimer();
      timer = setTimeout(() => void send(), delay);
    },
    hold(value) {
      waiting = { value };
      stopTimer();
    },
    now(value) {
      waiting = { value };
      return flush();
    },
    cancel() {
      stopTimer();
      waiting = null;
      failed = null;
      if (!running) d.onState({ status: 'idle' });
    },
    flush,
    retry() {
      if (failed && !waiting) waiting = failed;
      return flush();
    },
  };
}
