import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LEARNING_KEY, learning, type LearningView } from '../../api/learning';
import type { LessonView } from '../../api/training';
import { useImpersonation } from '../../lib/impersonation';

/**
 * Learning time (owner, 26 Dec 2026): seconds the lesson is on the screen and in use — a video only while it plays; any other lesson when something was
 * done in the last 3 minutes (a document on the page: for its own length, since reading it isn't seen from here). Sent
 * every 30 seconds; the server decides how much counts. A document opened in its own tab counts, up to its length, when
 * the person comes back. Never for a client, nor while signed in as someone else.
 */
export const SEND_EVERY = 30;
export const IDLE_SECONDS = 180;
/** A video lesson: moving the mouse over a paused video isn't learning. */
export const PLAYING_ONLY = -1;
const TICK_MS = 5_000;
/** A tick later than this was a sleeping computer: only this much counts. */
const LONGEST_TICK = 10;
const PLAYING_MS = 6_000;

let videoAt = 0;
let documentAt = 0;
/** The video's place moved (VideoLesson). */
export const videoMoved = (): void => {
  videoAt = Date.now();
};
/** The document was opened in its own tab (DocumentLesson). */
export const documentOpened = (): void => {
  documentAt = Date.now();
};

export class LessonClock {
  private seconds = 0;
  private last: number;
  private activeAt: number;
  private leftAt: number | null = null;
  constructor(
    private readonly idleSeconds: number,
    private readonly longest: number,
    now: number,
  ) {
    this.last = now;
    this.activeAt = now;
  }
  active(now: number): void {
    this.activeAt = now;
  }
  tick(now: number, visible: boolean, playing: boolean): void {
    const passed = Math.min(LONGEST_TICK, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (visible && (playing || now - this.activeAt <= this.idleSeconds * 1000)) this.seconds += passed;
  }
  /** The page went out of sight; `reading`: because its document opened in a tab of its own. */
  leave(now: number, playing: boolean, reading: boolean): void {
    this.tick(now, true, playing);
    this.leftAt = reading ? now : null;
  }
  back(now: number): void {
    if (this.leftAt !== null) this.seconds += Math.min(this.longest, Math.max(0, (now - this.leftAt) / 1000));
    this.leftAt = null;
    this.last = now;
    this.activeAt = now;
  }
  get waiting(): number {
    return Math.floor(this.seconds);
  }
  take(): number {
    const n = Math.floor(this.seconds);
    this.seconds -= n;
    return n;
  }
}

const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/** Counts and sends the lesson's time; true once today's goal is met by it. */
export function useLessonTime(lesson: Pick<LessonView, 'id' | 'kind' | 'minutes'> | null | undefined, enabled: boolean): boolean {
  const qc = useQueryClient();
  const asSomeone = useImpersonation() !== null;
  const [reached, setReached] = useState(false);
  const metBefore = useRef<boolean | null>(null);
  const id = lesson?.id;
  const kind = lesson?.kind;
  const minutes = lesson?.minutes ?? 1;
  const on = enabled && !asSomeone && !!id;
  useEffect(() => {
    if (!on || !id) return;
    const own = Math.max(60, minutes * 60);
    const clock = new LessonClock(kind === 'VIDEO' ? PLAYING_ONLY : kind === 'DOCUMENT' ? Math.max(IDLE_SECONDS, own) : IDLE_SECONDS, own, Date.now());
    videoAt = 0;
    documentAt = 0;
    let gone = false;
    metBefore.current ??= qc.getQueryData<LearningView>(LEARNING_KEY)?.today.met ?? null;
    const playing = () => Date.now() - videoAt < PLAYING_MS;
    const send = async (): Promise<void> => {
      const seconds = clock.take();
      if (seconds < 1) return;
      await learning
        .time(id, seconds)
        .then((r) => {
          if (r.met && metBefore.current === false && !gone) setReached(true);
          metBefore.current = r.met;
        })
        // Without internet the time isn't counted (said in the design); nothing to show.
        .catch(() => undefined);
    };
    const timer = window.setInterval(() => {
      clock.tick(Date.now(), document.visibilityState === 'visible', playing());
      if (clock.waiting >= SEND_EVERY) void send();
    }, TICK_MS);
    const active = () => clock.active(Date.now());
    const visibility = () => {
      if (document.visibilityState === 'hidden') {
        clock.leave(Date.now(), playing(), Date.now() - documentAt < 15_000);
        void send();
      } else {
        clock.back(Date.now());
        if (clock.waiting >= SEND_EVERY) void send();
      }
    };
    for (const e of EVENTS) window.addEventListener(e, active, { passive: true, capture: true });
    document.addEventListener('visibilitychange', visibility);
    return () => {
      gone = true;
      window.clearInterval(timer);
      for (const e of EVENTS) window.removeEventListener(e, active, { capture: true });
      document.removeEventListener('visibilitychange', visibility);
      if (document.visibilityState === 'visible') clock.tick(Date.now(), true, playing());
      // Asked again once the last seconds are in, so My learning shows them.
      void send().finally(() => qc.invalidateQueries({ queryKey: LEARNING_KEY }));
    };
  }, [on, id, kind, minutes, qc]);
  return reached;
}
