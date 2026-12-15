import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TwoStepSettings, TwoStepOffBanner } from './TwoStepSettings';
import { useAuthStore } from '../../stores/auth-store';

/** 1.24 two-step sign-in: Settings → Security for administrators, and the red break-glass banner. */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let status: Record<string, unknown>;
let calls: { url: string; method: string; credentials?: RequestCredentials }[];

beforeEach(() => {
  status = { on: true, reason: null, trustedBrowsers: 2, thisBrowserTrustedUntil: '2026-12-18T08:00:00.000Z' };
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? 'GET', credentials: init?.credentials });
      if (url.endsWith('/auth/two-step/forget')) {
        status = { ...status, trustedBrowsers: 0, thisBrowserTrustedUntil: null };
        return json({ data: { forgotten: 2 } });
      }
      if (url.endsWith('/auth/two-step/code-by')) {
        const by = JSON.parse(String(init?.body)).by;
        status = { ...status, codeBy: { ...(status.codeBy as object), choice: by } };
        return json({ data: status.codeBy });
      }
      if (url.endsWith('/auth/two-step')) return json({ data: status });
      return json({ data: null });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null, refreshToken: null, isAuthenticated: false });
});
const signIn = (roles: string[]) => useAuthStore.getState().setSession({ user: { id: 'me', email: 'me@x', username: 'me', roles }, accessToken: 'at', refreshToken: 'rt' });
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

describe('Settings → Security: two-step sign-in (administrators)', () => {
  it('says it is on, how many browsers are trusted and until when this one is; the cookie goes with the call', async () => {
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByText('On (code by email)')).toBeInTheDocument();
    expect(screen.getByText('Trusted browsers: 2')).toBeInTheDocument();
    expect(screen.getByText(/This browser is trusted until 18 Dec/)).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/auth/two-step'))!.credentials).toBe('include');
  });

  it('Forget all trusted browsers: asked first, then every one asks for a code again (this page stays signed in)', async () => {
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    await userEvent.click(await screen.findByRole('button', { name: 'Forget all trusted browsers' }));
    await userEvent.click(screen.getByRole('button', { name: 'Forget all' }));
    expect(await screen.findByText('Trusted browsers: 0')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Done. Every browser will ask for a code at its next sign-in.');
    const forget = calls.find((c) => c.url.endsWith('/auth/two-step/forget'))!;
    expect(forget.method).toBe('POST');
    expect(forget.credentials).toBe('include');
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('no trusted browser: no Forget button', async () => {
    status = { ...status, trustedBrowsers: 0, thisBrowserTrustedUntil: null };
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByText('Trusted browsers: 0')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Forget all trusted browsers' })).toBeNull();
  });

  it('switched off on the server: says so', async () => {
    status = { on: false, reason: 'switched-off', trustedBrowsers: 0, thisBrowserTrustedUntil: null };
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByText('Off (switched off on the server)')).toBeInTheDocument();
  });

  it('says who gets the code: admins and Managers', async () => {
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByText('Admins and Managers get a code by email when they sign in on a new browser. A trusted browser asks again after 30 days.')).toBeInTheDocument();
  });

  it('a company Manager (12 Dec 2026) sees it too, and can forget their trusted browsers', async () => {
    signIn(['MANAGER']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByText('On (code by email)')).toBeInTheDocument();
    expect(screen.getByText('Trusted browsers: 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Forget all trusted browsers' })).toBeInTheDocument();
  });

  it('nothing for an employee (and nothing asked)', async () => {
    signIn(['EMPLOYEE']);
    const { container } = wrap(<TwoStepSettings />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
    expect(calls).toEqual([]);
  });
});

