import { describe, it, expect } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ROOMS_KEY } from '../../../api/rooms';
import { DoorTemplateField } from './DoorTemplateField';
import { DOOR_TEMPLATES, DOOR_TEMPLATE_INFO } from './door-templates';

// 1.34.0 (owner): Edit room → Door screen → Screen template — bigger previews, a Free / In use switch to see both
// states, the chosen template clearly marked, short descriptions; the previews wear the building's company logo.
function Harness({ start = null as string | null, brand = null as { id: string; name: string; logoUrl: string | null } | null }) {
  const [value, setValue] = useState<string | null>(start);
  return <DoorTemplateField value={value} onChange={setValue} brand={brand} />;
}
function renderField(props: Parameters<typeof Harness>[0] = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData([...ROOMS_KEY, 'door-templates'], { default: 'agenda', templates: [], rooms: [] });
  return render(
    <QueryClientProvider client={qc}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
}
const cardOf = (key: string) => document.querySelector(`[data-template-card="${key}"]`) as HTMLElement;

describe('Screen template picker', () => {
  it('Default + the 13 templates, each with its short description', () => {
    renderField();
    const group = screen.getByRole('radiogroup', { name: 'Screen template' });
    expect(within(group).getAllByRole('radio')).toHaveLength(14);
    for (const t of DOOR_TEMPLATES) {
      expect(DOOR_TEMPLATE_INFO[t].short.length, t).toBeLessThanOrEqual(48);
      expect(cardOf(t).textContent).toContain(DOOR_TEMPLATE_INFO[t].short);
    }
  });

  it('the chosen template is clearly marked — in words, not colour alone — and moves with the choice', async () => {
    const user = userEvent.setup();
    renderField({ start: 'ribbon' });
    expect(cardOf('ribbon').dataset.chosen).toBe('yes');
    expect(within(cardOf('ribbon')).getByText('Chosen')).toBeTruthy();
    expect(within(cardOf('clock')).queryByText('Chosen')).toBeNull();
    await user.click(screen.getByRole('radio', { name: /^Clock/ }));
    expect(cardOf('clock').dataset.chosen).toBe('yes');
    expect(within(cardOf('clock')).getByText('Chosen')).toBeTruthy();
    expect(cardOf('ribbon').dataset.chosen).toBeUndefined();
  });

  it('a Free / In use switch shows every preview in that state (In use first)', async () => {
    const user = userEvent.setup();
    renderField();
    const sw = screen.getByRole('group', { name: 'Preview the screen' });
    expect(within(sw).getByRole('button', { name: 'In use' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(document.querySelectorAll('[data-door-state="BUSY"]').length).toBe(14), { timeout: 4000 });
    await user.click(within(sw).getByRole('button', { name: 'Free' }));
    expect(within(sw).getByRole('button', { name: 'Free' }).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(document.querySelectorAll('[data-door-state="FREE"]').length).toBe(14), { timeout: 4000 });
  });

  it('the previews show the building’s company logo', async () => {
    renderField({ brand: { id: 'h1', name: 'Northwind Traders', logoUrl: '/uploads/company-logos/n.png' } });
    await waitFor(() => expect(document.querySelectorAll('[data-door-brand="company"]').length).toBe(14), { timeout: 4000 });
  });
});
