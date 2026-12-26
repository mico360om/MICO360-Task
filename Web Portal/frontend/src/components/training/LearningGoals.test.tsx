import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { learning, type LearningView } from '../../api/learning';
import { LearningReminderSettings } from '../settings/LearningReminderSettings';
import { LearningToday } from './LearningToday';
import { LearningDefaultsCard } from './manage/LearningDefaultsCard';
import { LearningTimeSection } from './manage/LearningTimeSection';

const day = (n: number, o: Partial<LearningView['week'][number]> = {}) => ({ day: `2026-12-${20 + n}`, seconds: 0, met: false, learned: false, working: n < 5, ...o });
const VIEW: LearningView = {
  on: true, since: '2026-12-20', goalMinutes: 10, frequency: 'SMART', remindAt: '10:00', wellDone: true,
  own: { goalMinutes: null, goalOff: false, frequency: null, remindAt: null },
  defaults: { goalMinutes: 10, frequency: 'SMART', remindAt: '10:00' },
  timeIsQuiet: false,
  today: { seconds: 379, met: false },
  week: [day(0, { met: true, learned: true, seconds: 700 }), day(1, { learned: true, seconds: 90 }), day(2, { learned: true, seconds: 379 }), day(3), day(4), day(5), day(6)],
  streak: 1,
  courses: [{ id: 'c1', title: 'Fire safety', muted: false }],
};
const show = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
const given = (v: Partial<LearningView> = {}) => vi.spyOn(learning, 'view').mockResolvedValue({ ...VIEW, ...v });
beforeEach(() => vi.restoreAllMocks());

describe('the Today card', () => {
  it('shows the minutes, what is left, each day of the week and the streak', async () => {
    given();
    show(<LearningToday today="2026-12-22" />);
    expect(await screen.findByText('6 of 10 minutes')).toBeInTheDocument();
    expect(screen.getByText('4 minutes to go')).toBeInTheDocument();
    expect(screen.getByLabelText('Sun: goal met')).toBeInTheDocument();
    expect(screen.getByLabelText('Mon: some learning')).toBeInTheDocument();
    expect(screen.getByLabelText('Wed: still to come')).toBeInTheDocument();
    expect(screen.getByText('1 working day in a row')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Goal and reminders' })).toHaveAttribute('href', '/settings#learning-reminders');
  });
  it.each([['no unfinished course', { courses: [] }], ['the goal turned off', { goalMinutes: null }], ['the feature off', { on: false }]] as [string, Partial<LearningView>][])('is hidden with %s', async (_n, v) => {
    const got = given(v);
    show(<LearningToday today="2026-12-22" />);
    await waitFor(() => expect(got).toHaveBeenCalled());
    expect(screen.queryByText('Today')).toBeNull();
  });
});

describe('Settings → Learning reminders', () => {
  it('saves the goal, the frequency and “as the site”, and stops one course', async () => {
    given();
    const save = vi.spyOn(learning, 'save').mockImplementation(async (p) => ({ ...VIEW, own: { ...VIEW.own, ...p } }));
    const mute = vi.spyOn(learning, 'mute').mockResolvedValue({ ...VIEW, courses: [{ ...VIEW.courses[0]!, muted: true }] });
    show(<LearningReminderSettings />);
    await userEvent.selectOptions(await screen.findByLabelText('Daily goal'), '15');
    expect(save).toHaveBeenLastCalledWith({ goalOff: false, goalMinutes: 15 });
    await waitFor(() => expect(screen.getByLabelText('Daily goal')).toBeEnabled());
    await userEvent.selectOptions(screen.getByLabelText('Daily goal'), 'off');
    expect(save).toHaveBeenLastCalledWith({ goalOff: true });
    await waitFor(() => expect(screen.getByLabelText('Remind me')).toBeEnabled());
    await userEvent.selectOptions(screen.getByLabelText('Remind me'), 'WEEKLY');
    expect(save).toHaveBeenLastCalledWith({ frequency: 'WEEKLY' });
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Reminders for Fire safety' })).toBeEnabled());
    await userEvent.click(screen.getByRole('switch', { name: 'Reminders for Fire safety' }));
    expect(mute).toHaveBeenCalledWith('c1', true);
    expect(await screen.findByText('Reminders stopped for this course')).toBeInTheDocument();
  });
  it('says so when the time is in the person’s quiet hours', async () => {
    given({ timeIsQuiet: true });
    show(<LearningReminderSettings />);
    expect(await screen.findByText(/in your quiet hours, so no reminder can come/)).toBeInTheDocument();
  });
});

describe('System Settings and the report', () => {
  it('turns the feature off for the site', async () => {
    vi.spyOn(learning, 'settings').mockResolvedValue({ on: true, goalMinutes: 10, frequency: 'SMART', remindAt: '10:00' });
    const save = vi.spyOn(learning, 'saveSettings').mockResolvedValue({ on: false, goalMinutes: 10, frequency: 'SMART', remindAt: '10:00' });
    show(<LearningDefaultsCard />);
    await userEvent.click(await screen.findByRole('switch', { name: 'Learning goals and reminders' }));
    expect(save).toHaveBeenCalledWith({ on: false });
    await waitFor(() => expect(screen.getByLabelText('Daily goal')).toBeDisabled());
  });
  it('lists each person’s minutes, days learned and days the goal was met', async () => {
    vi.spyOn(learning, 'timeReport').mockResolvedValue({ from: '2026-12-01', to: '2026-12-26', since: '2026-12-20', scope: 'ALL', rows: [{ userId: 'u', name: 'Sara Ali', seconds: 1259, daysLearned: 3, goalDays: 1, lastLearnedDay: '2026-12-22' }] });
    show(<LearningTimeSection period={{ from: '', to: '' }} onPeriod={() => undefined} />);
    expect(await screen.findByRole('row', { name: /Sara Ali 20 3 1/ })).toBeInTheDocument();
  });
});
