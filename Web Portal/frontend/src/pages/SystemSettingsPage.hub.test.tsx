import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SystemSettingsPage } from './SystemSettingsPage';
import { SETTINGS, SETTINGS_CATEGORIES, matchesSetting } from '../components/admin/settings-hub/catalog';

/**
 * The System Settings hub (owner, 12 Dec 2026: "Improve the Admin/System Settings page design"): search, categories
 * with their own menu, and everything that was on the page before the redesign still on it.
 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
let answers: Record<string, unknown>;
beforeEach(() => {
  answers = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = String(url);
      for (const [part, body] of Object.entries(answers)) if (u.includes(part)) return json({ data: body });
      if (u.includes('/training/goal/settings')) return json({ data: { on: true, goalMinutes: 10, frequency: 'SMART', remindAt: '10:00' } });
      if (u.includes('/training/settings')) return json({ data: { tourOff: [], companies: [{ id: 'co-a', name: 'Alpha Co' }] } });
      return json({ data: [] });
    }),
  );
});
afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <SystemSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** What the page showed before the redesign (v1.38.0), taken from the page itself: none of it may go. */
const BEFORE = {
  headings: [
    'Notification & Scheduling', 'KPI targets', 'Companies', 'SMS', 'Email log', 'Door screens', 'Task carry-forward', 'Current settings',
    'Weekly management summary', 'Accounts', 'Installed app', 'Meeting rooms', 'Learning Hub', 'Meeting hours', 'Meeting reminders',
    'Daily email', 'Data keeping', 'Backups', 'Error log',
  ],
  links: [
    ['Open Notification & Scheduling', '/admin/settings/notifications'],
    ['Open KPI targets', '/admin/settings/kpis'],
    ['Open Companies', '/admin/companies'],
    ['Open SMS', '/admin/settings/sms'],
    ['Open Email log', '/admin/settings/email-log'],
    ['Open Door screens', '/admin/settings/door-screens'],
    ['Now in Notification & Scheduling → Working time', '/admin/settings/notifications?tab=working-time'],
    ['Now in Notification & Scheduling → Channels', '/admin/settings/notifications?tab=channels'],
    ['Open the error log', '/admin/error-log'],
  ],
  switches: ['Automatic carry-forward', 'Weekly management summary', 'Allow offline use in the installed app', 'Meeting rooms', 'First-time tour: Alpha Co', 'Collect browser errors'],
  radios: ['Saturday', 'Sunday', 'Monday', '1 day', '3 days', '7 days', '14 days'],
  checkboxes: ['Backlog', 'To do', 'In progress', 'Blocked', 'Review'],
  buttons: ['Run carry-forward now', 'Preview my email'],
  comboboxes: ['Offline copy may be used for'],
};

describe('System Settings hub — nothing from before is lost', () => {
  it('still has every heading, link, switch, choice and button the page had', async () => {
    renderPage();
    await screen.findByRole('switch', { name: 'First-time tour: Alpha Co' });
    for (const name of BEFORE.headings) expect(screen.getByRole('heading', { name }), name).toBeInTheDocument();
    for (const [name, href] of BEFORE.links) expect(screen.getByRole('link', { name }), name).toHaveAttribute('href', href);
    for (const name of BEFORE.switches) expect(screen.getByRole('switch', { name }), name).toBeInTheDocument();
    for (const name of BEFORE.radios) expect(screen.getByRole('radio', { name }), name).toBeInTheDocument();
    for (const name of BEFORE.checkboxes) expect(screen.getByRole('checkbox', { name }), name).toBeInTheDocument();
    for (const name of BEFORE.buttons) expect(screen.getByRole('button', { name }), name).toBeInTheDocument();
    for (const name of BEFORE.comboboxes) expect(screen.getByRole('combobox', { name }), name).toBeInTheDocument();
  });

  it('adds the other admin settings pages as cards', async () => {
    renderPage();
    for (const [name, href] of [
      ['Open User Management', '/admin/users'],
      ['Open AI Management', '/admin/ai'],
      ['Open Audit log', '/admin/audit'],
      ['Open SMS log', '/admin/settings/sms/log'],
      ['Open Import', '/import'],
      ['Open Appreciations', '/admin/appreciations'],
      ['Open Security settings', '/settings'],
    ]) expect(await screen.findByRole('link', { name }), name).toHaveAttribute('href', href);
  });
});

