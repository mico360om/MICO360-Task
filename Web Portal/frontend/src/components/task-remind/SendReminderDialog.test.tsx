import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SendReminderDialog from './SendReminderDialog';
import type { RemindOptions, RemindResult } from '../../api/tasks';

const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const OPTIONS: RemindOptions = {
  canSend: true,
  reason: null,
  channels: { email: { available: true, reason: null }, sms: { available: false, reason: 'SMS isn’t switched on for this site.' } },
  recipients: [
    { id: 'omar', name: 'Omar Said', avatarUrl: null, active: true, hasEmail: true, hasPhone: true, phoneAllowed: true },
    { id: 'hana', name: 'Hana Noor', avatarUrl: null, active: true, hasEmail: false, hasPhone: true, phoneAllowed: true },
  ],
  noteMax: 300,
};
let options: RemindOptions = OPTIONS;
let sendReply: () => Response;
let calls: { method: string; url: string; body: unknown }[] = [];

beforeEach(() => {
  env.mode = 'tab';
  options = OPTIONS;
  calls = [];
  const results: RemindResult[] = [
    { userId: 'omar', name: 'Omar Said', email: { status: 'sent', text: 'Sent' } },
    { userId: 'hana', name: 'Hana Noor', email: { status: 'noEmail', text: 'No email address' } },
  ];
  sendReply = () => json({ data: { results } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (String(url).endsWith('/tasks/t1/remind')) return method === 'GET' ? json({ data: options }) : sendReply();
      return json({ data: [] });
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
});

function open() {
  const onClose = vi.fn();
  const onSent = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SendReminderDialog task={{ id: 't1', key: 'ACME-12', title: 'Pour the slab' }} onClose={onClose} onSent={onSent} />
    </QueryClientProvider>,
  );
  return { onClose, onSent, client };
}

describe('Send reminder dialog', () => {
  it('offers the channels (SMS greyed, saying why) and every assignee ticked; sends and lists each result', async () => {
    const { onSent } = open();
    const email = await screen.findByRole('checkbox', { name: /Email/ });
    expect(email).toBeChecked();
    const sms = screen.getByRole('checkbox', { name: /SMS/ });
    expect(sms).toBeDisabled();
    expect(screen.getByText('SMS isn’t switched on for this site.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Omar Said/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Hana Noor/ })).toBeChecked();
    // Hana has no email address: said beside her name.
    expect(within(screen.getByText('Hana Noor').closest('label')!).getByText('No email address')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Note (optional)'), 'Please send the photos.');
    expect(screen.getByText('23 / 300')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send reminder' }));

    expect(await screen.findByText('Reminder sent to 1 person.')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Results' });
    expect(within(list).getByText('Email sent')).toBeInTheDocument();
    expect(within(list).getByText('No email address')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ channels: ['email'], userIds: ['omar', 'hana'], note: 'Please send the photos.' });
    expect(onSent).toHaveBeenCalled();
  });

  it('a channel shown as off is never sent, though it was ticked before it went off', async () => {
    options = { ...OPTIONS, channels: { email: { available: true, reason: null }, sms: { available: true, reason: null } } };
    const { client } = open();
    // Both ticked (both available); the person's own choice is made (Email off and on again).
    await userEvent.click(await screen.findByRole('checkbox', { name: /Email/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Email/ }));
    expect(screen.getByRole('checkbox', { name: /SMS/ })).toBeChecked();
    // SMS is switched off meanwhile: the dialog's choices are read again (as when the window comes back into focus).
    options = OPTIONS;
    await client.invalidateQueries({ queryKey: ['task-remind', 't1'] });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /SMS/ })).toBeDisabled());
    await userEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    await screen.findByText('Reminder sent to 1 person.');
    expect((calls.find((c) => c.method === 'POST')!.body as { channels: string[] }).channels).toEqual(['email']);
  });

  it('unticking everyone, or every channel, disables Send and says why', async () => {
    open();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Email/ }));
    expect(screen.getByText('Choose Email, SMS or both.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Email/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Omar Said/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Hana Noor/ }));
    expect(screen.getByText('Choose who to remind.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeDisabled();
  });

  it('a note over 300 characters disables Send', async () => {
    open();
    const note = await screen.findByLabelText('Note (optional)');
    await userEvent.click(note);
    await userEvent.paste('x'.repeat(301));
    expect(screen.getByText('301 / 300')).toBeInTheDocument();
    expect(note).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeDisabled();
  });

  it('a person who can’t send sees the reason and no form', async () => {
    options = { ...OPTIONS, canSend: false, reason: 'Only people on this task can send a reminder.' };
    open();
    expect(await screen.findByText('Only people on this task can send a reminder.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Note (optional)')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeDisabled();
  });

  it('a double click the server refuses (409) is shown, the form stays', async () => {
    sendReply = () => json({ error: { code: 'REMINDER_JUST_SENT', message: 'This reminder was just sent. Wait a few seconds before sending it again.' } }, 409);
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Send reminder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This reminder was just sent.');
    expect(screen.getByLabelText('Note (optional)')).toBeInTheDocument();
  });

  it('the installed app offline: Send is disabled, "Needs internet" (never queued)', async () => {
    env.mode = 'installed';
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    open();
    expect(await screen.findByText('Needs internet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeDisabled();
    await waitFor(() => expect(calls).toEqual([]));
  });
});
