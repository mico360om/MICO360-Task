import { msg } from './i18n';

/**
 * Keyboard shortcuts: which key does what, and how each is shown. One set for the whole app.
 *
 * - Ctrl (⌘ on a Mac) shortcuts work anywhere, even while typing: Save, Submit, Search, the list of
 *   shortcuts. None of them takes a shortcut the browser keeps for itself (Ctrl+N, T, W, R, F, P…).
 * - Single keys (N, E, Delete, R, /, ?, J, K, M, A, C, B, Shift+D, and G then a letter) work only when you're not
 *   typing, and can be switched off (a screen reader's own single-key navigation, or simply personal taste).
 * - Alt+Shift+L switches the language (Arabic preview). There is no theme key: Alt+Shift+T is Chrome's own "focus
 *   the toolbar" (Dec 2026 update).
 * - Keys are matched by their place on the keyboard (`code`), so they work with the Arabic layout
 *   too, where the N key types "ى".
 */

export type GoToAction =
  | 'go-dashboard'
  | 'go-tasks'
  | 'go-projects'
  | 'go-board'
  | 'go-calendar'
  | 'go-meetings'
  | 'go-chat'
  | 'go-notifications'
  | 'go-settings';

export type ShortcutAction =
  | 'save'
  | 'submit'
  | 'search'
  | 'find'
  | 'new'
  | 'edit'
  | 'delete'
  | 'cancel'
  | 'refresh'
  | 'help'
  | 'next'
  | 'previous'
  | 'done'
  | 'assignMe'
  | 'comment'
  | 'bookmark'
  | 'duplicate'
  | 'language'
  | GoToAction;
/** What a key press is: a shortcut, or the G that starts "Go to" (the next key picks the page). */
export type KeyMatch = ShortcutAction | 'go';
export type Platform = 'mac' | 'other';
export type ShortcutGroup = 'Anywhere' | 'Go to' | 'Forms and dialogs' | 'On a page' | 'Task panel';

export interface ShortcutDef {
  action: ShortcutAction;
  label: string;
  description: string;
  group: ShortcutGroup;
  /** A single key: only when not typing, and only while single-key shortcuts are on. */
  single?: boolean;
}

/** "Go to": G, then the page's letter (by the key's place, so the Arabic layout works too). */
export const GO_TO: { action: GoToAction; code: string; key: string; path: string; label: string }[] = [
  { action: 'go-dashboard', code: 'KeyD', key: 'D', path: '/dashboard', label: msg('Dashboard') },
  { action: 'go-tasks', code: 'KeyT', key: 'T', path: '/my-tasks', label: msg('My Tasks') },
  { action: 'go-projects', code: 'KeyP', key: 'P', path: '/projects', label: msg('Projects') },
  { action: 'go-board', code: 'KeyB', key: 'B', path: '/board', label: msg('Kanban Board') },
  { action: 'go-calendar', code: 'KeyC', key: 'C', path: '/calendar', label: msg('Calendar') },
  { action: 'go-meetings', code: 'KeyM', key: 'M', path: '/meetings', label: msg('Meetings') },
  { action: 'go-chat', code: 'KeyH', key: 'H', path: '/chat', label: msg('Chat') },
  { action: 'go-notifications', code: 'KeyN', key: 'N', path: '/notifications', label: msg('Notifications') },
  { action: 'go-settings', code: 'KeyS', key: 'S', path: '/settings', label: msg('Settings') },
];

