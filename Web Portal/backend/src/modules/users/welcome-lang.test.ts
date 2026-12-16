import { describe, it, expect } from 'vitest';
import { withLang } from './welcome-service';
import { createOnboardingEvents } from './onboarding-events';

// Arabic version (Dec 2026): account emails (welcome, address changed) go in the person's language — `locale` on the
// email's options for an Arabic reader; English leaves the options exactly as they were.
describe('account emails in the person’s language', () => {
  it('withLang: Arabic adds the locale (keeping the brand); English leaves the options as they were', () => {
    const brand = { fromName: 'Acme' };
    expect(withLang(brand, 'ar')).toEqual({ fromName: 'Acme', locale: 'ar' });
    expect(withLang(undefined, 'ar')).toEqual({ locale: 'ar' });
    expect(withLang(brand, 'en')).toBe(brand);
    expect(withLang(undefined, 'en')).toBeUndefined();
  });

  it('the "your address changed" email to the old address is in the person’s language', async () => {
    const calls: unknown[] = [];
    const make = (langOf?: () => Promise<'en' | 'ar'>) =>
      createOnboardingEvents({
        verification: { confirm: async () => {} },
        activate: async () => {},
        firstNameOf: async () => 'Sara',
        mailer: { isConfigured: () => true, sendEmailChanged: async (_to, _p, opts) => void calls.push(opts) },
        ...(langOf ? { langOf } : {}),
      });
    await make(async () => 'ar').emailChanged('u1', 'old@x.test', 'new@x.test', null);
    await make(async () => 'en').emailChanged('u1', 'old@x.test', 'new@x.test', null);
    await make().emailChanged('u1', 'old@x.test', 'new@x.test', null);
    expect(calls).toEqual([{ locale: 'ar' }, undefined, undefined]);
  });
});
