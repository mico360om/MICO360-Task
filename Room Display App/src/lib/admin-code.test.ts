import { describe, expect, it, vi } from 'vitest';
import { doorApi } from './door-api';
import { kioskUnlockServer, leaveKioskAtPairedServer, leaveKioskWithCode, unpairWithCode } from './admin-code';
import { DEFAULT_SERVER } from './server-address';

const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const wrongCode = () => answer(400, { error: { code: 'PAIRING_CODE', message: 'That code didn’t work.' } });
const call = (f: ReturnType<typeof vi.fn>, i = 0) => f.mock.calls[i] as unknown as [string, RequestInit];

describe('an administrator’s code at the screen', () => {
  it('Leave kiosk mode only checks the code (/door/unlock) — it never pairs the tablet', async () => {
    const fetchImpl = vi.fn(() => answer(200, { data: { ok: true } }));
    const leave = vi.fn(async () => undefined);
    await leaveKioskWithCode({ apiBase: 'http://x/api/v1', fetchImpl: fetchImpl as never }, 'K7QM-2XPA', leave);
    const [url, init] = call(fetchImpl);
    expect(url).toBe('http://x/api/v1/door/unlock');
    expect(init.headers).not.toHaveProperty('X-Door-Token');
    expect(JSON.parse(String(init.body))).toEqual({ code: 'K7QM-2XPA' });
    expect(fetchImpl.mock.calls.some((c) => String((c as unknown as [string])[0]).endsWith('/door/pair'))).toBe(false);
    expect(leave).toHaveBeenCalledTimes(1);
  });
  it('Leave kiosk mode: a wrong code keeps the lock', async () => {
    const leave = vi.fn(async () => undefined);
    await expect(leaveKioskWithCode({ apiBase: 'http://x', fetchImpl: wrongCode as never }, 'AAAA-AAAA', leave)).rejects.toThrow('That code didn’t work.');
    expect(leave).not.toHaveBeenCalled();
  });
  it('Unpair needs the code: the server is told (/door/unpair with the token) before the tablet forgets it', async () => {
    const fetchImpl = vi.fn(() => answer(200, { data: { ok: true } }));
    const onUnpaired = vi.fn();
    await unpairWithCode(doorApi({ apiBase: 'http://x', token: 'rdt_1', fetchImpl: fetchImpl as never }), 'K7QM-2XPA', onUnpaired);
    const [url, init] = call(fetchImpl);
    expect(url).toBe('http://x/door/unpair');
    expect(init.headers).toMatchObject({ 'X-Door-Token': 'rdt_1' });
    expect(JSON.parse(String(init.body))).toEqual({ code: 'K7QM-2XPA' });
    expect(onUnpaired).toHaveBeenCalledTimes(1);
  });
  it('Unpair: no code or a wrong one — the screen stays paired', async () => {
    const onUnpaired = vi.fn();
    const fetchImpl = vi.fn(wrongCode);
    await expect(unpairWithCode(doorApi({ apiBase: 'http://x', token: 'rdt_1', fetchImpl: fetchImpl as never }), '', onUnpaired)).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(unpairWithCode(doorApi({ apiBase: 'http://x', token: 'rdt_1', fetchImpl: fetchImpl as never }), 'AAAA-AAAA', onUnpaired)).rejects.toThrow('That code didn’t work.');
    expect(onUnpaired).not.toHaveBeenCalled();
  });
});

describe('Leave kiosk mode asks only the paired server (1.34.1, review 7 Dec 2026, row 6)', () => {
  const ok = () => vi.fn(() => answer(200, { data: { ok: true } }));
  it('a tablet that was paired asks the server it was paired with', async () => {
    const fetchImpl = ok();
    const leave = vi.fn(async () => undefined);
    await leaveKioskAtPairedServer({ stored: 'https://office.example.com', fetchImpl: fetchImpl as never }, 'K7QM-2XPA', leave);
    expect(call(fetchImpl)[0]).toBe('https://office.example.com/api/v1/door/unlock');
    expect(leave).toHaveBeenCalledTimes(1);
  });
  it('a tablet never paired asks the built-in server', async () => {
    const fetchImpl = ok();
    await leaveKioskAtPairedServer({ stored: null, fetchImpl: fetchImpl as never }, 'K7QM-2XPA', async () => undefined);
    expect(call(fetchImpl)[0]).toBe(`${DEFAULT_SERVER}/api/v1/door/unlock`);
  });
  it('a stored address that is not valid falls back to the built-in server (never a typed one)', async () => {
    const fetchImpl = ok();
    await leaveKioskAtPairedServer({ stored: 'http://203.0.113.9', fetchImpl: fetchImpl as never }, 'K7QM-2XPA', async () => undefined);
    expect(call(fetchImpl)[0]).toBe(`${DEFAULT_SERVER}/api/v1/door/unlock`);
  });
  it('the Server field plays no part: there is nothing to pass it in', () => {
    expect(kioskUnlockServer('https://office.example.com')).toEqual({ apiBase: 'https://office.example.com/api/v1' });
    expect(kioskUnlockServer(null)).toEqual({ apiBase: `${DEFAULT_SERVER}/api/v1` });
  });
});
