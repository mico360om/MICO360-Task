import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from './i18n';
import { columnName } from './column-words';

describe('columnName', () => {
  afterEach(() => setLanguage('en'));

  it('English: every name exactly as stored', () => {
    expect(columnName('To Do')).toBe('To Do');
    expect(columnName('Site work')).toBe('Site work');
  });

  it('Arabic: an untouched default name is Arabic; a renamed column stays as typed', async () => {
    await setLanguage('ar');
    expect(columnName('To Do')).toBe('للتنفيذ');
    expect(columnName('Waiting / Blocked')).not.toBe('Waiting / Blocked');
    expect(columnName('To do')).toBe('To do'); // not exactly the default: someone typed it
    expect(columnName('Site work')).toBe('Site work');
    expect(columnName('constructor')).toBe('constructor');
  });
});
