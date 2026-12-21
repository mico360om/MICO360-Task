import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ReportTemplateBuilderPage } from './ReportTemplateBuilderPage';
import { useAuthStore } from '../stores/auth-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const template = {
  id: 't1',
  name: 'Contoso monthly report',
  lang: 'en',
  version: 2,
  status: 'ACTIVE',
  usedAt: null,
  createdById: 'me',
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-02T08:00:00.000Z',
  assignments: 1,
  sections: [{ id: 's_achievements', title: 'Achievements', fields: [{ id: 'f_achievements', type: 'LONG_TEXT', label: 'What was achieved this month', required: true }] }],
};

let calls: Array<{ url: string; method: string; body?: unknown }>;
function server() {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url: u, method, body });
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
      if (u.endsWith('/monthly-reports/templates/t1') && method === 'GET') return json({ data: template });
      if (u.endsWith('/monthly-reports/templates/t1') && method === 'PUT') return json({ data: { template: { ...template, ...body, version: 3 }, applied: body.applyToOpen ? 2 : 0 } });
      if (u.endsWith('/monthly-reports/templates/t1/versions')) return json({ data: [{ templateId: 't1', version: 2, name: template.name, lang: 'en', sections: template.sections, createdById: 'me', createdAt: template.updatedAt }] });
      if (u.endsWith('/monthly-reports/options')) return json({ data: { projects: [], departments: [], people: [{ id: 'me', name: 'Acme Admin' }], templates: [], companies: [] } });
      return json({ data: [] });
    }),
  );
}

