import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { NeedsInternet, OnlineOnlyGate } from './NeedsInternet';

afterEach(() => {
  env.mode = 'tab';
  vi.restoreAllMocks();
});

const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

function renderButton() {
  const onClick = vi.fn();
  render(
    <NeedsInternet>
      <button type="button" onClick={onClick}>
        Export PDF
      </button>
    </NeedsInternet>,
  );
  return onClick;
}

describe('<NeedsInternet> (Task 15)', () => {
  it('a normal tab offline: the button works as today', async () => {
    goOffline();
    const onClick = renderButton();
    const button = screen.getByRole('button', { name: 'Export PDF' });
    expect(button).not.toHaveAttribute('aria-disabled');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('the installed app online: the button works', async () => {
    env.mode = 'installed';
    const onClick = renderButton();
    await userEvent.click(screen.getByRole('button', { name: 'Export PDF' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('the installed app offline: disabled, with the tooltip and an accessible "Needs internet"', async () => {
    env.mode = 'installed';
    goOffline();
    const onClick = renderButton();
    const button = screen.getByRole('button', { name: 'Export PDF' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('title', 'Needs internet');
    expect(button).toHaveAccessibleDescription('Needs internet');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('a submit button offline does not submit its form', async () => {
    env.mode = 'installed';
    goOffline();
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <NeedsInternet>
          <button type="submit">Send minutes</button>
        </NeedsInternet>
      </form>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send minutes' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('<OnlineOnlyGate> (online-only pages)', () => {
  const page = (path: string) =>
    render(
      <OnlineOnlyGate path={path}>
        <p>The page itself</p>
      </OnlineOnlyGate>,
    );

  it('the installed app offline on an online-only page: the card, not the page', () => {
    env.mode = 'installed';
    goOffline();
    page('/reports');
    expect(screen.getByRole('status')).toHaveTextContent('This page needs internet. You’re offline — it opens when you’re back online.');
    expect(screen.queryByText('The page itself')).not.toBeInTheDocument();
  });

  it('the installed app offline on a page the copy serves: the page', () => {
    env.mode = 'installed';
    goOffline();
    page('/my-tasks');
    expect(screen.getByText('The page itself')).toBeInTheDocument();
  });

  it('online, or in a normal tab: the page', () => {
    env.mode = 'installed';
    const { unmount } = page('/reports');
    expect(screen.getByText('The page itself')).toBeInTheDocument();
    unmount();
    env.mode = 'tab';
    goOffline();
    page('/reports');
    expect(screen.getByText('The page itself')).toBeInTheDocument();
  });
});
