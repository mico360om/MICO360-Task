import { describe, it, expect, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { currentChoice, currentLang, initLanguage, languageAllowed, LANG_STORAGE_KEY, msg, plural, rememberChoice, setLanguage, storedChoice, t, useLanguage } from './index';

afterEach(async () => {
  await setLanguage('en');
  localStorage.clear();
});

function Words() {
  useLanguage();
  return <p>{t('Log out')}</p>;
}

describe('the website’s language', () => {
  it('English by default: the text as written, the page left to right', () => {
    expect(currentLang()).toBe('en');
    expect(t('Log out')).toBe('Log out');
    expect(plural(2, { one: '{count} task', other: '{count} tasks' })).toBe('2 tasks');
  });

  it('Arabic: the catalog arrives, <html lang dir> turn, and the page draws again without a reload', async () => {
    render(<Words />);
    expect(screen.getByText('Log out')).toBeInTheDocument();
    await act(() => setLanguage('ar'));
    expect(screen.getByText('تسجيل الخروج')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    await act(() => setLanguage('en'));
    expect(screen.getByText('Log out')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('the pseudo-locales: accented text; ar-XB also right to left', async () => {
    await setLanguage('en-XA');
    expect(t('Log out')).toMatch(/^\[Ľöĝ öûţ·+\]$/);
    expect(document.documentElement.dir).toBe('ltr');
    await setLanguage('ar-XB');
    expect(document.documentElement.dir).toBe('rtl');
    expect(currentChoice()).toBe('ar-XB');
    expect(currentLang()).toBe('en');
  });

  it('the last choice wins when two are made quickly', async () => {
    const first = setLanguage('ar');
    const second = setLanguage('en');
    await Promise.all([first, second]);
    expect(currentLang()).toBe('en');
  });

  it('the device remembers Arabic (English leaves nothing behind) and the next load starts in it', async () => {
    rememberChoice('ar');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('ar');
    expect(storedChoice()).toBe('ar');
    await initLanguage();
    expect(currentLang()).toBe('ar');
    rememberChoice('en');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBeNull();
    localStorage.setItem(LANG_STORAGE_KEY, 'fr');
    expect(storedChoice()).toBe('en');
  });

  it('msg() marks text for the extract script and returns it unchanged', () => {
    expect(msg('Settings')).toBe('Settings');
  });
});

describe('who may choose Arabic while it is a preview', () => {
  it('off: nobody; admins: administrators only; everyone: everyone', () => {
    expect(languageAllowed('off', true)).toBe(false);
    expect(languageAllowed(undefined, true)).toBe(false);
    expect(languageAllowed('admins', true)).toBe(true);
    expect(languageAllowed('admins', false)).toBe(false);
    expect(languageAllowed('everyone', false)).toBe(true);
  });
});
