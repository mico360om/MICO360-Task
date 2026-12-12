import { randomUUID } from 'node:crypto';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/http-errors';
import type { KeyValue } from '../backups/drive-connection';
import type { SecretBox } from '../settings/secret-box';
import type { GatewayConfig } from './gateway-client';
import { createSmsConfig, type SmsConfig, type SmsDetailsInput, type SmsGatewayView } from './sms-config';

/**
 * Several SMS gateways (owner, 12 Dec 2026: "Admin can add/configure multiple Gateway details. one default and remaining
 * considered as backup"). Up to 5, in order; exactly one is the Default. Each keeps the details the single gateway had
 * (sms-config: address, username, the password and optional signing key sealed with the app's secret box, its test, its
 * delivery reports), plus a name and an on/off switch. "SMS on" is the Default's switch, as it was the main gateway's.
 *
 * Sending: the Default first; if it is offline, or a send fails with an error worth retrying (no answer, 5xx — not a
 * refused sign-in), the next switched-on gateway whose last test passed, by order (sms-service).
 *
 * The list replaces `sms.gateway` (main) and `sms.gatewayBackup` (backup): the first read makes "Main phone" (id `main`,
 * the Default) and "Backup phone" (id `backup`) from them — nothing is lost, the old keys are left as they were, and the
 * SMS log's MAIN/BACKUP rows were renamed to these ids by the 20261221000200 migration.
 */
export const SMS_GATEWAYS_KEY = 'sms.gateways';
export const MAX_GATEWAYS = 5;
export const MIGRATED_NAMES = { main: 'Main phone', backup: 'Backup phone' } as const;

export const GATEWAY_WORDS = {
  tooMany: `You can add up to ${MAX_GATEWAYS} gateways.`,
  name: 'Enter a name for this gateway (up to 60 characters).',
  nameTaken: 'Another gateway has this name.',
  notFound: 'That gateway was removed.',
  deleteDefault: 'The Default gateway can’t be deleted. Make another gateway the Default first.',
  offDefault: 'The Default gateway can’t be switched off. Make another gateway the Default first.',
  defaultNotSaved: 'Save this gateway’s details first.',
} as const;

interface Entry {
  id: string;
  name: string;
  order: number;
  isDefault: boolean;
  /** The gateway's own switch (the Default is always on). */
  active: boolean;
  /** sms-config's stored details (sealed secrets), or null before they are saved. */
  details: unknown;
}
interface Doc {
  gateways: Entry[];
}

export interface GatewayListItem extends SmsGatewayView {
  id: string;
  name: string;
  order: number;
  isDefault: boolean;
  active: boolean;
}

/** A gateway the sender may use, in sending order (the Default first). */
export interface RouteGateway {
  id: string;
  name: string;
  cfg: GatewayConfig;
  isDefault: boolean;
}

export interface SmsGatewaysDeps {
  kv: KeyValue;
  /** The old single gateway's and backup phone's details (read once, to make the list). */
  legacyMain?: KeyValue;
  legacyBackup?: KeyValue;
  reminders: KeyValue;
  countries: KeyValue;
  kinds?: KeyValue;
  box: SecretBox;
  webhookUrl: string;
  production?: boolean;
  now?: () => Date;
}

const parse = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

