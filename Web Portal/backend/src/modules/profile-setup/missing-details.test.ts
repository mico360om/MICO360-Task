import { describe, expect, it } from 'vitest';
import { DETAILS, missingDetails, reminderText, type DetailFacts } from './missing-details';
import { translateText } from '../../lib/server-i18n';

const full: DetailFacts = { firstName: 'Sara', lastName: 'Contoso', jobTitle: 'Site Engineer', smsPhone: '+96891234567', avatarUrl: '/uploads/a.png', birthMonth: 3, birthDay: 15, birthdayDeclined: false };
const M = (o: Partial<DetailFacts>) => missingDetails({ ...full, ...o });

describe('missingDetails (the one place that decides)', () => {
  it('nothing is missing with a name, a designation, a mobile number, a photo and a birthday', () => {
    expect(M({})).toEqual([]);
  });
  it('names each missing detail, always in the same order', () => {
    expect(M({ firstName: ' ', lastName: '', jobTitle: ' ', smsPhone: null, avatarUrl: '', birthMonth: null, birthDay: null })).toEqual(['name', 'designation', 'phone', 'photo', 'birthday']);
    expect(M({ lastName: '' })).toEqual(['name']);
    expect(M({ firstName: '' })).toEqual(['name']);
    expect(M({ jobTitle: null })).toEqual(['designation']);
    expect(M({ smsPhone: '  ' })).toEqual(['phone']);
    expect(M({ avatarUrl: null })).toEqual(['photo']);
    expect(M({ birthDay: null })).toEqual(['birthday']);
  });
  it('“Prefers not to say” completes the birthday', () => {
    expect(M({ birthMonth: null, birthDay: null, birthdayDeclined: true })).toEqual([]);
  });
});

describe('reminderText', () => {
  it('names what is missing', () => {
    expect(reminderText(['phone'])).toBe('Still missing: your mobile number. It takes about a minute.');
    expect(reminderText(['phone', 'photo'])).toBe('Still missing: your mobile number and profile photo. It takes about a minute.');
    expect(reminderText(['name', 'designation', 'phone', 'photo', 'birthday'])).toBe('Still missing: your name, designation, mobile number, profile photo and birthday. It takes about a minute.');
  });
  it('every combination has its own Arabic', () => {
    const seen = new Set<string>();
    for (let bits = 1; bits < 2 ** DETAILS.length; bits++) {
      const en = reminderText(DETAILS.filter((_, i) => bits & (1 << i)));
      const ar = translateText(en, 'ar');
      expect(ar, en).toMatch(/[؀-ۿ]/);
      expect(ar, en).not.toMatch(/[A-Za-z]/);
      seen.add(ar);
    }
    expect(seen.size).toBe(31);
  });
});