function renderBuilder() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/admin/monthly-reports/templates/t1']}>
        <Routes>
          <Route path="/admin/monthly-reports/templates/:id" element={<ReportTemplateBuilderPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAuthStore.getState().setSession({ user: { id: 'me', email: 'admin@acme.test', username: 'admin', roles: ['ADMIN'] }, accessToken: 'at', refreshToken: 'rt' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.getState().logout();
});

describe('ReportTemplateBuilderPage', () => {
  it('adds a single-choice field and refuses to save it with only one option (no request is sent)', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li')!;
    await userEvent.selectOptions(within(section as HTMLElement).getByLabelText('New field type'), 'CHOICE');
    await userEvent.click(within(section as HTMLElement).getByRole('button', { name: 'Add a field to “Achievements”' }));
    const labels = within(section as HTMLElement).getAllByLabelText(/Field label/);
    await userEvent.type(labels[labels.length - 1]!, 'Overall status');
    await userEvent.type(within(section as HTMLElement).getByLabelText('Option 1'), 'On track');
    await userEvent.click(screen.getByRole('button', { name: /Save template/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('“Overall status” needs at least 2 options.');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);

    // A second option: now it saves, as a new version, with "apply to Draft or Pending" off by default.
    await userEvent.click(within(section as HTMLElement).getByRole('button', { name: 'Add option' }));
    await userEvent.type(within(section as HTMLElement).getByLabelText('Option 2'), 'Behind');
    await userEvent.click(screen.getByRole('button', { name: /Save template/ }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeTruthy());
    const sent = calls.find((c) => c.method === 'PUT')!.body as { applyToOpen: boolean; sections: Array<{ fields: Array<{ type: string; label: string; options?: string[] }> }> };
    expect(sent.applyToOpen).toBe(false);
    expect(sent.sections[0]!.fields[1]).toMatchObject({ type: 'CHOICE', label: 'Overall status', options: ['On track', 'Behind'] });
    expect(await screen.findByText('Saved as version 3.')).toBeInTheDocument();
  });

  it('moves a field with keyboard-reachable up and down buttons, and shows the versions', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li') as HTMLElement;
    await userEvent.click(within(section).getByRole('button', { name: 'Add a field to “Achievements”' }));
    const labels = within(section).getAllByLabelText(/Field label/);
    await userEvent.type(labels[1]!, 'Budget');
    expect(within(section).getByRole('button', { name: 'Move “Budget” down' })).toBeDisabled();
    await userEvent.click(within(section).getByRole('button', { name: 'Move “Budget” up' }));
    const after = within(section).getAllByLabelText(/Field label/) as HTMLInputElement[];
    expect(after.map((i) => i.value)).toEqual(['Budget', 'What was achieved this month']);
    expect(screen.getByRole('checkbox', { name: 'Apply to reports still in Draft or Pending' })).not.toBeChecked();
    expect(await screen.findByText(/by Acme Admin/)).toBeInTheDocument();
  });

  it('after a move, focus stays on the moved item’s button (its other arrow at an end) and the new place is said', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li') as HTMLElement;
    for (const label of ['Budget', 'Risks']) {
      await userEvent.click(within(section).getByRole('button', { name: 'Add a field to “Achievements”' }));
      const labels = within(section).getAllByLabelText(/Field label/);
      await userEvent.type(labels[labels.length - 1]!, label);
    }
    // Into the middle: focus stays on "Move up".
    within(section).getByRole('button', { name: 'Move “Risks” up' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(within(section).getByRole('button', { name: 'Move “Risks” up' }));
    expect(document.querySelector('[data-builder-announce]')).toHaveTextContent('“Risks” moved to position 2 of 3.');
    // To the top: "Move up" turns off, so focus goes to "Move down".
    await userEvent.keyboard('{Enter}');
    expect(within(section).getByRole('button', { name: 'Move “Risks” up' })).toBeDisabled();
    expect(document.activeElement).toBe(within(section).getByRole('button', { name: 'Move “Risks” down' }));
    expect(document.querySelector('[data-builder-announce]')).toHaveTextContent('“Risks” moved to position 1 of 3.');
    const order = (within(section).getAllByLabelText(/Field label/) as HTMLInputElement[]).map((i) => i.value);
    expect(order).toEqual(['Risks', 'What was achieved this month', 'Budget']);
  });

  it('an option moves with its own row (focus and the row follow it)', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li') as HTMLElement;
    await userEvent.selectOptions(within(section).getByLabelText('New field type'), 'CHOICE');
    await userEvent.click(within(section).getByRole('button', { name: 'Add a field to “Achievements”' }));
    await userEvent.type(within(section).getByLabelText('Option 1'), 'On track');
    await userEvent.click(within(section).getByRole('button', { name: 'Add option' }));
    await userEvent.type(within(section).getByLabelText('Option 2'), 'Behind');
    const behindRow = within(section).getByDisplayValue('Behind').closest('[data-option-row]');
    await userEvent.click(within(section).getByRole('button', { name: 'Move “Behind” up' }));
    // The same row (DOM node) is now first, and focus went with it to its other arrow.
    expect(within(section).getAllByLabelText(/^Option \d$/)[0]).toHaveValue('Behind');
    expect(within(section).getByDisplayValue('Behind').closest('[data-option-row]')).toBe(behindRow);
    expect(document.activeElement).toBe(within(section).getByRole('button', { name: 'Move “Behind” down' }));
  });

  it('deleting a section that has fields asks first; Keep it keeps it, Delete section removes it', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li') as HTMLElement;
    await userEvent.click(within(section).getByRole('button', { name: 'Delete “Achievements”' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete “Achievements”?' });
    expect(dialog).toHaveTextContent('Its 1 field goes with it.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(screen.getByDisplayValue('Achievements')).toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: 'Delete “Achievements”' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete section' }));
    expect(screen.queryByDisplayValue('Achievements')).toBeNull();
  });

  it('an empty section is deleted at once, without a confirm', async () => {
    server();
    renderBuilder();
    await screen.findByDisplayValue('Achievements');
    await userEvent.click(screen.getByRole('button', { name: 'Add section' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete section 2' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete section 2' })).toBeNull();
  });

  it('the preview speaks the template’s language: an Arabic template on an English screen says نعم / لا', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li') as HTMLElement;
    await userEvent.selectOptions(screen.getByLabelText('Written in'), 'ar');
    await userEvent.selectOptions(within(section).getByLabelText('New field type'), 'YES_NO');
    await userEvent.click(within(section).getByRole('button', { name: 'Add a field to “Achievements”' }));
    const preview = document.querySelector('[data-template-preview]') as HTMLElement;
    expect(preview).toHaveAttribute('dir', 'rtl');
    expect(within(preview).getByText('نعم')).toBeInTheDocument();
    expect(within(preview).getByText('لا')).toBeInTheDocument();
    expect(within(preview).getByText('حقل بلا عنوان')).toBeInTheDocument();
    expect(within(preview).queryByText('Yes')).toBeNull();
  });
});
