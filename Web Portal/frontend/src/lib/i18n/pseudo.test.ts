import { describe, it, expect } from 'vitest';
import { isPseudoLang, pseudoize } from './pseudo';

describe('pseudo-locales', () => {
  it('accents, pads by about a third and brackets the text', () => {
    const s = pseudoize('Save changes');
    expect(s.startsWith('[Šàṽé çĥàñĝéš')).toBe(true);
    expect(s.endsWith('·]')).toBe(true);
    expect(s.length).toBeGreaterThan('Save changes'.length * 1.3);
  });

  it('leaves empty text and digits alone', () => {
    expect(pseudoize('')).toBe('');
    expect(pseudoize('  ')).toBe('  ');
    expect(pseudoize('12')).toBe('[12·]');
  });

  it('knows only en-XA and ar-XB', () => {
    expect(isPseudoLang('en-XA')).toBe(true);
    expect(isPseudoLang('ar-XB')).toBe(true);
    expect(isPseudoLang('ar')).toBe(false);
  });
});
