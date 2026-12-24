import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { EditUserModal } from './EditUserModal';
import { useAuthStore } from '../stores/auth-store';
import { apiCompany, apiUser, companyServer, type ListedUser } from '../test/company-server';
import { windowWidth } from '../test/window-width';
import { MICO, access, apiClientAccount, clientServer } from './clients/test-server';
import { MyProjectsSettings } from './settings/MyProjectsSettings';
import type { ClientPreviewDialogProps } from './portal/ClientPreviewDialog';
import { clientKey } from '../api/clients';

// 1.23.7 The portal lane builds the real preview: here, only what it is asked to show.
const preview = vi.hoisted(() => ({ spec: null as unknown }));
vi.mock('./portal/ClientPreviewDialog', () => ({
  ClientPreviewDialog: ({ spec, onClose: close }: ClientPreviewDialogProps) => {
    preview.spec = spec;
    return (
      <div role="dialog" aria-label="Preview as client">
        <button type="button" onClick={close}>
          Close preview
        </button>
      </div>
    );
  },
}));

const alpha = apiCompany({ id: 'ca', name: 'Alpha Co', code: 'ALPHA' });
const beta = apiCompany({ id: 'cb', name: 'Beta Co', code: 'BETA' });
const gamma = apiCompany({ id: 'cg', name: 'Gamma Co', code: 'GAMMA', status: 'ARCHIVED', archivedAt: '2026-10-30T08:00:00.000Z' });
const ref = (c: { id: string; name: string; code: string }) => ({ id: c.id, name: c.name, code: c.code });
const sam = apiUser({ id: 'u-sam', username: 'sam', firstName: 'Sam', lastName: 'Shared', companies: [ref(alpha), ref(beta)], primaryCompanyId: 'cb' });

const onClose = vi.fn();
function open(user: ListedUser) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <EditUserModal user={user} onClose={onClose} />
    </QueryClientProvider>,
    { wrapper: MemoryRouter },
  );
}
const save = () => userEvent.click(screen.getByRole('button', { name: /save changes/i }));

