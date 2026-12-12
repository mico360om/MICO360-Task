import { describe, expect, it } from 'vitest';
import { createSignInChallenges, CODE_BY_EMAIL_INSTEAD } from '../auth/sign-in-challenge';
import { createMemorySignInChallengeStore } from '../auth/memory-sign-in-challenge-store';
import { inspectXlsx } from '../../lib/xlsx-inspect';
import { extrasWorld } from './sms-extras-harness';
import { DEFAULT_SMS_KIND_SETTINGS } from './sms-kinds';
import { smsLogXlsx } from './sms-log-export';
import { createSmsSignIn, SIGNIN_SMS_WORDS, type CodeBy } from './sms-signin';
import { SIGNIN_HIDDEN_TEXT } from './sms-text';

// More SMS, kind 2 (owner, 12 Dec 2026): the two-step sign-in code by SMS. The code must never land in the SMS log, the
// Excel export, the server's log lines or the audit.

function signInWorld(opts: { on?: boolean; signIn?: boolean; online?: boolean; codeBy?: CodeBy; phone?: string | null; prefs?: NonNullable<Parameters<typeof extrasWorld>[0]>['prefs']; sendResults?: NonNullable<Parameters<typeof extrasWorld>[0]>['sendResults'] } = {}) {
  const w = extrasWorld({ on: opts.on ?? true, prefs: opts.prefs, sendResults: opts.sendResults });
  const people = new Map<string, { phone: string | null; codeBy: CodeBy }>([['boss', { phone: opts.phone === undefined ? '+96899998888' : opts.phone, codeBy: opts.codeBy ?? 'SMS' }]]);
  const state = { online: opts.online ?? true, signIn: opts.signIn ?? true };
  const warnings: unknown[] = [];
  const sms = createSmsSignIn({
    isOn: async () => w.state.on,
    kinds: async () => ({ ...DEFAULT_SMS_KIND_SETTINGS, signIn: state.signIn }),
    anyPhoneOnline: async () => state.online,
    person: async (id) => people.get(id) ?? null,
    saveChoice: async (id, by) => void people.set(id, { ...people.get(id)!, codeBy: by }),
    send: (userId, phone, text) => w.service.sendSignInCode(userId, phone, text),
    logger: { warn: (...a: unknown[]) => void warnings.push(a) },
  });
  const mailed: { to: string; code: string }[] = [];
  const challengeStore = createMemorySignInChallengeStore();
  const challenges = createSignInChallenges({
    store: challengeStore,
    sms,
    key: 'k'.repeat(32),
    now: w.at,
    mailer: { isConfigured: () => true, sendSignInCode: async (to, code) => void mailed.push({ to, code }) },
  });
  return { ...w, sms, people, flags: state, mailed, challenges, challengeStore, warnings, outbox: () => w.store.rows.map((r) => ({ ...r })) };
}

const codeIn = (text: string) => /code: (\d{6})/.exec(text)?.[1] ?? null;

describe('sign-in code by SMS: the Security page choice (owner rule: shown only when SMS can take it)', () => {
  it('shown while SMS is on, the kind is on and a phone is online; hidden otherwise', async () => {
    expect((await signInWorld().sms.offer('boss')).smsShown).toBe(true);
    expect((await signInWorld({ on: false }).sms.offer('boss')).smsShown).toBe(false);
    expect((await signInWorld({ signIn: false }).sms.offer('boss')).smsShown).toBe(false);
    const w = signInWorld();
    w.flags.online = false; // the gateway stand-in went offline
    expect((await w.sms.offer('boss')).smsShown).toBe(false);
    w.flags.online = true;
    expect((await w.sms.offer('boss')).smsShown).toBe(true);
  });

  it('without a valid number the SMS choice is disabled, with a hint; it can’t be chosen', async () => {
    const w = signInWorld({ phone: null, codeBy: 'EMAIL' });
    expect(await w.sms.offer('boss')).toMatchObject({ smsAllowed: false, hint: SIGNIN_SMS_WORDS.noPhone, phone: null });
    await expect(w.sms.choose('boss', 'SMS')).rejects.toThrow(SIGNIN_SMS_WORDS.noPhone);
    const off = signInWorld({ codeBy: 'EMAIL', online: false });
    await expect(off.sms.choose('boss', 'SMS')).rejects.toThrow(SIGNIN_SMS_WORDS.notAvailable);
    const ok = signInWorld({ codeBy: 'EMAIL' });
    expect(await ok.sms.choose('boss', 'SMS')).toMatchObject({ choice: 'SMS', phone: '+968 ••••8888' });
  });
});

