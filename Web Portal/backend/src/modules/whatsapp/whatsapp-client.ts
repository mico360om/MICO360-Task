/**
 * WhatsApp notifications (owner, 15 Dec 2026): Meta's WhatsApp Business Cloud API — the official one, never an
 * unofficial tool. One call: POST {graph}/{phone-number-id}/messages with a template message. The access token goes in
 * the Authorization header only; nothing here logs it, the number or the text.
 */

export const DEFAULT_GRAPH_URL = 'https://graph.facebook.com/v21.0';
export const WA_TIMEOUT_MS = 15_000;

export interface WaCredentials {
  phoneNumberId: string;
  token: string;
}

export interface WaTemplateMessage {
  /** +E.164 (sent without the +). */
  to: string;
  name: string;
  language: string;
  /** Body parameters ({{1}}, {{2}}, …). */
  body: string[];
  /** Meta's Authentication template: the code again for its "Copy code" button. */
  codeButton?: string;
}

/** `recipient`: the problem is this person's number (not on WhatsApp…), not the set-up — it isn't a system error. */
export type WaSendResult = { ok: true; id: string } | { ok: false; reason: string; recipient: boolean; code: number | null };

export const WA_WORDS = {
  noAnswer: 'Couldn’t reach WhatsApp (Meta didn’t answer).',
  token: 'Meta refused the access token (wrong or expired). Enter a new one.',
  permission: 'The access token isn’t allowed to send from this phone number.',
  notOnWhatsApp: 'This number can’t get WhatsApp messages (it isn’t on WhatsApp, or the app is too old).',
  notTestNumber: 'This number isn’t on the phone number’s test list at Meta.',
  template: (name: string, language: string) => `Meta has no approved template “${name}” in language “${language}”.`,
  params: 'The template’s placeholders don’t match: alert templates need {{1}} and {{2}} in the body.',
  paused: 'The template is paused or turned off at Meta.',
  locked: 'The WhatsApp Business account is locked or restricted at Meta.',
  limited: 'Meta is limiting messages from this number right now.',
  other: (what: string) => `WhatsApp refused it: ${what}`,
  badAnswer: 'WhatsApp gave an answer this site doesn’t understand.',
} as const;

const RECIPIENT_CODES = new Set([131026, 131030, 131021, 131050, 131049, 131047]);

/** Plain words for Meta's error, and whether it is about the person's number. */
export function explainMetaError(err: { code?: unknown; message?: unknown; error_data?: { details?: unknown } } | undefined, tpl: { name: string; language: string }): { reason: string; recipient: boolean; code: number | null } {
  const code = typeof err?.code === 'number' ? err.code : null;
  const recipient = code !== null && RECIPIENT_CODES.has(code);
  const said = String(err?.error_data?.details ?? err?.message ?? 'unknown error').replace(/\+?\d[\d\s-]{5,}\d/g, '••••').slice(0, 150);
  let reason: string;
  if (code === 190) reason = WA_WORDS.token;
  else if (code === 10 || code === 200 || code === 3) reason = WA_WORDS.permission;
  else if (code === 131026) reason = WA_WORDS.notOnWhatsApp;
  else if (code === 131030) reason = WA_WORDS.notTestNumber;
  else if (code === 132001) reason = WA_WORDS.template(tpl.name, tpl.language);
  else if (code === 132000 || code === 132012) reason = WA_WORDS.params;
  else if (code === 132015 || code === 132016) reason = WA_WORDS.paused;
  else if (code === 131031) reason = WA_WORDS.locked;
  else if (code === 4 || code === 80007 || code === 130429 || code === 131048 || code === 131056) reason = WA_WORDS.limited;
  else reason = WA_WORDS.other(said);
  return { reason, recipient, code };
}

export interface WaClientDeps {
  /** Meta's Graph API address (WHATSAPP_GRAPH_URL; tests point it at a fake server). */
  graphUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export function createWhatsAppClient(deps: WaClientDeps = {}) {
  const base = (deps.graphUrl || DEFAULT_GRAPH_URL).replace(/\/+$/, '');
  const fetchFn = deps.fetchFn ?? fetch;

  async function sendTemplate(cred: WaCredentials, msg: WaTemplateMessage): Promise<WaSendResult> {
    const components: unknown[] = [];
    if (msg.body.length) components.push({ type: 'body', parameters: msg.body.map((text) => ({ type: 'text', text })) });
    if (msg.codeButton) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: msg.codeButton }] });
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: msg.to.replace(/^\+/, ''),
      type: 'template',
      template: { name: msg.name, language: { code: msg.language }, ...(components.length ? { components } : {}) },
    };
    let res: Response;
    try {
      res = await fetchFn(`${base}/${encodeURIComponent(cred.phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cred.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(deps.timeoutMs ?? WA_TIMEOUT_MS),
      });
    } catch {
      return { ok: false, reason: WA_WORDS.noAnswer, recipient: false, code: null };
    }
    type Answer = { messages?: { id?: unknown }[]; error?: { code?: unknown; message?: unknown; error_data?: { details?: unknown } } };
    const body = (await res.json().catch(() => null)) as Answer | null;
    if (res.ok) {
      const id = body?.messages?.[0]?.id;
      return typeof id === 'string' && id.length > 0 && id.length <= 191 ? { ok: true, id } : { ok: false, reason: WA_WORDS.badAnswer, recipient: false, code: null };
    }
    if (!body?.error) return { ok: false, reason: res.status >= 500 ? WA_WORDS.noAnswer : WA_WORDS.badAnswer, recipient: false, code: null };
    return { ok: false, ...explainMetaError(body.error, msg) };
  }

  return { sendTemplate };
}

export type WhatsAppClient = ReturnType<typeof createWhatsAppClient>;