describe('System Settings hub — layout', () => {
  it('has one h1, a heading for each category and the cards one level below', async () => {
    renderPage();
    await screen.findByRole('switch', { name: 'First-time tour: Alpha Co' });
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['System Settings']);
    const h2 = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(h2).toEqual(SETTINGS_CATEGORIES.map((c) => c.label));
    for (const s of SETTINGS) expect(screen.getByRole('heading', { level: 3, name: s.title }), s.id).toBeInTheDocument();
  });

  it('puts each card in its category’s section', async () => {
    renderPage();
    const logs = await screen.findByRole('region', { name: 'Logs' });
    for (const name of ['Error log', 'Email log', 'SMS log', 'Audit log']) expect(within(logs).getByRole('heading', { name })).toBeInTheDocument();
    const company = screen.getByRole('region', { name: 'Company & people' });
    expect(within(company).getByRole('link', { name: 'Open Companies' })).toBeInTheDocument();
  });

  it('a link card is clickable as a whole and shows keyboard focus', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: 'Open KPI targets' });
    expect(link.className).toMatch(/after:absolute/);
    expect(link.closest('section')!.className).toMatch(/has-\[a:focus-visible\]:ring-2/);
  });
});

describe('System Settings hub — search', () => {
  it('is the page’s search box (the / shortcut) with a label', async () => {
    renderPage();
    const box = await screen.findByRole('searchbox', { name: 'Find a setting' });
    expect(box).toHaveAttribute('data-page-search');
  });

  it('filters the cards as you type, by name or by other words', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('switch', { name: 'First-time tour: Alpha Co' });
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'logs');
    for (const name of ['Error log', 'Email log', 'SMS log', 'Audit log']) expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Companies' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Automatic carry-forward' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Company & people' })).toBeNull();
    expect(document.getElementById('settings-search-result')).toHaveTextContent(/^\d+ settings? found\.$/);

    await user.clear(screen.getByRole('searchbox', { name: 'Find a setting' }));
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'excel');
    expect(screen.getByRole('link', { name: 'Open Import' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Import']);
  });

  it('keeps a hidden card’s controls where they were (hidden, not removed) and brings them back', async () => {
    const user = userEvent.setup();
    renderPage();
    const sw = await screen.findByRole('switch', { name: 'Automatic carry-forward' });
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'sms');
    expect(sw.closest('[hidden]')).not.toBeNull();
    await user.clear(screen.getByRole('searchbox', { name: 'Find a setting' }));
    expect(screen.getByRole('switch', { name: 'Automatic carry-forward' })).toBe(sw);
  });

  it('says when nothing matches, and Clear search shows everything again', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('switch', { name: 'First-time tour: Alpha Co' });
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'zzqx');
    expect(within(screen.getByRole('button', { name: 'Clear search' }).parentElement!).getByText('No settings match “zzqx”.')).toBeInTheDocument();
    expect(document.getElementById('settings-search-result')).toHaveAttribute('role', 'status');
    expect(document.getElementById('settings-search-result')).toHaveTextContent('No settings match “zzqx”.');
    expect(screen.queryAllByRole('heading', { level: 3 })).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('searchbox', { name: 'Find a setting' })).toHaveValue('');
    expect(screen.getByRole('searchbox', { name: 'Find a setting' })).toHaveFocus();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(SETTINGS.length);
  });

  it('Escape empties the search box', async () => {
    const user = userEvent.setup();
    renderPage();
    const box = await screen.findByRole('searchbox', { name: 'Find a setting' });
    await user.type(box, 'backup{Escape}');
    expect(box).toHaveValue('');
  });

  it('matches every word typed, whatever the case or accents', () => {
    const backups = SETTINGS.find((s) => s.id === 'backups')!;
    expect(matchesSetting(backups, 'GOOGLE drive')).toBe(true);
    expect(matchesSetting(backups, 'drivé')).toBe(true);
    expect(matchesSetting(backups, 'google sms')).toBe(false);
    expect(matchesSetting(backups, '   ')).toBe(true);
    // A word must start a word: "log" is not "backlog".
    const carry = SETTINGS.find((s) => s.id === 'carry-forward')!;
    expect(matchesSetting(carry, 'log')).toBe(false);
    expect(matchesSetting(carry, 'back')).toBe(true);
    expect(matchesSetting(SETTINGS.find((s) => s.id === 'two-step')!, 'two-step')).toBe(true);
  });
});