/** Every shortcut, in the order the list of shortcuts shows them. */
export const SHORTCUTS: ShortcutDef[] = [
  { action: 'search', label: msg('Search'), description: msg('Search tasks, projects and people, or jump to a page'), group: 'Anywhere' },
  { action: 'help', label: msg('Keyboard shortcuts'), description: msg('Show this list'), group: 'Anywhere' },
  { action: 'language', label: msg('Switch language'), description: msg('English or Arabic, when you’re not typing'), group: 'Anywhere' },
  ...GO_TO.map((g) => ({ action: g.action, label: g.label, description: msg('Go to the page'), group: 'Go to' as const, single: true })),
  { action: 'save', label: msg('Save'), description: msg('Save the form or dialog you’re in'), group: 'Forms and dialogs' },
  { action: 'submit', label: msg('Submit'), description: msg('Create, send or save the form you’re in'), group: 'Forms and dialogs' },
  { action: 'cancel', label: msg('Cancel'), description: msg('Close the dialog or panel, or drop an edit'), group: 'Forms and dialogs' },
  { action: 'new', label: msg('Add new'), description: msg('Add a task — or a project, meeting or user on those pages'), group: 'On a page', single: true },
  { action: 'edit', label: msg('Edit'), description: msg('Edit the open task, meeting or project'), group: 'On a page', single: true },
  { action: 'delete', label: msg('Delete'), description: msg('Delete the open task or meeting (you’re asked first)'), group: 'On a page', single: true },
  { action: 'refresh', label: msg('Refresh'), description: msg('Load the latest data on this page'), group: 'On a page', single: true },
  { action: 'find', label: msg('Search this page'), description: msg('Jump to the page’s search box (or the main search)'), group: 'On a page', single: true },
  // 1.22: the task panel steps through the list the task was opened from.
  { action: 'next', label: msg('Next task'), description: msg('Open the next task of the list it came from'), group: 'Task panel', single: true },
  { action: 'previous', label: msg('Previous task'), description: msg('Open the previous task of that list'), group: 'Task panel', single: true },
  { action: 'done', label: msg('Mark done'), description: msg('Mark the task done, or not done again'), group: 'Task panel', single: true },
  { action: 'assignMe', label: msg('Assign to me'), description: msg('Add yourself to the task’s assignees'), group: 'Task panel', single: true },
  { action: 'comment', label: msg('Comment'), description: msg('Jump to the comment box'), group: 'Task panel', single: true },
  { action: 'bookmark', label: msg('Bookmark'), description: msg('Bookmark the task, or remove its bookmark'), group: 'Task panel', single: true },
  { action: 'duplicate', label: msg('Duplicate'), description: msg('Make a copy of the task'), group: 'Task panel', single: true },
];

interface Keys {
  mod?: true;
  shift?: true;
  alt?: true;
  /** A key pressed before this one ("G then D"). */
  then?: string;
  key: string;
  macKey?: string;
  /** Another key that does the same ("?" for Ctrl+/). */
  or?: string;
  /** On a Mac only, another key that does the same (⌫ for Delete). */
  macOr?: { key: string; aria: string };
}

/** The keys of each shortcut, as shown. `mod` is Ctrl, or ⌘ on a Mac. */
const KEYS: Record<ShortcutAction, Keys> = {
  save: { mod: true, key: 'S' },
  submit: { mod: true, key: 'Enter', macKey: '↩' },
  search: { mod: true, key: 'K' },
  help: { mod: true, key: '/', or: '?' },
  cancel: { key: 'Esc' },
  new: { key: 'N' },
  edit: { key: 'E' },
  delete: { key: 'Delete', macOr: { key: '⌫', aria: 'Backspace' } },
  refresh: { key: 'R' },
  find: { key: '/' },
  next: { key: 'J' },
  previous: { key: 'K' },
  done: { key: 'M' },
  assignMe: { key: 'A' },
  comment: { key: 'C' },
  bookmark: { key: 'B' },
  duplicate: { shift: true, key: 'D' },
  language: { alt: true, shift: true, key: 'L' },
  ...(Object.fromEntries(GO_TO.map((g) => [g.action, { then: 'G', key: g.key }])) as Record<GoToAction, Keys>),
};

export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
}

/** What a key press does, or null. `typing`: focus is in a field; `singleKeys`: single keys are on. */
export function matchShortcut(e: KeyLike, platform: Platform, opts: { typing: boolean; singleKeys: boolean }): KeyMatch | null {
  if (e.isComposing) return null;
  if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) return 'cancel';
  const mod = platform === 'mac' ? e.metaKey : e.ctrlKey;
  const otherMod = platform === 'mac' ? e.ctrlKey : e.metaKey;
  if (mod) {
    // Ctrl+Alt is AltGr on many keyboards (it types characters); Shift and the other modifier are
    // left to the browser and the system.
    if (otherMod || e.altKey || e.shiftKey) return null;
    switch (e.code) {
      case 'KeyS':
        return 'save';
      case 'Enter':
      case 'NumpadEnter':
        return 'submit';
      case 'KeyK':
        return 'search';
      case 'Slash':
        return 'help';
      default:
        return null;
    }
  }
  // Alt+Shift+L (⌥⇧L): the language. Not while typing — on a Mac it types a letter (Ò).
  if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey) return e.code === 'KeyL' && !opts.typing && !e.repeat ? 'language' : null;
  if (e.ctrlKey || e.metaKey || e.altKey || opts.typing || !opts.singleKeys || e.repeat) return null;
  if (e.code === 'Slash') return e.shiftKey ? 'help' : 'find';
  // A keyboard with "?" somewhere else (French: Shift+comma).
  if (e.key === '?') return 'help';
  if (e.shiftKey) return e.code === 'KeyD' ? 'duplicate' : null;
  switch (e.code) {
    case 'KeyN':
      return 'new';
    case 'KeyE':
      return 'edit';
    case 'KeyR':
      return 'refresh';
    case 'Delete':
      return 'delete';
    case 'Backspace':
      // A Mac's "delete" key is Backspace (most have no forward Delete).
      return platform === 'mac' ? 'delete' : null;
    case 'KeyJ':
      return 'next';
    case 'KeyK':
      return 'previous';
    case 'KeyM':
      return 'done';
    case 'KeyA':
      return 'assignMe';
    case 'KeyC':
      return 'comment';
    case 'KeyB':
      return 'bookmark';
    case 'KeyG':
      return 'go';
    default:
      return null;
  }
}

