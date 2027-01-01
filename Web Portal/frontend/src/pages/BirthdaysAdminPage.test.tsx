import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { BirthdaySettings, BirthdaysPage } from '../api/birthdays';

const api = vi.hoisted(() => ({
  manage: vi.fn(), settings: vi.fn(), setCompany: vi.fn(), setDepartment: vi.fn(), addWording: vi.fn(), editWording: vi.fn(), removeWording: vi.fn(),
  preview: vi.fn(), ask: vi.fn(), setDeclined: vi.fn(), history: vi.fn(), recipients: vi.fn(), activity: vi.fn(), setForUser: vi.fn(), missingFile: vi.fn(),
}));
vi.mock('../api/birthdays', async (orig) => ({ ...(await orig<typeof import('../api/birthdays')>()), birthdaysApi: () => api }));
const { BirthdaysAdminPage } = await import('./BirthdaysAdminPage');

const place = { companyIds: ['c1'], departmentId: 'eng', department: 'Engineering' };
const missing = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, name: `Person ${String(i).padStart(2, '0')}`, firstName: 'Person', lastName: String(i), email: `p${i}@contoso.test`, jobTitle: null, avatarUrl: null, askedAt: i === 0 ? new Date().toISOString() : null, ...place }));
const page = (over: Partial<BirthdaysPage> = {}): BirthdaysPage => ({
  today: '2026-12-21', year: 2026, zone: 'Asia/Muscat', admin: true,
  companies: [{ id: 'c1', name: 'Contoso' }, { id: 'c2', name: 'Fabrikam' }],
  departments: [{ id: 'eng', name: 'Engineering', companyId: null }],
  upcoming: [
    { id: 'a', name: 'Amal Acme', jobTitle: 'Engineer', avatarUrl: null, month: 12, day: 21, on: '2026-12-21', today: true, turns: 30, ...place },
    { id: 'b', name: 'Omar Acme', jobTitle: null, avatarUrl: null, month: 1, day: 3, on: '2027-01-03', today: false, ...place, companyIds: ['c2'] },
  ],
  sent: [], missing, private: [{ id: 'p', name: 'Shy Acme', jobTitle: null, avatarUrl: null, month: 2, day: 1, on: '2027-02-01', ...place }], declined: [],
  counts: { people: 33, withBirthday: 3, missing: 30, private: 1, declined: 0 },
  ...over,
});
const settings: BirthdaySettings = {
  limits: { title: 80, body: 300, perCompany: 20 },
  companies: [{ id: 'c1', name: 'Contoso', circlePush: true, phone: true, email: false, card: false, people: 9, wordings: [], example: { firstName: 'Omar', told: 6, phone: 5, circle: true } }],
  departments: [{ id: 'eng', name: 'Engineering', companyId: null, circle: null, people: 4 }],
  builtIn: [{ titleEn: 'Happy birthday, {name}!', bodyEn: 'B', titleAr: 'عيد', bodyAr: 'ب' }],
};
const g = { title: 'Happy birthday, Sara!', body: 'From Contoso', builtIn: false, email: '<p>mail</p>' };

const show = (at = '/admin/birthdays') => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[at]}>
        <BirthdaysAdminPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
};
beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.manage.mockResolvedValue(page());
  api.settings.mockResolvedValue(settings);
  api.activity.mockResolvedValue({ page: 1, pageSize: 25, total: 0, zone: 'Asia/Muscat', rows: [] });
  api.preview.mockResolvedValue({ phone: true, emailOn: false, card: false, en: g, ar: g });
});

