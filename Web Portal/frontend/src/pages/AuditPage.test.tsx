import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuditPage, AUDIT_PAGE_SIZE, summarizeChange } from './AuditPage';

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}
const entry = (over: Record<string, unknown> = {}) => ({
  id: 'a1', userId: 'admin', action: 'USER_CREATED', module: 'users', entityId: 'u9', oldValue: null, newValue: null, ip: '10.0.0.7', createdAt: '2026-06-15T12:00:00Z', ...over,
});

let urls: string[];
let pages: (url: string) => unknown[];
/** What GET /audit-logs/modules answers (every module the whole log holds). */
let modules: string[];
beforeEach(() => {
  urls = [];
  pages = () => [entry()];
  modules = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    urls.push(u);
    if (u.endsWith('/users/directory')) return json({ data: [{ id: 'admin', username: 'root', firstName: 'Amal', lastName: 'Admin' }, { id: 'u2', username: 'omar', firstName: 'Omar', lastName: 'A' }] });
    if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
    if (u.endsWith('/audit-logs/modules')) return json({ data: modules });
    return json({ data: pages(u) });
  }));
});
afterEach(() => vi.restoreAllMocks());

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuditPage />
    </QueryClientProvider>,
  );
}

describe('AuditPage', () => {
  it('with nothing logged yet, shows the empty state alone — no "0 entries shown" under it', async () => {
    pages = () => [];
    renderPage();
    expect(await screen.findByText('No audit entries yet')).toBeInTheDocument();
    expect(screen.queryByText(/entries shown/)).not.toBeInTheDocument();
  });

  it('QA 1.28: the From and To date boxes are 44px tall on a touch screen, like other inputs', async () => {
    renderPage();
    for (const name of ['From date', 'To date']) expect((await screen.findByLabelText(name)).className).toContain('touch-wide:!min-h-11');
  });

  it('renders audit entries from the API, each action in plain words with its code on hover (go-live)', async () => {
    renderPage();
    const words = await screen.findByText('Created user');
    expect(words.closest('[title]')).toHaveAttribute('title', 'USER_CREATED');
    expect(screen.queryByText('USER_CREATED')).toBeNull();
  });

  it('says the action in plain words: “USER.PASSWORD.FIRST_CHANGE” is “Changed first password” (go-live)', async () => {
    pages = () => [entry({ action: 'USER.PASSWORD.FIRST_CHANGE' })];
    renderPage();
    expect(await screen.findByText('Changed first password')).toBeInTheDocument();
  });

  it('names what an entry is about — a person, a project or a meeting — instead of its raw id (go-live)', async () => {
    pages = () => [
      entry({ id: 'e1', action: 'user.update', entityId: 'cmuser00000000000000000001', entity: { kind: 'user', name: 'Omar Nasser' } }),
      entry({ id: 'e2', action: 'member.add', module: 'members', entityId: 'cmproj00000000000000000001', entity: { kind: 'project', name: 'Contoso Tower' } }),
      entry({ id: 'e3', action: 'minutes.sent', module: 'meetings', entityId: 'cmmeet00000000000000000001', entity: { kind: 'meeting', name: 'Weekly site meeting' } }),
    ];
    renderPage();
    const person = await screen.findByText('Omar Nasser');
    expect(person.closest('td')).toHaveTextContent('Person');
    expect(screen.getByText('Contoso Tower').closest('td')).toHaveTextContent('Project');
    expect(screen.getByText('Weekly site meeting').closest('td')).toHaveTextContent('Meeting');
    expect(document.body.textContent).not.toMatch(/cmuser|cmproj|cmmeet/);
  });

  it('a task’s entries name the task by its current number (the chip) and title, instead of its raw id (1.22.3)', async () => {
    pages = () => [
      entry({ id: 'a1', action: 'task.approve', module: 'tasks', entityId: 'ckz9taskid', task: { key: 'MICO-142', title: 'Fix the pump' } }),
      entry({ id: 'a2', action: 'USER_CREATED', module: 'users', entityId: 'u9', task: null }),
    ];
    renderPage();
    const chip = await screen.findByText('MICO-142');
    expect(chip).toHaveAttribute('data-task-key', 'MICO-142');
    const cell = chip.closest('td')!;
    expect(cell).toHaveTextContent('MICO-142Fix the pump');
    expect(cell).not.toHaveTextContent('ckz9taskid');
    // Anything else keeps its id.
    expect(screen.getByText('u9')).toBeInTheDocument();
  });

  it('says when, day before month and on the 24-hour clock, in the company zone', async () => {
    renderPage();
    // 12:00 UTC is 16:00 in Muscat.
    expect(await screen.findByText('15 Jun 2026, 16:00')).toBeInTheDocument();
  });

  it('shows who did it, their IP and what changed (WEB-15)', async () => {
    pages = () => [entry({ action: 'USER_UPDATED', oldValue: { status: 'ACTIVE', passwordHash: 'x1' }, newValue: { status: 'SUSPENDED', passwordHash: 'x2' } })];
    renderPage();
    await waitFor(() => expect(screen.getByText('Amal Admin')).toBeInTheDocument());
    expect(screen.getByText('10.0.0.7')).toBeInTheDocument();
    expect(screen.getByText('status: ACTIVE → SUSPENDED')).toBeInTheDocument();
    expect(screen.getByText('passwordHash: •••• → ••••')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/x1|x2/);
  });

  it('names someone no longer in the directory (a deleted account, a client) by the name the server sends — never their raw id', async () => {
    pages = () => [
      entry({ id: 'g1', userId: 'cmgone0000000000000000001', userName: 'Faisal Former', action: 'USER.PASSWORD.FIRST_CHANGE' }),
      entry({ id: 'g2', userId: 'cmgone0000000000000000002', action: 'USER.DELETE' }),
    ];
    renderPage();
    await waitFor(() => expect(screen.getByText('Faisal Former')).toBeInTheDocument());
    // An older server sends no name: say it is someone whose account is gone, not an internal id.
    expect(screen.getByText('Removed account')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/cmgone/);
  });

  it('pages back through older entries with ?before= (WEB-15)', async () => {
    const first = Array.from({ length: AUDIT_PAGE_SIZE }, (_, i) =>
      entry({ id: `n${i}`, action: `NEW_${i}`, createdAt: new Date(Date.parse('2026-06-15T12:00:00Z') - i * 60_000).toISOString() }),
    );
    pages = (u) => (u.includes('before=') ? [entry({ id: 'old', action: 'VERY_OLD', createdAt: '2026-01-01T00:00:00Z' })] : first);
    renderPage();
    await waitFor(() => expect(screen.getByText('New 0')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /load older entries/i }));
    await waitFor(() => expect(screen.getByText('Very old')).toBeInTheDocument());
    const older = urls.find((u) => u.includes('before='))!;
    expect(decodeURIComponent(older)).toContain(`before=${first[AUDIT_PAGE_SIZE - 1]!.createdAt}`);
    await waitFor(() => expect(screen.queryByRole('button', { name: /load older entries/i })).not.toBeInTheDocument());
  });

  it('filters by user and sends the filter to the server (WEB-15)', async () => {
    pages = () => [entry({ id: 'a', userId: 'admin', action: 'BY_ADMIN' }), entry({ id: 'b', userId: 'u2', action: 'BY_OMAR' })];
    renderPage();
    await waitFor(() => expect(screen.getByText('By omar')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /filter by user/i }));
    await userEvent.click(await screen.findByRole('option', { name: /omar a/i }));
    await waitFor(() => expect(screen.queryByText('By admin')).not.toBeInTheDocument());
    expect(screen.getByText('By omar')).toBeInTheDocument();
    expect(urls.some((u) => u.includes('/audit-logs') && u.includes('userId=u2'))).toBe(true);
  });
});

