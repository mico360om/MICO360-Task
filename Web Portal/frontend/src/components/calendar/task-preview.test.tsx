import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TaskPreview } from './dialogs';
import type { CalItem } from '../../lib/calendar-model';
import type { ApiTask } from '../../api/tasks';

const task = (extra: Partial<ApiTask> = {}): ApiTask =>
  ({ id: 't1', key: 'MICO-7', title: 'Pour the level 5 slab', description: null, projectId: 'p1', columnId: 'c', position: 0, priority: 'NORMAL', startDate: null, dueDate: null, progress: 0, completedAt: null, createdAt: '', updatedAt: '', columnCategory: 'TODO', version: 3, ...extra }) as ApiTask;

function show(item: CalItem & { start: string | null; due: string | null }, onMoveDates = vi.fn()) {
  render(
    <TaskPreview
      item={item}
      today="2026-12-01"
      timeZone="Asia/Muscat"
      project={null}
      movable
      onMove={() => {}}
      onMoveDates={onMoveDates}
      onOpenTask={() => {}}
      onClose={() => {}}
    />,
  );
  return onMoveDates;
}
const base = { key: 't1', kind: 'task' as const, status: 'todo' as const, projectArchived: false, recurring: false };
const dueInput = () => screen.getByLabelText('New due date') as HTMLInputElement;
const startInput = () => screen.getByLabelText('Start date') as HTMLInputElement;

describe('1.34.1 (review 7 Dec 2026, row 11): a task with a start date and no due date', () => {
  const startOnly = { ...base, task: task({ startDate: '2026-12-05' }), date: '2026-12-05', start: '2026-12-05', due: null };

  it('says it has no due date (not a false "Due" day)', () => {
    show(startOnly);
    expect(screen.getByText('No due date')).toBeInTheDocument();
  });

  it('Change dates leaves the due date empty, so Save without touching anything changes nothing', () => {
    const onMoveDates = show(startOnly);
    fireEvent.click(screen.getByRole('button', { name: 'Change dates' }));
    expect(dueInput().value).toBe('');
    expect(screen.getByRole('button', { name: 'Save dates' })).toBeDisabled();
    fireEvent.submit(screen.getByRole('button', { name: 'Save dates' }).closest('form')!);
    expect(onMoveDates).not.toHaveBeenCalled();
  });
});

describe('1.34.1 (review 7 Dec 2026, row 25): a one-day task (start = due)', () => {
  const oneDay = { ...base, task: task({ startDate: '2026-12-10', dueDate: '2026-12-10' }), date: '2026-12-10', start: '2026-12-10', due: '2026-12-10' };

  it('moving its due date earlier in Change dates moves the start with it', () => {
    const onMoveDates = show(oneDay);
    fireEvent.click(screen.getByRole('button', { name: 'Change dates' }));
    expect(dueInput().min).toBe('');
    fireEvent.change(dueInput(), { target: { value: '2026-12-08' } });
    expect(startInput().value).toBe('2026-12-08');
    fireEvent.click(screen.getByRole('button', { name: 'Save dates' }));
    expect(onMoveDates).toHaveBeenCalledWith('2026-12-08', '2026-12-08', 'occurrence');
  });

  it('a start the person set themselves is kept (and limits the due date as before)', () => {
    const onMoveDates = show(oneDay);
    fireEvent.click(screen.getByRole('button', { name: 'Change dates' }));
    fireEvent.change(startInput(), { target: { value: '2026-12-09' } });
    expect(dueInput().min).toBe('2026-12-09');
    fireEvent.change(dueInput(), { target: { value: '2026-12-12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save dates' }));
    expect(onMoveDates).toHaveBeenCalledWith('2026-12-09', '2026-12-12', 'occurrence');
  });
});

describe('1.34.1 (review 7 Dec 2026, row 21): clearing the due date', () => {
  it('a repeating task keeps a due date (its repeat runs from it)', () => {
    show({ ...base, recurring: true, task: task({ startDate: '2026-12-01', dueDate: '2026-12-10', recurrenceRule: { freq: 'WEEKLY', interval: 1 } }), date: '2026-12-10', start: '2026-12-01', due: '2026-12-10' });
    fireEvent.click(screen.getByRole('button', { name: 'Change dates' }));
    expect(dueInput().required).toBe(true);
  });
});
