import 'dotenv/config';
import { z } from 'zod';
import '../lib/zod-messages';

const EnvShape = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  // Interface to listen on: 0.0.0.0 (all, the default) or 127.0.0.1 (this computer only).
  HOST: z.string().default('0.0.0.0'),
  API_BASE_URL: z.string().url().default('http://localhost:4000'),
  DATABASE_URL: z.string().min(1),
  TEST_DATABASE_URL: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  // Proxies trusted for the client IP (see parseTrustProxy). 'loopback' fits nginx on the same host.
  TRUST_PROXY: z.string().default('loopback'),
  // Requests per minute per signed-in user (per IP when signed out), and per IP for sign-in routes.
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  JWT_ACCESS_SECRET: z.string().min(8),
  JWT_REFRESH_SECRET: z.string().min(8),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  // 30-day refresh token: clients stay signed in for a month via silent refresh (no repeated logins).
  JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 30),
  ACCOUNT_LOCK_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  // Minutes a lock lasts after ACCOUNT_LOCK_MAX_ATTEMPTS failures; each further failure doubles it (max 24 h).
  ACCOUNT_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
  // Key for secrets stored in the database (AI provider API keys). Optional: without it a key is
  // derived from JWT_ACCESS_SECRET, so set it before rotating that secret. Use 32+ random characters.
  SECRETS_ENCRYPTION_KEY: z.string().optional().default(''),
  // 1.23.29 private file links (task and chat files): optional. Blank = a key made from JWT_ACCESS_SECRET for
  // file links alone; changing either ends every file link at once (lists made afterwards carry new ones).
  FILE_LINK_SECRET: z.string().optional().default(''),
  // Testing only: how long a file link lasts, in minutes (5 to 1800). Default 1800 = 30 hours (a link given
  // in a 6-hour block works 24–30 hours).
  FILE_LINK_MINUTES: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.coerce.number().int().min(5).max(1800).default(1800)),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  OTP_LENGTH: z.coerce.number().int().min(4).max(10).default(6),
  PASSWORD_RESET_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  APP_URL: z.string().url().default('http://localhost:5173'),
  // WhatsApp (15 Dec 2026): Meta's Graph API (the WhatsApp Business Cloud API). Only tests change it (a fake Meta server).
  WHATSAPP_GRAPH_URL: z.string().url().default('https://graph.facebook.com/v21.0'),
  // Weather (16 Dec 2026): Open-Meteo's forecast and city-search addresses (free, no key). Only tests change them (a
  // local stub server): tests and e2e never call the real service.
  WEATHER_FORECAST_URL: z.string().url().default('https://api.open-meteo.com'),
  WEATHER_GEOCODING_URL: z.string().url().default('https://geocoding-api.open-meteo.com'),
  // How long a reading is kept before Open-Meteo is asked again (seconds; the e2e test uses a few).
  WEATHER_CACHE_SECONDS: z.coerce.number().int().min(1).max(86_400).default(900),
  // Sign in as (12 Dec 2026): how long an administrator's session as someone lasts, in seconds (30 to 3600).
  // Default and most: one hour. Shorter only for tests.
  IMPERSONATION_SECONDS: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.coerce.number().int().min(30).max(3600).default(3600)),
  SENTRY_DSN: z.string().optional().default(''),
  MAILJET_API_KEY: z.string().optional().default(''),
  MAILJET_SECRET_KEY: z.string().optional().default(''),
  MAILJET_SMTP_HOST: z.string().default('in-v3.mailjet.com'),
  MAILJET_SMTP_PORT: z.coerce.number().int().default(25),
  MAIL_FROM: z.string().default('MICO360 Tasks <no-reply@mico360.example>'),
  MAILJET_WEBHOOK_TOKEN: z.string().optional().default(''),
  // Phone push (FCM HTTP v1): a Firebase service-account key, inline JSON or a file path.
  // Push stays off while neither is set.
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional().default(''),
  FCM_SERVICE_ACCOUNT_FILE: z.string().optional().default(''),
  /** 1.28 tests only: host:port of a local stand-in push service a subscription may name (ignored in production). */
  WEB_PUSH_TEST_HOSTS: z.string().optional().default(''),
  // Email branding (used by all templates; safe defaults for local dev).
  COMPANY_NAME: z.string().default('MICO360'),
  PRODUCT_NAME: z.string().default('MICO360 Tasks'),
  SUPPORT_EMAIL: z.string().default('info@mico360.example'),
  COMPANY_WEBSITE_URL: z.string().default('https://mico360.example'),
  COMPANY_ADDRESS: z.string().default('MICO360, Muscat, Sultanate of Oman'),
  EMAIL_LOGO_URL: z.string().optional().default(''),
  /** Development only: save every email as files in this folder instead of sending it (ignored in production). */
  EMAIL_OUTBOX_DIR: z.string().optional().default(''),
  // IANA time zone treated as the company's single source of truth for date/time display.
  COMPANY_TIMEZONE: z.string().default('Asia/Muscat'),
  // Optional link for the web app's "Download for Android" button (e.g. a Play Store or file URL).
  ANDROID_APP_URL: z.string().optional().default(''),
  UPLOAD_DIR: z.string().default('uploads'),
  // Training Center files (private: served only after the course's audience check); blank =
  // `training-files` beside UPLOAD_DIR. Never inside UPLOAD_DIR, which the website serves to anyone.
  TRAINING_FILES_DIR: z.string().optional().default(''),
  // Monthly reports: the files attached to reports (private: served only to the report's people); blank =
  // `monthly-report-files` beside UPLOAD_DIR. Never inside UPLOAD_DIR or WEB_ROOT.
  MONTHLY_REPORT_FILES_DIR: z.string().optional().default(''),
  // Learning Hub: the first-time tour opens on its own for new accounts ('on', the default) or never
  // ('off': test servers, whose new accounts would meet its full-screen layer; anyone can still replay it).
  TRAINING_TOUR_AUTO: z
    .string()
    .optional()
    .transform((v) => (v ?? '').trim().toLowerCase() || 'on')
    .pipe(z.enum(['on', 'off'])),
  // 1.24 two-step sign-in for administrators and (12 Dec 2026) company Managers: on by default (no setting needed). 'off' (also false / 0 / no)
  // is the break-glass switch for a dead email service: an Error-log warning at start-up and a red banner
  // for administrators while it is off. Anything else keeps it on (a typo never switches security off).
  ADMIN_TWO_STEP: z
    .string()
    .optional()
    .transform((v): 'on' | 'off' => (['off', 'false', '0', 'no'].includes((v ?? '').trim().toLowerCase()) ? 'off' : 'on')),
  // Folder for the hosted Android app (MICO360-Tasks.apk) that deploys keep; blank = `downloads`
  // beside UPLOAD_DIR. Served at /downloads/MICO360-Tasks.apk before any copy in WEB_ROOT.
  DOWNLOADS_DIR: z.string().optional().default(''),
  // Built web app (Web Portal/frontend/dist) to serve from this server. Blank when a reverse proxy
  // (nginx / LiteSpeed) serves it, as on Hostinger; the self-contained Windows server sets it.
  WEB_ROOT: z.string().optional().default(''),
  UPLOAD_MAX_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  UPLOAD_MAX_TOTAL_BYTES_PER_TASK: z.coerce.number().int().positive().default(50 * 1024 * 1024),
  UPLOAD_ALLOWED_MIME: z
    .string()
    // Office files in their modern, macro-free formats (.docx/.xlsx/.pptx) — never the old .doc/.xls/.ppt.
    .default('image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain,text/csv,application/zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation'),
  // Calendar integration (18 Dec 2026): pasted calendar links on private / internal addresses (and plain http to them)
  // are refused unless 'true' — for a test server's own stand-in calendar only. Ignored when NODE_ENV=production.
  CALENDAR_LINKS_ALLOW_PRIVATE_HOSTS: z
    .string()
    .default('false')
    .transform((v) => ['true', '1', 'yes'].includes(v.trim().toLowerCase())),
  // AI providers on private / internal addresses (e.g. Ollama on localhost) are refused unless 'true'.
  AI_ALLOW_PRIVATE_HOSTS: z
    .string()
    .default('false')
    .transform((v) => ['true', '1', 'yes'].includes(v.trim().toLowerCase())),
  // Nightly backups (docs/BACKUPS.md). Where the copies are kept: a private folder, never one the
  // website serves; blank = `backups` beside UPLOAD_DIR, outside the app folder, so deploys keep it.
  BACKUP_DIR: z.string().optional().default(''),
  // When set (16+ characters), every copy is encrypted with it. Keep it somewhere safe OFF this server:
  // without it no encrypted copy can ever be restored. Spaces around it are not part of it (the
  // restore tool reads it the same way).
  BACKUP_ENCRYPTION_KEY: z.string().trim().optional().default(''),
  // The nightly copy. Blank = on in production (the Hostinger site and the Windows server both run
  // with NODE_ENV=production), off on development, QA and test servers — whose copies would land in
  // the repository. 'true' / 'false' says otherwise. "Back up now" works either way.
  BACKUP_NIGHTLY: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? null : !['false', '0', 'no', 'off'].includes(v.trim().toLowerCase()))),
  // System Settings (and one email) warn when the backup copies kept on the server take more than
  // this many GB in all. Blank = 5.
  BACKUP_WARN_GB: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.coerce.number().positive().max(1_000_000).default(5)),
  // Google Drive copies of the backups: the OAuth client made once in Google Cloud (docs/BACKUPS.md).
  // Blank = no Google Drive. The redirect address defaults to API_BASE_URL/api/v1/backups/google/callback.
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
  GOOGLE_REDIRECT_URI: z.string().optional().default(''),
  /** Development and tests only: a stand-in for Google's servers (ignored in production). */
  BACKUP_GOOGLE_TEST_BASE_URL: z.string().optional().default(''),
  // Per-user AI request budget.
  AI_USER_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(10),
  AI_USER_REQUESTS_PER_DAY: z.coerce.number().int().positive().default(200),
  /**
   * Development and tests only (ignored in production): the waits before AI work running in the
   * background tries again, in ms ("2000,2000,2000"); empty = 30 s, 2 min, 5 min (1.22 §10).
   */
  AI_JOB_RETRY_DELAYS_MS: z.string().optional().default(''),
  /** Development and tests only (ignored in production): how often the automatic rules' overdue / due-soon check runs, in ms; empty = hourly. */
  RULES_SWEEP_EVERY_MS: z.string().optional().default(''),
  // 1.23 automatic Teams links (docs/microsoft-teams-setup.md): the app registered in Microsoft Entra.
  // Without MS_CLIENT_ID, MS_CLIENT_SECRET, MS_TENANT_ID and MS_TOKEN_KEY the feature is hidden everywhere.
  MS_CLIENT_ID: z.string().optional().default(''),
  MS_CLIENT_SECRET: z.string().optional().default(''),
  // The Directory (tenant) ID — or "organizations" for several companies' tenants (MS_ALLOWED_TENANTS lists them).
  MS_TENANT_ID: z.string().optional().default(''),
  MS_ALLOWED_TENANTS: z.string().optional().default(''),
  // 32 random bytes as base64: seals each person's Microsoft refresh token in the database.
  MS_TOKEN_KEY: z.string().optional().default(''),
  // Blank: API_BASE_URL/api/v1/integrations/microsoft/callback (it must match the redirect URI in Entra).
  MS_REDIRECT_URI: z.string().optional().default(''),
  /** Tests and local checks: a stand-in for Microsoft (blank = Microsoft's own; https only in production). */
  MS_LOGIN_BASE_URL: z.string().optional().default(''),
  MS_GRAPH_BASE_URL: z.string().optional().default(''),
});

