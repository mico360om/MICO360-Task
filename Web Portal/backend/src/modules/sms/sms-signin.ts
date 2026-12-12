import { ValidationError } from '../../lib/http-errors';
import { isValidE164, maskPhone } from './phone';
import type { SmsKindSettings } from './sms-kinds';
import { signInSmsText } from './sms-text';

/**
 * More SMS, kind 2 (owner, approved 12 Dec 2026): the two-step sign-in code by SMS.
 *
 * - Settings → Security: "Send my sign-in code by: Email / SMS". Owner rule: the SMS choice is shown only while SMS
 *   alerts are on, the "Sign-in code" kind is on, and the health check says a phone (main or backup) is online;
 *   otherwise it is hidden. Without a valid mobile number the SMS choice is disabled, with a hint.
 * - At sign-in, a person who chose SMS gets the code by SMS — unless SMS is off or no phone is online right now (the
 *   latest health state), the number's country isn't allowed, or the gateway refuses it: then by email, and the code
 *   screen says so.
 * - The code SMS skips quiet hours, Pause and the hourly limit, but not the allowed countries. The code is never stored:
 *   the SMS log row keeps "Sign-in code (hidden)" (sms-service sendSignInCode), and nothing here logs or audits it.
 * - It counts against the same limits as an emailed code (sign-in-challenge: one a minute, five an hour).
 */

export type CodeBy = 'EMAIL' | 'SMS';

export const SIGNIN_SMS_WORDS = {
  fallback: 'We sent your code by email because SMS isn’t available right now.',
  noPhone: 'Add a mobile number in Settings → Notifications to get your code by SMS.',
  notAvailable: 'SMS isn’t available right now. Choose Email.',
} as const;

export interface SmsSignInDeps {
  isOn(): Promise<boolean>;
  kinds(): Promise<SmsKindSettings>;
  /** The latest health check says an enabled, tested phone is online. */
  anyPhoneOnline(): Promise<boolean>;
  person(userId: string): Promise<{ phone: string | null; codeBy: CodeBy } | null>;
  saveChoice(userId: string, by: CodeBy): Promise<void>;
  /** One sign-in code SMS, now (sms-service sendSignInCode). */
  send(userId: string, phone: string, text: string): Promise<{ ok: boolean; blocked: boolean }>;
  logger?: { warn?(msg: string, meta?: Record<string, unknown>): void };
}

export interface CodeByOffer {
  /** Show the SMS choice at all (owner rule). */
  smsShown: boolean;
  /** The person has a valid mobile number (else the choice is disabled, with `hint`). */
  smsAllowed: boolean;
  choice: CodeBy;
  /** Their number, masked ("+968 ••••4567"). */
  phone: string | null;
  hint: string | null;
}

export type CodeDelivery = { by: 'sms'; to: string } | { by: 'email'; fallback: boolean };

export function createSmsSignIn(deps: SmsSignInDeps) {
  async function available(): Promise<boolean> {
    return (await deps.isOn()) && (await deps.kinds()).signIn && (await deps.anyPhoneOnline());
  }

  async function offer(userId: string): Promise<CodeByOffer> {
    const [shown, p] = await Promise.all([available(), deps.person(userId)]);
    const hasPhone = isValidE164(p?.phone ?? null);
    return { smsShown: shown, smsAllowed: hasPhone, choice: p?.codeBy === 'SMS' ? 'SMS' : 'EMAIL', phone: hasPhone ? maskPhone(p!.phone) : null, hint: hasPhone ? null : SIGNIN_SMS_WORDS.noPhone };
  }

  async function choose(userId: string, by: CodeBy): Promise<CodeByOffer> {
    if (by === 'SMS') {
      const o = await offer(userId);
      if (!o.smsAllowed) throw new ValidationError(SIGNIN_SMS_WORDS.noPhone);
      if (!o.smsShown) throw new ValidationError(SIGNIN_SMS_WORDS.notAvailable);
    }
    await deps.saveChoice(userId, by);
    return offer(userId);
  }

  /** Send this code by SMS when the person chose SMS and SMS can take it now; otherwise the caller emails it. */
  async function deliver(userId: string, code: string, minutes: number): Promise<CodeDelivery> {
    const p = await deps.person(userId);
    if (!p || p.codeBy !== 'SMS') return { by: 'email', fallback: false };
    if (!isValidE164(p.phone) || !(await available())) return { by: 'email', fallback: true };
    try {
      const r = await deps.send(userId, p.phone!, signInSmsText(code, minutes));
      if (r.ok) return { by: 'sms', to: maskPhone(p.phone) };
    } catch (err) {
      // Never the code or the text: only that it didn't go.
      deps.logger?.warn?.('sign-in code SMS could not be sent', { userId, error: err instanceof Error ? err.name : 'error' });
    }
    return { by: 'email', fallback: true };
  }

  return { available, offer, choose, deliver };
}

export type SmsSignIn = ReturnType<typeof createSmsSignIn>;
