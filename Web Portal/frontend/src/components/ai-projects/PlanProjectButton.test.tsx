import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const planAbilities = vi.fn();
vi.mock('../../api/ai-projects', () => ({ aiProjectsApi: () => ({ planAbilities }) }));
const { default: PlanProjectButton } = await import('./PlanProjectButton');

const show = () => render(<QueryClientProvider client={new QueryClient()}><PlanProjectButton /></QueryClientProvider>);
const place = () => document.querySelector('[data-plan-place]');

describe('“Plan with AI” keeps its place on the Projects page', () => {
  afterEach(() => localStorage.clear());

  it('the first time nothing is kept; after it was shown once, its place is there while the server is asked', async () => {
    planAbilities.mockResolvedValue({ plan: true });
    const first = show();
    expect(place()).toBeNull();
    await screen.findByRole('button', { name: 'Plan with AI' });
    first.unmount();
    show();
    expect(place()).not.toBeNull();
    await screen.findByRole('button', { name: 'Plan with AI' });
    expect(place()).toBeNull();
  });

  it('no longer allowed: the place goes, and is not kept next time', async () => {
    localStorage.setItem('mico360.planWithAi', '1');
    planAbilities.mockResolvedValue({ plan: false });
    const first = show();
    await waitFor(() => expect(place()).toBeNull());
    first.unmount();
    show();
    expect(place()).toBeNull();
  });

  it('the question fails: nothing is shown', async () => {
    localStorage.setItem('mico360.planWithAi', '1');
    planAbilities.mockRejectedValue(new Error('down'));
    show();
    await waitFor(() => expect(place()).toBeNull());
    expect(screen.queryByRole('button')).toBeNull();
  });
});
