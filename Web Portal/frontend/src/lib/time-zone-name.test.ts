import { describe, it, expect } from 'vitest';
import { zoneName } from './time-zone-name';

// Speed pass (Dec 2026, Arabic): a time zone reads in the page's language — "توقيت الخليج", not "Asia/Muscat".
describe('zoneName', () => {
  it('English keeps the zone as the site has always written it', () => {
    expect(zoneName('Asia/Muscat', 'en')).toBe('Asia/Muscat');
  });

  it('Arabic: the zone’s own Arabic name', () => {
    expect(zoneName('Asia/Muscat', 'ar')).toBe('توقيت الخليج');
    expect(zoneName('Europe/London', 'ar')).not.toMatch(/[A-Za-z]/);
  });

  it('a zone the browser doesn’t know stays as written', () => {
    expect(zoneName('Not/AZone', 'ar')).toBe('Not/AZone');
    expect(zoneName('', 'ar')).toBe('');
  });
});
