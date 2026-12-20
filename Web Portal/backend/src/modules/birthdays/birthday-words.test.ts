import { describe, expect, it } from 'vitest';
import { describeText, translateText } from '../../lib/server-i18n';
import { noticeIn, noticeKeys } from '../notifications/notice-text';
import NOTICES from '../../locales/ar/e-notices.json';
import { GREETINGS, MANY_TITLES, ONE_TITLES, greetingNotice, listNotice, variantOf } from './birthday-words';

const arabic = /[؀-ۿ]/;
const known = (english: string) => {
  const d = describeText(english);
  expect(d, english).not.toBeNull();
  expect(Object.prototype.hasOwnProperty.call(NOTICES, d!.k), d!.k).toBe(true);
  return d!;
};

describe('birthday notices', () => {
  it('every greeting wording is professional, personal and has Arabic (name and company kept)', () => {
    for (let v = 0; v < GREETINGS.length; v++) {
      const n = greetingNotice('Amal', 'Contoso', v);
      expect(n.title).toContain('Amal');
      expect(n.body).toContain('Contoso');
      known(n.title);
      known(n.body);
      const ar = noticeIn({ ...n, textKeys: noticeKeys(n.title, n.body) }, 'ar');
      expect(ar.title).toMatch(arabic);
      expect(ar.title).toContain('Amal');
      expect(ar.body).toContain('Contoso');
    }
    // Four different wordings take turns.
    expect(new Set([0, 1, 2, 3].map((v) => greetingNotice('Amal', 'Contoso', v).title)).size).toBe(4);
  });

  it('the daily list: one person by name, several by count — Arabic keeps names and counts', () => {
    for (let v = 0; v < ONE_TITLES.length; v++) {
      const one = listNotice([{ name: 'Omar Haddad', mark: 'team' }], 'en', v);
      expect(one.title).toContain('Omar Haddad');
      expect(one.body).toBe('Omar Haddad (your team)');
      expect(translateText(one.title, 'ar')).toContain('Omar Haddad');
      expect(translateText(one.title, 'ar')).toMatch(arabic);
    }
    for (let v = 0; v < MANY_TITLES.length; v++) {
      const many = listNotice([{ name: 'Omar Haddad', mark: 'reportsToYou' }, { name: 'Hana Rahman', mark: null }, { name: 'Sami Nasser', mark: 'department' }], 'en', v);
      expect(known(many.title).v).toEqual({ count: '3' });
      expect(many.body).toBe('Omar Haddad (reports to you) · Hana Rahman · Sami Nasser (your department)');
      expect(translateText(many.title, 'ar')).toMatch(/3/);
      expect(translateText(listNotice([{ name: 'A B', mark: null }, { name: 'C D', mark: null }], 'en', v).title, 'ar')).not.toMatch(/2/); // the dual has no number
    }
    expect(listNotice([{ name: 'Omar Haddad', mark: 'team' }, { name: 'Hana Rahman', mark: 'department' }], 'ar', 0).body).toBe('Omar Haddad (فريقك) · Hana Rahman (قسمك)');
  });

  it('a names-only body is never taken for another notice', () => {
    expect(noticeKeys('🎉 It’s Omar Haddad’s birthday today — wish them well!', 'Omar Haddad (your team) · Hana Rahman')?.b).toBeUndefined();
  });

  it('the wording is steady for a person and day', () => {
    expect(variantOf('u1:2026-12-20')).toBe(variantOf('u1:2026-12-20'));
  });
});
