import { describe, it, expect } from 'vitest';
import {
  SHORTCUTS,
  ariaKeyshortcuts,
  detectPlatform,
  isTypingTarget,
  matchShortcut,
  shortcutLabel,
  withShortcut,
  shortcutKeys,
  matchGoTo,
  isSequence,
  filterShortcuts,
  GO_TO,
  type KeyLike,
} from './shortcuts';

const key = (k: Partial<KeyLike>): KeyLike => ({ key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...k });
const ON = { typing: false, singleKeys: true };
const TYPING = { typing: true, singleKeys: true };

describe('matchShortcut: Ctrl (⌘ on a Mac) shortcuts', () => {
  it('saves, submits, searches and opens the list with Ctrl on Windows and Linux', () => {
    expect(matchShortcut(key({ key: 's', code: 'KeyS', ctrlKey: true }), 'other', ON)).toBe('save');
    expect(matchShortcut(key({ key: 'Enter', code: 'Enter', ctrlKey: true }), 'other', ON)).toBe('submit');
    expect(matchShortcut(key({ key: 'Enter', code: 'NumpadEnter', ctrlKey: true }), 'other', ON)).toBe('submit');
    expect(matchShortcut(key({ key: 'k', code: 'KeyK', ctrlKey: true }), 'other', ON)).toBe('search');
    expect(matchShortcut(key({ key: '/', code: 'Slash', ctrlKey: true }), 'other', ON)).toBe('help');
  });

  it('uses ⌘ on a Mac, where Ctrl does nothing', () => {
    expect(matchShortcut(key({ key: 's', code: 'KeyS', metaKey: true }), 'mac', ON)).toBe('save');
    expect(matchShortcut(key({ key: 's', code: 'KeyS', ctrlKey: true }), 'mac', ON)).toBeNull();
    expect(matchShortcut(key({ key: 's', code: 'KeyS', metaKey: true }), 'other', ON)).toBeNull();
  });

  it('works while typing in a field', () => {
    expect(matchShortcut(key({ key: 's', code: 'KeyS', ctrlKey: true }), 'other', TYPING)).toBe('save');
    expect(matchShortcut(key({ key: 'Enter', code: 'Enter', ctrlKey: true }), 'other', TYPING)).toBe('submit');
  });

  it('leaves other combinations to the browser and the keyboard', () => {
    // Ctrl+Shift+S, and AltGr (Ctrl+Alt) on European and Arabic keyboards, are not ours.
    expect(matchShortcut(key({ key: 'S', code: 'KeyS', ctrlKey: true, shiftKey: true }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 's', code: 'KeyS', ctrlKey: true, altKey: true }), 'other', ON)).toBeNull();
    // Browser shortcuts stay the browser's: new window, reload, find, print.
    for (const code of ['KeyN', 'KeyR', 'KeyF', 'KeyP', 'KeyT', 'KeyW']) {
      expect(matchShortcut(key({ code, key: code.slice(3).toLowerCase(), ctrlKey: true }), 'other', ON)).toBeNull();
    }
  });

  it('follows the key’s place, not its letter, so it works with the Arabic layout', () => {
    expect(matchShortcut(key({ key: 'س', code: 'KeyS', ctrlKey: true }), 'other', ON)).toBe('save');
    expect(matchShortcut(key({ key: 'ى', code: 'KeyN' }), 'other', ON)).toBe('new');
  });
});

