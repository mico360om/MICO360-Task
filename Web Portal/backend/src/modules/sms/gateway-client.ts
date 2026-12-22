/**
 * SMS alerts: Android SMS Gateway's 3rd-party API (https://docs.sms-gate.app). The same API in every mode — cloud
 * (https://api.sms-gate.app/3rdparty/v1), a private server (https://<domain>/api/3rdparty/v1) or the phone itself on the
 * office network (http://<phone-ip>:8080) — with HTTP Basic sign-in (the username and password the phone app shows).
 *
 * Answers are plain words for the SMS log; the number and the password never appear in them.
 */
import { pinnedFetch, type LookupAll } from '../ai/ai-network';

export interface GatewayConfig {
  serverUrl: string;
  username: string;
  password: string;
}

export type GatewayError = { ok: false; retry: boolean; reason: string; status?: number; notFound?: boolean };
export type SendResult = { ok: true; state: string } | GatewayError;
export type StatusResult = { ok: true; state: string; error: string | null } | GatewayError;
/** Is the phone online? `lastSeen`: when the gateway last heard from it (ISO); `reason` when it isn't. */
export type HealthResult = { ok: true; online: boolean; lastSeen: string | null; reason: string | null } | GatewayError;
/** A phone not heard from for this long is offline (12 Dec 2026). */
export const PHONE_SEEN_WITHIN_MS = 30 * 60 * 1000;
export interface GatewayWebhook {
  id: string;
  url: string;
  event: string;
}