describe('the red banner while two-step sign-in is off', () => {
  it('administrators see it when it is switched off on the server', async () => {
    status = { on: false, reason: 'switched-off', trustedBrowsers: 0, thisBrowserTrustedUntil: null };
    signIn(['ADMIN']);
    wrap(<TwoStepOffBanner />);
    expect(await screen.findByRole('status')).toHaveTextContent('Two-step sign-in is switched off on the server.');
  });

  it('… and when email isn’t set up', async () => {
    status = { on: false, reason: 'email-not-set-up', trustedBrowsers: 0, thisBrowserTrustedUntil: null };
    signIn(['ADMIN']);
    wrap(<TwoStepOffBanner />);
    expect(await screen.findByRole('status')).toHaveTextContent('Two-step sign-in is off: email isn’t set up on the server.');
    expect(screen.getByRole('status')).toHaveTextContent('Admins and Managers sign in with their password alone until email works.');
  });

  it('is an administrator’s notice (only they can fix the server): a Manager doesn’t see it', async () => {
    status = { on: false, reason: 'switched-off', trustedBrowsers: 0, thisBrowserTrustedUntil: null };
    signIn(['MANAGER']);
    const { container } = wrap(<TwoStepOffBanner />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it('nothing while it is on, and nothing (not even asked) for an employee', async () => {
    signIn(['ADMIN']);
    const a = wrap(<TwoStepOffBanner />);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(a.container).toBeEmptyDOMElement();
    a.unmount();
    calls = [];
    signIn(['EMPLOYEE']);
    const b = wrap(<TwoStepOffBanner />);
    await new Promise((r) => setTimeout(r, 20));
    expect(b.container).toBeEmptyDOMElement();
    expect(calls).toEqual([]);
  });
});

describe('More SMS (owner, 12 Dec 2026): Send my sign-in code by Email / SMS', () => {
  const offer = (o: Record<string, unknown> = {}) => ({ smsShown: true, smsAllowed: true, choice: 'EMAIL', phone: '+968 ••••4567', hint: null, ...o });

  it('shown while SMS can take it; choosing SMS saves it', async () => {
    status = { ...status, codeBy: offer() };
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    const sms = await screen.findByRole('radio', { name: 'SMS (+968 ••••4567)' });
    expect(screen.getByRole('radio', { name: 'Email' })).toBeChecked();
    await userEvent.click(sms);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'SMS (+968 ••••4567)' })).toBeChecked());
    expect(calls.find((c) => c.url.endsWith('/auth/two-step/code-by'))!.method).toBe('PUT');
    expect(screen.getByText('On (code by SMS)')).toBeInTheDocument();
  });

  it('hidden automatically when SMS is off or no phone is online', async () => {
    status = { ...status, codeBy: offer({ smsShown: false }) };
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByText('On (code by email)')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('no valid mobile number: SMS is disabled, with a hint', async () => {
    status = { ...status, codeBy: offer({ smsAllowed: false, phone: null, hint: 'Add your mobile number under SMS first.' }) };
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByRole('radio', { name: 'SMS' })).toBeDisabled();
    expect(screen.getByText('Add your mobile number under SMS first.')).toBeInTheDocument();
  });
});

describe('WhatsApp (15 Dec 2026): Send my sign-in code by Email / SMS / WhatsApp', () => {
  const offer = (o: Record<string, unknown> = {}) => ({ smsShown: true, smsAllowed: true, whatsappShown: true, choice: 'EMAIL', phone: '+968 ••••4567', hint: null, ...o });

  it('a third choice while WhatsApp can take it; choosing it saves WHATSAPP', async () => {
    status = { ...status, codeBy: offer() };
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    const wa = await screen.findByRole('radio', { name: 'WhatsApp (+968 ••••4567)' });
    expect(screen.getByRole('radio', { name: 'SMS (+968 ••••4567)' })).toBeInTheDocument();
    await userEvent.click(wa);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'WhatsApp (+968 ••••4567)' })).toBeChecked());
    expect(screen.getByText('On (code by WhatsApp)')).toBeInTheDocument();
  });

  it('shown with only WhatsApp on (no SMS choice), and not shown without whatsappShown', async () => {
    status = { ...status, codeBy: offer({ smsShown: false }) };
    signIn(['ADMIN']);
    const { unmount } = wrap(<TwoStepSettings />);
    expect(await screen.findByRole('radio', { name: 'WhatsApp (+968 ••••4567)' })).toBeEnabled();
    expect(screen.queryByRole('radio', { name: /^SMS/ })).toBeNull();
    unmount();
    status = { ...status, codeBy: offer({ whatsappShown: false }) };
    wrap(<TwoStepSettings />);
    await screen.findByRole('radio', { name: 'SMS (+968 ••••4567)' });
    expect(screen.queryByRole('radio', { name: /WhatsApp/ })).toBeNull();
  });

  it('no mobile number: WhatsApp is disabled, like SMS', async () => {
    status = { ...status, codeBy: offer({ smsAllowed: false, phone: null }) };
    signIn(['ADMIN']);
    wrap(<TwoStepSettings />);
    expect(await screen.findByRole('radio', { name: 'WhatsApp' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'SMS' })).toBeDisabled();
  });
});
