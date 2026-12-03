import { describe, expect, it, vi } from 'vitest';
import { doorApi } from './door-api';
import { leaveKioskWithCode, unpairWithCode } from './admin-code';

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
