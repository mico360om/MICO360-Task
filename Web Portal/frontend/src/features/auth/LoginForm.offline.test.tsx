import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mode = vi.hoisted(() => ({ value: 'tab' as 'tab' | 'installed' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => mode.value, useOfflineMode: () => mode.value }));

import { LoginForm } from './LoginForm';

describe('LoginForm in the installed app (Task 14, owner answer 9)', () => {
  beforeEach(() => {
    mode.value = 'tab';
  });

  it('checkbox hidden only in installed mode', async () => {
    const { unmount } = render(<LoginForm onSubmit={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: /keep me signed in/i })).toBeInTheDocument();
    unmount();
    mode.value = 'installed';
    render(<LoginForm onSubmit={vi.fn()} />);
    expect(screen.queryByRole('checkbox', { name: /keep me signed in/i })).not.toBeInTheDocument();
  });

  it('the installed app always stays signed in (remember = true)', async () => {
    mode.value = 'installed';
    const onSubmit = vi.fn();
    render(<LoginForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText(/email or username/i), 'ada');
    await userEvent.type(screen.getByLabelText(/password/i), 'CorrectHorse1');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(onSubmit).toHaveBeenCalledWith('ada', 'CorrectHorse1', true);
  });

  it('a tab keeps the choice (unticked = this window only)', async () => {
    const onSubmit = vi.fn();
    render(<LoginForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText(/email or username/i), 'ada');
    await userEvent.type(screen.getByLabelText(/password/i), 'CorrectHorse1');
    await userEvent.click(screen.getByRole('checkbox', { name: /keep me signed in/i }));
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(onSubmit).toHaveBeenCalledWith('ada', 'CorrectHorse1', false);
  });
});
