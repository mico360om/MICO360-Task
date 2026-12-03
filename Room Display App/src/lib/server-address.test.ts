import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SERVER, isPrivateHost, parseServer, serverLabel } from './server-address';

describe('parseServer: the Server field', () => {
  it('the default', () => {
    expect(parseServer(DEFAULT_SERVER)).toEqual({ ok: true, origin: 'https://task.mico360.com', apiBase: 'https://task.mico360.com/api/v1' });
  });
  it('a local test server; its /api/v1 address; host:port alone', () => {
    expect(parseServer('http://localhost:4817')).toEqual({ ok: true, origin: 'http://localhost:4817', apiBase: 'http://localhost:4817/api/v1' });
    expect(parseServer('http://192.168.1.20:4000/api/v1/')).toEqual({ ok: true, origin: 'http://192.168.1.20:4000', apiBase: 'http://192.168.1.20:4000/api/v1' });
    expect(parseServer('localhost:4817')).toMatchObject({ ok: true, origin: 'http://localhost:4817' });
    expect(parseServer('rooms.example.com')).toMatchObject({ ok: true, origin: 'https://rooms.example.com' });
  });
  it('refuses clear text over the internet, odd schemes, credentials and blanks', () => {
    expect(parseServer('http://task.mico360.com').ok).toBe(false);
    expect(parseServer('ftp://x.com').ok).toBe(false);
    expect(parseServer('https://me:pw@x.com').ok).toBe(false);
    expect(parseServer('  ').ok).toBe(false);
    expect(parseServer('a b.com').ok).toBe(false);
  });
  it('label', () => {
    expect(serverLabel('http://localhost:4817')).toBe('localhost:4817');
  });
});

// The staff app and the door app decide "private address" the same way. Skipped when the staff app isn't next to it.
const STAFF = resolve(__dirname, '../../../Android App/src/lib/server-address.ts');
describe.skipIf(!existsSync(STAFF))('the same private-address rule as the staff app', () => {
  it('agrees on every sample host', async () => {
    const staff = (await import(STAFF)) as { isPrivateHost(h: string): boolean };
    const hosts = ['localhost', '10.0.2.2', '127.0.0.1', '172.16.0.1', '172.32.0.1', '192.168.0.5', '169.254.1.1', '8.8.8.8', 'office.local', 'task.mico360.com', '[::1]', 'fd12::1', 'fe80::1', '2001:db8::1'];
    for (const h of hosts) expect([h, isPrivateHost(h)]).toEqual([h, staff.isPrivateHost(h)]);
  });
});
