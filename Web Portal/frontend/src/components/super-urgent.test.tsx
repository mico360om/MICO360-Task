import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PriorityBadge } from './ui/PriorityBadge';
import { PRIORITIES, TASK_PRIORITIES, taskPriorityOptions } from './priority-option';
import { maySetSuperUrgent, SUPER_URGENT_WORDS } from '../lib/super-urgent';
import { PRIORITY_CLASS } from '../lib/colour-classes';
import { PRIORITY_LEVELS } from '../lib/colour-scheme';
import { projectWeights } from '../lib/project-health';
import { TaskLinkRedirect } from './TaskLinkRedirect';

// SMS alerts (owner, 11 Dec 2026): Super Urgent, above Urgent, for tasks; set only by managers.
describe('Super Urgent on the website', () => {
  it('its badge is filled red, with a bolt and its words', () => {
    render(<PriorityBadge priority="SUPER_URGENT" />);
    const badge = screen.getByText('Super Urgent');
    expect(badge).toHaveAttribute('data-priority', 'SUPER_URGENT');
    expect(badge).toHaveClass('bg-prio-super', 'text-white');
    expect(badge.querySelector('svg')).not.toBeNull();
  });

  it('comes first in the colour scheme; tasks have five priorities, projects and templates four', () => {
    expect(PRIORITY_LEVELS[0]).toBe('SUPER_URGENT');
    expect(PRIORITY_CLASS.SUPER_URGENT.edge).toBe('border-prio-super');
    expect(PRIORITIES).toEqual(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
    expect(TASK_PRIORITIES.at(-1)).toBe('SUPER_URGENT');
  });

  it('someone who may not set it sees it greyed with the reason; on a Super Urgent task the others are greyed', () => {
    const allowed = taskPriorityOptions({ maySetSuperUrgent: true });
    expect(allowed.every((o) => !o.disabled)).toBe(true);
    const locked = taskPriorityOptions({ maySetSuperUrgent: false, current: 'HIGH' });
    expect(locked.find((o) => o.value === 'SUPER_URGENT')).toMatchObject({ disabled: true, hint: SUPER_URGENT_WORDS.set });
    expect(locked.filter((o) => o.disabled)).toHaveLength(1);
    const onSuper = taskPriorityOptions({ maySetSuperUrgent: false, current: 'SUPER_URGENT' });
    expect(onSuper.filter((o) => o.disabled).map((o) => o.value)).toEqual(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
    expect(onSuper.find((o) => o.value === 'LOW')?.hint).toBe(SUPER_URGENT_WORDS.remove);
    expect(SUPER_URGENT_WORDS.set).toBe('Only managers can set Super Urgent');
  });

  it('administrators and whoever may change the project may set it', () => {
    expect(maySetSuperUrgent(true, null)).toBe(true);
    expect(maySetSuperUrgent(false, { canManage: true })).toBe(true);
    expect(maySetSuperUrgent(false, { canManage: false })).toBe(false);
    expect(maySetSuperUrgent(false, undefined)).toBe(false);
  });

  it('weighs as Urgent', () => {
    expect(projectWeights({ weightUrgent: 7 }).SUPER_URGENT).toBe(7);
  });

  it('the SMS link /tasks/<id> opens the task over My Tasks', async () => {
    function Where() {
      const l = useLocation();
      return <p>{l.pathname + l.search}</p>;
    }
    render(
      <MemoryRouter initialEntries={['/tasks/t-123']}>
        <Routes>
          <Route path="/tasks/:taskId" element={<TaskLinkRedirect />} />
          <Route path="/my-tasks" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('/my-tasks?task=t-123')).toBeInTheDocument();
  });
});
