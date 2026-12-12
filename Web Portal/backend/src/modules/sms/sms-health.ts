import type { KeyValue } from '../backups/drive-connection';
import type { GatewayClient, GatewayConfig } from './gateway-client';

/**
 * SMS alerts: is the gateway phone online? (owner, 12 Dec 2026)
 *
 * While SMS alerts are on, the SMS sweep (one server at a time) asks each saved gateway every 15 minutes — the cloud or
 * a private server for its phones' last contact (GET devices, offline after 30 minutes), the phone itself for GET
 * health. The state is kept in system_settings (`sms.health`). Administrators get one bell when a phone goes offline
 * and one when it is back — never one every 15 minutes. "Check now" on System Settings → SMS checks at once.
 *
 * Several gateways (12 Dec 2026): each switched-on saved gateway is checked; the bells name it ("SMS phone 'Site phone'
 * is offline"), and when every one is offline there is one bell, "All SMS phones are offline".
 *
 * Messages the gateway accepted but the phone hasn't sent for 15 minutes are counted as a warning (shown with the
 * status), not a bell.
 */

export const SMS_HEALTH_KEY = 'sms.health';
export const HEALTH_EVERY_MS = 15 * 60 * 1000;
/** Accepted by the gateway, still not sent by the phone after this: a warning. */
export const STUCK_AFTER_MS = 15 * 60 * 1000;

export interface GatewayHealth {
  /** null: not checked yet. */
  online: boolean | null;
  /** When it went offline (or came online). */
  since: string | null;
  /** When the gateway last heard from the phone. */
  lastSeen: string | null;
  reason: string | null;
  checkedAt: string | null;
}

/** A gateway as the health check sees it: switched on and saved (cfg), and whether it may send (Default, or tested). */
export interface HealthGateway {
  id: string;
  name: string;
  isDefault: boolean;
  cfg: GatewayConfig | null;
  /** The sender may use it (the Default, or switched on with a passed test). */
  usable: boolean;
}

export interface GatewayHealthItem extends GatewayHealth {
  id: string;
  name: string;
  isDefault: boolean;
  usable: boolean;
}

export interface SmsHealthView {
  /** Every switched-on saved gateway, in order (the Default first). */
  gateways: GatewayHealthItem[];
  /** The Default's (kept for the parts that ask about "the phone"). */
  main: GatewayHealth;
  /** Messages accepted but not sent by the phone for over 15 minutes. */
  stuck: number;
  checkedAt: string | null;
}

export const SMS_HEALTH_WORDS = {
  offlineTitle: (name: string) => `SMS phone '${name}' is offline`,
  allOfflineTitle: 'All SMS phones are offline',
  offlineBody: (reason: string, via: string | null) => `${reason} ${via ? `Messages go through '${via}' until it is back.` : 'Messages wait until it is back.'}`.trim(),
  allOfflineBody: (reason: string) => `${reason} Messages wait until one is back.`.trim(),
  backTitle: (name: string) => `SMS phone '${name}' is back online`,
  backBody: 'SMS alerts are going out again.',
} as const;

const UNCHECKED: GatewayHealth = { online: null, since: null, lastSeen: null, reason: null, checkedAt: null };

export interface SmsHealthDeps {
  kv: KeyValue;
  now?: () => Date;
  isOn: () => Promise<boolean>;
  /** The switched-on saved gateways, in order (sms-gateways). */
  gateways: () => Promise<HealthGateway[]>;
  gateway: Pick<GatewayClient, 'health'>;
  /** Messages accepted before `before` that the phone hasn't sent. */
  stuckCount: (before: Date) => Promise<number>;
  /** A bell to every active administrator. */
  notifyAdmins: (title: string, body: string) => Promise<void>;
}

interface Stored {
  byId?: Record<string, GatewayHealth>;
  /** Before several gateways: the main phone's and the backup phone's (read as the gateways main and backup). */
  main?: GatewayHealth;
  backup?: GatewayHealth | null;
  stuck?: number;
  checkedAt?: string | null;
}

