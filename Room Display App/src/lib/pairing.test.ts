import { describe, expect, it, vi } from 'vitest';
import { PAIRING_NOT_SAVED, keepPairing } from './pairing';
import type { Session } from './session';

const s: Session = { origin: 'https://office.example.com', apiBase: 'https://office.example.com/api/v1', token: 'rdt_1' };

describe('a new pairing is kept (1.34.1, review 7 Dec 2026, row 46)', () => {
  it('saved: the session, no message', async () => {
    const save = vi.fn(async () => undefined);
    await expect(keepPairing(s, save)).resolves.toEqual({ session: s, warning: null });
    expect(save).toHaveBeenCalledWith(s);
  });
  it('the tablet cannot save it: the session is still used for this run, with a plain message', async () => {
    const save = vi.fn(async () => {
      throw new Error('keystore');
    });
    await expect(keepPairing(s, save)).resolves.toEqual({ session: s, warning: PAIRING_NOT_SAVED });
    expect(PAIRING_NOT_SAVED).toBe('Couldn’t save the pairing on this tablet. It will need pairing again after a restart.');
  });
});
