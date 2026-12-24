import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MonthlyReportsSetupPage } from './MonthlyReportsSetupPage';
import { READY_KEYS } from '../api/monthly-reports';
import { useAuthStore } from '../stores/auth-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const base = { lang: 'en', version: 1, status: 'ACTIVE', createdById: null, createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-01T08:00:00.000Z', sections: [{ id: 's_a', title: 'Achievements', fields: [] }] };
const used = { ...base, id: 't1', name: 'Contoso monthly report', usedAt: '2026-12-20T08:00:00.000Z', assignments: 1 };
const fresh = { ...base, id: 't2', name: 'Fabrikam draft', usedAt: null, assignments: 0 };
const options = { projects: [], departments: [], people: [{ id: 'u1', name: 'Northwind Director' }], templates: [{ id: 't1', name: 'Contoso monthly report', lang: 'en' }], companies: [{ id: 'c1', name: 'Contoso' }] };
let settings: Record<string, unknown>;
let assignments: unknown[] = [];
const SETTINGS = { scopeKey: 'company:c1', consolidationDay: 10, autoBuild: true, autoSend: false, autoById: null, autoAi: false, autoAiById: null, aiBy: null, distribution: { admins: false, managers: false, userIds: [] } };

const ready = (lang: string) => READY_KEYS.map((key) => ({ key, lang, name: `${key} form ${lang}`, about: 'About it.', sections: [{ id: 's_x', title: 'Part', goesTo: 'hr', fields: [] }], imported: key === 'it' ? 1 : 0 }));
let calls: Array<{ url: string; method: string; body?: unknown }>;
function server(over: Record<string, unknown> = {}) {
  calls = [];
  settings = { ...SETTINGS, ...over };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url: u, method, body });
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
      if (u.endsWith('/monthly-reports/templates')) return json({ data: [used, fresh] });
      if (u.includes('/monthly-reports/templates/ready?lang=')) return json({ data: ready(u.slice(-2)) });
      if (u.endsWith('/monthly-reports/templates/ready/import')) {
        const keys = (body as { keys: string[]; missingOnly?: boolean }).keys;
        const made = (body as { missingOnly?: boolean }).missingOnly ? keys.filter((k) => k !== 'it') : keys;
        return json({ data: { made: made.map((k) => ({ ...fresh, id: `new-${k}`, name: `${k} made` })), already: keys.length - made.length } }, 201);
      }
      if (u.endsWith('/monthly-reports/options')) return json({ data: options });
      if (u.endsWith('/monthly-reports/assignments')) return json({ data: assignments });
      if (u.endsWith('/monthly-reports/settings/company%3Ac1/preview')) {
        const b = body as { distribution: { userIds: string[] }; cc: { emails: Array<{ email: string; name: string }> } };
        const people = [...b.distribution.userIds.map((id) => ({ userId: id, name: 'Northwind Director', email: 'director@northwind.test', role: 'TO', via: 'LINK' })), ...b.cc.emails.map((x) => ({ userId: null, ...x, role: 'CC', via: 'PDF' }))];
        return json({ data: { scopeKey: 'company:c1', people, skipped: [], attachPdf: false, tooLarge: false, key: `k${people.length}`, next: (settings as { next?: object }).next ?? { month: '2027-03', on: '2027-04-10', due: false, version: null, approved: false } } });
      }
      if (u.includes('/monthly-reports/settings/company%3Ac1') && method === 'GET') return json({ data: settings });
      if (u.includes('/monthly-reports/settings/company%3Ac1') && method === 'PUT') return json({ data: { ...settings, ...body } });
      return json({ data: [] });
    }),
  );
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/monthly-reports" element={<MonthlyReportsSetupPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'admin@acme.test', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  assignments = [];
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('MonthlyReportsSetupPage', () => {
  it('lists the templates; only one never used and with no assignment can be deleted', async () => {
    server();
    renderAt('/admin/monthly-reports');
    const usedCard = (await screen.findByText('Contoso monthly report')).closest('li')!;
    expect(within(usedCard).queryByRole('button', { name: /Delete/ })).toBeNull();
    expect(within(usedCard).getByRole('button', { name: 'Deactivate' })).toBeInTheDocument();
    const freshCard = screen.getByText('Fabrikam draft').closest('li')!;
    expect(within(freshCard).getByRole('button', { name: 'Delete Fabrikam draft' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Templates' })).toHaveAttribute('aria-selected', 'true');
  });

  it('ready-made templates: a preview, Import one, and Import all (the ones already there are left alone)', async () => {
    server();
    renderAt('/admin/monthly-reports');
    await screen.findByText('hr form en');
    expect(document.querySelectorAll('[data-ready]')).toHaveLength(READY_KEYS.length);
    // 25 Dec 2026: a search by name, description or section; nothing found says so.
    const find = screen.getByRole('searchbox', { name: 'Find a template' });
    await userEvent.type(find, 'FLEET part');
    expect([...document.querySelectorAll('[data-ready]')].map((x) => x.getAttribute('data-ready'))).toEqual(['fleet']);
    await userEvent.clear(find);
    await userEvent.type(find, 'zzz');
    expect(screen.getByText('No template matches.')).toBeInTheDocument();
    await userEvent.clear(find);
    expect(within(screen.getByText('it form en').closest('li')!).getByText('Imported')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Preview hr form en' }));
    const dialog = await screen.findByRole('dialog', { name: 'hr form en' });
    expect(within(dialog).getByText('Nothing is imported until you press Import.')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
    expect(await screen.findByText('hr made imported. It is published and ready to assign.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ keys: ['hr'], lang: 'en' });
    calls.length = 0;
    await userEvent.click(screen.getByRole('button', { name: 'Arabic' }));
    await screen.findByText('hr form ar');
    await userEvent.click(screen.getByRole('button', { name: 'Import all' }));
    expect(await screen.findByText(`${READY_KEYS.length - 1} templates imported. They are published and ready to assign. 1 was already there and was left as it is.`)).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ lang: 'ar', missingOnly: true });
  });

  it('New template can start from a ready-made one, with its own name', async () => {
    server();
    renderAt('/admin/monthly-reports');
    await screen.findByText('Contoso monthly report');
    await userEvent.click(screen.getByRole('button', { name: /New template/ }));
    const dialog = await screen.findByRole('dialog', { name: 'New template' });
    await userEvent.type(within(dialog).getByLabelText(/Template name/), 'Site safety');
    await userEvent.selectOptions(within(dialog).getByLabelText('Start from'), 'hse');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create template' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ keys: ['hse'], lang: 'en', name: 'Site safety' }));
  });

  it('the tabs are one Tab stop; the arrow keys, Home and End move along them', async () => {
    server();
    renderAt('/admin/monthly-reports');
    const templates = await screen.findByRole('tab', { name: 'Templates' });
    expect(templates).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: 'Assignments' })).toHaveAttribute('tabindex', '-1');
    for (const tab of screen.getAllByRole('tab')) expect(document.getElementById(tab.getAttribute('aria-controls')!)).not.toBeNull();
    templates.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Assignments' })).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Assignments' }));
    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Settings & distribution' }));
    await userEvent.keyboard('{ArrowRight}{Home}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Templates' }));
  });

  it('assignments: none yet says nothing opens until there is one', async () => {
    server();
    renderAt('/admin/monthly-reports?tab=assignments');
    expect(await screen.findByText('No assignments yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New assignment/ })).toBeEnabled();
  });

  it('settings & distribution: a company’s report saves its day, switches and the whole list', async () => {
    server();
    renderAt('/admin/monthly-reports?tab=settings');
    const card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    expect(await within(card).findByRole('switch', { name: 'Send automatically' })).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(within(card).getByRole('checkbox', { name: 'The company’s Managers' }));
    await userEvent.click(within(within(card).getByRole('group', { name: /^Named people/ })).getByRole('checkbox', { name: /Northwind Director/ }));
    await userEvent.click(within(card).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ consolidationDay: 10, autoBuild: true, autoSend: false, autoAi: false, attachPdf: false, cc: { userIds: [], emails: [] }, distribution: { admins: false, managers: true, userIds: ['u1'] } }));
    expect(await within(card).findByText('Saved.')).toBeInTheDocument();
  });

  it('automatic sending is switched on only after the list was shown and confirmed, and nobody on it blocks that', async () => {
    server();
    renderAt('/admin/monthly-reports?tab=settings');
    const card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    const auto = await within(card).findByRole('switch', { name: 'Send automatically' });
    await userEvent.click(auto);
    let dialog = await screen.findByRole('dialog', { name: 'Turn on automatic sending?' });
    expect(await within(dialog).findByText('Add someone to the list first: automatic sending needs at least one person.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Turn on and save' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(auto).toHaveAttribute('aria-checked', 'false');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);

    await userEvent.click(within(within(card).getByRole('group', { name: /^Named people/ })).getByRole('checkbox', { name: /Northwind Director/ }));
    await userEvent.click(auto);
    dialog = await screen.findByRole('dialog', { name: 'Turn on automatic sending?' });
    expect(await within(dialog).findByText('director@northwind.test')).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/March 2027.*10 Apr/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn on and save' }));
    expect(await within(card).findByText('Automatic sending is on, and the settings are saved.')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([expect.objectContaining({ autoSend: true, previewKey: 'k1', distribution: { admins: false, managers: false, userIds: ['u1'] } })]);
    expect(auto).toHaveAttribute('aria-checked', 'true');
  });

  it('an earlier month still waiting for approval is shown, and named before automatic sending is switched on', async () => {
    const next = { month: '2027-04', on: '2027-05-10', due: false, version: null, approved: false, waiting: [{ month: '2027-02', version: 3, approved: true }, { month: '2027-03', version: 1, approved: false }] };
    server({ autoSend: true, next });
    const view = renderAt('/admin/monthly-reports?tab=settings');
    let card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    const lines = await waitFor(() => card.querySelector<HTMLElement>('[data-next-sending]') ?? expect.fail('not shown'));
    expect(lines).toHaveTextContent('February 2027: goes out with the next daily run.');
    expect(lines).toHaveTextContent('March 2027: due, waiting for approval.');
    expect(lines).toHaveTextContent(/Next: April 2027, on 10 May/);
    view.unmount();

    server({ autoSend: false, next });
    renderAt('/admin/monthly-reports?tab=settings');
    card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    expect(card.querySelector('[data-next-sending]')).toBeNull();
    await userEvent.click(await within(card).findByRole('switch', { name: 'Send automatically' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn on automatic sending?' });
    expect(await within(dialog).findByText('Also waiting')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('February 2027: goes out with the next daily run. March 2027: due, waiting for approval.');
  });

  it('an outside CC address is added only after the warning; a wrong or repeated one is refused', async () => {
    server();
    renderAt('/admin/monthly-reports?tab=settings');
    const card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    const box = await within(card).findByLabelText('Email address');
    const add = within(card).getByRole('button', { name: 'Add address' });
    await userEvent.type(box, 'board@northwind');
    await userEvent.click(add);
    expect(within(card).getByText('Write a full email address, like name@example.com.')).toBeInTheDocument();
    await userEvent.type(box, '.test');
    await userEvent.type(within(card).getByLabelText('Name (optional)'), 'Board');
    await userEvent.click(add);
    const dialog = await screen.findByRole('alertdialog', { name: 'Add an outside address?' });
    expect(dialog).toHaveTextContent(/board@northwind\.test.*outside your organisation.*as a PDF, without signing in/);
    expect(card.querySelector('[data-cc-email]')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add address' }));
    expect(card.querySelector('[data-cc-email="board@northwind.test"]')).not.toBeNull();
    await userEvent.type(box, 'Board@Northwind.test');
    await userEvent.click(add);
    expect(within(card).getByText('This address is already on the list.')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('switch', { name: 'Attach PDF' }));
    await userEvent.click(within(card).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ attachPdf: true, cc: { userIds: [], emails: [{ email: 'board@northwind.test', name: 'Board' }] } }));
  });

  it('a named person who no longer has access is greyed “No longer has access — remove?”, and Remove takes them off the list', async () => {
    server({ distribution: { admins: false, managers: false, userIds: ['u1', 'u9'] }, noAccess: [{ id: 'u9', name: 'Fabrikam Mover' }] });
    renderAt('/admin/monthly-reports?tab=settings');
    const card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    const row = (await within(card).findByText('Fabrikam Mover')).closest('[data-no-access-row]') as HTMLElement;
    expect(row).toHaveAttribute('data-no-access-row', 'u9');
    expect(within(row).getByText('No longer has access — remove?')).toBeInTheDocument();
    // Not a normal chip of the picker as well.
    expect(within(card).queryByRole('button', { name: 'Remove Fabrikam Mover' })).toBe(within(row).getByRole('button', { name: 'Remove Fabrikam Mover' }));
    await userEvent.click(within(row).getByRole('button', { name: 'Remove Fabrikam Mover' }));
    expect(within(card).queryByText('Fabrikam Mover')).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect((calls.find((c) => c.method === 'PUT')?.body as { distribution: { userIds: string[] } }).distribution.userIds).toEqual(['u1']));
  });

  it('the AI switch for automatic builds is off by default and says so; turning it on and saving sends autoAi and says who will be charged', async () => {
    server();
    renderAt('/admin/monthly-reports?tab=settings');
    const card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    const ai = await within(card).findByRole('switch', { name: 'Add the AI summary to automatic builds' });
    expect(ai).toHaveAttribute('aria-checked', 'false');
    expect(within(card).getByText('Off: automatic builds use the plain summary. An administrator can still press Write AI summary on a report.')).toBeInTheDocument();
    await userEvent.click(ai);
    expect(within(card).getByText('When you save, automatic AI summaries count against your AI limits.')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect((calls.find((c) => c.method === 'PUT')?.body as { autoAi: boolean }).autoAi).toBe(true));
  });

  it('names the administrator charged for automatic AI summaries', async () => {
    server({ autoAi: true, autoAiById: 'a1', aiBy: { id: 'a1', name: 'Northwind Admin', active: true } });
    renderAt('/admin/monthly-reports?tab=settings');
    const card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    expect(await within(card).findByRole('switch', { name: 'Add the AI summary to automatic builds' })).toHaveAttribute('aria-checked', 'true');
    expect(within(card).getByText('Switched on by Northwind Admin: automatic AI summaries count against their AI limits.')).toBeInTheDocument();
  });

  it('…and says automatic summaries are plain when that person is no longer an administrator', async () => {
    server({ autoAi: true, autoAiById: 'a2', aiBy: { id: 'a2', name: 'Acme Former', active: false } });
    renderAt('/admin/monthly-reports?tab=settings');
    const card = await screen.findByRole('region', { name: 'Settings for Contoso' });
    expect(await within(card).findByText('Automatic summaries are plain: Acme Former, who switched this on, is no longer an administrator. Switch it off and on again to take it over.')).toBeInTheDocument();
  });
});

describe('Assignments: where the reports are (owner, 21 Dec 2026)', () => {
  const a = (over: object) => ({ id: 'a1', templateId: 't1', openDay: 20, dueDay: 5, startMonth: '2026-12', active: true, reviewManagers: false, submitterIds: ['me'], reviewerIds: ['u1'], opensOn: '2027-01-20', targets: [{ kind: 'PROJECT', id: 'p1', targetKey: 'project:p1', name: 'Northwind Fit-out', report: { id: 'r1', month: '2026-12', status: 'PENDING', dueOn: '2027-01-05' } }], ...over });

  it('its writer gets a Fill in button; another person Open; and the next opening day', async () => {
    server();
    assignments = [a({}), a({ id: 'a2', submitterIds: ['u1'] })];
    renderAt('/admin/monthly-reports?tab=assignments');
    const fill = await screen.findByRole('link', { name: 'Fill in Northwind Fit-out, December 2026' });
    expect(fill).toHaveAttribute('href', '/monthly-reports/r1');
    expect(screen.getByRole('link', { name: 'Open Northwind Fit-out, December 2026' })).toHaveAttribute('href', '/monthly-reports/r1');
    expect(screen.getAllByText(/The next report opens on/)).toHaveLength(2);
  });

  it('the same person writing and reviewing is told that someone else must approve', async () => {
    server();
    assignments = [a({ reviewerIds: ['me'] }), a({ id: 'a2' }), a({ id: 'a3', reviewerIds: ['me'], reviewManagers: true }), a({ id: 'a4', reviewerIds: ['me', 'u1'] })];
    renderAt('/admin/monthly-reports?tab=assignments');
    expect(await screen.findAllByText(/Add another reviewer/)).toHaveLength(1);
  });

  it('nothing open yet: when it opens and where it will be; a paused one says neither', async () => {
    server();
    const none = [{ kind: 'PROJECT', id: 'p1', targetKey: 'project:p1', name: 'Northwind Fit-out' }];
    assignments = [a({ targets: none }), a({ id: 'a2', active: false, opensOn: undefined, targets: none })];
    renderAt('/admin/monthly-reports?tab=assignments');
    expect(await screen.findByText(/Its report opens on .*under Monthly reports/)).toBeInTheDocument();
    expect(document.querySelectorAll('[data-assignment-reports]')).toHaveLength(1);
  });
});
