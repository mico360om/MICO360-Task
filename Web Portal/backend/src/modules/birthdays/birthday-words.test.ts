import { WORDING_LIMITS, builtInWordings, checkWording, greetingFor } from './birthday-words';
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
    // Eight different wordings take turns, in both languages.
    expect(GREETINGS).toHaveLength(8);
    for (const key of ['titleEn', 'bodyEn', 'titleAr', 'bodyAr'] as const) expect(new Set(builtInWordings().map((w) => w[key])).size, key).toBe(8);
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

describe('a company’s own wordings', () => {
  const EN = { titleEn: 'Hi {name}', bodyEn: 'From {company}' };
  it('trims to one line and keeps text typed as HTML as text', () => {
    expect(checkWording({ titleEn: '  Hi\n {name} ', bodyEn: '<b>From</b>\t{company}' })).toEqual({ ok: true, value: { titleEn: 'Hi {name}', bodyEn: '<b>From</b> {company}', titleAr: '', bodyAr: '' } });
  });
  it('refuses an unknown placeholder, too much text, half a language and nothing at all — in plain words', () => {
    expect(checkWording({ ...EN, bodyEn: 'You are {age}' })).toEqual({ ok: false, field: 'bodyEn', problem: '“{age}” can’t be filled in. Use only {name} and {company}.' });
    expect(checkWording({ ...EN, titleAr: '{الاسم}', bodyAr: 'x' })).toMatchObject({ ok: false, field: 'titleAr' });
    expect(checkWording({ ...EN, titleEn: 'x'.repeat(WORDING_LIMITS.title + 1) })).toMatchObject({ ok: false, problem: 'The English title can have at most 80 characters.' });
    expect(checkWording({ ...EN, bodyEn: 'x'.repeat(WORDING_LIMITS.body + 1) })).toMatchObject({ ok: false, problem: 'The English message can have at most 300 characters.' });
    expect(checkWording({ ...EN, titleAr: 'مرحبًا' })).toMatchObject({ ok: false, field: 'bodyAr', problem: 'Write both the title and the message in Arabic, or leave both empty.' });
    expect(checkWording({})).toMatchObject({ ok: false });
    expect(checkWording({ titleEn: '🎂'.repeat(80), bodyEn: 'x' })).toMatchObject({ ok: true });
  });
  const w = { titleEn: 'Hi {name}', bodyEn: 'From {company}', titleAr: 'مرحبًا {name}', bodyAr: 'من {company}' };
  it('fills the name and company once: a name that looks like a placeholder stays as typed', () => {
    const g = (firstName: string, lang: 'en' | 'ar' = 'en') => greetingFor({ firstName, company: 'Contoso', wordings: [w], lang, variant: 0 });
    expect(g('{company}')).toEqual({ title: 'Hi {company}', body: 'From Contoso', custom: true });
    expect(g('Amal', 'ar')).toEqual({ title: 'مرحبًا Amal', body: 'من Contoso', custom: true });
    expect(g(' ').title).toBe('Hi there');
    // A very long name is cut to what the bell holds, never refused.
    expect([...g('N'.repeat(400)).title].length).toBeLessThanOrEqual(190);
  });
  it('several take turns; one not written in the reader’s language gives a built-in greeting', () => {
    const two = [w, { titleEn: 'Second {name}', bodyEn: 'B', titleAr: '', bodyAr: '' }];
    const at = (variant: number, lang: 'en' | 'ar') => greetingFor({ firstName: 'Amal', company: 'Contoso', wordings: two, lang, variant });
    expect([at(0, 'en').title, at(1, 'en').title, at(2, 'en').title]).toEqual(['Hi Amal', 'Second Amal', 'Hi Amal']);
    expect(at(1, 'ar').custom).toBe(false);
    expect(greetingFor({ firstName: 'Amal', company: 'Contoso', wordings: [], lang: 'en', variant: 1 }).custom).toBe(false);
  });
  it('the built-in wordings are whole in both languages', () => {
    for (const b of builtInWordings()) {
      expect(b.titleAr).toMatch(/[\u0600-\u06ff]/);
      expect(b.bodyAr).toMatch(/[\u0600-\u06ff]/);
      expect(checkWording(b)).toMatchObject({ ok: true });
    }
  });
});

describe('a refused wording says why in Arabic too', () => {
  it.each([
    [{ titleEn: 'Hi {foo}', bodyEn: 'B' }, '{foo}'],
    [{ titleEn: 'x'.repeat(81), bodyEn: 'B' }, 'الإنجليزية'],
    [{ titleEn: 'A', bodyEn: 'B', bodyAr: 'x'.repeat(301), titleAr: 'x' }, 'العربية'],
    [{ titleAr: 'x' }, 'العربية'],
    [{}, 'بالعربية'],
  ])('%#', (input, has) => {
    const r = checkWording(input);
    expect(r.ok).toBe(false);
    const ar = translateText((r as { problem: string }).problem, 'ar');
    expect(ar).toMatch(arabic);
    expect(ar).toContain(has);
    expect(ar).not.toMatch(/\{(raw|language|most)\}/);
  });
});
