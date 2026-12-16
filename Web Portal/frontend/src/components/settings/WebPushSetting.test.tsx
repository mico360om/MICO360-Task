import { describe, it, expect, vi, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WebPushSetting, WebPushBanner, BANNER_DONE_KEY } from './WebPushSetting';
import { useAuthStore } from '../../stores/auth-store';
import type { PushState, WebPush } from '../../lib/web-push';
import { ApiError } from '../../lib/api-client';

/** 1.28 "Phone notices on this device" (Settings → Notifications) and the installed app's one-time banner. */
function fake(initial: PushState, onTurnOn: PushState = 'on') {
  let s = initial;
  const wp: WebPush & { calls: string[] } = {
    calls: [],
    state: vi.fn(async () => s),
    device: vi.fn(async () => ({ permission: s === 'blocked' ? 'denied' : s === 'unsupported' ? 'unsupported' : s === 'on' ? 'granted' : 'default', subscribed: s === 'on' }) as const),
    turnOn: vi.fn(async () => (wp.calls.push('on'), (s = onTurnOn))),
    turnOff: vi.fn(async () => void (wp.calls.push('off'), (s = 'off'))),
    resync: vi.fn(async () => undefined),
  };
  return wp;
}
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const signIn = () => useAuthStore.setState({ user: { id: 'me', email: 'me@x', username: 'me', roles: ['EMPLOYEE'] }, isAuthenticated: true, accessToken: 'at', refreshToken: 'rt' });
afterEach(() => {
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
  localStorage.clear();
});

describe('Phone notices on this device', () => {
  it('a switch that turns notices on and off for this browser', async () => {
    signIn();
    const wp = fake('off');
    wrap(<WebPushSetting webPush={wp} />);
    const sw = await screen.findByRole('switch', { name: 'Phone notices on this device' });
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByText(/also when the site is closed/)).toBeInTheDocument();
    await userEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'));
    await userEvent.click(sw);
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'));
    expect(wp.calls).toEqual(['on', 'off']);
  });

  it('says plainly when the browser can’t or won’t show notices', async () => {
    signIn();
    const { unmount } = wrap(<WebPushSetting webPush={fake('unsupported')} />);
    expect(await screen.findByText(/This browser can’t show notices/)).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
    unmount();
    wrap(<WebPushSetting webPush={fake('blocked')} />);
    expect(await screen.findByText(/Notices are blocked for this site/)).toBeInTheDocument();
  });

  it('the browser saying no is explained', async () => {
    signIn();
    wrap(<WebPushSetting webPush={fake('off', 'blocked')} />);
    await userEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByText(/Notices are blocked for this site/)).toBeInTheDocument();
  });

  it('a failure to save says so and leaves it off', async () => {
    signIn();
    const wp = fake('off');
    wp.turnOn = vi.fn(async () => { throw new Error('offline'); });
    wrap(<WebPushSetting webPush={wp} />);
    await userEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t turn notices on. Please try again.');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });

  // Security review (Dec 2026): a browser that still gets someone else's notices (they are signed in here)
  // is refused with 409 — the switch says the server's words, not "try again".
  it('a browser still in use by someone else says why (the server’s words) and stays off', async () => {
    signIn();
    const wp = fake('off');
    const words = 'This browser already gets notices for someone who is still signed in here. They need to sign out first.';
    wp.turnOn = vi.fn(async () => { throw new ApiError(409, 'CONFLICT', words); });
    wrap(<WebPushSetting webPush={wp} />);
    await userEvent.click(await screen.findByRole('switch'));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(screen.getByRole('alert')).not.toHaveTextContent('Please try again');
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  });
});

describe('Installed app banner', () => {
  it('offers once in the installed app; Turn on switches it on and the banner goes for good', async () => {
    signIn();
    const wp = fake('off');
    wrap(<WebPushBanner webPush={wp} installed />);
    expect(await screen.findByText('Get notices on this device?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(screen.queryByText('Get notices on this device?')).not.toBeInTheDocument());
    expect(wp.calls).toEqual(['on']);
    expect(localStorage.getItem(BANNER_DONE_KEY)).toBe('1');
  });

  it('Not now hides it for good on this device', async () => {
    signIn();
    const { unmount } = wrap(<WebPushBanner webPush={fake('off')} installed />);
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.queryByText('Get notices on this device?')).not.toBeInTheDocument();
    unmount();
    wrap(<WebPushBanner webPush={fake('off')} installed />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Get notices on this device?')).not.toBeInTheDocument();
  });

  it('not in a normal browser tab, not when already on, blocked or unsupported', async () => {
    signIn();
    for (const [state, installed] of [['off', false], ['on', true], ['blocked', true], ['unsupported', true]] as const) {
      const { unmount } = wrap(<WebPushBanner webPush={fake(state)} installed={installed} />);
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.queryByText('Get notices on this device?')).not.toBeInTheDocument();
      unmount();
    }
  });
});
