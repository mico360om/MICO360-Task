import { describe, expect, it } from 'vitest';
import { birthdayGreetingEmail, greetingPicture } from './birthday-email';

const base = { words: { title: 'Happy birthday, Amal!', body: 'Everyone at Contoso wishes you well.' }, company: 'Contoso', lang: 'en' as const, link: 'https://tasks.example.com/dashboard' };

describe('the birthday greeting email', () => {
  it('the emoji a title ends with becomes the large picture; none: a cake; a title that is only an emoji stays', () => {
    expect(greetingPicture('Happy birthday, Amal! 🎁')).toEqual({ picture: '🎁', heading: 'Happy birthday, Amal!' });
    expect(greetingPicture('Happy birthday, Amal!')).toEqual({ picture: '🎂', heading: 'Happy birthday, Amal!' });
    expect(greetingPicture('With love ❤️')).toEqual({ picture: '❤️', heading: 'With love' });
    expect(greetingPicture('🎂')).toEqual({ picture: '🎂', heading: '🎂' });
  });
  it('without the card: the picture, the greeting, the message and a button, with one heading', () => {
    const e = birthdayGreetingEmail({ ...base, card: false });
    expect(e.subject).toBe('Happy birthday, Amal!');
    expect(e.html).toContain('Everyone at Contoso wishes you well.');
    expect(e.html.match(/<h1/g)).toHaveLength(1);
    expect(e.html).toContain('🎂');
    expect(e.html).toContain('Open the dashboard');
    expect(e.text).toContain('Happy birthday, Amal!');
    expect(e.html).toContain('https://tasks.example.com/dashboard');
    expect(e.text).toContain('Everyone at Contoso wishes you well.');
  });
  it('with the card: a cake, the message and the company — its logo when it has one', () => {
    const e = birthdayGreetingEmail({ ...base, card: true });
    expect(e.html).toContain('🎂');
    expect(e.html.match(/<h1/g)).toHaveLength(1);
    expect(e.html).toContain('>Contoso</span>');
    const logo = birthdayGreetingEmail({ ...base, card: true }, { brand: { logoUrl: 'https://tasks.example.com/uploads/contoso.png', logoBox: { width: 80, height: 30, alt: 'Contoso' } } });
    expect(logo.html.match(/uploads\/contoso\.png/g)!.length).toBeGreaterThanOrEqual(2);
  });
  it('a wording or name typed as HTML is shown as typed, never run', () => {
    const evil = '<img src=x onerror=alert(1)>';
    for (const card of [true, false]) {
      const e = birthdayGreetingEmail({ ...base, words: { title: evil, body: `${evil} "quoted"` }, company: evil, card });
      expect(e.html).not.toContain('<img src=x');
      expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    }
  });
  it('Arabic: right to left, with the Arabic button', () => {
    const e = birthdayGreetingEmail({ ...base, words: { title: 'عيد ميلاد سعيد', body: 'كل عام وأنتِ بخير' }, card: true, lang: 'ar' });
    expect(e.html).toMatch(/dir="rtl"/);
    expect(e.html).toContain('كل عام وأنتِ بخير');
  });
});