export function createSmsHealth(deps: SmsHealthDeps) {
  const now = deps.now ?? (() => new Date());

  async function stored(): Promise<Stored & { byId: Record<string, GatewayHealth> }> {
    let raw = await deps.kv.read();
    // MariaDB keeps JSON as text: it may come back as a string.
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = null;
      }
    }
    const s = raw && typeof raw === 'object' ? (raw as Stored) : {};
    const byId = s.byId ?? { ...(s.main ? { main: s.main } : {}), ...(s.backup ? { backup: s.backup } : {}) };
    return { ...s, byId };
  }

  const item = (g: HealthGateway, h: GatewayHealth | undefined): GatewayHealthItem => ({ ...UNCHECKED, ...(h ?? {}), id: g.id, name: g.name, isDefault: g.isDefault, usable: g.usable });

  async function view(): Promise<SmsHealthView> {
    const s = await stored();
    const list = (await deps.gateways()).filter((g) => g.cfg);
    const gateways = list.map((g) => item(g, s.byId[g.id]));
    const def = gateways.find((g) => g.isDefault);
    return { gateways, main: def ? { online: def.online, since: def.since, lastSeen: def.lastSeen, reason: def.reason, checkedAt: def.checkedAt } : { ...UNCHECKED }, stuck: s.stuck ?? 0, checkedAt: s.checkedAt ?? null };
  }

  async function probe(cfg: GatewayConfig, before: GatewayHealth, at: Date): Promise<GatewayHealth> {
    const r = await deps.gateway.health(cfg, at);
    const online = r.ok ? r.online : false;
    const reason = r.reason;
    const lastSeen = r.ok ? (r.lastSeen ?? before.lastSeen) : before.lastSeen;
    const changed = before.online !== online;
    return { online, since: changed ? at.toISOString() : (before.since ?? at.toISOString()), lastSeen, reason: online ? null : reason, checkedAt: at.toISOString() };
  }

  /** Ask now (the sweep's turn, or "Check now"); bells on a change. */
  async function check(): Promise<SmsHealthView> {
    const at = now();
    const s = await stored();
    const list = (await deps.gateways()).filter((g) => g.cfg);
    const prev = new Map(list.map((g) => [g.id, { ...UNCHECKED, ...(s.byId[g.id] ?? {}) }]));
    const next = new Map<string, GatewayHealth>();
    for (const g of list) next.set(g.id, await probe(g.cfg!, prev.get(g.id)!, at));
    const stuck = await deps.stuckCount(new Date(at.getTime() - STUCK_AFTER_MS));
    await deps.kv.write({ byId: Object.fromEntries(next), stuck, checkedAt: at.toISOString() } satisfies Stored);

    // An unchecked phone counts as online: its first offline answer is an outage.
    const wentOff = list.filter((g) => next.get(g.id)!.online === false && prev.get(g.id)!.online !== false);
    const cameBack = list.filter((g) => next.get(g.id)!.online === true && prev.get(g.id)!.online === false);
    if (wentOff.length) {
      if (list.length > 1 && list.every((g) => next.get(g.id)!.online === false)) {
        await deps.notifyAdmins(SMS_HEALTH_WORDS.allOfflineTitle, SMS_HEALTH_WORDS.allOfflineBody(next.get(wentOff[0]!.id)!.reason ?? ''));
      } else {
        for (const g of wentOff) {
          const via = list.find((o) => o.id !== g.id && o.usable && next.get(o.id)!.online === true)?.name ?? null;
          await deps.notifyAdmins(SMS_HEALTH_WORDS.offlineTitle(g.name), SMS_HEALTH_WORDS.offlineBody(next.get(g.id)!.reason ?? '', via));
        }
      }
    }
    for (const g of cameBack) await deps.notifyAdmins(SMS_HEALTH_WORDS.backTitle(g.name), SMS_HEALTH_WORDS.backBody);
    return view();
  }

  /** The sweep's turn: every 15 minutes while SMS alerts are on. */
  async function maybeCheck(): Promise<void> {
    if (!(await deps.isOn())) return;
    const s = await stored();
    if (s.checkedAt && now().getTime() - Date.parse(s.checkedAt) < HEALTH_EVERY_MS) return;
    await check();
  }

  /** The last check said this gateway's phone is offline (the sender then tries the next one). */
  async function isOffline(id: string): Promise<boolean> {
    return (await stored()).byId[id]?.online === false;
  }

  /** A gateway the sender may use is online now (the sign-in code by SMS is offered only then). */
  async function anyOnline(): Promise<boolean> {
    return (await view()).gateways.some((g) => g.usable && g.online === true);
  }

  return { view, check, maybeCheck, isOffline, anyOnline };
}

export type SmsHealth = ReturnType<typeof createSmsHealth>;