export interface GatewayClient {
  send(cfg: GatewayConfig, msg: { id: string; phone: string; text: string; ttlSeconds?: number }): Promise<SendResult>;
  status(cfg: GatewayConfig, id: string): Promise<StatusResult>;
  listWebhooks(cfg: GatewayConfig): Promise<{ ok: true; hooks: GatewayWebhook[] } | GatewayError>;
  registerWebhook(cfg: GatewayConfig, hook: { url: string; event: string }): Promise<{ ok: true; id: string } | GatewayError>;
  /** Cloud / private server: GET devices (seen in the last 30 minutes); the phone itself: GET health (2xx). */
  health(cfg: GatewayConfig, now?: Date): Promise<HealthResult>;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const GATEWAY_WORDS = {
  signIn: 'The gateway refused the username or password.',
  queueFull: 'The gateway’s queue is full (is the phone online?).',
  timeout: 'The gateway didn’t answer in time.',
  notFound: 'The gateway doesn’t know this message.',
  unreachable: (code: string) => `Couldn’t reach the gateway (${code}).`,
  refused: (detail: string) => `The gateway refused the message${detail ? `: ${detail}` : ''}.`,
  status: (status: number) => `The gateway answered ${status}.`,
  notSeen: 'The phone hasn’t been online for over 30 minutes.',
  noPhone: 'No phone is connected to this account.',
} as const;

export function gatewayUrl(base: string, path: string): string {
  return `${base.trim().replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** A gateway message, short and without any number in it (runs of 6+ digits become ••••). */
function cleanDetail(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text.replace(/\+?\d[\d\s-]{5,}\d/g, '••••').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').slice(0, 120);
}

async function bodyOf(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function errorOf(status: number, body: unknown): GatewayError {
  const message = (body as { message?: unknown } | null)?.message;
  if (status === 401 || status === 403) return { ok: false, retry: true, status, reason: GATEWAY_WORDS.signIn };
  if (status === 503 && /queue/i.test(String(message ?? ''))) return { ok: false, retry: true, status, reason: GATEWAY_WORDS.queueFull };
  if (status === 404) return { ok: false, retry: false, status, notFound: true, reason: GATEWAY_WORDS.notFound };
  if (status === 429 || status >= 500) return { ok: false, retry: true, status, reason: GATEWAY_WORDS.status(status) };
  return { ok: false, retry: false, status, reason: GATEWAY_WORDS.refused(cleanDetail(message)) };
}

/** A health answer that isn't 2xx (a 404 here is a wrong address, not an unknown message). */
function healthError(status: number, body: unknown): GatewayError {
  return status === 404 ? { ok: false, retry: true, status, reason: GATEWAY_WORDS.status(404) } : errorOf(status, body);
}

function networkError(err: unknown): GatewayError {
  const e = err as { name?: string; code?: string; cause?: { code?: string } };
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return { ok: false, retry: true, reason: GATEWAY_WORDS.timeout };
  const code = e?.cause?.code ?? e?.code ?? 'network error';
  return { ok: false, retry: true, reason: GATEWAY_WORDS.unreachable(String(code)) };
}

/**
 * Security audit 1.51.1: on the live site the gateway is called through the pinned fetch — the name's addresses are
 * checked and that same address is connected to, so a name pointing inside the hosting's network is refused.
 * Off the live site (a gateway phone on the office network) the plain fetch is kept: undefined.
 */
export function gatewayFetch(production: boolean, lookup?: LookupAll): FetchLike | undefined {
  return production ? (pinnedFetch(lookup ? { lookup } : {}) as FetchLike) : undefined;
}

export function createGatewayClient(opts: { fetch?: FetchLike; timeoutMs?: number } = {}): GatewayClient {
  const doFetch: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const timeoutMs = opts.timeoutMs ?? 15_000;

  async function call(cfg: GatewayConfig, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ res: Response; body: unknown } | GatewayError> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(gatewayUrl(cfg.serverUrl, path), {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64')}`,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
        redirect: 'error',
      });
      return { res, body: await bodyOf(res) };
    } catch (err) {
      return networkError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async send(cfg, msg) {
      const r = await call(cfg, 'POST', 'messages', {
        id: msg.id,
        phoneNumbers: [msg.phone],
        textMessage: { text: msg.text },
        withDeliveryReport: true,
        ...(msg.ttlSeconds ? { ttl: msg.ttlSeconds } : {}),
      });
      if (!('res' in r)) return r;
      // 409: a message with this id is there already — an earlier try got through (the id is ours, so it is this one).
      if (r.res.status === 409) return { ok: true, state: 'Pending' };
      if (!r.res.ok) return errorOf(r.res.status, r.body);
      const state = (r.body as { state?: unknown } | null)?.state;
      return { ok: true, state: typeof state === 'string' ? state : 'Pending' };
    },
    async status(cfg, id) {
      const r = await call(cfg, 'GET', `messages/${encodeURIComponent(id)}`);
      if (!('res' in r)) return r;
      if (!r.res.ok) return errorOf(r.res.status, r.body);
      const b = r.body as { state?: unknown; recipients?: { state?: unknown; error?: unknown }[] } | null;
      const recipient = Array.isArray(b?.recipients) ? b!.recipients[0] : undefined;
      const error = typeof recipient?.error === 'string' && recipient.error ? cleanDetail(recipient.error) : null;
      return { ok: true, state: typeof b?.state === 'string' ? b.state : 'Pending', error };
    },
    async listWebhooks(cfg) {
      const r = await call(cfg, 'GET', 'webhooks');
      if (!('res' in r)) return r;
      if (!r.res.ok) return errorOf(r.res.status, r.body);
      const list = Array.isArray(r.body) ? (r.body as Record<string, unknown>[]) : [];
      return { ok: true, hooks: list.filter((h) => typeof h.url === 'string' && typeof h.event === 'string').map((h) => ({ id: String(h.id ?? ''), url: h.url as string, event: h.event as string })) };
    },
    async health(cfg, at = new Date()) {
      // The 3rd-party API of the cloud or a private server ends in /3rdparty/v1; anything else is the phone itself.
      const local = !/\/3rdparty\//i.test(`${cfg.serverUrl}/`);
      if (local) {
        const r = await call(cfg, 'GET', 'health');
        if (!('res' in r)) return r;
        if (!r.res.ok) return healthError(r.res.status, r.body);
        return { ok: true, online: true, lastSeen: at.toISOString(), reason: null };
      }
      const r = await call(cfg, 'GET', 'devices');
      if (!('res' in r)) return r;
      if (!r.res.ok) return healthError(r.res.status, r.body);
      const seen = (Array.isArray(r.body) ? (r.body as { lastSeen?: unknown }[]) : [])
        .map((d) => (typeof d.lastSeen === 'string' ? Date.parse(d.lastSeen) : NaN))
        .filter((t) => Number.isFinite(t));
      if (seen.length === 0) return { ok: true, online: false, lastSeen: null, reason: GATEWAY_WORDS.noPhone };
      const last = Math.max(...seen);
      const online = at.getTime() - last <= PHONE_SEEN_WITHIN_MS;
      return { ok: true, online, lastSeen: new Date(last).toISOString(), reason: online ? null : GATEWAY_WORDS.notSeen };
    },
    async registerWebhook(cfg, hook) {
      const r = await call(cfg, 'POST', 'webhooks', { url: hook.url, event: hook.event });
      if (!('res' in r)) return r;
      if (!r.res.ok) return errorOf(r.res.status, r.body);
      return { ok: true, id: String((r.body as { id?: unknown } | null)?.id ?? '') };
    },
  };
}
