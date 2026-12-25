import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InstallAppMenuItem } from './InstallAppMenuItem';
import { InstallPromptHost, USE_BEFORE_MS } from './InstallPromptHost';
import { DISMISSED_KEY, FIRST_DAY_KEY, INSTALLED_KEY, LATER_KEY, resetInstallAppForTests, startInstallApp, type InstallWorld } from '../../lib/install-app';

// The install prompt and the steps are loaded when needed: ready before the clock is held.
import './InstallPrompt';
import './InstallGuide';

const UA = {
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  firefoxAndroid: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  inApp: 'Mozilla/5.0 (Linux; Android 14; Pixel 6; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0.0.0 Mobile Safari/537.36',
};
const NOW = Date.UTC(2026, 10, 13, 9);

function device(kind: keyof typeof UA, { installed = false, firstDay = '2026-11-12' as string | null } = {}) {
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const store = new Map<string, string>(firstDay ? [[FIRST_DAY_KEY, firstDay]] : []);
  const w: InstallWorld = {
    addEventListener: (type, fn) => void (listeners[type] ??= []).push(fn),
    displayModeStandalone: () => installed,
    onDisplayModeChange: () => {},
    navigator: { userAgent: UA[kind], platform: kind === 'mac' ? 'MacIntel' : '', maxTouchPoints: 0 },
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    now: () => NOW,
  };
  startInstallApp(w);
  const prompt = vi.fn(async () => undefined);
  const offer = (outcome: 'accepted' | 'dismissed' = 'accepted') =>
    act(() => (listeners.beforeinstallprompt ?? []).forEach((fn) => fn({ preventDefault: () => {}, prompt, userChoice: Promise.resolve({ outcome }) })));
  const appInstalled = () => act(() => (listeners.appinstalled ?? []).forEach((fn) => fn({})));
  return { store, prompt, offer, appInstalled };
}

/** Time goes by, a second at a time, with the prompt's own code (loaded when needed) given its turn. */
const pass = async (ms: number) => {
  for (let left = ms; left >= 0; left -= 1000) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(1000, left));
      await vi.dynamicImportSettled();
    });
  }
};
const card = () => screen.queryByRole('region', { name: 'Install MICO360 Tasks' });
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await pass(0);
};
function page(path = '/dashboard', extra: React.ReactNode = null) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <input aria-label="A field" />
      {extra}
      <InstallPromptHost />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  resetInstallAppForTests();
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetInstallAppForTests();
  document.querySelectorAll('[data-test-extra]').forEach((el) => el.remove());
});

