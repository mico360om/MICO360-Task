import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { SiteRestoringScreen } from './SiteRestoringScreen';
import { createApiClient } from '../lib/api-client';
import { useSiteRestoringStore } from '../stores/site-restoring-store';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let status: { restoring: boolean; stuck: boolean } | 'down';
let asked: string[];

beforeEach(() => {
  status = { restoring: true, stuck: false };
  asked = [];
  useSiteRestoringStore.getState().clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      asked.push(String(url));
      if (status === 'down') throw new TypeError('Failed to fetch');
      return json({ data: status });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  useSiteRestoringStore.getState().clear();
});

describe('"The site is being restored" screen', () => {
  it('is not there on a normal day, and asks the server nothing', () => {
    render(<SiteRestoringScreen askEveryMs={10} />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(asked).toEqual([]);
  });

  it('covers the page once the server says the site is being restored, and loads the page again when it is over', async () => {
    const reload = vi.fn();
    render(<SiteRestoringScreen askEveryMs={10} reload={reload} />);
    useSiteRestoringStore.getState().show();
    const box = await screen.findByRole('alertdialog', { name: 'The site is being restored' });
    expect(box).toHaveAccessibleDescription('Please wait a few minutes. This page opens again by itself when the site is back. You will need to sign in again.');
    await waitFor(() => expect(asked.length).toBeGreaterThan(1));
    expect(asked[0]).toMatch(/\/api\/v1\/restore-status$/);
    expect(reload).not.toHaveBeenCalled();
    // The server restarting (no answer) is not "over".
    status = 'down';
    await new Promise((r) => setTimeout(r, 40));
    expect(reload).not.toHaveBeenCalled();
    status = { restoring: false, stuck: false };
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('a stuck restore: says the site stays paused, and keeps waiting', async () => {
    status = { restoring: true, stuck: true };
    const reload = vi.fn();
    render(<SiteRestoringScreen askEveryMs={10} reload={reload} />);
    useSiteRestoringStore.getState().show();
    expect(await screen.findByRole('alertdialog', { name: 'The restore needs help' })).toBeInTheDocument();
    expect(screen.getByText(/the site stays paused to keep the data safe/)).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it('the API client reports a 503 SITE_RESTORING answer (and no other error)', async () => {
    const onSiteRestoring = vi.fn();
    const client = createApiClient({ baseUrl: 'http://localhost/api/v1', getToken: () => 'at', onSiteRestoring });
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'NOT_FOUND', message: 'nope' } }, 404)));
    await expect(client.get('/tasks')).rejects.toMatchObject({ status: 404 });
    expect(onSiteRestoring).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'SITE_RESTORING', message: 'The site is being restored. Please wait a few minutes.' } }, 503)));
    await expect(client.get('/tasks')).rejects.toMatchObject({ status: 503, code: 'SITE_RESTORING' });
    expect(onSiteRestoring).toHaveBeenCalledTimes(1);
  });
});