describe('matchShortcut: single keys', () => {
  it('adds, edits, deletes, refreshes and searches the page when not typing', () => {
    expect(matchShortcut(key({ key: 'n', code: 'KeyN' }), 'other', ON)).toBe('new');
    expect(matchShortcut(key({ key: 'e', code: 'KeyE' }), 'other', ON)).toBe('edit');
    expect(matchShortcut(key({ key: 'Delete', code: 'Delete' }), 'other', ON)).toBe('delete');
    expect(matchShortcut(key({ key: 'r', code: 'KeyR' }), 'other', ON)).toBe('refresh');
    expect(matchShortcut(key({ key: '/', code: 'Slash' }), 'other', ON)).toBe('find');
    expect(matchShortcut(key({ key: '?', code: 'Slash', shiftKey: true }), 'other', ON)).toBe('help');
    expect(matchShortcut(key({ key: 'N', code: 'KeyN', shiftKey: true }), 'mac', ON)).toBeNull();
  });

  it('does nothing while typing, when switched off, with a modifier, held down or mid-composition', () => {
    expect(matchShortcut(key({ key: 'n', code: 'KeyN' }), 'other', TYPING)).toBeNull();
    expect(matchShortcut(key({ key: 'n', code: 'KeyN' }), 'other', { typing: false, singleKeys: false })).toBeNull();
    expect(matchShortcut(key({ key: 'n', code: 'KeyN', altKey: true }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 'n', code: 'KeyN', repeat: true }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 'n', code: 'KeyN', isComposing: true }), 'other', ON)).toBeNull();
  });

  it('cancels with Escape, typing or not', () => {
    expect(matchShortcut(key({ key: 'Escape', code: 'Escape' }), 'other', TYPING)).toBe('cancel');
    expect(matchShortcut(key({ key: 'Escape', code: 'Escape' }), 'mac', { typing: false, singleKeys: false })).toBe('cancel');
  });
});

describe('matchShortcut: stepping through tasks (1.22)', () => {
  it('J opens the next task and K the previous one, when not typing', () => {
    expect(matchShortcut(key({ key: 'j', code: 'KeyJ' }), 'other', ON)).toBe('next');
    expect(matchShortcut(key({ key: 'k', code: 'KeyK' }), 'other', ON)).toBe('previous');
    expect(matchShortcut(key({ key: 'j', code: 'KeyJ' }), 'mac', ON)).toBe('next');
    // By the key's place: the Arabic layout's J and K keys.
    expect(matchShortcut(key({ key: 'ت', code: 'KeyJ' }), 'other', ON)).toBe('next');
  });

  it('never while typing, when single keys are off, held down or with Shift', () => {
    expect(matchShortcut(key({ key: 'j', code: 'KeyJ' }), 'other', TYPING)).toBeNull();
    expect(matchShortcut(key({ key: 'k', code: 'KeyK' }), 'other', { typing: false, singleKeys: false })).toBeNull();
    expect(matchShortcut(key({ key: 'j', code: 'KeyJ', repeat: true }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 'J', code: 'KeyJ', shiftKey: true }), 'other', ON)).toBeNull();
  });

  it('Ctrl+K is still Search (K alone is Previous)', () => {
    expect(matchShortcut(key({ key: 'k', code: 'KeyK', ctrlKey: true }), 'other', TYPING)).toBe('search');
    expect(matchShortcut(key({ key: 'k', code: 'KeyK', metaKey: true }), 'mac', ON)).toBe('search');
  });

  it('are listed under “?” with their keys', () => {
    expect(SHORTCUTS.find((s) => s.action === 'next')).toMatchObject({ label: 'Next task', single: true, group: 'Task panel' });
    expect(SHORTCUTS.find((s) => s.action === 'previous')).toMatchObject({ label: 'Previous task', single: true, group: 'Task panel' });
    expect(shortcutLabel('next', 'other')).toBe('J');
    expect(shortcutLabel('previous', 'mac')).toBe('K');
    expect(ariaKeyshortcuts('next', 'other')).toBe('J');
  });

  it('no two shortcuts share a key', () => {
    // As shown (Ctrl+K and ⌘K are Search; K alone is Previous): each key on one action only.
    const all = SHORTCUTS.flatMap((s) => [...new Set([shortcutLabel(s.action, 'other'), shortcutLabel(s.action, 'mac')])]);
    expect(new Set(all).size).toBe(all.length);
    // Every single key does one thing (on both keyboards).
    const singles = ['KeyN', 'KeyE', 'KeyR', 'Delete', 'KeyJ', 'KeyK', 'Slash'];
    const done = singles.map((code) => matchShortcut(key({ code, key: code }), 'other', ON));
    expect(new Set(done).size).toBe(singles.length);
  });
});

