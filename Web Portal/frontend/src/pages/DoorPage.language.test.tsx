import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useDoorLanguage } from './DoorPage';
import { currentChoice, currentLang, setLanguage } from '../lib/i18n';
import { doorMessage } from '../components/rooms/door/door-messages';

// Arabic stage G (Dec 2026): a door screen has no signed-in person, so the room's "Screen language" (sent with the
// door status) decides the language its screens show — and is remembered for the next start.
describe('useDoorLanguage', () => {
  afterEach(async () => {
    await setLanguage('en');
    localStorage.clear();
  });

  it('switches the screen to the room’s language and remembers it', async () => {
    const { rerender } = renderHook(({ lang }: { lang: string | undefined }) => useDoorLanguage(lang), { initialProps: { lang: undefined as string | undefined } });
    expect(currentLang()).toBe('en');
    rerender({ lang: 'ar' });
    await waitFor(() => expect(currentLang()).toBe('ar'));
    expect(currentChoice()).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    rerender({ lang: 'en' });
    await waitFor(() => expect(currentLang()).toBe('en'));
  });

  it('ignores a language it does not know', async () => {
    renderHook(() => useDoorLanguage('fr'));
    await new Promise((r) => setTimeout(r, 20));
    expect(currentLang()).toBe('en');
  });
});

describe('doorMessage', () => {
  afterEach(async () => {
    await setLanguage('en');
  });

  it('shows the server’s English door answers in Arabic, times included', async () => {
    await setLanguage('ar');
    expect(doorMessage('The room is in use.')).toBe('القاعة مشغولة.');
    expect(doorMessage('Booked until 2:00 PM.')).toBe('تم الحجز حتى 2:00 م.');
    expect(doorMessage('Something new from the server.')).toBe('Something new from the server.');
  });

  it('leaves English exactly as it was', () => {
    expect(doorMessage('Booked until 2:00 PM.')).toBe('Booked until 2:00 PM.');
  });
});
