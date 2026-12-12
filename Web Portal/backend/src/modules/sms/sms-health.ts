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
 * Messages the gateway accepted but the phone hasn't sent for 15 minutes are counted as a warning (shown with the
 * status), not a bell.
 */

export const SMS_HEALTH_KEY = 'sms.health';
export const HEALTH_EVERY_MS = 15 * 60 * 1000;
/** Accepted by the gateway, still not sent by the phone after this: a warning. */
export const STUCK_AFTER_MS = 15 * 60 * 1000;

export type GatewayRole = 'main' | 'backup';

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

export interface SmsHealthView {
  main: GatewayHealth;
  /** null: no backup phone saved. */
  backup: GatewayHealth | null;
  /** Messages accepted but not sent by the phone for over 15 minutes. */
  stuck: number;
  checkedAt: string | null;
}

export const SMS_HEALTH_WORDS = {
  offlineTitle: (which: GatewayRole[], hasBackup: boolean) =>
    which.length > 1 ? 'SMS phones are offline' : which[0] === 'backup' ? 'Backup SMS phone is offline' : hasBackup ? 'Main SMS phone is offline' : 'SMS phone is offline',
  offlineBody: (reason: string, viaBackup: boolean) => `${reason} ${viaBackup ? 'Messages go through the backup phone until it is back.' : 'Messages wait until it is back.'}`,
  backTitle: (which: GatewayRole, hasBackup: boolean) => (which === 'backup' ? 'Backup SMS phone is back online' : hasBackup ? 'Main SMS phone is back online' : 'SMS phone is back online'),
  backBody: 'SMS alerts are going out again.',
} as const;

const UNCHECKED: GatewayHealth = { online: null, since: null, lastSeen: null, reason: null, checkedAt: null };

export interface SmsHealthDeps {
  kv: KeyValue;
  now?: () => Date;
  isOn: () => Promise<boolean>;
  /** The saved gateways' sign-ins (null: not saved, or unreadable). */
  gateways: () => Promise<{ main: GatewayConfig | null; backup: GatewayConfig | null }>;
  gateway: Pick<GatewayClient, 'health'>;
  /** Messages accepted before `before` that the phone hasn't sent. */
  stuckCount: (before: Date) => Promise<number>;
  /** A bell to every active administrator. */
  notifyAdmins: (title: string, body: string) => Promise<void>;
}

interface Stored {
  main?: GatewayHealth;
  backup?: GatewayHealth | null;
  stuck?: number;
  checkedAt?: string | null;
}

export function createSmsHealth(deps: SmsHealthDeps) {
  const now = deps.now ?? (() => new Date());

  async function stored(): Promise<Stored> {
    let raw = await deps.kv.read();
    // MariaDB keeps JSON as text: it may come back as a string.
    if (typeof raw === 'string') {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = null;
      }
    }
    return raw && typeof raw === 'object' ? (raw as Stored) : {};
  }

  async function view(): Promise<SmsHealthView> {
    const s = await stored();
    const { backup } = await deps.gateways();
    return { main: { ...UNCHECKED, ...(s.main ?? {}) }, backup: backup ? { ...UNCHECKED, ...(s.backup ?? {}) } : null, stuck: s.stuck ?? 0, checkedAt: s.checkedAt ?? null };
  }

  async function probe(cfg: GatewayConfig, before: GatewayHealth, at: Date): Promise<GatewayHealth> {
    const r = await deps.gateway.health(cfg, at);
    const online = r.ok ? r.online : false;
    const reason = r.ok ? r.reason : r.reason;
    const lastSeen = r.ok ? (r.lastSeen ?? before.lastSeen) : before.lastSeen;
    const changed = before.online !== online;
    return { online, since: changed ? at.toISOString() : (before.since ?? at.toISOString()), lastSeen, reason: online ? null : reason, checkedAt: at.toISOString() };
  }

  /** Ask now (the sweep's turn, or "Check now"); bells on a change. */
  async function check(): Promise<SmsHealthView> {
    const at = now();
    const s = await stored();
    const cfgs = await deps.gateways();
    const prevMain = { ...UNCHECKED, ...(s.main ?? {}) };
    const prevBackup = { ...UNCHECKED, ...(s.backup ?? {}) };
    const main = cfgs.main ? await probe(cfgs.main, prevMain, at) : prevMain;
    const backup = cfgs.backup ? await probe(cfgs.backup, prevBackup, at) : null;
    const stuck = await deps.stuckCount(new Date(at.getTime() - STUCK_AFTER_MS));
    await deps.kv.write({ main, backup, stuck, checkedAt: at.toISOString() } satisfies Stored);

    // An unchecked phone counts as online: its first offline answer is an outage.
    const wentOff = (prev: GatewayHealth, next: GatewayHealth | null) => !!next && next.online === false && prev.online !== false;
    const cameBack = (prev: GatewayHealth, next: GatewayHealth | null) => !!next && next.online === true && prev.online === false;
    const hasBackup = !!cfgs.backup;
    const off: GatewayRole[] = [];
    if (cfgs.main && wentOff(prevMain, main)) off.push('main');
    if (backup && wentOff(prevBackup, backup)) off.push('backup');
    if (off.length) {
      // Both offline now (one went off earlier): one bell that says so.
      const bothOff = main.online === false && backup?.online === false;
      const which: GatewayRole[] = bothOff ? ['main', 'backup'] : off;
      const reason = (which.includes('main') ? main.reason : backup?.reason) ?? '';
      const viaBackup = which.length === 1 && which[0] === 'main' && backup?.online === true;
      await deps.notifyAdmins(SMS_HEALTH_WORDS.offlineTitle(which, hasBackup), SMS_HEALTH_WORDS.offlineBody(reason, viaBackup));
    }
    if (cfgs.main && cameBack(prevMain, main)) await deps.notifyAdmins(SMS_HEALTH_WORDS.backTitle('main', hasBackup), SMS_HEALTH_WORDS.backBody);
    if (backup && cameBack(prevBackup, backup)) await deps.notifyAdmins(SMS_HEALTH_WORDS.backTitle('backup', hasBackup), SMS_HEALTH_WORDS.backBody);
    return view();
  }

  /** The sweep's turn: every 15 minutes while SMS alerts are on. */
  async function maybeCheck(): Promise<void> {
    if (!(await deps.isOn())) return;
    const s = await stored();
    if (s.checkedAt && now().getTime() - Date.parse(s.checkedAt) < HEALTH_EVERY_MS) return;
    await check();
  }

  /** The last check said this phone is offline (for sending through the backup). */
  async function isOffline(role: GatewayRole): Promise<boolean> {
    const s = await stored();
    return (role === 'main' ? s.main : s.backup)?.online === false;
  }

  return { view, check, maybeCheck, isOffline };
}

export type SmsHealth = ReturnType<typeof createSmsHealth>;
