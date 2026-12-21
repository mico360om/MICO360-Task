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
  draft: null as null | Record<string, unknown>,
  draftBy: null as string | null,
  draftRev: 4,
  sections: [{ id: 's_achievements', title: 'Achievements', fields: [{ id: 'f_achievements', type: 'LONG_TEXT', label: 'What was achieved this month', required: true }] }],
};

let calls: Array<{ url: string; method: string; body?: unknown }>;
const OLD = [{ id: 's_old', title: 'Old section', fields: [] }];
function server(over: Partial<typeof template> = {}, clash = false) {
  calls = [];
  const tpl = { ...template, ...over };
  const drafted = (body: Record<string, unknown>) => ({ ...tpl, draft: { name: body.name, lang: body.lang, sections: body.sections, byId: 'me', at: template.updatedAt }, draftBy: 'Acme Admin', draftRev: 5 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url: u, method, body });
      if (u.endsWith('/config')) return json({ data: { timeZone: 'Asia/Muscat', productName: '', companyName: '', serverTime: new Date().toISOString() } });
      if (u.endsWith('/monthly-reports/templates/t1') && method === 'GET') return json({ data: tpl });
      if (clash && method !== 'GET') return json({ error: { code: 'CONFLICT', message: 'Omar Said changed this template after you opened it. Your changes were not saved. Reload to see the newest copy.' } }, 409);
      if (u.endsWith('/templates/t1/draft')) return json({ data: drafted(body) });
      if (u.endsWith('/templates/t1/draft/discard')) return json({ data: { ...template, draftRev: 5 } });
      if (u.endsWith('/templates/t1/publish')) return json({ data: { template: { ...template, name: body.name, sections: body.sections, version: 3, draftRev: 5 }, applied: body.applyToOpen ? 2 : 0 } });
      if (u.endsWith('/templates/t1/versions/1/restore')) return json({ data: drafted({ name: 'First name', lang: 'en', sections: OLD }) });
      if (u.endsWith('/monthly-reports/templates/t1/versions')) return json({ data: [{ templateId: 't1', version: 2, name: template.name, lang: 'en', sections: template.sections, createdById: 'me', createdBy: 'Acme Admin', createdAt: template.updatedAt }, { templateId: 't1', version: 1, name: 'First name', lang: 'en', sections: OLD, createdById: 'me', createdBy: 'Acme Admin', createdAt: template.createdAt }] });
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
  it('adds a single-choice field and refuses to publish it with only one option (no request is sent)', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li')!;
    await userEvent.selectOptions(within(section as HTMLElement).getByLabelText('New field type'), 'CHOICE');
    await userEvent.click(within(section as HTMLElement).getByRole('button', { name: 'Add a field to “Achievements”' }));
    const labels = within(section as HTMLElement).getAllByLabelText(/Field label/);
    await userEvent.type(labels[labels.length - 1]!, 'Overall status');
    await userEvent.type(within(section as HTMLElement).getByLabelText('Option 1'), 'On track');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('“Overall status” needs at least 2 options.');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(calls.some((c) => c.method !== 'GET')).toBe(false);

    // A second option: now it can be published, as a new version, with "apply to Draft or Pending" off by default.
    await userEvent.click(within(section as HTMLElement).getByRole('button', { name: 'Add option' }));
    await userEvent.type(within(section as HTMLElement).getByLabelText('Option 2'), 'Behind');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const ask = await screen.findByRole('alertdialog', { name: 'Publish this template?' });
    expect(ask).toHaveTextContent('It becomes version 3.');
    expect(within(ask).getByRole('checkbox', { name: 'Apply to reports still in Draft or Pending' })).not.toBeChecked();
    await userEvent.click(within(ask).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy());
    const sent = calls.find((c) => c.method === 'POST')!.body as { rev: number; applyToOpen: boolean; sections: Array<{ fields: Array<{ type: string; label: string; options?: string[] }> }> };
    expect(sent).toMatchObject({ rev: 4, applyToOpen: false });
    expect(sent.sections[0]!.fields[1]).toMatchObject({ type: 'CHOICE', label: 'Overall status', options: ['On track', 'Behind'] });
    expect(await screen.findByText('Published as version 3.')).toBeInTheDocument();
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
    expect((await screen.findAllByText(/by Acme Admin/)).length).toBe(2);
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

  it('Save draft keeps the changes for administrators only, and says which version reports use', async () => {
    server();
    renderBuilder();
    expect(await screen.findByRole('button', { name: /Save draft/ })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/Template name/), ' 2');
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    expect(await screen.findByText('Draft saved. Reports use version 2 until you publish.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ url: expect.stringContaining('/draft'), body: { rev: 4, name: 'Contoso monthly report 2' } });
    expect(document.querySelector('[data-draft-banner]')).toHaveTextContent('last saved by Acme Admin');
    expect(screen.getByRole('button', { name: /Save draft/ })).toBeDisabled();
  });

  it('opens on the saved draft; Discard asks first and goes back to the published version', async () => {
    server({ draft: { name: 'Half done', lang: 'en', sections: OLD, byId: 'me', at: template.updatedAt }, draftBy: 'Omar Said' });
    renderBuilder();
    expect(await screen.findByDisplayValue('Old section')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Half done')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Discard the draft?' })).getByRole('button', { name: 'Discard draft' }));
    expect(await screen.findByDisplayValue('Achievements')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: expect.stringContaining('/draft/discard'), body: { rev: 4 } });
  });

  it('someone else changed it first: says who, keeps what is on the screen, and offers the newest copy', async () => {
    server({}, true);
    renderBuilder();
    await userEvent.type(await screen.findByLabelText(/Template name/), ' mine');
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Omar Said changed this template after you opened it.');
    expect(screen.getByDisplayValue('Contoso monthly report mine')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reload the newest copy' }));
    expect(await screen.findByDisplayValue('Contoso monthly report')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('an old version opens read only; Restore puts it in the draft', async () => {
    server();
    renderBuilder();
    await userEvent.click(await screen.findByRole('button', { name: 'Open version 1' }));
    const dialog = await screen.findByRole('dialog', { name: 'Version 1' });
    expect(within(dialog).getByText('Old section', { selector: 'h3 bdi' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox', { name: /Section title/ })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Restore this version' }));
    expect(await screen.findByText('Version 1 is now in the draft. Publish it to use it for new reports.')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Old section')).toBeInTheDocument();
    // The version in use has nothing to restore.
    await userEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Discard draft' }));
    await screen.findByDisplayValue('Achievements');
    await userEvent.click(screen.getByRole('button', { name: 'Open version 2' }));
    expect(within(await screen.findByRole('dialog', { name: 'Version 2' })).queryByRole('button', { name: 'Restore this version' })).toBeNull();
  });

  it('every section has a drag handle, the arrow buttons and “Goes to”; the standard ones are matched by their id', async () => {
    server();
    renderBuilder();
    const section = (await screen.findByDisplayValue('Achievements')).closest('li') as HTMLElement;
    expect(within(section).getByRole('button', { name: 'Drag “Achievements”' })).toBeInTheDocument();
    const goes = within(section).getByLabelText('Goes to (in the management report)');
    expect(goes).toHaveValue('achievements');
    await userEvent.selectOptions(goes, 'hr');
    await userEvent.click(within(section).getByRole('button', { name: 'Duplicate “Achievements”' }));
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')).toBeTruthy());
    expect((calls.find((c) => c.method === 'PUT')!.body as { sections: Array<{ goesTo?: string }> }).sections.map((s) => s.goesTo)).toEqual(['hr', 'hr']);
    // Titles only: easier to drag; the fields come back.
    await userEvent.click(screen.getByRole('button', { name: 'Show titles only' }));
    expect(within(section).queryByLabelText('New field type')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show the fields' }));
    expect(within(section).getByLabelText('New field type')).toBeInTheDocument();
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
