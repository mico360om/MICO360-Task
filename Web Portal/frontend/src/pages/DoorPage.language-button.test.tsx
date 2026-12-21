import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Owner, 16 Dec 2026 ("give option to change the language directly from the room display screen" — "Stays until
// changed"): the door's language button shows the OTHER language, a tap switches the screen at once and saves the
// room's Screen language; no connection: the screen keeps the language, says so in a small note and sends it again.
const handlers = new Map<string, (...a: unknown[]) => void>();
vi.mock('socket.io-client', () => ({
  io: () => ({
    on: (ev: string, fn: (...a: unknown[]) => void) => void handlers.set(ev, fn),
    close: () => undefined,
  }),
}));
import { DoorPage, DOOR_TOKEN_KEY, DOOR_PENDING_LANG_KEY } from './DoorPage';
import { DoorScreen } from '../components/rooms/DoorScreen';
import { sampleDoorStatus } from '../components/rooms/door/sample-status';
import { currentLang, setLanguage } from '../lib/i18n';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Mode = 'up' | 'langDown' | 'langForbidden';
let mode: Mode = 'up';
let serverLang: 'en' | 'ar' = 'en';
const posts: Array<{ url: string; body: unknown }> = [];

beforeEach(() => {
  handlers.clear();
  posts.length = 0;
  mode = 'up';
  serverLang = 'en';
  localStorage.setItem(DOOR_TOKEN_KEY, 'tok-123');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith('/door/status')) return json({ data: { ...sampleDoorStatus('FREE'), language: serverLang } });
      if (path.endsWith('/door/language')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { language: 'en' | 'ar'; roomId: string };
        posts.push({ url: path, body });
        if (mode === 'langDown') throw new TypeError('Failed to fetch');
        if (mode === 'langForbidden') return json({ error: { code: 'FORBIDDEN', message: 'This screen can only change its own room.' } }, 403);
        serverLang = body.language;
        return json({ data: { language: body.language } });
      }
      return json({ data: {} });
    }),
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  localStorage.clear();
  await setLanguage('en');
});

const languageButton = () => document.querySelector<HTMLButtonElement>('[data-door-language-button]')!;

