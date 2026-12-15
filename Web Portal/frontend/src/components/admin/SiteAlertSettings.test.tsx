import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SiteAlertSettings } from './SiteAlertSettings';
import type { SiteAlertsView } from '../../api/site-alerts';

/** System Settings → Site alerts (Site-down alert, Dec 2026). */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const VIEW: SiteAlertsView = {
  settings: { on: true, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5 },
  watchdog: { state: 'ok', checkedAt: '2026-12-15T10:05:00.000Z', detail: null, downSince: null, lastAlertAt: null, lastAlert: null, warning: null },
  lastAlerts: {},
  channels: { sms: true, email: true },
};

let view: SiteAlertsView;
let calls: { method: string; url: string; body: unknown }[];
let testAnswer: { status: number; body: unknown };

beforeEach(() => {
  view = structuredClone(VIEW);
  calls = [];
  testAnswer = { status: 200, body: { data: { sms: 'sent', email: 'sent', summary: 'Test alert sent by SMS and email. Check your phone and inbox.' } } };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url: u, body });
      if (u.includes('/admin/site-alerts/test')) return json(testAnswer.body, testAnswer.status);
      if (u.includes('/admin/site-alerts') && method === 'PUT') {
        if ((body as { serverErrors: number }).serverErrors > 500) return json({ error: { code: 'VALIDATION', message: 'Server errors: a whole number from 3 to 500.' } }, 400);
        view = { ...view, settings: body as SiteAlertsView['settings'] };
        return json({ data: view });
      }
      if (u.includes('/admin/site-alerts')) return json({ data: view });
      if (u.includes('/config')) return json({ data: { timeZone: 'Asia/Muscat' } });
      return json({ data: [] });
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SiteAlertSettings />
    </QueryClientProvider>,
  );
}

describe('Site alerts card', () => {
  it('shows the switch, the three limits, where alerts go and the last site check', async () => {
    renderCard();
    expect(await screen.findByText('Alerts go by SMS and email.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Alert when errors pile up' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('spinbutton', { name: 'Server errors in 15 minutes' })).toHaveValue(10);
    expect(screen.getByRole('spinbutton', { name: 'Errors of any kind in 15 minutes' })).toHaveValue(25);
    expect(screen.getByRole('spinbutton', { name: 'A new server error happens (times)' })).toHaveValue(5);
    expect(screen.getByText('Alerts go by SMS and email.')).toBeInTheDocument();
    expect(screen.getByText(/Last site check: 15 Dec, 14:05 — the site answered\./)).toBeInTheDocument();
    expect(screen.getByText(/not when the whole server or host is down/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warns clearly when the site check has not run for 15 minutes (or never)', async () => {
    view.watchdog = { ...view.watchdog, state: 'stale', warning: 'The site check isn’t running — add the cron job.' };
    renderCard();
    expect(await screen.findByRole('alert')).toHaveTextContent('The site check isn’t running — add the cron job.');
    expect(screen.getByText(/Last site check: 15 Dec, 14:05/)).toBeInTheDocument();
  });

  it('says when the last check found the site not answering', async () => {
    view.watchdog = { ...view.watchdog, state: 'down', detail: 'The site answered 502.', downSince: '2026-12-15T09:55:00.000Z' };
    renderCard();
    expect(await screen.findByText(/the site was NOT answering \(The site answered 502\.\), since 13:55\./)).toBeInTheDocument();
  });

  it('warns when alerts can reach nobody', async () => {
    view.channels = { sms: false, email: false };
    renderCard();
    expect(await screen.findByText(/Alerts can’t reach anyone yet/)).toBeInTheDocument();
  });

  it('saves changed limits; a refused value shows the server’s words', async () => {
    const user = userEvent.setup();
    renderCard();
    await screen.findByText('Alerts go by SMS and email.');
    const server = screen.getByRole('spinbutton', { name: 'Server errors in 15 minutes' });
    await waitFor(() => expect(server).toHaveValue(10));
    const save = screen.getByRole('button', { name: 'Save limits' });
    expect(save).toBeDisabled();
    await user.clear(server);
    await user.type(server, '20');
    await user.click(save);
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ on: true, serverErrors: 20, anyErrors: 25, newErrorRepeats: 5 }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    await user.clear(server);
    await user.type(server, '900');
    await user.click(screen.getByRole('button', { name: 'Save limits' }));
    expect(await screen.findByText('Server errors: a whole number from 3 to 500.')).toBeInTheDocument();
  });

  it('the switch saves at once', async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('switch', { name: 'Alert when errors pile up' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ on: false, serverErrors: 10, anyErrors: 25, newErrorRepeats: 5 }));
  });

  it('sends a test alert and says what happened', async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(await screen.findByRole('button', { name: 'Send test alert' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Test alert sent by SMS and email. Check your phone and inbox.');
    testAnswer = { status: 429, body: { error: { code: 'TOO_SOON', message: 'A test alert was just sent. Please wait half a minute before sending another.' } } };
    await user.click(screen.getByRole('button', { name: 'Send test alert' }));
    expect(await screen.findByText('A test alert was just sent. Please wait half a minute before sending another.')).toBeInTheDocument();
  });
});