describe('System Settings hub — category menu', () => {
  it('lists the categories, marks the current one and goes to a category’s section', async () => {
    const user = userEvent.setup();
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    try {
      renderPage();
      const nav = await screen.findByRole('navigation', { name: 'Setting categories' });
      const links = within(nav).getAllByRole('link');
      expect(links.map((l) => l.textContent)).toEqual(SETTINGS_CATEGORIES.map((c) => c.label));
      expect(links[0]).toHaveAttribute('aria-current', 'location');
      await user.click(within(nav).getByRole('link', { name: 'Logs' }));
      expect(within(nav).getByRole('link', { name: 'Logs' })).toHaveAttribute('aria-current', 'location');
      expect(links[0]).not.toHaveAttribute('aria-current');
      expect(scrolled).toContain('settings-logs');
      expect(screen.getByRole('heading', { level: 2, name: 'Logs' })).toHaveFocus();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('shows only the categories that have matches while searching', async () => {
    const user = userEvent.setup();
    renderPage();
    const nav = await screen.findByRole('navigation', { name: 'Setting categories' });
    await user.type(screen.getByRole('searchbox', { name: 'Find a setting' }), 'sms');
    expect(within(nav).getAllByRole('link').map((l) => l.textContent)).toEqual(['Notifications', 'Logs']);
  });
});

describe('System Settings hub — status chips', () => {
  it('shows what the page already knows: SMS, two-step, AI and the last good backup', async () => {
    answers = {
      '/sms/config': { configured: true, enabled: true },
      '/auth/two-step': { on: true, reason: null, trustedBrowsers: 1, thisBrowserTrustedUntil: null },
      '/ai/config': { providers: [{ id: 'p', enabled: true }], models: [], defaults: { chat: null }, automatic: { chat: 'm1' } },
      '/backups': {
        folder: '/x', folderWarning: null, keyWarning: null, spaceWarning: null, encrypted: false, nightly: { enabled: true, hour: 2, timeZone: 'Asia/Muscat' },
        running: null, lastSuccess: { at: '2026-12-12T22:00:00.000Z', sizeBytes: 10 }, warning: null, copies: [], keptBytes: 0,
        drive: { configured: false, connected: false, stored: false, email: null, connectedAt: null, problem: null, warning: null },
      },
    };
    renderPage();
    const card = (name: string) => screen.getByRole('heading', { level: 3, name }).closest('[data-setting]') as HTMLElement;
    await waitFor(() => expect(within(card('SMS')).getByText('On')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Two-step sign-in')).getByText('On')).toBeInTheDocument());
    await waitFor(() => expect(within(card('AI Management')).getByText('Automatic')).toBeInTheDocument());
    await waitFor(() => expect(within(card('Backups')).getByText(/Last good: .*02:00/)).toBeInTheDocument());
  });

  it('says plainly when SMS and AI are not set up', async () => {
    answers = { '/sms/config': { configured: false, enabled: false }, '/ai/config': { providers: [], models: [], defaults: {}, automatic: {} } };
    renderPage();
    const card = (name: string) => screen.getByRole('heading', { level: 3, name }).closest('[data-setting]') as HTMLElement;
    await waitFor(() => expect(within(card('SMS')).getByText('Not set up')).toBeInTheDocument());
    await waitFor(() => expect(within(card('AI Management')).getByText('No model on')).toBeInTheDocument());
  });

  it('WhatsApp (15 Dec 2026): a card next to SMS with its status chip', async () => {
    answers = { '/whatsapp/config': { configured: true, enabled: true, status: 'ERROR' } };
    renderPage();
    const link = await screen.findByRole('link', { name: 'Open WhatsApp' });
    expect(link).toHaveAttribute('href', '/admin/settings/whatsapp');
    const ids = SETTINGS.map((x) => x.id);
    expect(ids.indexOf('whatsapp')).toBe(ids.indexOf('sms') + 1);
    expect(SETTINGS.find((x) => x.id === 'whatsapp')!.category).toBe('notifications');
    const card = screen.getByRole('heading', { level: 3, name: 'WhatsApp' }).closest('[data-setting]') as HTMLElement;
    await waitFor(() => expect(within(card).getByText('Last error')).toBeInTheDocument());
    expect(matchesSetting(SETTINGS.find((x) => x.id === 'whatsapp')!, 'meta template')).toBe(true);
  });
});