/** Every setting the app reads, by name (a locked backup copy keeps those that are set: modules/backups/hosting-settings.ts). */
export const ENV_NAMES: readonly string[] = Object.keys(EnvShape.shape);

const EnvSchema = EnvShape.transform((env) => ({ ...env, BACKUP_NIGHTLY: env.BACKUP_NIGHTLY ?? env.NODE_ENV === 'production' }));

export type Env = z.infer<typeof EnvSchema>;

/** 1.22: the background AI work's retry waits from AI_JOB_RETRY_DELAYS_MS (never in production); undefined = the defaults. */
export function aiJobRetryDelays(env: Pick<Env, 'NODE_ENV' | 'AI_JOB_RETRY_DELAYS_MS'>): number[] | undefined {
  if (env.NODE_ENV === 'production' || !env.AI_JOB_RETRY_DELAYS_MS.trim()) return undefined;
  const waits = env.AI_JOB_RETRY_DELAYS_MS.split(',').map((x) => Number(x.trim()));
  return waits.length && waits.every((w) => Number.isInteger(w) && w >= 0) ? waits : undefined;
}

/** Automatic rules (15 Dec 2026): the overdue / due-soon check's interval from RULES_SWEEP_EVERY_MS (never in production); undefined = hourly. */
export function rulesSweepEvery(env: Pick<Env, 'NODE_ENV' | 'RULES_SWEEP_EVERY_MS'>): number | undefined {
  if (env.NODE_ENV === 'production' || !env.RULES_SWEEP_EVERY_MS.trim()) return undefined;
  const ms = Number(env.RULES_SWEEP_EVERY_MS.trim());
  return Number.isInteger(ms) && ms >= 1000 ? ms : undefined;
}

