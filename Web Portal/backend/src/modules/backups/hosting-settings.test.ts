import { describe, it, expect } from 'vitest';
import dotenv from 'dotenv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENV_NAMES } from '../../config/env';
import { hostingSettings, hostingSettingsFile } from './hosting-settings';

describe('the hosting settings a locked copy keeps', () => {
  it('only what the app reads and is set: never the backup key, test settings or anything else of the server', () => {
    const got = hostingSettings(ENV_NAMES, {
      DATABASE_URL: 'mysql://u:p@h/db',
      JWT_ACCESS_SECRET: 'abc',
      MAILJET_API_KEY: '   ',
      BACKUP_ENCRYPTION_KEY: 'the key that opens the copies',
      TEST_DATABASE_URL: 'mysql://t',
      BACKUP_GOOGLE_TEST_BASE_URL: 'http://x',
      WEB_PUSH_TEST_HOSTS: 'x',
      PATH: '/usr/bin',
      SOMEONE_ELSES_SECRET: 'x',
      HOME: '/root',
    });
    expect(got).toEqual(expect.arrayContaining([['DATABASE_URL', 'mysql://u:p@h/db'], ['JWT_ACCESS_SECRET', 'abc']]));
    expect(got).toHaveLength(2);
  });

  it('every value reads back exactly as it was', () => {
    const values: Record<string, string> = {
      A: 'plain-1.2/3:4@x',
      B: 'with spaces and # a hash',
      C: "it's",
      D: 'say "hi"',
      E: 'line one\nline two',
      F: 'back\\nslash-n',
      G: `it's "both"`,
      H: ' spaces around ',
      I: '$HOME ${X}',
      J: 'عربي',
      K: 'a=b=c',
    };
    const file = hostingSettingsFile(Object.entries(values), new Date('2027-01-01T00:00:00Z'));
    expect(dotenv.parse(file)).toEqual(values);
    expect(file.toString('utf8')).toContain('BACKUP_ENCRYPTION_KEY');
  });

  it('a value ending in a backslash, or with a carriage return, never spoils the next setting', () => {
    const odd: Array<[string, string]> = [['A', 'p!w\\'], ['C', 'one\r\ntwo']];
    const text = hostingSettingsFile([odd[0]!, ['B', '#x y'], odd[1]!, ['D', '# z']], new Date()).toString('utf8');
    expect(dotenv.parse(text)).toEqual({ B: '#x y', D: '# z' });
    expect([...text.matchAll(/base64 is (\S+)/g)].map((m) => Buffer.from(m[1]!, 'base64').toString('utf8'))).toEqual(odd.map(([, v]) => v));
  });

  it('never loads a settings file by itself (the restore tool reads it)', () => {
    expect(readFileSync(join(__dirname, 'hosting-settings.ts'), 'utf8')).not.toMatch(/^import/m);
  });

  it('a value no quote can hold is kept in base64, never written wrong', () => {
    const v = `'\`"\\`;
    const text = hostingSettingsFile([['ODD', v]], new Date()).toString('utf8');
    expect(dotenv.parse(text)).toEqual({});
    expect(Buffer.from(/base64 is (\S+)/.exec(text)![1]!, 'base64').toString('utf8')).toBe(v);
  });
});