/** After G: the page the next key goes to (no modifier but Shift), or null. */
export function matchGoTo(e: KeyLike): { action: GoToAction; path: string } | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  const g = GO_TO.find((x) => x.code === e.code);
  return g ? { action: g.action, path: g.path } : null;
}

const NOT_TYPED = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden']);

/** Is focus somewhere that takes typed letters (a field, a list you type into, editable text)? */
export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return !NOT_TYPED.has(((el as HTMLInputElement).type || 'text').toLowerCase());
  if ((el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
  const role = el.getAttribute('role');
  return role === 'textbox' || role === 'combobox' || role === 'searchbox';
}

/** Is it one key after another ("G then D")? */
export function isSequence(action: ShortcutAction): boolean {
  return !!KEYS[action].then;
}

function mainKeys(k: Keys, platform: Platform): string[] {
  const mac = platform === 'mac';
  const parts = [k.mod ? (mac ? '⌘' : 'Ctrl') : null, k.alt ? (mac ? '⌥' : 'Alt') : null, k.shift ? (mac ? '⇧' : 'Shift') : null, mac ? (k.macKey ?? k.key) : k.key];
  return parts.filter((x): x is string => !!x);
}

/** The keys as this keyboard has them: "Ctrl+S" or "⌘S"; "N"; "Esc"; "Shift+D" or "⇧D"; "G then D". */
export function shortcutLabel(action: ShortcutAction, platform: Platform, then = 'then'): string {
  const k = KEYS[action];
  if (k.then) return `${k.then} ${then} ${k.key}`;
  return mainKeys(k, platform).join(platform === 'mac' ? '' : '+');
}

/** The keys, one entry per key, for drawing them as key caps. */
export function shortcutKeys(action: ShortcutAction, platform: Platform): string[][] {
  const k = KEYS[action];
  if (k.then) return [[k.then, k.key]];
  const out = [mainKeys(k, platform)];
  if (k.or) out.push([k.or]);
  if (platform === 'mac' && k.macOr) out.push([k.macOr.key]);
  return out;
}

/** A button's tooltip with its shortcut: "Save task (Ctrl+S)". */
export function withShortcut(text: string, action: ShortcutAction, platform: Platform, then = 'then'): string {
  return `${text} (${shortcutLabel(action, platform, then)})`;
}

/**
 * The `aria-keyshortcuts` value: "Control+S" / "Meta+S", "N", "Delete", "Alt+Shift+L". None for "G then D": the
 * attribute can't say "one key, then another" (a space means "or").
 */
export function ariaKeyshortcuts(action: ShortcutAction, platform: Platform): string {
  const k = KEYS[action];
  if (k.then) return '';
  const name = (key: string) => (key === 'Esc' ? 'Escape' : key);
  const main = [k.mod ? (platform === 'mac' ? 'Meta' : 'Control') : null, k.alt ? 'Alt' : null, k.shift ? 'Shift' : null, name(k.key)].filter(Boolean).join('+');
  if (k.or) return `${main} Shift+${k.or}`;
  if (platform === 'mac' && k.macOr) return `${main} ${k.macOr.aria}`;
  return main;
}

/**
 * The list's search box: the shortcuts whose name, description, group or keys hold the words typed. `shown` gives
 * the words as the person reads them (the translated text), so searching in Arabic works too.
 */
export function filterShortcuts(list: ShortcutDef[], query: string, platform: Platform, shown: (text: string) => string = (s) => s): ShortcutDef[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((s) => {
    const words = [s.label, s.description, s.group].flatMap((w) => [w, shown(w)]);
    const keys = [shortcutLabel(s.action, platform), ...shortcutKeys(s.action, platform).map((c) => c.join(' '))];
    return [...words, ...keys].some((w) => w.toLowerCase().includes(q));
  });
}

/** Apple devices use ⌘; everyone else uses Ctrl. */
export function detectPlatform(nav: { platform?: string; userAgent?: string } | undefined = typeof navigator === 'undefined' ? undefined : navigator): Platform {
  const text = `${nav?.platform ?? ''} ${nav?.userAgent ?? ''}`;
  return /mac|iphone|ipad|ipod/i.test(text) ? 'mac' : 'other';
}