/**
 * Parse TRUST_PROXY into Fastify's `trustProxy` option: 'true'/'false', a hop count ('1'),
 * or a comma-separated list of IPs / CIDRs / proxy-addr names ('loopback', 'uniquelocal').
 */
export function parseTrustProxy(value: string): boolean | number | string | string[] {
  const v = value.trim();
  if (v === '' || v === 'false') return false;
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  const list = v.split(',').map((s) => s.trim()).filter(Boolean);
  return list.length === 1 ? list[0]! : list;
}

/** Parse and validate an environment object, throwing a readable error if invalid. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  // A stand-in for Google's servers is for development and tests only.
  if (parsed.data.NODE_ENV === 'production') parsed.data.BACKUP_GOOGLE_TEST_BASE_URL = '';
  // Production secret hardening: fail fast on weak / placeholder / re-used JWT secrets so a
  // deployment can't ship with dev defaults after a key rotation (T19 security).
  if (parsed.data.NODE_ENV === 'production') {
    const weak: string[] = [];
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      const v = parsed.data[key];
      if (v.length < 32) weak.push(`${key} must be at least 32 characters in production`);
      if (/dev|test|secret|change ?me|placeholder|example/i.test(v)) weak.push(`${key} looks like a placeholder — set a strong random value`);
    }
    if (parsed.data.JWT_ACCESS_SECRET === parsed.data.JWT_REFRESH_SECRET) {
      weak.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
    }
    const secretsKey = parsed.data.SECRETS_ENCRYPTION_KEY.trim();
    if (secretsKey && secretsKey.length < 32) weak.push('SECRETS_ENCRYPTION_KEY must be at least 32 characters in production');
    const fileKey = parsed.data.FILE_LINK_SECRET.trim();
    if (fileKey && fileKey.length < 32) weak.push('FILE_LINK_SECRET must be at least 32 characters in production');
    if (weak.length) throw new Error(`Insecure production secrets:\n${weak.map((w) => `  - ${w}`).join('\n')}`);
  }
  return parsed.data;
}

let cached: Env | null = null;
export function getEnv(): Env {
  if (!cached) cached = loadEnv();
  return cached;
}