describe('sign-in code by SMS: at sign-in', () => {
  it('goes by SMS; the SMS log, the export and the log lines never hold the code', async () => {
    const w = signInWorld();
    const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    expect(v).toMatchObject({ sentBy: 'sms', sentTo: '+968 ••••8888', codeSent: true, notice: null });
    expect(w.mailed).toHaveLength(0);
    const code = codeIn(w.sent[0]!.text)!;
    expect(code).toMatch(/^\d{6}$/);
    expect(w.sent[0]!.text).toBe(`MICO360 sign-in code: ${code}. It works for 10 minutes. Never share it.`);
    expect(w.challengeStore.rows[0]!.sentVia).toBe('+968 ••••8888');
    const outbox = w.outbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ kind: 'SIGNIN', status: 'SENT', text: SIGNIN_HIDDEN_TEXT });
    expect(JSON.stringify(outbox)).not.toContain(code);
    const xlsx = smsLogXlsx({ rows: outbox, names: new Map(), tasks: new Map(), timeZone: 'Asia/Muscat', notes: [] });
    expect(JSON.stringify(inspectXlsx(xlsx).text)).not.toContain(code);
    expect(JSON.stringify(inspectXlsx(xlsx).text)).toContain('Sign-in code (hidden)');
    expect(JSON.stringify(w.logs)).not.toContain(code);
  });

  it('chose SMS but SMS is off or no phone is online: by email, and the code screen says so', async () => {
    for (const w of [signInWorld({ on: false }), signInWorld({ online: false }), signInWorld({ signIn: false })]) {
      const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
      expect(v).toMatchObject({ sentBy: 'email', notice: CODE_BY_EMAIL_INSTEAD, sentTo: 'b•••@contoso.test' });
      expect(CODE_BY_EMAIL_INSTEAD).toBe('We sent your code by email because SMS isn’t available right now.');
      expect(w.mailed).toHaveLength(1);
      expect(w.sent).toHaveLength(0);
    }
  });

  it('chose email: by email, no note', async () => {
    const w = signInWorld({ codeBy: 'EMAIL' });
    const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    expect(v).toMatchObject({ sentBy: 'email', notice: null });
    expect(w.sent).toHaveLength(0);
  });

  it('a country that isn’t allowed: logged Not sent (hidden), the code goes by email', async () => {
    const w = signInWorld({ phone: '+971501234567' });
    const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    expect(v).toMatchObject({ sentBy: 'email', notice: CODE_BY_EMAIL_INSTEAD });
    expect(w.sent).toHaveLength(0);
    const outbox = w.outbox();
    expect(outbox[0]).toMatchObject({ kind: 'SIGNIN', status: 'BLOCKED', text: SIGNIN_HIDDEN_TEXT });
    expect(JSON.stringify(outbox)).not.toContain(w.mailed[0]!.code);
  });

  it('the gateway refuses it: by email instead; it is never retried by the sweep', async () => {
    const w = signInWorld({ sendResults: [{ ok: false, retry: true, reason: 'The gateway didn’t answer.' }, { ok: false, retry: true, reason: 'x' }] });
    const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    expect(v).toMatchObject({ sentBy: 'email', notice: CODE_BY_EMAIL_INSTEAD });
    w.tick(10 * 60_000);
    await w.service.run();
    expect(w.sent).toHaveLength(1);
    expect((w.outbox())[0]).toMatchObject({ status: 'FAILED', text: SIGNIN_HIDDEN_TEXT });
  });

  it('skips quiet hours, Pause and the hourly limit (a resend a minute later goes too)', async () => {
    const w = signInWorld({ prefs: { muted: [], pauseUntil: '2026-12-14T00:00:00.000Z' } });
    w.set('2026-12-13T16:00:00Z'); // 20:00 Muscat: quiet hours, and paused
    const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    expect(v.sentBy).toBe('sms');
    w.tick(61_000);
    const again = await w.challenges.resend(v.token);
    expect(again).toMatchObject({ codeSent: true, sentBy: 'sms', sentTo: '+968 ••••8888' });
    expect(w.sent).toHaveLength(2);
    expect(codeIn(w.sent[0]!.text)).not.toBe(codeIn(w.sent[1]!.text));
  });

  it('rate-limited as the email codes are: five an hour, one a minute', async () => {
    const w = signInWorld();
    const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    expect((await w.challenges.resend(v.token)).codeSent).toBe(false);
    for (let i = 0; i < 4; i++) {
      w.tick(61_000);
      expect((await w.challenges.resend(v.token)).codeSent).toBe(true);
    }
    w.tick(61_000);
    await expect(w.challenges.resend(v.token)).rejects.toThrow();
    expect(w.sent).toHaveLength(5);
  });

  it('signing in again while the code is open says where it went (no new SMS)', async () => {
    const w = signInWorld();
    await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    const again = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'TWO_STEP');
    expect(again).toMatchObject({ codeSent: false, sentBy: 'sms', sentTo: '+968 ••••8888' });
    expect(w.sent).toHaveLength(1);
  });

  it('a confirmation code (VERIFY_EMAIL) always goes by email', async () => {
    const w = signInWorld();
    const v = await w.challenges.start({ id: 'boss', email: 'boss@contoso.test' }, 'VERIFY_EMAIL');
    expect(v.sentBy).toBe('email');
    expect(w.sent).toHaveLength(0);
  });
});