describe('the door’s language button', () => {
  it('shows the other language with a globe, never over the app’s corner, and works in every template', async () => {
    for (const template of ['classic', 'split', 'fullcolour', 'timeline', 'agenda', 'executive', 'clock', 'cards', 'photo', 'infoboard', 'ribbon', 'splitclock', 'splitlayout']) {
      const { unmount } = render(<DoorScreen status={{ ...sampleDoorStatus('BUSY'), template }} online changeLanguage={async () => 'saved'} />);
      const b = languageButton();
      expect(b, template).not.toBeNull();
      expect(b).toHaveTextContent('العربية');
      expect(b.getAttribute('data-door-language-button')).toBe('ar');
      expect(b.querySelector('svg')).not.toBeNull();
      expect(b).toBeEnabled();
      // Beside Next 7 days, in one group.
      expect(b.closest('[data-door-top-buttons]')?.querySelector('[data-door-week-button]')).not.toBeNull();
      unmount();
    }
  });

  it('in a preview (no way to save) it is shown but does nothing', async () => {
    const changeLanguage = vi.fn(async () => 'saved' as const);
    render(<DoorScreen status={sampleDoorStatus('FREE')} online readOnly changeLanguage={changeLanguage} />);
    expect(languageButton()).toBeDisabled();
  });

  it('a tap switches the screen to Arabic at once, saves the room’s language, and the button then offers English', async () => {
    render(<DoorPage />);
    await waitFor(() => expect(languageButton()).toBeEnabled());
    expect(languageButton()).toHaveTextContent('العربية');
    await userEvent.click(languageButton());
    await waitFor(() => expect(currentLang()).toBe('ar'), { timeout: 5000 });
    expect(document.documentElement.dir).toBe('rtl');
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]!.body).toEqual({ language: 'ar', roomId: sampleDoorStatus('FREE').room.id });
    await waitFor(() => expect(languageButton()).toHaveTextContent('English'));
    expect(localStorage.getItem(DOOR_PENDING_LANG_KEY)).toBeNull();
    // The next reads of the room keep Arabic (the server has it now).
    await act(async () => handlers.get('door:changed')?.());
    await new Promise((r) => setTimeout(r, 30));
    expect(currentLang()).toBe('ar');
    // And back to English.
    await userEvent.click(languageButton());
    await waitFor(() => expect(currentLang()).toBe('en'), { timeout: 5000 });
    await waitFor(() => expect(posts.map((p) => (p.body as { language: string }).language)).toEqual(['ar', 'en']));
    expect(serverLang).toBe('en');
  });

  it('no connection: the screen keeps Arabic, says so in a small note, and sends it again when it can', async () => {
    mode = 'langDown';
    render(<DoorPage />);
    await waitFor(() => expect(languageButton()).toBeEnabled());
    await userEvent.click(languageButton());
    await waitFor(() => expect(currentLang()).toBe('ar'), { timeout: 5000 });
    expect(await screen.findByText('تغيّرت اللغة على هذه الشاشة. ستُحفظ للقاعة عند عودة الاتصال.')).toBeInTheDocument();
    expect(localStorage.getItem(DOOR_PENDING_LANG_KEY)).toBe('ar');
    // The day bar's hour marks follow at once too (the room's status didn't change).
    expect(screen.queryAllByText(/^\d{1,2} [AP]M$/)).toHaveLength(0);
    // The room's status still says English, but the screen stays in Arabic.
    await act(async () => handlers.get('door:changed')?.());
    await new Promise((r) => setTimeout(r, 30));
    expect(currentLang()).toBe('ar');
    // Back online: sent again, and kept.
    mode = 'up';
    await act(async () => {
      handlers.get('connect')?.();
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(serverLang).toBe('ar'));
    await waitFor(() => expect(localStorage.getItem(DOOR_PENDING_LANG_KEY)).toBeNull());
    expect(currentLang()).toBe('ar');
  });

  // Door clarity (owner, 16 Dec 2026): a change the screen keeps for later is labelled pending until the server
  // confirms it, and a refusal afterwards is said plainly.
  it('kept for later: the button says Pending until the room has it, then it is saved and says so', async () => {
    mode = 'langDown';
    render(<DoorPage />);
    await waitFor(() => expect(languageButton()).toBeEnabled());
    await userEvent.click(languageButton());
    await waitFor(() => expect(currentLang()).toBe('ar'));
    await waitFor(() => expect(languageButton().getAttribute('data-door-language-pending')).toBe('yes'));
    mode = 'up';
    await act(async () => {
      handlers.get('connect')?.();
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(serverLang).toBe('ar'));
    await waitFor(() => expect(languageButton().getAttribute('data-door-language-pending')).toBeNull());
    expect(await screen.findByText('حُفظت لغة الشاشة للقاعة.')).toBeInTheDocument();
  });

  it('kept for later, then refused when sent again: the screen goes back and says so plainly', async () => {
    mode = 'langDown';
    render(<DoorPage />);
    await waitFor(() => expect(languageButton()).toBeEnabled());
    await userEvent.click(languageButton());
    await waitFor(() => expect(currentLang()).toBe('ar'));
    mode = 'langForbidden';
    await act(async () => {
      handlers.get('connect')?.();
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(currentLang()).toBe('en'));
    expect(await screen.findByText('The room didn’t accept the language change, so the screen went back to the room’s language.')).toBeInTheDocument();
    expect(languageButton().getAttribute('data-door-language-pending')).toBeNull();
    expect(localStorage.getItem(DOOR_PENDING_LANG_KEY)).toBeNull();
  });

  it('the server says no: the screen goes back to the room’s language and says it couldn’t be changed', async () => {
    mode = 'langForbidden';
    render(<DoorPage />);
    await waitFor(() => expect(languageButton()).toBeEnabled());
    await userEvent.click(languageButton());
    await waitFor(() => expect(posts).toHaveLength(1));
    await waitFor(() => expect(currentLang()).toBe('en'));
    expect(await screen.findByText('The language couldn’t be changed. Please try again.')).toBeInTheDocument();
    expect(localStorage.getItem(DOOR_PENDING_LANG_KEY)).toBeNull();
  });
});
