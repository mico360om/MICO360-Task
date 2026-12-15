import type { SmsKind } from '../sms/sms-text';
import type { WhatsAppClient, WaSendResult } from './whatsapp-client';
import type { WhatsAppConfig } from './whatsapp-config';
import { alertParams, cleanParam, waKindOf } from './whatsapp-text';

/**
 * WhatsApp notifications (15 Dec 2026): what the SMS sweep and the sign-in code use to send by WhatsApp — the template
 * of the row's kind with its two parameters. `unavailable`: WhatsApp can't take this kind now (off, the kind switched
 * off, no template, no token) — not a failure of the message; the sweep then goes by SMS when the person allows it.
 */

export type WaAttempt = WaSendResult | { ok: false; reason: string; recipient: false; code: null; unavailable: true };

export const WA_SEND_WORDS = {
  unavailable: 'WhatsApp isn’t available for this kind of message (off, switched off for it, or no template).',
} as const;

export interface WhatsAppSender {
  isOn(): Promise<boolean>;
  /** WhatsApp would take this kind of message now. */
  kindOn(kind: SmsKind): Promise<boolean>;
  sendAlert(kind: SmsKind, phone: string, text: string): Promise<WaAttempt>;
  sendTest(phone: string): Promise<WaAttempt>;
  sendCode(phone: string, code: string): Promise<WaAttempt>;
}

export function createWhatsAppSender(deps: { config: WhatsAppConfig; client: Pick<WhatsAppClient, 'sendTemplate'>; appUrl: string }): WhatsAppSender {
  const unavailable = (): WaAttempt => ({ ok: false, reason: WA_SEND_WORDS.unavailable, recipient: false, code: null, unavailable: true });

  /** Sends, and keeps the status chip up to date (a person's number not being on WhatsApp isn't a system error). */
  async function go(send: () => Promise<WaSendResult>): Promise<WaAttempt> {
    const r = await send();
    if (r.ok) await deps.config.recordResult({ ok: true });
    else if (!r.recipient) await deps.config.recordResult({ ok: false, reason: r.reason });
    return r;
  }

  return {
    isOn: () => deps.config.isOn(),
    async kindOn(kind) {
      const k = waKindOf(kind);
      return !!k && (await deps.config.kindOn(k));
    },
    async sendAlert(kind, phone, text) {
      const k = waKindOf(kind);
      const tpl = k && k !== 'signIn' ? await deps.config.templateFor(k) : null;
      const cred = tpl ? await deps.config.credentials() : null;
      if (!tpl || !cred) return unavailable();
      return go(() => deps.client.sendTemplate(cred, { to: phone, name: tpl.name, language: tpl.language, body: alertParams(text, deps.appUrl) }));
    },
    async sendTest(phone) {
      const cred = await deps.config.credentials();
      if (!cred) return unavailable();
      const tpl = await deps.config.testTemplate();
      // hello_world has no placeholders; any other test template gets the usual two.
      const body = tpl.name === 'hello_world' ? [] : alertParams(`MICO360 Tasks: test message. WhatsApp alerts can reach this phone. ${deps.appUrl}`, deps.appUrl);
      return go(() => deps.client.sendTemplate(cred, { to: phone, name: tpl.name, language: tpl.language, body }));
    },
    async sendCode(phone, code) {
      const tpl = await deps.config.templateFor('signIn');
      const cred = tpl ? await deps.config.credentials() : null;
      if (!tpl || !cred) return unavailable();
      const c = cleanParam(code);
      return go(() => deps.client.sendTemplate(cred, { to: phone, name: tpl.name, language: tpl.language, body: [c], codeButton: c }));
    },
  };
}