describe('AuditPage filters', () => {
  const auditCalls = () => urls.filter((u) => u.includes('/audit-logs'));

  it('keeps every module on offer after one is chosen', async () => {
    // The server only sends back the chosen module once the filter is on.
    pages = (u) => (u.includes('module=users') ? [entry({ id: 'a' })] : [entry({ id: 'a' }), entry({ id: 'b', module: 'projects' }), entry({ id: 'c', module: 'settings' })]);
    renderPage();
    await screen.findAllByText('users');
    await userEvent.click(screen.getByRole('button', { name: /filter by module/i }));
    await userEvent.click(await screen.findByRole('option', { name: 'users' }));
    await waitFor(() => expect(auditCalls().some((u) => u.includes('module=users'))).toBe(true));

    await userEvent.click(screen.getByRole('button', { name: /filter by module/i }));
    for (const name of ['All modules', 'projects', 'settings', 'users']) expect(await screen.findByRole('option', { name })).toBeInTheDocument();
  });

  it('offers every module the log holds, also those only in entries not loaded yet', async () => {
    // The newest page holds only "users" entries; "projects" and "ai" are further back.
    modules = ['ai', 'projects', 'users'];
    renderPage();
    await screen.findAllByText('users');
    await userEvent.click(screen.getByRole('button', { name: /filter by module/i }));
    for (const name of ['All modules', 'ai', 'projects', 'users']) expect(await screen.findByRole('option', { name })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'projects' }));
    await waitFor(() => expect(auditCalls().some((u) => u.includes('module=projects'))).toBe(true));
  });

  it('without the module list (it failed to load), still offers the modules it has seen', async () => {
    pages = () => [entry({ id: 'a' }), entry({ id: 'b', module: 'settings' })];
    const plain = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).endsWith('/audit-logs/modules') ? new Response('{}', { status: 500 }) : plain(url))));
    renderPage();
    await screen.findAllByText('settings');
    await userEvent.click(screen.getByRole('button', { name: /filter by module/i }));
    for (const name of ['All modules', 'settings', 'users']) expect(await screen.findByRole('option', { name })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains a start date after the end date instead of reporting a failed load', async () => {
    renderPage();
    await screen.findAllByText('users');
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-10-02' } });
    await waitFor(() => expect(auditCalls().some((u) => u.includes('to=2026-10-02'))).toBe(true));
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-10-03' } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/start date.*on or before the end date/i);
    expect(screen.queryByText(/couldn’t load/i)).not.toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 30));
    expect(auditCalls().some((u) => u.includes('from=2026-10-03'))).toBe(false);
  });

  it('waits for a whole date before filtering (a half-typed year is not sent)', async () => {
    renderPage();
    await screen.findAllByText('users');
    const before = auditCalls().length;
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '0002-06-01' } });
    await new Promise((r) => setTimeout(r, 30));
    expect(auditCalls().length).toBe(before);
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-06-01' } });
    await waitFor(() => expect(auditCalls().some((u) => u.includes('from=2026-06-01'))).toBe(true));
  });

  it('a failed load is not blamed on permissions', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('/audit-logs')) return new Response(JSON.stringify({ error: { code: 'INTERNAL', message: 'x' } }), { status: 500, headers: { 'content-type': 'application/json' } });
      return json({ data: [] });
    }));
    renderPage();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/couldn’t load the audit log/i);
    expect(alert).not.toHaveTextContent(/admin only/i);
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });
});