describe('isTypingTarget', () => {
  const el = (html: string) => {
    const box = document.createElement('div');
    box.innerHTML = html;
    return box.firstElementChild as HTMLElement;
  };

  it('is true in text fields, lists you type into and editable text', () => {
    expect(isTypingTarget(el('<input type="text">'))).toBe(true);
    expect(isTypingTarget(el('<input>'))).toBe(true);
    expect(isTypingTarget(el('<input type="search">'))).toBe(true);
    expect(isTypingTarget(el('<textarea></textarea>'))).toBe(true);
    expect(isTypingTarget(el('<select><option>a</option></select>'))).toBe(true);
    expect(isTypingTarget(el('<div contenteditable="true"></div>'))).toBe(true);
    expect(isTypingTarget(el('<div role="combobox"></div>'))).toBe(true);
  });

  it('is false on buttons, links, checkboxes and nothing', () => {
    expect(isTypingTarget(el('<button>Save</button>'))).toBe(false);
    expect(isTypingTarget(el('<a href="/x">x</a>'))).toBe(false);
    expect(isTypingTarget(el('<input type="checkbox">'))).toBe(false);
    expect(isTypingTarget(el('<input type="radio">'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe('how shortcuts are shown', () => {
  it('names the keys as each keyboard has them', () => {
    expect(shortcutLabel('save', 'other')).toBe('Ctrl+S');
    expect(shortcutLabel('save', 'mac')).toBe('⌘S');
    expect(shortcutLabel('submit', 'other')).toBe('Ctrl+Enter');
    expect(shortcutLabel('submit', 'mac')).toBe('⌘↩');
    expect(shortcutLabel('help', 'other')).toBe('Ctrl+/');
    expect(shortcutLabel('new', 'other')).toBe('N');
    expect(shortcutLabel('delete', 'mac')).toBe('Delete');
    expect(shortcutLabel('cancel', 'other')).toBe('Esc');
  });

  it('adds the shortcut to a button’s tooltip', () => {
    expect(withShortcut('Save task', 'save', 'other')).toBe('Save task (Ctrl+S)');
    expect(withShortcut('New project', 'new', 'mac')).toBe('New project (N)');
  });

  it('tells screen readers the keys (aria-keyshortcuts)', () => {
    expect(ariaKeyshortcuts('save', 'other')).toBe('Control+S');
    expect(ariaKeyshortcuts('save', 'mac')).toBe('Meta+S');
    expect(ariaKeyshortcuts('submit', 'other')).toBe('Control+Enter');
    expect(ariaKeyshortcuts('new', 'other')).toBe('N');
    expect(ariaKeyshortcuts('delete', 'other')).toBe('Delete');
  });

  it('lists every action once, with what it does', () => {
    const actions = SHORTCUTS.map((s) => s.action);
    expect(new Set(actions).size).toBe(actions.length);
    expect(actions).toEqual(expect.arrayContaining(['save', 'submit', 'search', 'find', 'new', 'edit', 'delete', 'cancel', 'refresh', 'help', 'next', 'previous']));
    expect(SHORTCUTS.every((s) => s.label && s.description)).toBe(true);
  });
});

describe('detectPlatform', () => {
  it('knows Apple devices', () => {
    expect(detectPlatform({ platform: 'MacIntel', userAgent: '' })).toBe('mac');
    expect(detectPlatform({ platform: '', userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' })).toBe('mac');
    expect(detectPlatform({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })).toBe('other');
    expect(detectPlatform({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe('other');
  });
});

describe('Dec 2026 update: Go to (G then a letter)', () => {
  it('G starts “Go to” when not typing and single keys are on', () => {
    expect(matchShortcut(key({ key: 'g', code: 'KeyG' }), 'other', ON)).toBe('go');
    expect(matchShortcut(key({ key: 'ل', code: 'KeyG' }), 'other', ON)).toBe('go');
    expect(matchShortcut(key({ key: 'g', code: 'KeyG' }), 'other', TYPING)).toBeNull();
    expect(matchShortcut(key({ key: 'g', code: 'KeyG' }), 'other', { typing: false, singleKeys: false })).toBeNull();
    expect(matchShortcut(key({ key: 'G', code: 'KeyG', shiftKey: true }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 'g', code: 'KeyG', ctrlKey: true }), 'other', ON)).toBeNull();
  });

  it('the second key picks the page, by the key’s place', () => {
    const go = (code: string, extra: Partial<KeyLike> = {}) => matchGoTo(key({ code, key: code.slice(3).toLowerCase(), ...extra }));
    expect(go('KeyD')).toEqual({ action: 'go-dashboard', path: '/dashboard' });
    expect(go('KeyT')?.path).toBe('/my-tasks');
    expect(go('KeyP')?.path).toBe('/projects');
    expect(go('KeyB')?.path).toBe('/board');
    expect(go('KeyC')?.path).toBe('/calendar');
    expect(go('KeyM')?.path).toBe('/meetings');
    expect(go('KeyH')?.path).toBe('/chat');
    expect(go('KeyN')?.path).toBe('/notifications');
    expect(go('KeyS')?.path).toBe('/settings');
    expect(go('KeyX')).toBeNull();
    expect(go('KeyD', { ctrlKey: true })).toBeNull();
    expect(go('KeyD', { altKey: true })).toBeNull();
  });

  it('every page of “Go to” is listed under its own group, shown as “G then D”', () => {
    const goTo = SHORTCUTS.filter((s) => s.group === 'Go to');
    expect(goTo.map((s) => s.action)).toEqual(GO_TO.map((g) => g.action));
    expect(goTo.every((s) => s.single)).toBe(true);
    expect(shortcutKeys('go-dashboard', 'other')).toEqual([['G', 'D']]);
    expect(withShortcut('Dashboard', 'go-dashboard', 'other')).toBe('Dashboard (G then D)');
    // aria-keyshortcuts can't say "one key, then another": a sequence has none.
    expect(ariaKeyshortcuts('go-dashboard', 'other')).toBe('');
    expect(isSequence('go-chat')).toBe(true);
    expect(isSequence('new')).toBe(false);
  });
});

describe('Dec 2026 update: task panel keys', () => {
  it('M marks done, A assigns to me, C goes to the comment box, B bookmarks, Shift+D duplicates', () => {
    expect(matchShortcut(key({ key: 'm', code: 'KeyM' }), 'other', ON)).toBe('done');
    expect(matchShortcut(key({ key: 'a', code: 'KeyA' }), 'other', ON)).toBe('assignMe');
    expect(matchShortcut(key({ key: 'c', code: 'KeyC' }), 'other', ON)).toBe('comment');
    expect(matchShortcut(key({ key: 'b', code: 'KeyB' }), 'other', ON)).toBe('bookmark');
    expect(matchShortcut(key({ key: 'D', code: 'KeyD', shiftKey: true }), 'other', ON)).toBe('duplicate');
    expect(matchShortcut(key({ key: 'd', code: 'KeyD' }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 'M', code: 'KeyM', shiftKey: true }), 'other', ON)).toBeNull();
  });

  it('none of them while typing or switched off; Ctrl+C / Ctrl+A / Ctrl+B / Ctrl+D stay the browser’s', () => {
    for (const code of ['KeyM', 'KeyA', 'KeyC', 'KeyB']) {
      expect(matchShortcut(key({ code, key: code.slice(3).toLowerCase() }), 'other', TYPING)).toBeNull();
      expect(matchShortcut(key({ code, key: code.slice(3).toLowerCase() }), 'other', { typing: false, singleKeys: false })).toBeNull();
    }
    expect(matchShortcut(key({ key: 'D', code: 'KeyD', shiftKey: true }), 'other', TYPING)).toBeNull();
    for (const code of ['KeyC', 'KeyA', 'KeyB', 'KeyD', 'KeyM', 'KeyG', 'KeyL']) {
      expect(matchShortcut(key({ code, key: code.slice(3).toLowerCase(), ctrlKey: true }), 'other', ON)).toBeNull();
      expect(matchShortcut(key({ code, key: code.slice(3).toLowerCase(), metaKey: true }), 'mac', ON)).toBeNull();
    }
  });

  it('are listed in the “Task panel” group, with J and K', () => {
    const panel = SHORTCUTS.filter((s) => s.group === 'Task panel').map((s) => s.action);
    expect(panel).toEqual(['next', 'previous', 'done', 'assignMe', 'comment', 'bookmark', 'duplicate']);
    expect(shortcutLabel('duplicate', 'other')).toBe('Shift+D');
    expect(shortcutLabel('duplicate', 'mac')).toBe('⇧D');
    expect(ariaKeyshortcuts('duplicate', 'other')).toBe('Shift+D');
    expect(ariaKeyshortcuts('done', 'mac')).toBe('M');
  });
});

describe('Dec 2026 update: language, other keyboards, a Mac’s delete key', () => {
  it('Alt+Shift+L switches the language (⌥⇧L on a Mac), not while typing', () => {
    expect(matchShortcut(key({ key: 'L', code: 'KeyL', altKey: true, shiftKey: true }), 'other', ON)).toBe('language');
    expect(matchShortcut(key({ key: 'Ò', code: 'KeyL', altKey: true, shiftKey: true }), 'mac', ON)).toBe('language');
    expect(matchShortcut(key({ key: 'L', code: 'KeyL', altKey: true, shiftKey: true }), 'other', TYPING)).toBeNull();
    // Not a single key: the single-key switch leaves it on.
    expect(matchShortcut(key({ key: 'L', code: 'KeyL', altKey: true, shiftKey: true }), 'other', { typing: false, singleKeys: false })).toBe('language');
    expect(matchShortcut(key({ key: 'l', code: 'KeyL', altKey: true }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 'L', code: 'KeyL', altKey: true, shiftKey: true, ctrlKey: true }), 'other', ON)).toBeNull();
    expect(shortcutLabel('language', 'other')).toBe('Alt+Shift+L');
    expect(shortcutLabel('language', 'mac')).toBe('⌥⇧L');
    expect(ariaKeyshortcuts('language', 'other')).toBe('Alt+Shift+L');
  });

  it('there is no theme key: Alt+Shift+T is Chrome’s “focus the toolbar”', () => {
    expect(matchShortcut(key({ key: 'T', code: 'KeyT', altKey: true, shiftKey: true }), 'other', ON)).toBeNull();
  });

  it('? opens the list on keyboards where ? is elsewhere (French: Shift+comma)', () => {
    expect(matchShortcut(key({ key: '?', code: 'KeyM', shiftKey: true }), 'other', ON)).toBe('help');
    expect(matchShortcut(key({ key: '?', code: 'KeyM', shiftKey: true }), 'other', TYPING)).toBeNull();
    expect(matchShortcut(key({ key: '؟', code: 'Slash', shiftKey: true }), 'other', ON)).toBe('help');
  });

  it('a Mac’s ⌫ (Backspace) deletes too; elsewhere Backspace is left alone', () => {
    expect(matchShortcut(key({ key: 'Backspace', code: 'Backspace' }), 'mac', ON)).toBe('delete');
    expect(matchShortcut(key({ key: 'Backspace', code: 'Backspace' }), 'other', ON)).toBeNull();
    expect(matchShortcut(key({ key: 'Backspace', code: 'Backspace' }), 'mac', TYPING)).toBeNull();
    expect(shortcutKeys('delete', 'mac')).toEqual([['Delete'], ['⌫']]);
    expect(shortcutKeys('delete', 'other')).toEqual([['Delete']]);
    expect(ariaKeyshortcuts('delete', 'mac')).toBe('Delete Backspace');
  });

  it('every single key still does one thing', () => {
    const singles = ['KeyN', 'KeyE', 'KeyR', 'Delete', 'KeyJ', 'KeyK', 'Slash', 'KeyG', 'KeyM', 'KeyA', 'KeyC', 'KeyB'];
    const done = singles.map((code) => matchShortcut(key({ code, key: code }), 'other', ON));
    expect(done.every(Boolean)).toBe(true);
    expect(new Set(done).size).toBe(singles.length);
  });
});

describe('filterShortcuts (the list’s search box)', () => {
  it('finds by name, what it does, group or key; nothing typed shows all', () => {
    expect(filterShortcuts(SHORTCUTS, '', 'other')).toHaveLength(SHORTCUTS.length);
    expect(filterShortcuts(SHORTCUTS, 'bookmark', 'other').map((s) => s.action)).toEqual(['bookmark']);
    expect(filterShortcuts(SHORTCUTS, 'CHAT', 'other').map((s) => s.action)).toContain('go-chat');
    expect(filterShortcuts(SHORTCUTS, 'ctrl+s', 'other').map((s) => s.action)).toEqual(['save']);
    expect(filterShortcuts(SHORTCUTS, 'go to', 'other').length).toBe(GO_TO.length);
  });

  it('matches the words as shown (the translated text)', () => {
    const shown = (s: string) => (s === 'Bookmark' ? 'إشارة مرجعية' : s);
    expect(filterShortcuts(SHORTCUTS, 'إشارة', 'other', shown).map((s) => s.action)).toEqual(['bookmark']);
  });
});
