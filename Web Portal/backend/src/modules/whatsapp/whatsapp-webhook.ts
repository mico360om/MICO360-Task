import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * WhatsApp delivery reports (15 Dec 2026). Meta posts them to API_BASE_URL/api/v1/whatsapp/webhook, signed with the
 * app's secret: X-Hub-Signature-256: sha256=<HMAC-SHA256 of the raw body, hex>. Subscribing, Meta first asks
 * GET ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=… and expects the challenge back.
 */

export function verifyMetaSignature(appSecret: string, rawBody: string, header: string | undefined): 'ok' | 'missing' | 'bad' {
  if (!header) return 'missing';
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return 'bad';
  const want = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
  const got = Buffer.from(m[1]!.toLowerCase(), 'hex');
  return got.length === want.length && timingSafeEqual(got, want) ? 'ok' : 'bad';
}

/** Meta's subscribe check: the challenge to send back, or null (wrong token or mode). */
export function subscribeChallenge(q: Record<string, unknown>, verifyToken: string | null): string | null {
  const mode = q['hub.mode'];
  const token = q['hub.verify_token'];
  const challenge = q['hub.challenge'];
  if (!verifyToken || mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string' || challenge.length > 200) return null;
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  return a.length === b.length && timingSafeEqual(a, b) ? challenge : null;
}

export interface WaStatusEvent {
  /** Meta's message id (wamid). */
  id: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  /** Failed: Meta's error code and words. */
  errorCode: number | null;
  error: string | null;
}

/** The status updates in a webhook body (anything else in it — incoming messages — is ignored). */
export function statusEvents(body: unknown): WaStatusEvent[] {
  const out: WaStatusEvent[] = [];
  const entries = (body as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries) {
    const changes = (e as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const c of changes) {
      const statuses = (c as { value?: { statuses?: unknown } })?.value?.statuses;
      if (!Array.isArray(statuses)) continue;
      for (const s of statuses as { id?: unknown; status?: unknown; errors?: { code?: unknown; title?: unknown; message?: unknown }[] }[]) {
        if (typeof s?.id !== 'string' || s.id.length > 191) continue;
        if (s.status !== 'sent' && s.status !== 'delivered' && s.status !== 'read' && s.status !== 'failed') continue;
        const err = Array.isArray(s.errors) ? s.errors[0] : undefined;
        out.push({ id: s.id, status: s.status, errorCode: typeof err?.code === 'number' ? err.code : null, error: err ? String(err.message ?? err.title ?? '').slice(0, 150) || null : null });
      }
    }
  }
  return out;
}