describe('the install prompt: when', () => {
  it('after 45 seconds of use on the second day, without taking the keyboard', async () => {
    const d = device('chrome');
    page();
    d.offer();
    await pass(USE_BEFORE_MS - 1000);
    expect(card()).toBeNull();
    await pass(3000);
    expect(card()).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);
    for (const name of ['Install Now', 'Remind Me Later', 'Dismiss']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('not on the first day; the day is kept', async () => {
    const d = device('chrome', { firstDay: null });
    page();
    d.offer();
    await pass(USE_BEFORE_MS * 3);
    expect(card()).toBeNull();
    expect(d.store.get(FIRST_DAY_KEY)).toBe('2026-11-13');
  });

  it('the browser’s offer comes late: then', async () => {
    const d = device('chrome');
    page();
    await pass(USE_BEFORE_MS * 2);
    expect(card()).toBeNull();
    d.offer();
    await pass(2000);
    expect(card()).toBeInTheDocument();
  });

  it('time out of sight doesn’t count', async () => {
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const d = device('chrome');
    page();
    d.offer();
    await pass(USE_BEFORE_MS * 2);
    hidden.mockReturnValue('visible');
    await pass(USE_BEFORE_MS - 2000);
    expect(card()).toBeNull();
    await pass(4000);
    expect(card()).toBeInTheDocument();
  });

  it('waits for a field in use, and steps aside for a notice, a window and offline', async () => {
    const d = device('chrome');
    page();
    d.offer();
    act(() => screen.getByLabelText('A field').focus());
    await pass(USE_BEFORE_MS + 5000);
    expect(card()).toBeNull();
    act(() => screen.getByLabelText('A field').blur());
    await pass(3000);
    expect(card()).toBeInTheDocument();
    for (const html of ['<div class="fixed bottom-6"><p>Archived</p></div>', '<div role="dialog">x</div>']) {
      const el = document.createElement('div');
      el.dataset.testExtra = '';
      el.innerHTML = html;
      document.body.append(el);
      await pass(100);
      expect(card()).toBeNull();
      // Escape belongs to what is open.
      fireEvent.keyDown(document.body, { key: 'Escape' });
      el.remove();
      await pass(3000);
      expect(card()).toBeInTheDocument();
    }
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    fireEvent(window, new Event('offline'));
    await pass(100);
    expect(card()).toBeNull();
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    await pass(3000);
    expect(card()).toBeInTheDocument();
  });

  it('not on a conversation or a door screen’s page, nor when the site runs installed', async () => {
    for (const path of ['/chat', '/mico-ai', '/door/confirm/abc']) {
      const d = device('chrome');
      page(path);
      d.offer();
      await pass(USE_BEFORE_MS + 3000);
      expect(card(), path).toBeNull();
      cleanup();
      resetInstallAppForTests();
    }
    const d = device('chrome', { installed: true });
    page();
    d.offer();
    await pass(USE_BEFORE_MS + 3000);
    expect(card()).toBeNull();
  });
});

describe('the install prompt: the choices', () => {
  async function up(kind: keyof typeof UA = 'chrome', outcome: 'accepted' | 'dismissed' = 'accepted') {
    const d = device(kind);
    page();
    if (kind === 'chrome') d.offer(outcome);
    await pass(USE_BEFORE_MS + 3000);
    expect(card()).toBeInTheDocument();
    return d;
  }

  it('Install Now opens the browser’s own window; installed, it is remembered', async () => {
    const d = await up();
    await press('Install Now');
    expect(d.prompt).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    d.appInstalled();
    expect(d.store.has(INSTALLED_KEY)).toBe(true);
  });

  it('the browser’s window closed counts as Remind Me Later', async () => {
    const d = await up('chrome', 'dismissed');
    await press('Install Now');
    expect(d.store.get(LATER_KEY)).toBe(`${NOW}|1`);
    expect(card()).toBeNull();
  });

  it('Remind Me Later, and Escape for it', async () => {
    const d = await up();
    await press('Remind Me Later');
    expect(card()).toBeNull();
    expect(d.store.get(LATER_KEY)).toBe(`${NOW}|1`);
    cleanup();
    resetInstallAppForTests();
    const e = await up();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(card()).toBeNull();
    expect(e.store.get(LATER_KEY)).toBe(`${NOW}|1`);
    expect(e.store.has(DISMISSED_KEY)).toBe(false);
  });

  it('Dismiss: gone for good', async () => {
    const d = await up();
    await press('Dismiss');
    expect(card()).toBeNull();
    expect(d.store.has(DISMISSED_KEY)).toBe(true);
  });

  it('where the person installs by hand: this browser’s steps; “I’ve added it” ends the asking', async () => {
    const d = await up('iphone');
    expect(card()).toHaveTextContent('Add it to your Home Screen');
    await press('Install Now');
    expect(d.store.get(LATER_KEY)).toBe(`${NOW}|1`);
    const guide = screen.getByRole('dialog', { name: 'Add MICO360 Tasks to your Home Screen' });
    const steps = within(guide).getAllByRole('listitem').map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatch(/Tap Share/);
    expect(steps[1]).toMatch(/Add to Home Screen/);
    expect(steps[2]).toMatch(/Tap Add/);
    expect(guide).toHaveTextContent(/asks you to sign in once/i);
    await press('I’ve added it');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(d.store.has(INSTALLED_KEY)).toBe(true);
  });
});

describe('the account menu’s “Install App”', () => {
  const menu = (onDone = () => {}) => (
    <div role="menu">
      <InstallAppMenuItem className="x" onDone={onDone} />
    </div>
  );
  const item = () => screen.queryByRole('menuitem', { name: 'Install App' });

  it('shown while the site can be installed; it runs the install and closes the menu', async () => {
    const d = device('chrome');
    const close = vi.fn();
    page('/dashboard', menu(close));
    expect(item()).toBeNull();
    d.offer();
    fireEvent.click(item()!);
    expect(close).toHaveBeenCalled();
    expect(d.prompt).toHaveBeenCalledTimes(1);
  });

  it('stays after Dismiss; hidden once running installed', () => {
    const d = device('chrome');
    d.store.set(DISMISSED_KEY, '1');
    page('/dashboard', menu());
    d.offer();
    expect(item()).toBeInTheDocument();
    cleanup();
    resetInstallAppForTests();
    const e = device('chrome', { installed: true });
    page('/dashboard', menu());
    e.offer();
    expect(item()).toBeNull();
  });

  it('opens the steps for each browser, with no answer kept for the prompt', async () => {
    for (const [kind, title, words] of [
      ['iphone', 'Add MICO360 Tasks to your Home Screen', 'Safari’s toolbar'],
      ['iphoneChrome', 'Add MICO360 Tasks to your Home Screen', 'beside the address'],
      ['mac', 'Add MICO360 Tasks to your Dock', 'Add to Dock'],
      ['firefoxAndroid', 'Add MICO360 Tasks to your Home Screen', 'Open your browser’s menu'],
      ['inApp', 'Open this page in your browser first', 'inside another app'],
    ] as const) {
      const d = device(kind);
      page('/dashboard', menu());
      fireEvent.click(item()!);
      await pass(0);
      expect(screen.getByRole('dialog', { name: title }), kind).toHaveTextContent(words);
      expect(screen.queryAllByRole('button', { name: 'I’ve added it' }), kind).toHaveLength(kind === 'inApp' ? 0 : 1);
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect([...d.store.keys()], kind).toEqual([FIRST_DAY_KEY]);
      cleanup();
      resetInstallAppForTests();
    }
  });
});