beforeEach(() => {
  onClose.mockReset();
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'a@b.c', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('EditUserModal: companies', () => {
  it('one company: no company fields, and Save sends none', async () => {
    const one = apiUser({ ...sam, companies: [ref(alpha)], primaryCompanyId: 'ca' });
    const server = companyServer({ companies: [alpha] });
    open(one);
    await waitFor(() => expect(server.gets('/me/companies')).toHaveLength(1));
    expect(screen.queryByText('Companies')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Primary company' })).toBeNull();
    await save();
    await waitFor(() => expect(server.requests('PUT', '/users/u-sam')).toHaveLength(1));
    expect(server.lastBody('PUT', '/users/u-sam')).not.toHaveProperty('companyIds');
  });

  it('two companies: theirs are ticked and their primary chosen; a change is sent', async () => {
    const server = companyServer({ companies: [alpha, beta] });
    open(sam);
    expect(await screen.findByRole('checkbox', { name: 'Alpha Co' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Beta Co' })).toBeChecked();
    expect(screen.getByRole('combobox', { name: 'Primary company' })).toHaveValue('cb');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Beta Co' }));
    expect(screen.getByRole('combobox', { name: 'Primary company' })).toHaveValue('ca');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ firstName: 'Sam', companyIds: ['ca'], primaryCompanyId: 'ca' });
  });

  it('only the primary changed: both are sent', async () => {
    const server = companyServer({ companies: [alpha, beta] });
    open(sam);
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Primary company' }), 'ca');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ companyIds: ['ca', 'cb'], primaryCompanyId: 'ca' });
  });

  it('companies left as they were are not sent (a name change never touches them)', async () => {
    const server = companyServer({ companies: [alpha, beta] });
    open(sam);
    await screen.findByRole('checkbox', { name: 'Alpha Co' });
    await userEvent.type(screen.getByLabelText(/first name/i), 'my');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = server.lastBody('PUT', '/users/u-sam') as Record<string, unknown>;
    expect(body.firstName).toBe('Sammy');
    expect(body).not.toHaveProperty('companyIds');
    expect(body).not.toHaveProperty('primaryCompanyId');
  });

  it('someone with 2+ companies shows them even when only one company is still active', async () => {
    companyServer({ companies: [alpha, apiCompany({ ...beta, status: 'ARCHIVED', archivedAt: '2026-10-30T08:00:00.000Z' })] });
    open(sam);
    expect(await screen.findByRole('checkbox', { name: 'Alpha Co' })).toBeChecked();
    const archived = screen.getByRole('checkbox', { name: 'Beta Co (archived)' });
    expect(archived).toBeChecked();
    // An archived company they still have can be taken away, not given.
    await userEvent.click(archived);
    expect(screen.queryByRole('checkbox', { name: 'Beta Co (archived)' })).toBeNull();
  });

  it('archived companies they don’t have aren’t offered', async () => {
    companyServer({ companies: [alpha, beta, gamma] });
    open(sam);
    await screen.findByRole('checkbox', { name: 'Alpha Co' });
    const group = screen.getByRole('group', { name: 'Companies' });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(2);
  });

  it('the server’s refusal is shown (they must keep a company)', async () => {
    const server = companyServer({ companies: [alpha, beta] });
    server.refuseNext(409, 'LAST_COMPANY', 'Sam Shared must keep at least one company. Add another company first.', { method: 'PUT', path: /^\/users\/u-sam$/ });
    open(sam);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Alpha Co' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Beta Co' }));
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Sam Shared must keep at least one company. Add another company first.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('on your own account the roles are locked, your companies are not', async () => {
    const me = apiUser({ ...sam, id: 'me', username: 'admin', roles: ['ADMIN'] });
    const server = companyServer({ companies: [alpha, beta] });
    open(me);
    expect(screen.getByLabelText('Administrator')).toBeDisabled();
    const beta_ = await screen.findByRole('checkbox', { name: 'Beta Co' });
    expect(beta_).toBeEnabled();
    await userEvent.click(beta_);
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/me')).toMatchObject({ companyIds: ['ca'], primaryCompanyId: 'ca' });
    expect(server.lastBody('PUT', '/users/me')).not.toHaveProperty('roleNames');
  });
});

describe('EditUserModal: a big form (1.22; wider 12 Dec 2026)', () => {
  it('three columns from 1280px (profile and sign-in; access and companies; password); Close and Save stay in view', async () => {
    windowWidth(1280);
    companyServer({ companies: [alpha, beta] });
    open(sam);
    const companies = await screen.findByRole('group', { name: 'Companies' });
    const dialog = screen.getByRole('dialog', { name: 'Edit sam' });
    const profile = dialog.querySelector<HTMLElement>('[data-form-column="profile"]')!;
    const access = dialog.querySelector<HTMLElement>('[data-form-column="access"]')!;
    const more = dialog.querySelector<HTMLElement>('[data-form-column="more"]')!;
    expect(profile.parentElement!.className).toMatch(/grid-cols-/);
    for (const field of [/first name/i, /username/i, /^email/i]) expect(profile).toContainElement(screen.getByLabelText(field));
    expect(more).toContainElement(screen.getByRole('button', { name: 'Make a temporary password' }));
    expect(access).toContainElement(companies);
    expect(access).toContainElement(screen.getByLabelText('Account status'));
    expect(access).toContainElement(screen.getByLabelText('Administrator'));
    const scroller = dialog.querySelector('.overflow-y-auto')!;
    expect(scroller.contains(screen.getByRole('button', { name: /save changes/i }))).toBe(false);
    const close = screen.getAllByRole('button', { name: 'Close' });
    expect(close).toHaveLength(2); // the ✕ in the header and Close beside Save
    expect(scroller.contains(close[1]!)).toBe(false);
  });

  it('a phone: one column — profile, access, companies, then the password', async () => {
    windowWidth(390);
    companyServer({ companies: [alpha, beta] });
    open(sam);
    const companies = await screen.findByRole('group', { name: 'Companies' });
    expect(screen.getByRole('dialog', { name: 'Edit sam' }).querySelector('[data-form-column]')).toBeNull();
    const order = [screen.getByLabelText(/^email/i), screen.getByLabelText('Account status'), companies, screen.getByRole('button', { name: 'Make a temporary password' })];
    for (let i = 1; i < order.length; i++) expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Make a temporary password never saves the profile', async () => {
    const server = companyServer({ companies: [alpha, beta] });
    open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    await userEvent.click(screen.getByRole('button', { name: 'Make a temporary password' }));
    await waitFor(() => expect(server.requests('POST', '/users/u-sam/password')).toHaveLength(1));
    expect(server.requests('PUT', '/users/u-sam')).toHaveLength(0);
  });
});

// 1.23.6: a temporary password is made on the server (never typed here), shown once with Copy and New one.
describe('EditUserModal: Set a temporary password (1.23.6)', () => {
  it('no password box: the kind and lifetime, then the password once — Copy, New one; Save changes is never held back', async () => {
    const server = companyServer({ companies: [alpha, beta] });
    open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.getByLabelText('Unused, it stops working after')).toHaveValue('7');
    await userEvent.click(screen.getByRole('radio', { name: '16 characters' }));
    await userEvent.selectOptions(screen.getByLabelText('Unused, it stops working after'), '3');
    await userEvent.click(screen.getByRole('button', { name: 'Make a temporary password' }));
    expect(await screen.findByLabelText('Temporary password')).toHaveTextContent('Hk7mPq2RtW9xZb4N');
    expect(server.lastBody('POST', '/users/u-sam/password')).toEqual({ generate: 'characters', days: 3 });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New one' }));
    await waitFor(() => expect(server.requests('POST', '/users/u-sam/password')).toHaveLength(2));
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('your own account: change it in Settings instead', async () => {
    useAuthStore.getState().setSession({ user: { id: 'u-sam', email: 'sam@x.test', username: 'sam', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
    companyServer({ companies: [alpha, beta] });
    open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    expect(screen.queryByRole('button', { name: 'Make a temporary password' })).toBeNull();
    expect(screen.getByText('Change your own password in Settings → Security.')).toBeInTheDocument();
  });
});

// 1.23: Manage account on a client edits their details and project access (PUT /clients/:id).
describe('EditUserModal: a client account (1.23)', () => {
  const huda = apiClientAccount({
    id: 'c-huda',
    username: 'huda',
    firstName: 'Huda',
    lastName: 'Saleh',
    organisation: 'Owner Group',
    phone: '+968 9000 0000',
    projects: [
      access(MICO, { modules: { progress: true }, actions: { comment: true } }),
      access({ id: 'p-old', code: 'OLD', name: 'Old Works', company: null }, { modules: { meetings: true }, archived: true }),
    ],
  });
  const listed = apiUser({ id: 'c-huda', username: 'huda', firstName: 'Huda', lastName: 'Saleh', roles: ['CLIENT'], companies: [] });
  const card = (name: string) => screen.getByRole('group', { name });
  /** 1.23.7 A tick in the permission matrix ("Comment — MICO Tower") and a project's Role. */
  const box = (name: string) => screen.getByRole('checkbox', { name });
  const roleOf = (project: string) => screen.getByRole('combobox', { name: `Role — ${project}` });
  const NO_ACTIONS = { comment: false, signOff: false, respond: false, download: false, upload: false, notify: false };

  it('loads the client and shows their details and project access — no companies, no staff roles', async () => {
    const server = clientServer({ clients: [huda] });
    open(listed);
    expect(await screen.findByLabelText(/organisation/i)).toHaveValue('Owner Group');
    expect(server.requests('GET', '/clients/c-huda')).toHaveLength(1);
    expect(screen.getByLabelText(/phone/i)).toHaveValue('+968 9000 0000');
    // A grant from before 1.23.7: Custom, with exactly its ticks.
    expect(roleOf('MICO Tower')).toHaveValue('CUSTOM');
    expect(box('Comment — MICO Tower')).toBeChecked();
    expect(box('Upload documents — MICO Tower')).not.toBeChecked();
    expect(within(card('Old Works')).getByText('Archived')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Companies' })).toBeNull();
    expect(screen.queryByLabelText('Administrator')).toBeNull();
    expect(screen.queryByLabelText('Employee')).toBeNull();
    expect(screen.getByText(/^Client account:/)).toBeInTheDocument();
    // The account actions that work for clients stay: status and Set a temporary password.
    expect(screen.getByLabelText('Account status')).toHaveValue('ACTIVE');
    expect(screen.getByRole('button', { name: 'Make a temporary password' })).toBeInTheDocument();
  });

  it('a tick and the organisation changed: PUT /clients/:id with exactly their projects (the archived one kept), never PUT /users', async () => {
    const server = clientServer({ clients: [huda] });
    open(listed);
    const org = await screen.findByLabelText(/organisation/i);
    await userEvent.clear(org);
    await userEvent.type(org, 'Owner Holdings');
    await userEvent.click(box('Sign off — MICO Tower'));
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.requests('PUT', '/users/c-huda')).toHaveLength(0);
    expect(server.lastBody('PUT', '/clients/c-huda')).toEqual({
      firstName: 'Huda',
      lastName: 'Saleh',
      username: 'huda',
      email: 'huda@client.test',
      organisation: 'Owner Holdings',
      phone: '+968 9000 0000',
      projects: [
        { projectId: 'p-mico', role: 'CUSTOM', modules: { progress: true, meetings: false }, actions: { ...NO_ACTIONS, comment: true, signOff: true } },
        { projectId: 'p-old', role: 'CUSTOM', modules: { progress: false, meetings: true }, actions: NO_ACTIONS },
      ],
    });
  });

  it('1.23.7: a role picked is saved with its ticks (a role change alone counts as a change)', async () => {
    const server = clientServer({ clients: [huda] });
    open(listed);
    await screen.findByLabelText(/organisation/i);
    await userEvent.selectOptions(roleOf('MICO Tower'), 'CONTRIBUTOR');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const sent = (server.lastBody('PUT', '/clients/c-huda') as { projects: unknown[] }).projects;
    expect(sent[0]).toEqual({ projectId: 'p-mico', role: 'CONTRIBUTOR', modules: { progress: true, meetings: true }, actions: { ...NO_ACTIONS, comment: true, upload: true, respond: true, download: true, notify: true } });
    expect(server.clients[0]!.projects[0]).toMatchObject({ role: 'CONTRIBUTOR' });
  });

  it('1.23.7 Preview as client: their saved account, the details as typed and the matrix on screen — nothing saved', async () => {
    const server = clientServer({ clients: [huda] });
    open(listed);
    const org = await screen.findByLabelText(/organisation/i);
    await userEvent.clear(org);
    await userEvent.type(org, 'Owner Holdings');
    await userEvent.selectOptions(roleOf('Old Works'), 'VIEWER');
    await userEvent.click(screen.getByRole('button', { name: 'Preview as client' }));
    expect(screen.getByRole('dialog', { name: 'Preview as client' })).toBeInTheDocument();
    expect(preview.spec).toEqual({
      clientId: 'c-huda',
      firstName: 'Huda',
      lastName: 'Saleh',
      organisation: 'Owner Holdings',
      email: 'huda@client.test',
      projects: [
        { projectId: 'p-mico', role: 'CUSTOM', modules: { progress: true, meetings: false }, actions: { ...NO_ACTIONS, comment: true } },
        { projectId: 'p-old', role: 'VIEWER', modules: { progress: true, meetings: true }, actions: { ...NO_ACTIONS, download: true, notify: true } },
      ],
    });
    await userEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(server.requests('PUT', '/clients/c-huda')).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('access left as it was is not sent (a name change never touches it)', async () => {
    const server = clientServer({ clients: [huda] });
    open(listed);
    await userEvent.type(await screen.findByLabelText(/first name/i), 'a');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = server.lastBody('PUT', '/clients/c-huda') as Record<string, unknown>;
    expect(body.firstName).toBe('Hudaa');
    expect(body).not.toHaveProperty('projects');
  });

  it('a new project is added from the same editor, and a Custom project with neither view stops the save', async () => {
    const server = clientServer({ clients: [huda] });
    open(listed);
    await userEvent.click(await screen.findByRole('button', { name: 'Add a project' }));
    await userEvent.click(await screen.findByRole('option', { name: /Rig Refit/ }));
    await userEvent.click(box('View tasks — Rig Refit'));
    await userEvent.click(box('View meetings & minutes — Rig Refit'));
    await save();
    expect(screen.getByRole('alert')).toHaveTextContent('Tick at least one of View tasks or View meetings & minutes for Rig Refit.');
    expect(server.requests('PUT', '/clients/c-huda')).toHaveLength(0);
    await userEvent.click(box('View meetings & minutes — Rig Refit'));
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect((server.lastBody('PUT', '/clients/c-huda') as { projects: { projectId: string }[] }).projects.map((p) => p.projectId)).toEqual(['p-mico', 'p-old', 'p-rig']);
  });

  it('the status is changed through User Management’s own route, after the details', async () => {
    const server = clientServer({ clients: [huda] });
    open(listed);
    await userEvent.selectOptions(await screen.findByLabelText('Account status'), 'INACTIVE');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const order = server.sent.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`);
    expect(order).toEqual(['PUT /clients/c-huda', 'PATCH /users/c-huda/status']);
    expect(server.lastBody('PATCH', '/users/c-huda/status')).toEqual({ status: 'INACTIVE' });
  });

  it('shows the server’s refusal and stays open', async () => {
    const server = clientServer({ clients: [huda] });
    server.refuseNext(409, 'CONFLICT', 'That username is already taken.', { method: 'PUT', path: /^\/clients\/c-huda$/ });
    open(listed);
    await screen.findByLabelText(/organisation/i);
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('That username is already taken.');
    expect(onClose).not.toHaveBeenCalled();
  });

  // 1.34.1 (review 7 Dec 2026, row 8): a copy kept from an earlier opening (another admin has since switched the
  // client off) must never fill the form — saving it would switch them back on.
  it('1.34.1: reopened with an old copy kept — the form waits for the fresh one (status stays Inactive)', async () => {
    const server = clientServer({ clients: [{ ...huda, status: 'INACTIVE' }] });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } });
    qc.setQueryData(clientKey('c-huda'), { ...huda, status: 'ACTIVE' });
    render(
      <QueryClientProvider client={qc}>
        <EditUserModal user={listed} onClose={onClose} />
      </QueryClientProvider>,
      { wrapper: MemoryRouter },
    );
    await waitFor(() => expect(server.requests('GET', '/clients/c-huda')).toHaveLength(1));
    expect(await screen.findByLabelText('Account status')).toHaveValue('INACTIVE');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.requests('PATCH', '/users/c-huda/status')).toHaveLength(0);
  });

  it('when the client can’t be loaded, says so with Retry', async () => {
    clientServer({ clients: [] });
    open(listed);
    expect(await screen.findByText(/couldn’t load this client/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save changes/i })).toBeDisabled();
  });

  it('from 1024px: details and password on the left, status on the right, and the permission matrix across the whole form below', async () => {
    windowWidth(1280);
    clientServer({ clients: [huda] });
    open(listed);
    await screen.findByLabelText(/organisation/i);
    const dialog = screen.getByRole('dialog', { name: 'Edit huda' });
    const left = dialog.querySelector<HTMLElement>('[data-form-column="profile"]')!;
    const right = dialog.querySelector<HTMLElement>('[data-form-column="access"]')!;
    const below = dialog.querySelector<HTMLElement>('[data-form-row="access"]')!;
    expect(left).toContainElement(screen.getByLabelText(/organisation/i));
    expect(left).toContainElement(screen.getByRole('button', { name: 'Make a temporary password' }));
    expect(right).toContainElement(screen.getByLabelText('Account status'));
    expect(left.parentElement!.contains(below)).toBe(false);
    expect(below).toContainElement(screen.getByRole('group', { name: 'Project access' }));
    expect(below).toContainElement(screen.getByRole('table', { name: 'Permissions for each project' }));
  });
});

describe('EditUserModal: Performance link (12 Dec 2026)', () => {
  it('a staff account’s header links to their performance', async () => {
    companyServer({ companies: [alpha, beta] });
    open(sam);
    const link = await screen.findByRole('link', { name: 'Performance of sam' });
    expect(link).toHaveAttribute('href', '/performance/u-sam');
    expect(link.className).toContain('touch-wide:!min-h-11');
  });

  it('a client account has none', async () => {
    const huda = apiClientAccount({ id: 'c-huda', username: 'huda', firstName: 'Huda', lastName: 'Saleh', organisation: 'Northwind', phone: '', projects: [] });
    clientServer({ clients: [huda] });
    open(apiUser({ id: 'c-huda', username: 'huda', firstName: 'Huda', lastName: 'Saleh', roles: ['CLIENT'], companies: [] }));
    await screen.findByLabelText(/organisation/i);
    expect(screen.queryByRole('link', { name: /Performance of/ })).toBeNull();
  });
});

describe('EditUserModal: the wider design (12 Dec 2026)', () => {
  it('from 1280px: a very wide window, nearly full height, three columns — profile and sign-in; access, companies and projects; password, SMS and training', async () => {
    windowWidth(1440);
    companyServer({ companies: [alpha, beta] });
    open(apiUser({ ...sam, roles: ['ADMIN'] }));
    const companies = await screen.findByRole('group', { name: 'Companies' });
    const dialog = screen.getByRole('dialog', { name: 'Edit sam' });
    expect(dialog.className).toMatch(/max-w-\[min\(80rem,94vw\)\]/);
    expect(dialog.className).toMatch(/h-\[min\(92vh/);
    const col = (n: string) => dialog.querySelector<HTMLElement>(`[data-form-column="${n}"]`)!;
    expect(col('profile')).toContainElement(screen.getByLabelText(/first name/i));
    expect(col('profile')).toContainElement(screen.getByRole('heading', { name: 'Sign-in & email' }));
    expect(col('access')).toContainElement(screen.getByLabelText('Account status'));
    expect(col('access')).toContainElement(companies);
    expect(col('access')).toContainElement(screen.getByRole('region', { name: 'Projects' }));
    expect(col('more')).toContainElement(screen.getByRole('button', { name: 'Make a temporary password' }));
    expect(col('more')).toContainElement(screen.getByRole('heading', { name: 'SMS' }));
    expect(col('profile')).toContainElement(screen.getByLabelText(/^Designation/));
    // Access comes before Companies in its column.
    expect(screen.getByLabelText('Account status').compareDocumentPosition(companies) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Each section has a heading.
    for (const name of ['Profile', 'Sign-in & email', 'Access', 'Companies', 'Projects', 'Set a temporary password', 'SMS', 'Training', 'Devices']) expect(screen.getByRole('heading', { name })).toBeInTheDocument();
  });

  it('a tablet keeps two columns; a phone one', async () => {
    windowWidth(800);
    companyServer({ companies: [alpha, beta] });
    const { unmount } = open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    const dialog = screen.getByRole('dialog', { name: 'Edit sam' });
    expect(dialog.querySelectorAll('[data-form-column]')).toHaveLength(2);
    unmount();
    windowWidth(390);
    open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    expect(screen.getByRole('dialog', { name: 'Edit sam' }).querySelector('[data-form-column]')).toBeNull();
  });

  it('the header shows their picture, name, @username, role and status', async () => {
    companyServer({ companies: [alpha, beta] });
    open(apiUser({ ...sam, roles: ['MANAGER'] }));
    const header = (await screen.findByRole('heading', { name: 'Sam Shared', level: 2 })).closest('header')!;
    expect(header).toHaveTextContent('@sam');
    expect(within(header).getByText('Manager')).toBeInTheDocument();
    expect(within(header).getByText('Active')).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: 'Performance of sam' })).toBeInTheDocument();
  });

  it('the header has Sign in as right beside Performance (1.39.0 merge)', async () => {
    companyServer({ companies: [alpha, beta] });
    open(sam);
    const header = (await screen.findByRole('heading', { name: 'Sam Shared', level: 2 })).closest('header')!;
    const perf = within(header).getByRole('link', { name: 'Performance of sam' });
    const signIn = within(header).getByRole('button', { name: 'Sign in as sam' });
    expect(perf.parentElement).toBe(signIn.parentElement);
    expect(perf.nextElementSibling).toBe(signIn);
  });

  it('roles are cards side by side when there is room', async () => {
    companyServer({ companies: [alpha, beta] });
    open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    const roles = screen.getByRole('group', { name: 'Roles & permissions' });
    expect(roles.querySelector('[data-role-cards]')!.className).toMatch(/grid-cols-\[repeat\(auto-fit/);
  });

  it('companies: a count, Select all and Clear', async () => {
    const server = companyServer({ companies: [alpha, beta] });
    open(apiUser({ ...sam, companies: [ref(alpha)], primaryCompanyId: 'ca' }));
    await screen.findByRole('group', { name: 'Companies' });
    expect(screen.getByText('1 of 2 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Select all companies' }));
    expect(screen.getByRole('checkbox', { name: 'Beta Co' })).toBeChecked();
    expect(screen.getByText('2 of 2 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear companies' }));
    expect(screen.getByRole('checkbox', { name: 'Alpha Co' })).not.toBeChecked();
    expect(screen.getByText('0 of 2 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Select all companies' }));
    expect(screen.getByRole('combobox', { name: 'Primary company' })).toHaveValue('ca');
    await save();
    await waitFor(() => expect(server.requests('PUT', '/users/u-sam')).toHaveLength(1));
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ companyIds: ['ca', 'cb'], primaryCompanyId: 'ca' });
  });

  it('says when there are unsaved changes, and stops saying it when they are undone', async () => {
    companyServer({ companies: [alpha, beta] });
    open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    const first = screen.getByLabelText(/first name/i);
    await userEvent.type(first, 'x');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await userEvent.type(first, '{Backspace}');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    await userEvent.click(screen.getByLabelText('Manager'));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('says what each Save saves: SMS has its own', async () => {
    companyServer({ companies: [alpha, beta] });
    open(sam);
    await screen.findByRole('group', { name: 'Companies' });
    expect(screen.getByRole('region', { name: 'SMS' })).toHaveTextContent('Saved by its own Save button, not by Save changes.');
    expect(screen.getByRole('button', { name: /save changes/i })).toHaveAccessibleDescription(/everything except SMS/i);
  });

  it('the Remove personal data danger zone stays last, set apart', async () => {
    windowWidth(1440);
    companyServer({ companies: [alpha, beta] });
    open(apiUser({ ...sam, status: 'INACTIVE' }));
    await screen.findByRole('group', { name: 'Companies' });
    const dialog = screen.getByRole('dialog', { name: 'Edit sam' });
    const danger = dialog.querySelector<HTMLElement>('[data-form-row="danger"]')!;
    expect(danger).toContainElement(screen.getByText('Danger zone'));
    for (const c of dialog.querySelectorAll('[data-form-column]')) expect(c.compareDocumentPosition(danger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('EditUserModal: staff stay staff (1.23)', () => {
  it('a staff account is never offered the Client role', async () => {
    companyServer({ companies: [alpha] });
    open(apiUser({ ...sam, companies: [ref(alpha)], primaryCompanyId: 'ca' }));
    const group = screen.getByText('Roles & permissions').parentElement!;
    expect(within(group).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Administrator', 'Manager', 'Employee']);
    expect(screen.queryByRole('group', { name: 'Project access' })).toBeNull();
  });
});

// 1.22 review I3: Enter in "Search companies" filters; it never submits the form.
describe('EditUserModal: Search companies (1.22 review)', () => {
  it('Enter in Search companies filters the list and doesn’t save', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => apiCompany({ id: `c${i}`, name: `Company ${'ABCDEFG'[i]}`, code: `C${i}` }));
    const server = companyServer({ companies: seven });
    open(apiUser({ ...sam, companies: [ref(seven[0]!), ref(seven[1]!)], primaryCompanyId: 'c0' }));
    const search = await screen.findByRole('searchbox', { name: /search companies/i });
    await userEvent.type(search, 'Company C{Enter}');
    expect(screen.getByRole('checkbox', { name: 'Company C' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Company D' })).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(server.requests('PUT', '/users/u-sam')).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('EditUserModal: “Show my projects only” (1.22.3)', () => {
  const boss = apiUser({ id: 'u-boss', username: 'boss', firstName: 'Bina', lastName: 'Boss', roles: ['ADMIN'] });
  const mineSwitch = () => within(screen.getByRole('dialog')).getByRole('switch', { name: 'Show my projects only' });

  it('another administrator: the switch shows their saved state, says “they”, and a change is saved', async () => {
    const server = companyServer({ companies: [alpha] });
    open(boss);
    const sw = mineSwitch();
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleDescription('Lists everywhere show only the projects they own, manage or are on the team of. They can still open any project by its link.');
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-boss')).toMatchObject({ firstName: 'Bina', myProjectsOnly: true });
  });

  it('saved on: shown on, and turned off is sent as off', async () => {
    const server = companyServer({ companies: [alpha] });
    open({ ...boss, myProjectsOnly: true });
    expect(mineSwitch()).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(mineSwitch());
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-boss')).toMatchObject({ myProjectsOnly: false });
  });

  it('left as it was, it isn’t sent (a name change never touches it)', async () => {
    const server = companyServer({ companies: [alpha] });
    open({ ...boss, myProjectsOnly: true });
    await userEvent.type(screen.getByLabelText(/first name/i), 'h');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-boss')).not.toHaveProperty('myProjectsOnly');
  });

  it('an employee has no switch; ticking Administrator brings it, and both are saved together', async () => {
    const server = companyServer({ companies: [alpha] });
    open(sam);
    expect(within(screen.getByRole('dialog')).queryByRole('switch', { name: 'Show my projects only' })).toBeNull();
    await userEvent.click(screen.getByLabelText('Administrator'));
    await userEvent.click(mineSwitch());
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ roleNames: expect.arrayContaining(['ADMIN']), myProjectsOnly: true });
  });

  it('a Manager has the switch too, and it is saved (owner, 24 Dec 2026)', async () => {
    const server = companyServer({ companies: [alpha] });
    open({ ...sam, roles: ['MANAGER'] });
    await userEvent.click(mineSwitch());
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ myProjectsOnly: true });
  });

  it('Administrator unticked: the switch goes, and nothing about it is sent', async () => {
    const server = companyServer({ companies: [alpha] });
    open(boss);
    await userEvent.click(mineSwitch());
    await userEvent.click(screen.getByLabelText('Administrator'));
    await userEvent.click(screen.getByLabelText('Employee'));
    expect(within(screen.getByRole('dialog')).queryByRole('switch', { name: 'Show my projects only' })).toBeNull();
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-boss')).not.toHaveProperty('myProjectsOnly');
  });

  it('the server’s refusal is shown in its words', async () => {
    const server = companyServer({ companies: [alpha] });
    server.refuseNext(403, 'FORBIDDEN', 'Only administrators have this setting.', { method: 'PUT', path: /^\/users\/u-boss$/ });
    open(boss);
    await userEvent.click(mineSwitch());
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Only administrators have this setting.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('your own account: the switch works (your roles stay locked), says “you”, and Settings shows the same value after saving', async () => {
    const me = apiUser({ id: 'me', username: 'admin', firstName: 'Ada', lastName: 'Admin', roles: ['ADMIN'], myProjectsOnly: false });
    const server = companyServer({ companies: [alpha] });
    // Settings reads the setting before the save (off) and again after it (on).
    server.answerNext('GET', /^\/users\/me\/preferences$/, { data: { timeZone: null, weekStart: null, myProjectsOnly: false } });
    server.answerNext('GET', /^\/users\/me\/preferences$/, { data: { timeZone: null, weekStart: null, myProjectsOnly: true } });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MyProjectsSettings />
        <EditUserModal user={me} onClose={onClose} />
      </QueryClientProvider>,
      { wrapper: MemoryRouter },
    );
    // Settings' own "Projects" section (the dialog has one too).
    const settings = screen.getAllByRole('region', { name: 'Projects' }).find((r) => !r.closest('[role="dialog"]'))!;
    await waitFor(() => expect(server.gets('/users/me/preferences')).toHaveLength(1));
    expect(within(settings).getByRole('switch', { name: 'Show my projects only' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByLabelText('Administrator')).toBeDisabled();
    const sw = mineSwitch();
    expect(sw).toBeEnabled();
    expect(sw).toHaveAccessibleDescription('Lists everywhere show only the projects you own, manage or are on the team of. You can still open any project by its link.');
    await userEvent.click(sw);
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/me')).toMatchObject({ myProjectsOnly: true });
    expect(server.lastBody('PUT', '/users/me')).not.toHaveProperty('roleNames');
    await waitFor(() => expect(within(settings).getByRole('switch', { name: 'Show my projects only' })).toHaveAttribute('aria-checked', 'true'));
  });
});

// Training Center (R16, owner 4 and 15): Reports to, Department and the Training manager permission on a staff account.
describe('EditUserModal: training (Reports to, Department, Training manager)', () => {
  const directory = {
    data: [
      { id: 'u-sam', username: 'sam', firstName: 'Sam', lastName: 'Shared', avatarUrl: null, active: true, colleague: true },
      { id: 'u-omar', username: 'omar', firstName: 'Omar', lastName: 'Ahmed', avatarUrl: null, active: true, colleague: true },
      { id: 'u-lina', username: 'lina', firstName: 'Lina', lastName: 'Lee', avatarUrl: null, active: true, colleague: true },
      { id: 'u-gone', username: 'gone', firstName: 'Old', lastName: 'Leaver', avatarUrl: null, active: false, colleague: true },
    ],
  };
  const departments = { data: [{ id: 'd-ops', name: 'Operations', code: null, companyId: null, companyName: null }, { id: 'd-fin', name: 'Finance', code: 'FIN', companyId: 'co-a', companyName: 'Alpha' }] };
  const withTraining = (over: Partial<ListedUser> = {}) => apiUser({ ...sam, reportsToId: 'u-omar', departmentId: 'd-ops', departmentName: 'Operations', trainingManager: false, ...over });
  const serve = () => {
    const server = companyServer({ companies: [alpha] });
    server.answerNext('GET', /^\/users\/directory$/, directory);
    server.answerNext('GET', /^\/departments\/options/, departments);
    return server;
  };
  const section = () => within(screen.getByRole('dialog')).getByRole('region', { name: 'Training' });

  it('shows their saved Reports to, Department and Training manager, with what each means', async () => {
    serve();
    open(withTraining());
    const s = section();
    const reportsTo = within(s).getByRole('button', { name: 'Reports to' });
    await waitFor(() => expect(reportsTo).toHaveTextContent('Omar Ahmed'));
    expect(reportsTo).toHaveAccessibleDescription('Overdue mandatory training is escalated to this person; empty: the Training managers.');
    await waitFor(() => expect(within(s).getByRole('button', { name: 'Department' })).toHaveTextContent('Operations'));
    const tm = within(s).getByRole('switch', { name: 'Training manager' });
    expect(tm).toHaveAttribute('aria-checked', 'false');
    expect(tm).toHaveAccessibleDescription('Can create, publish and assign training and see training reports — no other administrator powers.');
    // The picker offers active staff, never the person themselves.
    await userEvent.click(reportsTo);
    const options = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['No one', 'Omar Ahmed@omar', 'Lina Lee@lina']);
    expect(options.join('|')).not.toMatch(/Sam Shared|Old Leaver/);
  });

  it('changes are saved — only the ones made', async () => {
    const server = serve();
    open(withTraining());
    const s = section();
    await waitFor(() => expect(within(s).getByRole('button', { name: 'Reports to' })).toHaveTextContent('Omar Ahmed'));
    await userEvent.click(within(s).getByRole('button', { name: 'Reports to' }));
    await userEvent.click(screen.getByRole('option', { name: /^Lina Lee/ }));
    await userEvent.click(within(s).getByRole('button', { name: 'Department' }));
    await userEvent.click(screen.getByRole('option', { name: /^Finance/ }));
    await userEvent.click(within(s).getByRole('switch', { name: 'Training manager' }));
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ reportsToId: 'u-lina', departmentId: 'd-fin', trainingManager: true });
  });

  // Department Management: a department of a company they are no longer in is kept, and flagged (design: keep it, and flag it).
  it('their department of a company they are no longer in says “Doesn’t fit this company”', async () => {
    serve();
    open(withTraining({ departmentId: 'd-beta', departmentName: 'Beta Works', departmentCompanyId: 'co-b' }));
    const s = section();
    await waitFor(() => expect(within(s).getByRole('button', { name: 'Department' })).toHaveTextContent('Beta Works'));
    expect(within(s).getByText('Doesn’t fit this person’s companies. Choose another department, or keep it.')).toBeInTheDocument();
  });

  it('1.24.0: the Appreciation manager switch is sent when changed', async () => {
    const server = serve();
    open(withTraining());
    const s = section();
    await userEvent.click(within(s).getByRole('switch', { name: 'Appreciation manager' }));
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ appreciationManager: true });
    expect(server.lastBody('PUT', '/users/u-sam')).not.toHaveProperty('trainingManager');
  });

  it('left as they were, none of them is sent (a name change never touches them)', async () => {
    const server = serve();
    open(withTraining({ trainingManager: true }));
    await waitFor(() => expect(within(section()).getByRole('button', { name: 'Reports to' })).toHaveTextContent('Omar Ahmed'));
    await userEvent.type(screen.getByLabelText(/first name/i), 'm');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = server.lastBody('PUT', '/users/u-sam') as Record<string, unknown>;
    expect(body).toMatchObject({ firstName: 'Samm' });
    expect(body).not.toHaveProperty('reportsToId');
    expect(body).not.toHaveProperty('departmentName');
    expect(body).not.toHaveProperty('departmentId');
    expect(body).not.toHaveProperty('trainingManager');
  });

  it('cleared: Reports to “No one” and “No department” are sent as none', async () => {
    const server = serve();
    open(withTraining());
    const s = section();
    await waitFor(() => expect(within(s).getByRole('button', { name: 'Reports to' })).toHaveTextContent('Omar Ahmed'));
    await userEvent.click(within(s).getByRole('button', { name: 'Reports to' }));
    await userEvent.click(screen.getByRole('option', { name: 'No one' }));
    await userEvent.click(within(s).getByRole('button', { name: 'Department' }));
    await userEvent.click(screen.getByRole('option', { name: 'No department' }));
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ reportsToId: null, departmentId: null });
  });

  it('Department Management: shared and their companies’ departments are offered, each saying whose it is', async () => {
    serve();
    open(withTraining({ departmentId: null, departmentName: null }));
    const dept = within(section()).getByRole('button', { name: 'Department' });
    await waitFor(() => expect(dept).toHaveTextContent('No department'));
    await userEvent.click(dept);
    await waitFor(() => expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['No department', 'OperationsShared', 'FinanceAlpha', 'New shared department…']));
  });

  it('final review: an administrator can still type a new department — it is sent by name and made shared on the server', async () => {
    const server = serve();
    open(withTraining());
    const s = section();
    await waitFor(() => expect(within(s).getByRole('button', { name: 'Department' })).toHaveTextContent('Operations'));
    await userEvent.click(within(s).getByRole('button', { name: 'Department' }));
    await userEvent.click(screen.getByRole('option', { name: 'New shared department…' }));
    await userEvent.type(within(s).getByRole('textbox', { name: 'New department’s name' }), ' Northwind Logistics ');
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = server.lastBody('PUT', '/users/u-sam') as Record<string, unknown>;
    expect(body).toMatchObject({ departmentName: 'Northwind Logistics' });
    expect(body).not.toHaveProperty('departmentId');
  });

  it('final review: a new department with no name is not sent', async () => {
    const server = serve();
    open(withTraining());
    const s = section();
    await waitFor(() => expect(within(s).getByRole('button', { name: 'Department' })).toHaveTextContent('Operations'));
    await userEvent.click(within(s).getByRole('button', { name: 'Department' }));
    await userEvent.click(screen.getByRole('option', { name: 'New shared department…' }));
    await userEvent.click(within(s).getByRole('switch', { name: 'Training manager' }));
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const body = server.lastBody('PUT', '/users/u-sam') as Record<string, unknown>;
    expect(body).not.toHaveProperty('departmentName');
    expect(body).not.toHaveProperty('departmentId');
  });

  it('the server’s refusal is shown in its words', async () => {
    const server = serve();
    server.refuseNext(400, 'VALIDATION', 'Reports to must be an active staff account.', { method: 'PUT', path: /^\/users\/u-sam$/ });
    open(withTraining());
    await userEvent.click(within(section()).getByRole('switch', { name: 'Training manager' }));
    await save();
    expect(await screen.findByText('Reports to must be an active staff account.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a client account has none of these', async () => {
    const huda = apiClientAccount({ id: 'c-huda', username: 'huda', firstName: 'Huda', lastName: 'Saleh', projects: [access(MICO, { modules: { progress: true } })] });
    clientServer({ clients: [huda] });
    open(apiUser({ id: 'c-huda', username: 'huda', firstName: 'Huda', lastName: 'Saleh', roles: ['CLIENT'], companies: [] }));
    expect(await screen.findByLabelText(/organisation/i)).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).queryByRole('region', { name: 'Training' })).toBeNull();
    expect(within(screen.getByRole('dialog')).queryByRole('switch', { name: 'Training manager' })).toBeNull();
  });
});

describe('EditUserModal: designation (Excel import, 3 Dec 2026; owner, 21 Dec 2026)', () => {
  it('an empty one is said, and never stops the save', async () => {
    const server = companyServer({ companies: [alpha] });
    open(apiUser({ ...sam, companies: [ref(alpha)], primaryCompanyId: 'ca', jobTitle: null } as ListedUser));
    expect(await screen.findByLabelText(/^Designation/)).toHaveAccessibleDescription('Everyone needs a designation. Add one, or save without it for now.');
    await save();
    await waitFor(() => expect(server.requests('PUT', '/users/u-sam')).toHaveLength(1));
    expect(server.lastBody('PUT', '/users/u-sam')).not.toHaveProperty('jobTitle');
  });

  it('shows the saved job title and sends it only when changed (empty clears it)', async () => {
    const server = companyServer({ companies: [alpha] });
    const one = apiUser({ ...sam, companies: [ref(alpha)], primaryCompanyId: 'ca', jobTitle: 'Site Engineer' } as ListedUser);
    open(one);
    const field = await screen.findByLabelText(/^Designation/);
    expect(field).toHaveValue('Site Engineer');
    await save();
    await waitFor(() => expect(server.requests('PUT', '/users/u-sam')).toHaveLength(1));
    expect(server.lastBody('PUT', '/users/u-sam')).not.toHaveProperty('jobTitle');
  });

  it('a changed job title is sent trimmed; an emptied one as null', async () => {
    const server = companyServer({ companies: [alpha] });
    open(apiUser({ ...sam, companies: [ref(alpha)], primaryCompanyId: 'ca', jobTitle: 'Site Engineer' } as ListedUser));
    const field = await screen.findByLabelText(/^Designation/);
    await userEvent.clear(field);
    await save();
    await waitFor(() => expect(server.requests('PUT', '/users/u-sam')).toHaveLength(1));
    expect(server.lastBody('PUT', '/users/u-sam')).toMatchObject({ jobTitle: null });
  });
});

describe('EditUserModal: the birthday is saved with Save changes (owner, 24 Dec 2026)', () => {
  const PATH = '/users/u-sam/birthday';
  const NONE = { month: null, day: null, year: null, shared: true, today: false, declined: false };
  const has = { ...NONE, month: 3, day: 14, year: 1990 };
  async function openWith(answer: Record<string, unknown>) {
    const server = companyServer({ companies: [alpha] });
    server.answerNext('GET', /\/birthday$/, { data: answer });
    open(sam);
    const box = within((await screen.findByRole('group', { name: 'Birthday' })).closest<HTMLElement>('[data-person-birthday]')!);
    return { server, box };
  }

  it('typed and saved with the rest, in one press; the window closes', async () => {
    const { server, box } = await openWith(NONE);
    expect(box.getByText('No birthday saved for this person yet.')).toBeInTheDocument();
    expect(box.queryByText('Colleagues are told on their birthday')).toBeNull();
    await userEvent.selectOptions(box.getByLabelText('Day'), '5');
    await userEvent.selectOptions(box.getByLabelText('Month'), '7');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    server.answerNext('PUT', /\/birthday$/, { data: { ...NONE, day: 5, month: 7 } });
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', PATH)).toEqual({ day: 5, month: 7, year: null });
    expect(server.requests('PUT', '/users/u-sam')).toHaveLength(1);
  });
  it('left as it was, it is not sent', async () => {
    const { server, box } = await openWith(has);
    expect(box.getByLabelText('Day')).toHaveValue('14');
    expect(box.getByText('Colleagues are told on their birthday')).toBeInTheDocument();
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.requests('PUT', PATH)).toHaveLength(0);
  });
  it.each([['5', '', '', 'Birthday: Choose a month.'], ['5', '7', '99', /Birthday: Enter a year between 1900/], ['29', '2', '1991', 'Birthday: 29 February 1991 isn’t a real date.']])('%s/%s/%s: says why, and nothing is saved or closed', async (day, month, year, words) => {
    const { server, box } = await openWith(NONE);
    await userEvent.selectOptions(box.getByLabelText('Day'), day);
    if (month) await userEvent.selectOptions(box.getByLabelText('Month'), month);
    if (year) await userEvent.type(box.getByLabelText('Year (optional)'), year);
    await save();
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(server.requests('PUT', '/users/u-sam')).toHaveLength(0);
    expect(server.requests('PUT', PATH)).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });
  it('everything emptied: Save changes removes it', async () => {
    const { server, box } = await openWith(has);
    await userEvent.selectOptions(box.getByLabelText('Day'), '');
    await userEvent.selectOptions(box.getByLabelText('Month'), '');
    await userEvent.clear(box.getByLabelText('Year (optional)'));
    server.answerNext('PUT', /\/birthday$/, { data: NONE });
    await save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(server.lastBody('PUT', PATH)).toEqual({ day: null, month: null, year: null });
  });
  it('the person would rather not say: it is said, and one can still be added', async () => {
    const { box } = await openWith({ ...NONE, declined: true });
    expect(box.getByText('No birthday: they chose “I’d rather not say”.')).toBeInTheDocument();
    expect(box.getByLabelText('Day')).toBeEnabled();
  });
  it('a refused birthday says the profile was saved and why, and the window stays open', async () => {
    const { server, box } = await openWith(NONE);
    await userEvent.selectOptions(box.getByLabelText('Day'), '5');
    await userEvent.selectOptions(box.getByLabelText('Month'), '7');
    server.refuseNext(400, 'VALIDATION', 'Not this one.', { method: 'PUT', path: /\/birthday$/ });
    await save();
    expect(await screen.findByText('Profile saved, but the birthday couldn’t be saved. Not this one.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(box.getByLabelText('Day')).toHaveValue('5');
  });
  it.each(['Escape', 'the button'])('closing with one typed (%s) asks first; without, it just closes', async (how) => {
    const { box } = await openWith(NONE);
    const close = async () => (how === 'Escape' ? userEvent.keyboard('{Escape}') : userEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]!));
    await userEvent.selectOptions(box.getByLabelText('Day'), '5');
    await close();
    const ask = await screen.findByRole('alertdialog', { name: 'Discard your changes?' });
    expect(ask).toHaveTextContent('The birthday you entered hasn’t been saved.');
    await userEvent.click(within(ask).getByRole('button', { name: /Keep editing/ }));
    expect(onClose).not.toHaveBeenCalled();
    expect(box.getByLabelText('Day')).toHaveValue('5');
    await userEvent.selectOptions(box.getByLabelText('Day'), '');
    await close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