describe('Birthdays (administrators)', () => {
  it('the number cards open their list, and the guide shows how far the birthdays are', async () => {
    const user = show();
    await user.click(await screen.findByRole('button', { name: /^Today\s*1$/ }));
    expect(screen.getByText('Amal Acme')).toBeInTheDocument();
    expect(screen.getByText('Turns 30')).toBeInTheDocument();
    expect(screen.queryByText('Omar Acme')).toBeNull();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '9');
    expect(screen.getByText('3 of 33 birthdays added')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Kept private/ }));
    expect(screen.getByText('Shy Acme')).toBeInTheDocument();
  });

  it('25 names to a page, with search; asking one person asks first and says what happened', async () => {
    api.ask.mockResolvedValue({ asked: 1, skipped: [] });
    const user = show('/admin/birthdays?tab=missing');
    await screen.findByText('Person 00');
    expect(document.querySelectorAll('[data-birthday-missing] > li')).toHaveLength(25);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(document.querySelectorAll('[data-birthday-missing] > li')).toHaveLength(5);
    await user.type(screen.getByRole('searchbox', { name: /Find a person/ }), 'person 0');
    expect(document.querySelectorAll('[data-birthday-missing] > li')).toHaveLength(12); // 00–09 by name, 10 and 20 too (every word anywhere)
    // Asked today: no button, only the day.
    expect(screen.queryByRole('button', { name: 'Ask Person 00 for their birthday' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ask Person 01 for their birthday' }));
    expect(api.ask).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Send the notice' }));
    await waitFor(() => expect(api.ask).toHaveBeenCalledWith(['m1']));
    expect(await screen.findByText('1 person was asked.')).toBeInTheDocument();
  });

  it('a company Manager reads: no Ask, Add, settings or private names', async () => {
    api.manage.mockResolvedValue(page({ admin: false, private: undefined, declined: undefined }));
    show('/admin/birthdays?tab=missing');
    await screen.findByText('Person 00');
    expect(screen.queryByRole('button', { name: /^(Add|Ask)/ })).toBeNull();
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Upcoming', 'No birthday yet30', 'Greeted0']);
    expect(screen.queryByRole('button', { name: /^Kept private/ })).toBeNull();
  });

  it('settings: who is told in one line, the choice saved, and a wording written beside its preview', async () => {
    api.setCompany.mockResolvedValue({});
    api.addWording.mockRejectedValueOnce(new (await import('../lib/api-client')).ApiError(422, 'VALIDATION', '“{foo}” can’t be filled in. Use only {name} and {company}.')).mockResolvedValue({ id: 'w1' });
    const user = show('/admin/birthdays?tab=settings');
    expect(await screen.findByText('Example: Omar’s 6 close colleagues are told, by bell and phone.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /The whole company/ }));
    await waitFor(() => expect(api.setCompany).toHaveBeenCalledWith('c1', { circlePush: false }));
    await user.click(screen.getByRole('button', { name: 'Write your own greeting' }));
    const form = document.querySelector<HTMLElement>('[data-birthday-wording-form]')!;
    const [title] = within(form).getAllByLabelText(/^Title/);
    await user.type(title!, 'Hi ');
    await user.click(within(form).getAllByRole('button', { name: '+ Name' })[0]!);
    expect(title).toHaveValue('Hi {name}');
    await user.type(within(form).getAllByLabelText(/^Message/)[0]!, 'Well done');
    await user.click(screen.getByRole('button', { name: 'Save greeting' }));
    expect(await screen.findByText(/can’t be filled in/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save greeting' }));
    await waitFor(() => expect(api.addWording).toHaveBeenLastCalledWith('c1', { titleEn: 'Hi {name}', bodyEn: 'Well done', titleAr: '', bodyAr: '' }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it('the built-in greetings: each shown whole, any of them previewed, and one used as a start for your own', async () => {
    api.settings.mockResolvedValue({ ...settings, builtIn: [...settings.builtIn, { titleEn: 'Your day, {name}!', bodyEn: 'Enjoy it.', titleAr: 'يومك', bodyAr: 'استمتع' }] });
    api.addWording.mockResolvedValue({ id: 'w1' });
    const user = show('/admin/birthdays?tab=settings');
    expect(await screen.findByText('Enjoy it.')).toBeInTheDocument();
    await waitFor(() => expect(api.preview).toHaveBeenLastCalledWith('c1', { builtIn: 0 }));
    await user.click(screen.getByRole('button', { name: 'Preview “Your day, {name}!”' }));
    await waitFor(() => expect(api.preview).toHaveBeenLastCalledWith('c1', { builtIn: 1 }));
    expect(screen.getByRole('button', { name: 'Preview “Your day, {name}!”' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Use “Your day, {name}!” as a start' }));
    expect(api.addWording).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Save greeting' }));
    await waitFor(() => expect(api.addWording).toHaveBeenCalledWith('c1', { titleEn: 'Your day, {name}!', bodyEn: 'Enjoy it.', titleAr: 'يومك', bodyAr: 'استمتع' }));
  });

  it('the history: each greeting with its channels, and every person told with theirs', async () => {
    const ch = { bell: 'SENT', push: 'FAILED', email: 'OFF' } as const;
    api.history.mockResolvedValue({ year: 2026, years: [2026], zone: 'Asia/Muscat', rows: [{ id: 'a', name: 'Amal Acme', avatarUrl: null, day: '2026-12-20', sentAt: '2026-12-20T04:00:00.000Z', toldCount: 2, recipients: 2, greeting: ch, ...place }] });
    api.recipients.mockResolvedValue({ id: 'a', name: 'Amal Acme', year: 2026, zone: 'Asia/Muscat', others: 1, recipients: [{ id: 'b', name: 'Omar Acme', mark: 'team', sentAt: '2026-12-20T04:00:00.000Z', bell: 'SENT', push: 'NONE', email: null }] });
    const user = show('/admin/birthdays?tab=greeted');
    // 04:00 UTC is 08:00 in the company's zone, wherever the browser is.
    expect(await screen.findByText(/08:00/)).toBeInTheDocument();
    for (const x of ['Bell: Sent', 'Phone: Failed', 'Email: Turned off by the person']) expect(screen.getByText(x)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'See who was told about Amal Acme' }));
    const dialog = await screen.findByRole('dialog', { name: 'Told about Amal Acme' });
    expect(await within(dialog).findByText('Omar Acme')).toBeInTheDocument();
    expect(within(dialog).getByText('Phone: No phone signed up')).toBeInTheDocument();
    expect(within(dialog).getByText('And 1 person in a company you don’t manage.')).toBeInTheDocument();
  });
});
