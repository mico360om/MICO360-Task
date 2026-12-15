// Types for scripts/site-watchdog.mjs (plain JavaScript so it runs without the app's build), for its tests.
export interface Check {
  ok: boolean;
  short: string;
  detail: string | null;
}
export interface SmsSetup {
  on: boolean;
  gateways: { id: string; name: string; serverUrl: string; username: string; password: string }[];
  countries: string[];
}
export interface Recipient {
  id: string;
  email: string | null;
  phone: string | null;
}
export interface WatchState {
  v: number;
  fails: number;
  downSince: string | null;
  lastDownAlertAt: string | null;
  downAlerts: number;
  told: boolean;
  setup: { sms: SmsSetup; people: Recipient[]; at?: string } | null;
  lastAlertAt?: string | null;
  lastAlert?: string | null;
  lastCheckAt?: string;
  lastOk?: boolean;
}
export type Send = 'down' | 'still' | 'back' | 'test' | null;
export interface Db {
  query<T = Record<string, unknown>[]>(sql: string, params?: unknown[]): Promise<T>;
  end(): Promise<void>;
}
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export const FAILS_BEFORE_ALERT: number;
export const DOWN_ALERT_EVERY_MS: number;
export const MAX_DOWN_ALERTS: number;
export const HEALTH_TIMEOUT_MS: number;
export const SITE_WATCH_ID: string;
export const SMS_DIALS: Record<string, string>;
export const EMPTY_STATE: WatchState;
export function parseEnvFile(text: string): Record<string, string>;
export function loadSettings(argv: string[], env: Record<string, string | undefined>, backendDir: string): Record<string, string>;
export function openSecret(value: unknown, env: Record<string, string | undefined>): unknown;
export function countryOf(e164: string | null | undefined): string | null;
export function smsSetupFrom(settings: Record<string, unknown>): SmsSetup;
export function recipientsFrom(rows: Record<string, unknown>[], sms: SmsSetup): Recipient[];
export function checkHealth(siteUrl: string, fetchImpl?: FetchLike, timeoutMs?: number): Promise<Check>;
export function decide(prev: Partial<WatchState>, check: Pick<Check, 'ok'>, now: Date): { state: WatchState; send: Send; downSince: string | null };
export function duration(ms: number): string;
export function messages(kind: Exclude<Send, null>, ctx: { siteUrl: string; tz?: string; now: Date; downSince: string | null; short: string; detail: string | null }): { sms: string; subject: string; text: string };
export function sendSms(gateways: SmsSetup['gateways'], env: Record<string, string | undefined>, msg: { id: string; phone: string; text: string }, fetchImpl?: FetchLike): Promise<{ ok: true; gateway: SmsSetup['gateways'][number]; state: string } | { ok: false; reason: string }>;
export function sendEmail(env: Record<string, string | undefined>, to: string, subject: string, text: string, fetchImpl?: FetchLike, now?: Date): Promise<'sent' | 'failed' | 'off'>;
export function dbConfig(url: string): Record<string, unknown>;
export function openDb(url: string): Promise<Db>;
export function readSetup(db: Db): Promise<{ sms: SmsSetup; people: Recipient[] }>;
export function writeHeartbeat(db: Db, hb: Record<string, unknown>): Promise<void>;
export function readState(file: string): WatchState;
export function writeState(file: string, state: WatchState): void;
export function runOnce(opts: {
  env: Record<string, string | undefined>;
  stateFile: string;
  now?: Date;
  fetchImpl?: FetchLike;
  connect?: (url: string) => Promise<Db>;
  test?: boolean;
  log?: (m: string) => void;
}): Promise<{ ok: boolean; detail: string | null; send: Send; sms: number; smsFailed: number; email: number; emailFailed: number }>;
