import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { translateText } from '../../lib/server-i18n';

// Calendar integration (review, 18 Dec 2026): every message the new calendar code can send has Arabic — the ones the
// server-texts tool finds and the ones it doesn't (zod messages, the parse errors).
const files = ['calendar/calendar-events.ts', 'calendar/calendar-layers.ts', 'calendar/calendar-event-routes.ts', 'calendar-links/calendar-link-service.ts', 'calendar-links/ical-parse.ts'];
const literal = /(?:Error|min\(\d+,|max\(\d+,)\s*\(?\s*'([^']+)'/g;

describe('calendar messages in Arabic', () => {
  it('each fixed message of the calendar code has an Arabic version', () => {
    const missing: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
      for (const m of text.matchAll(literal)) {
        const english = m[1]!;
        if (translateText(english, 'ar') === english) missing.push(`${f}: ${english}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('the event title message reads in Arabic', () => {
    expect(translateText('Give the event a title.', 'ar')).not.toBe('Give the event a title.');
    expect(translateText('This calendar is too big to read.', 'ar')).not.toBe('This calendar is too big to read.');
    expect(translateText('A calendar is being read. Try again in a moment.', 'ar')).not.toBe('A calendar is being read. Try again in a moment.');
    expect(translateText('Wait a minute before reading another calendar.', 'ar')).not.toBe('Wait a minute before reading another calendar.');
  });
});
