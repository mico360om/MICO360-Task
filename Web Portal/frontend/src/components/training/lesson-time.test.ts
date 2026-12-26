import { describe, expect, it } from 'vitest';
import { IDLE_SECONDS, LessonClock, PLAYING_ONLY } from './lesson-time';

const run = (c: LessonClock, from: number, seconds: number, visible = true, playing = false) => {
  for (let s = 5; s <= seconds; s += 5) c.tick((from + s) * 1000, visible, playing);
};

describe('a lesson’s learning time', () => {
  it('counts while the page is used, and stops three minutes after the last movement', () => {
    const c = new LessonClock(IDLE_SECONDS, 180, 0);
    run(c, 0, 600);
    expect(c.waiting).toBe(180);
    c.active(600_000);
    run(c, 600, 60);
    expect(c.take()).toBe(240);
    expect(c.take()).toBe(0);
  });
  it('a playing video counts without a movement; a hidden page doesn’t', () => {
    const c = new LessonClock(IDLE_SECONDS, 180, 0);
    run(c, 0, 600, true, true);
    expect(c.waiting).toBe(600);
    run(c, 600, 60, false, true);
    expect(c.waiting).toBe(600);
  });
  it('a video lesson counts only while it plays, whatever the mouse does', () => {
    const c = new LessonClock(PLAYING_ONLY, 180, 0);
    c.active(1_000);
    run(c, 0, 60);
    expect(c.waiting).toBe(0);
    run(c, 60, 60, true, true);
    expect(c.waiting).toBe(60);
  });
  it('a computer that slept adds ten seconds at most', () => {
    const c = new LessonClock(IDLE_SECONDS, 180, 0);
    c.tick(3_600_000, true, true);
    expect(c.waiting).toBe(10);
  });
  it('a document read in its own tab counts up to the lesson’s length; any other time away doesn’t', () => {
    const c = new LessonClock(180, 180, 0);
    c.leave(0, false, true);
    c.back(3_600_000);
    expect(c.take()).toBe(180);
    c.leave(3_600_000, false, false);
    c.back(7_200_000);
    expect(c.take()).toBe(0);
  });
});
