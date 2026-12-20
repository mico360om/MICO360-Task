import { describe, it, expect } from 'vitest';
import { ACTION_DOT, ACTION_TONE, ACTION_VERB, activityDayHeader, detailOf } from './activity-lines';
import type { ApiActivity } from '../api/activity';

const line = (action: string, meta: Record<string, unknown> = {}) => ({ id: 'a1', action, meta, createdAt: '2026-11-10T06:00:00Z', userId: 'u1', taskId: 't1', projectId: 'p1' }) as unknown as ApiActivity;

describe('Activity page lines: the Recycle Bin', () => {
  it('a delete reads "deleted … to the Recycle Bin" in red; a restore "restored … from the Recycle Bin" in green', () => {
    expect([ACTION_VERB.DELETED, detailOf(line('DELETED')), ACTION_TONE.DELETED, ACTION_DOT.DELETED]).toEqual(['deleted', 'to the Recycle Bin', 'text-danger', 'bg-danger']);
    expect([ACTION_VERB.RESTORED, detailOf(line('RESTORED')), ACTION_TONE.RESTORED, ACTION_DOT.RESTORED]).toEqual(['restored', 'from the Recycle Bin', 'text-success', 'bg-success']);
  });
});

// 16 Dec 2026 (owner): a repeating task finished made its next one.
describe('Activity page lines: a repeating task’s next copy', () => {
  it('the finished task: "made the next repeat of … → OPS-18"; the new one: "created … because OPS-17 repeats"', () => {
    expect([ACTION_VERB.NEXT_REPEAT_CREATED, detailOf(line('NEXT_REPEAT_CREATED', { key: 'OPS-18' })), ACTION_TONE.NEXT_REPEAT_CREATED]).toEqual(['made the next repeat of', '→ OPS-18', 'text-info']);
    expect(detailOf(line('CREATED', { title: 'X', recurring: true, sourceKey: 'OPS-17' }))).toBe('because OPS-17 repeats');
    expect(detailOf(line('CREATED', { title: 'X' }))).toBe('');
  });
});

describe('1.34.1 (review 7 Dec 2026, row 67 item 1): the Activity list’s day headings', () => {
  // 21:30 UTC on 9 Dec = 01:30 on 10 Dec in Muscat (the company's zone), whatever the PC's zone is.
  const now = new Date('2026-12-10T06:00:00Z');
  it('group by the company’s day, as the Activity calendar does', () => {
    expect(activityDayHeader('2026-12-09T21:30:00Z', 'Asia/Muscat', now)).toBe('Today');
    expect(activityDayHeader('2026-12-09T19:30:00Z', 'Asia/Muscat', now)).toBe('Yesterday');
    expect(activityDayHeader('2026-12-08T19:30:00Z', 'Asia/Muscat', now)).toBe('Tuesday 8 December 2026');
    // The same moment in a zone where it is still the 9th.
    expect(activityDayHeader('2026-12-09T21:30:00Z', 'America/New_York', now)).toBe('Yesterday');
  });
});

// Department Management (20 Dec 2026, final review): a project's departments changed — a line on the project.
describe('Activity page lines: a project’s departments', () => {
  it('reads "changed the departments of <project>: added …; removed …" and names the project, not a task', async () => {
    const { PROJECT_LINES } = await import('./activity-lines');
    expect(ACTION_VERB.PROJECT_DEPARTMENTS_CHANGED).toBe('changed the departments of');
    expect(PROJECT_LINES.has('PROJECT_DEPARTMENTS_CHANGED')).toBe(true);
    expect(detailOf(line('PROJECT_DEPARTMENTS_CHANGED', { added: ['Engineering', 'Finance'], removed: ['Sales'] }))).toBe('added Engineering and Finance; removed Sales');
  });
});
