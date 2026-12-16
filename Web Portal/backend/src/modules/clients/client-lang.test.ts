import { describe, it, expect } from 'vitest';
import { inClientLang } from './client-notices';
import { translateText } from '../../lib/server-i18n';

// Arabic version (Dec 2026): a client's emails and bell in their account's language.
describe('client notices in the client’s language', () => {
  it('an Arabic client’s email carries the locale (with the project’s brand); English leaves it as it was', () => {
    const brand = { brand: { companyName: 'Acme' } };
    expect(inClientLang(brand, 'ar')).toEqual({ brand: { companyName: 'Acme' }, locale: 'ar' });
    expect(inClientLang(undefined, 'ar')).toEqual({ locale: 'ar' });
    expect(inClientLang(brand, 'en')).toBe(brand);
  });

  it('the bell’s stored English lines are drawn in Arabic (names and titles as written)', () => {
    expect(translateText('Ready for your sign-off: RIG-4 Pour slab', 'ar')).toBe('جاهزة لاعتمادك: RIG-4 Pour slab');
    expect(translateText('The project team replied to your comment on RIG-4 Pour slab', 'ar')).toBe('ردّ فريق المشروع على تعليقك في RIG-4 Pour slab');
    expect(translateText('New document on RIG-4 Pour slab', 'ar')).toBe('مستند جديد في RIG-4 Pour slab');
    expect(translateText('Minutes of Weekly site meeting', 'ar')).toBe('محضر Weekly site meeting');
    expect(translateText('You’re invited: Weekly site meeting', 'ar')).toBe('أنت مدعو: Weekly site meeting');
    expect(translateText('Ready for your sign-off: RIG-4 Pour slab', 'en')).toBe('Ready for your sign-off: RIG-4 Pour slab');
  });

  it('the sign-off and document emails’ fixed words are catalog keys (the email draws them in Arabic)', () => {
    expect(translateText('Ready for your sign-off', 'ar')).toBe('جاهزة لاعتمادك');
    expect(translateText('New document', 'ar')).toBe('مستند جديد');
    expect(translateText('the project team has finished a task and asks you to sign it off (Accept, or Send back with a reason):', 'ar')).toMatch(/^أنهى فريق المشروع/);
    expect(translateText('the project team shared a document with you on RIG-4 Pour slab:', 'ar')).toBe('شارك فريق المشروع معك مستندًا في RIG-4 Pour slab:');
    expect(translateText('Open the task', 'ar')).not.toBe('Open the task');
  });
});