describe('summarizeChange', () => {
  it('describes created, removed and primitive changes', () => {
    expect(summarizeChange(null, { name: 'Rig A' })).toEqual(['name: Rig A']);
    expect(summarizeChange({ name: 'Rig A' }, null)).toEqual(['name was Rig A']);
    expect(summarizeChange('TODO', 'DONE')).toEqual(['TODO → DONE']);
    expect(summarizeChange(null, null)).toEqual([]);
  });

  it('shows times in the company time zone, whole days as dates, and never the raw code', () => {
    const [line] = summarizeChange({ dueAt: '2026-12-26T18:30:00.000Z' }, { dueAt: '2026-12-26T21:30:00.000Z' }, 'Asia/Muscat');
    expect(line).toContain('22:30');
    expect(line).toContain('01:30');
    expect(line).not.toMatch(/T\d\d:|Z/);
    expect(summarizeChange(null, { startDate: '2026-12-26T00:00:00.000Z' })[0]).toMatch(/26 Dec/);
  });

  it('details are named: only what changed, never a secret, never {…}', () => {
    expect(summarizeChange({ plan: { hour: 2, keep: 7, token: 'a' } }, { plan: { hour: 3, keep: 7, token: 'b' } })).toEqual(['plan › hour: 2 → 3', 'plan › token: •••• → ••••']);
    expect(summarizeChange(null, { plan: { hour: 2, apiKey: 'x', keep: 7, more: 1 } })).toEqual(['plan: hour: 2, apiKey: ••••, keep: 7, …']);
    expect(summarizeChange({ password: { a: 1 } }, { password: { a: 2 } })).toEqual(['password: •••• → ••••']);
  });

  it('caps long change lists', () => {
    const before = { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 };
    const after = { a: 2, b: 2, c: 2, d: 2, e: 2, f: 2 };
    const lines = summarizeChange(before, after);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('+3 more');
  });
});

describe('AuditPage layout', () => {
  it('on a phone sets the filters two to a row (module and person, from and to) instead of a ragged wrap', async () => {
    renderPage();
    const bar = (await screen.findByRole('button', { name: /filter by module/i })).closest('.card')!;
    expect(bar.className).toMatch(/(^|\s)grid-cols-2(\s|$)/);
    expect(bar.className).toMatch(/sm:flex/);
  });

  it('fits a 1280px window without sideways scrolling: a small minimum width (only a phone scrolls) and actions that wrap (go-live)', async () => {
    pages = () => [entry({ action: 'INSPECTION-FORM.CREATED' })];
    renderPage();
    const action = await screen.findByText('Created inspection form');
    const table = action.closest('table')!;
    // The old 56rem minimum pushed the table past its card at 1280px; 44rem (704px) fits beside the menu.
    expect(table.className).toMatch(/min-w-\[44rem\]/);
    expect(table.className).not.toMatch(/min-w-\[56rem\]/);
    const badge = action.closest('[data-tone]')!;
    expect(badge.className).not.toMatch(/whitespace-nowrap/);
    expect(badge.className).toMatch(/whitespace-normal/);
  });
});