export function createSmsGateways(deps: SmsGatewaysDeps) {
  // One change at a time (two quick clicks must not lose one).
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work);
    chain = next.catch(() => undefined);
    return next;
  };

  async function doc(): Promise<Doc> {
    const raw = parse(await deps.kv.read()) as Doc | null | undefined;
    if (raw && typeof raw === 'object' && Array.isArray(raw.gateways)) return { gateways: [...raw.gateways].sort((a, b) => a.order - b.order) };
    // First read: the old main gateway and backup phone become the list.
    const main = parse(deps.legacyMain ? await deps.legacyMain.read() : null);
    const backup = parse(deps.legacyBackup ? await deps.legacyBackup.read() : null);
    const has = (d: unknown) => !!d && typeof d === 'object' && typeof (d as { serverUrl?: unknown }).serverUrl === 'string';
    const gateways: Entry[] = [];
    if (has(main)) gateways.push({ id: 'main', name: MIGRATED_NAMES.main, order: 0, isDefault: true, active: true, details: main });
    if (has(backup)) gateways.push({ id: 'backup', name: MIGRATED_NAMES.backup, order: 1, isDefault: !has(main), active: true, details: has(main) ? { ...(backup as object), enabled: false } : backup });
    const made = { gateways };
    if (gateways.length) await deps.kv.write(made);
    return made;
  }
  const write = (d: Doc) => deps.kv.write({ gateways: d.gateways.map((g, i) => ({ ...g, order: i })) });

  /** One entry's details as a KeyValue (sms-config keeps its rules). `pick` finds the entry in the current list. */
  function entryKv(pick: (d: Doc) => Entry | undefined, create?: (d: Doc) => Entry): KeyValue {
    return {
      read: async () => pick(await doc())?.details ?? null,
      write: async (value) => {
        const d = await doc();
        let e = pick(d);
        if (!e && create) {
          e = create(d);
          d.gateways.push(e);
        }
        if (!e) throw new NotFoundError(GATEWAY_WORDS.notFound);
        e.details = JSON.parse(JSON.stringify(value));
        await write(d);
      },
      erase: async () => {
        const d = await doc();
        const e = pick(d);
        if (e) {
          e.details = null;
          await write(d);
        }
      },
    };
  }
  const configOver = (gateway: KeyValue): SmsConfig =>
    createSmsConfig({ gateway, reminders: deps.reminders, countries: deps.countries, kinds: deps.kinds, box: deps.box, webhookUrl: deps.webhookUrl, production: deps.production, now: deps.now });

  /** The Default gateway's details (SMS on, its test, reminders, countries, kinds): the settings the rest of the app reads. */
  // Saving the details with no gateway yet makes the first one, "Main phone", the Default.
  const main = configOver(
    entryKv(
      (d) => d.gateways.find((g) => g.isDefault),
      (d) => ({ id: d.gateways.some((g) => g.id === 'main') ? randomUUID().replace(/-/g, '').slice(0, 12) : 'main', name: MIGRATED_NAMES.main, order: d.gateways.length, isDefault: true, active: true, details: null }),
    ),
  );

  async function configOf(id: string): Promise<SmsConfig> {
    const d = await doc();
    if (!d.gateways.some((g) => g.id === id)) throw new NotFoundError(GATEWAY_WORDS.notFound);
    return configOver(entryKv((x) => x.gateways.find((g) => g.id === id)));
  }

  async function list(): Promise<GatewayListItem[]> {
    const d = await doc();
    const out: GatewayListItem[] = [];
    for (const g of d.gateways) {
      const v = await configOver(entryKv((x) => x.gateways.find((e) => e.id === g.id))).view();
      out.push({ ...v, id: g.id, name: g.name, order: g.order, isDefault: g.isDefault, active: g.isDefault || g.active });
    }
    return out;
  }

  function cleanName(name: unknown, d: Doc, exceptId?: string): string {
    const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
    if (!n || n.length > 60) throw new ValidationError(GATEWAY_WORDS.name);
    if (d.gateways.some((g) => g.id !== exceptId && g.name.toLowerCase() === n.toLowerCase())) throw new ValidationError(GATEWAY_WORDS.nameTaken);
    return n;
  }

  /** Add a gateway (the first becomes the Default); the details go through sms-config's rules (untested). */
  function add(input: SmsDetailsInput & { name: string }, actorId: string | null) {
    return serial(async () => {
      const d = await doc();
      if (d.gateways.length >= MAX_GATEWAYS) throw new ConflictError(GATEWAY_WORDS.tooMany, 'SMS_TOO_MANY_GATEWAYS');
      const name = cleanName(input.name, d);
      const id = randomUUID().replace(/-/g, '').slice(0, 12);
      d.gateways.push({ id, name, order: d.gateways.length, isDefault: d.gateways.length === 0, active: true, details: null });
      await write(d);
      try {
        await (await configOf(id)).save(input, actorId);
      } catch (err) {
        const again = await doc();
        await write({ gateways: again.gateways.filter((g) => g.id !== id) });
        throw err;
      }
      return (await list()).find((g) => g.id === id)!;
    });
  }

  /** Edit a gateway: its name, and/or its details (any change makes it untested; the Default's switches SMS off). */
  function edit(id: string, input: Partial<SmsDetailsInput> & { name?: string }, actorId: string | null) {
    return serial(async () => {
      const d = await doc();
      const e = d.gateways.find((g) => g.id === id);
      if (!e) throw new NotFoundError(GATEWAY_WORDS.notFound);
      let renamed = false;
      if (input.name !== undefined) {
        const name = cleanName(input.name, d, id);
        renamed = name !== e.name;
        if (renamed) {
          e.name = name;
          await write(d);
        }
      }
      let changed: string[] = [];
      let turnedOff = false;
      if (input.serverUrl !== undefined || input.username !== undefined || input.password !== undefined || input.signingKey !== undefined) {
        const cfg = await configOf(id);
        const v = await cfg.view();
        const r = await cfg.save({ serverUrl: input.serverUrl ?? v.serverUrl, username: input.username ?? v.username, password: input.password, signingKey: input.signingKey }, actorId);
        changed = r.changed;
        turnedOff = r.turnedOff;
      }
      return { gateway: (await list()).find((g) => g.id === id)!, changed: renamed ? ['name', ...changed] : changed, turnedOff };
    });
  }

  function setActive(id: string, active: boolean) {
    return serial(async () => {
      const d = await doc();
      const e = d.gateways.find((g) => g.id === id);
      if (!e) throw new NotFoundError(GATEWAY_WORDS.notFound);
      if (e.isDefault && !active) throw new ConflictError(GATEWAY_WORDS.offDefault, 'SMS_DEFAULT_GATEWAY');
      const before = e.isDefault || e.active;
      e.active = active;
      await write(d);
      return { before, after: e.isDefault || active };
    });
  }

  /**
   * Make a gateway the Default. "SMS on" moves with it while the new Default passed its test with its current details;
   * otherwise SMS goes off (turnedOff) until it is tested.
   */
  function makeDefault(id: string) {
    return serial(async () => {
      const d = await doc();
      const next = d.gateways.find((g) => g.id === id);
      if (!next) throw new NotFoundError(GATEWAY_WORDS.notFound);
      if (next.isDefault) return { turnedOff: false, from: null as string | null };
      const prev = d.gateways.find((g) => g.isDefault);
      const nextView = await (await configOf(id)).view();
      if (!nextView.configured) throw new ConflictError(GATEWAY_WORDS.defaultNotSaved, 'SMS_NOT_CONFIGURED');
      const wasOn = prev ? (await main.view()).enabled : false;
      const on = wasOn && nextView.tested;
      for (const g of d.gateways) {
        g.isDefault = g.id === id;
        if (g.details && typeof g.details === 'object') g.details = { ...(g.details as object), enabled: g.id === id ? on : false };
      }
      next.active = true;
      // The Default goes to the top; the others keep their order.
      d.gateways = [next, ...d.gateways.filter((g) => g.id !== id)];
      await write(d);
      return { turnedOff: wasOn && !on, from: prev?.name ?? null };
    });
  }

  function move(id: string, direction: 'up' | 'down') {
    return serial(async () => {
      const d = await doc();
      const i = d.gateways.findIndex((g) => g.id === id);
      if (i < 0) throw new NotFoundError(GATEWAY_WORDS.notFound);
      const j = direction === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= d.gateways.length) return list();
      [d.gateways[i], d.gateways[j]] = [d.gateways[j]!, d.gateways[i]!];
      await write(d);
      return list();
    });
  }

  function remove(id: string) {
    return serial(async () => {
      const d = await doc();
      const e = d.gateways.find((g) => g.id === id);
      if (!e) throw new NotFoundError(GATEWAY_WORDS.notFound);
      if (e.isDefault) throw new ConflictError(GATEWAY_WORDS.deleteDefault, 'SMS_DEFAULT_GATEWAY');
      await write({ gateways: d.gateways.filter((g) => g.id !== id) });
      return e.name;
    });
  }

  /** Every saved gateway's sign-in by id (status checks go to the gateway that sent the message). */
  async function configs(): Promise<Map<string, { name: string; cfg: GatewayConfig; signingKey: string | null }>> {
    const out = new Map<string, { name: string; cfg: GatewayConfig; signingKey: string | null }>();
    for (const g of (await doc()).gateways) {
      const c = configOver(entryKv((x) => x.gateways.find((e) => e.id === g.id)));
      const cfg = await c.gatewayConfig();
      if (cfg) out.set(g.id, { name: g.name, cfg, signingKey: await c.signingKey() });
    }
    return out;
  }

  /** The gateways the sender may use, in order: the Default, then switched-on gateways whose last test passed. */
  async function routing(): Promise<RouteGateway[]> {
    const items = await list();
    const cfgs = await configs();
    const out: RouteGateway[] = [];
    for (const g of [...items.filter((x) => x.isDefault), ...items.filter((x) => !x.isDefault)]) {
      const c = cfgs.get(g.id);
      if (!c) continue;
      if (!g.isDefault && !(g.active && g.tested)) continue;
      out.push({ id: g.id, name: g.name, cfg: c.cfg, isDefault: g.isDefault });
    }
    return out;
  }

  return { main, list, configOf, add, edit, setActive, makeDefault, move, remove, configs, routing };
}

export type SmsGateways = ReturnType<typeof createSmsGateways>;
