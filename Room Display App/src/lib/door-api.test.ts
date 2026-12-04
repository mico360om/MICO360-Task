import { describe, expect, it, vi } from 'vitest';
import { DoorRequestError, NETWORK, codeReady, doorApi, isUnpaired, pair } from './door-api';

const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('door API', () => {
  it('sends the device token, never a sign-in, and reads data', async () => {
    const fetchImpl = vi.fn(() => answer(200, { data: { ok: true } }));
    await doorApi({ apiBase: 'http://x/api/v1', token: 'rdt_1', fetchImpl: fetchImpl as never }).heartbeat(80, '1.0.0');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://x/api/v1/door/heartbeat');
    expect(init.headers).toMatchObject({ 'X-Door-Token': 'rdt_1' });
    expect(init.headers).not.toHaveProperty('Authorization');
    expect(JSON.parse(String(init.body))).toEqual({ battery: 80, appVersion: '1.0.0' });
  });
  it('server errors keep their code and words; a turned-off screen is "unpaired"', async () => {
    const fetchImpl = () => answer(401, { error: { code: 'DOOR_UNPAIRED', message: 'This screen isn’t paired.' } });
    const err = await doorApi({ apiBase: 'http://x', token: 'rdt_1', fetchImpl: fetchImpl as never }).status().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DoorRequestError);
    expect(isUnpaired(err)).toBe(true);
    expect((err as Error).message).toBe('This screen isn’t paired.');
  });
  it('no network → a NETWORK error, not a crash', async () => {
    const fetchImpl = () => Promise.reject(new TypeError('Network request failed'));
    const err = (await doorApi({ apiBase: 'http://x', token: 't', fetchImpl: fetchImpl as never }).status().catch((e: unknown) => e)) as DoorRequestError;
    expect(err.code).toBe(NETWORK);
    expect(isUnpaired(err)).toBe(false);
  });
  it('a hung request times out', async () => {
    const fetchImpl = (_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    const err = (await doorApi({ apiBase: 'http://x', token: 't', fetchImpl: fetchImpl as never, timeoutMs: 20 }).status().catch((e: unknown) => e)) as DoorRequestError;
    expect(err.code).toBe(NETWORK);
  });
  it('pairing sends the code and the app version, no token', async () => {
    const fetchImpl = vi.fn(() => answer(200, { data: { token: 'rdt_new', tablet: { id: 't1', name: 'Door', roomId: 'r1' } } }));
    const r = await pair({ apiBase: 'http://x', fetchImpl: fetchImpl as never }, 'k7qm-2xpa', '1.0.0');
    expect(r.token).toBe('rdt_new');
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).not.toHaveProperty('X-Door-Token');
    expect(JSON.parse(String(init.body))).toEqual({ code: 'k7qm-2xpa', appVersion: '1.0.0' });
  });
  it('a door action sends the person tapped and their PIN; Book now sends no one', async () => {
    const fetchImpl = vi.fn(() => answer(200, { data: { message: 'ok', status: {} } }));
    const api = doorApi({ apiBase: 'http://x', token: 'rdt_1', fetchImpl: fetchImpl as never });
    await api.act('CHECK_IN', null, { userId: 'u2', pin: '4321' });
    await api.act('BOOK_NOW', 30, null);
    const body = (i: number) => JSON.parse(String((fetchImpl.mock.calls[i] as unknown as [string, RequestInit])[1].body));
    expect(body(0)).toEqual({ action: 'CHECK_IN', minutes: null, userId: 'u2', pin: '4321' });
    expect(body(1)).toEqual({ action: 'BOOK_NOW', minutes: 30 });
  });
  it('owner 4 Dec: the staff list for a booking made at the door — its device token, the typed words', async () => {
    const fetchImpl = vi.fn(() => answer(200, { data: { people: [{ id: 'u1', name: 'Omar Said', jobTitle: 'Site engineer', avatarUrl: null }], more: false } }));
    const api = doorApi({ apiBase: 'http://x/api/v1', token: 'rdt_1', fetchImpl: fetchImpl as never });
    expect((await api.staff('om s')).people[0]).toMatchObject({ name: 'Omar Said', jobTitle: 'Site engineer' });
    await api.staff('');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://x/api/v1/door/people?q=om%20s');
    expect(init.headers).toMatchObject({ 'X-Door-Token': 'rdt_1' });
    expect((fetchImpl.mock.calls[1] as unknown as [string])[0]).toBe('http://x/api/v1/door/people');
  });
  it('codeReady: 8 letters or digits', () => {
    expect(codeReady('K7QM-2XPA')).toBe(true);
    expect(codeReady('K7QM 2XP')).toBe(false);
  });
});
