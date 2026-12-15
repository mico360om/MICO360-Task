import { HttpError, ValidationError } from '../../lib/http-errors';
import type { KeyValue } from '../backups/drive-connection';
import {
  ALERT_EVERY_MS,
  WINDOW_MS,
  errorPileUp,
  parseSiteAlertSettings,
  readSiteAlertSettings,
  watchdogView,
  type ErrorWindowFacts,
  type LastAlerts,
  type PileUpAlert,
  type SiteAlertSettings,
  type SiteWatchRow,
  type WatchdogView,
} from './site-alert-rules';

/** One alert for every active administrator: `key` makes each SMS once per person (the System alerts' dedupe). */
export type SiteAlertDelivery = PileUpAlert & { key: string };

/** A test alert's channels: what happened to the SMS and to the email. */
export interface TestOutcome {
  sms: 'sent' | 'failed' | 'blocked' | 'off' | 'no-number';
  smsReason?: string | null;
  email: 'sent' | 'failed' | 'off' | 'no-email';
}

export interface SiteAlertsView {
  settings: SiteAlertSettings;
  watchdog: WatchdogView;
  /** When each kind of error alert last went out (ISO). */
  lastAlerts: LastAlerts;
  /** Where alerts can go now: SMS on with System alerts on, email set up. */
  channels: { sms: boolean; email: boolean };
}

export interface SiteAlertsDeps {
  settings: KeyValue;
  state: KeyValue;
  errors(since: Date, newSince: Date): Promise<ErrorWindowFacts>;
  watch(): Promise<SiteWatchRow | null>;
  deliver(alert: SiteAlertDelivery): Promise<void>;
  channels(): Promise<{ sms: boolean; email: boolean }>;
  test(userId: string): Promise<TestOutcome>;
  now?: () => Date;
}

/** "Send test alert": once every 30 seconds per administrator (a double click never sends two). */
export const TEST_EVERY_MS = 30 * 1000;

class TooSoonError extends HttpError {
  constructor() {
    super('A test alert was just sent. Please wait half a minute before sending another.', 'TOO_SOON', 429);
  }
}

/** The test's result in one plain sentence for the card. */
export function testSummary(o: TestOutcome): string {
  const smsOk = o.sms === 'sent';
  const emailOk = o.email === 'sent';
  if (o.sms === 'off' && o.email === 'off') return 'Nothing was sent: SMS is off and email isn’t set up on this server.';
  const why: string[] = [];
  if (!smsOk) {
    why.push(
      {
        failed: `SMS failed${o.smsReason ? `: ${o.smsReason.replace(/[.]+$/, '')}` : ''}.`,
        blocked: 'No SMS: your number’s country isn’t allowed in System Settings → SMS.',
        off: 'No SMS: SMS alerts or their System alerts are off (System Settings → SMS).',
        'no-number': 'No SMS: add your mobile number and switch on SMS and System alerts in Settings → SMS alerts.',
        sent: '',
      }[o.sms],
    );
  }
  if (!emailOk) {
    why.push({ failed: 'The email failed to send.', off: 'No email: email isn’t set up on this server.', 'no-email': 'No email: your account has no email address.', sent: '' }[o.email]);
  }
  if (smsOk && emailOk) return 'Test alert sent by SMS and email. Check your phone and inbox.';
  if (smsOk) return `Test alert sent by SMS. ${why.join(' ')}`;
  if (emailOk) return `Test alert sent by email. ${why.join(' ')}`;
  return `Nothing was sent. ${why.join(' ')}`;
}

const readLast = (raw: unknown): LastAlerts => {
  let v = raw;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      v = null;
    }
  }
  const last = v && typeof v === 'object' ? (v as { last?: unknown }).last : null;
  if (!last || typeof last !== 'object') return {};
  const out: LastAlerts = {};
  for (const k of ['new', 'server', 'any'] as const) {
    const at = (last as Record<string, unknown>)[k];
    if (typeof at === 'string' && Number.isFinite(Date.parse(at))) out[k] = at;
  }
  return out;
};

export function createSiteAlerts(deps: SiteAlertsDeps) {
  const now = deps.now ?? (() => new Date());
  const tested = new Map<string, number>();

  async function settings(): Promise<SiteAlertSettings> {
    return readSiteAlertSettings(await deps.settings.read());
  }

  /** Every 5 minutes (one server at a time): errors piling up → one alert to the administrators. */
  async function sweep(): Promise<SiteAlertDelivery | null> {
    const s = await settings();
    if (!s.on) return null;
    const at = now();
    const facts = await deps.errors(new Date(at.getTime() - WINDOW_MS), new Date(at.getTime() - ALERT_EVERY_MS));
    const last = readLast(await deps.state.read());
    const alert = errorPileUp(s, facts, last, at);
    if (!alert) return null;
    // Written first: a delivery that fails is not tried again every 5 minutes (the SMS outbox retries its own rows).
    const next: LastAlerts = { ...last };
    for (const k of alert.kinds) next[k] = at.toISOString();
    await deps.state.write({ last: next });
    const delivery: SiteAlertDelivery = { ...alert, key: `errors:${alert.kinds.join('+')}:${at.getTime()}` };
    await deps.deliver(delivery);
    return delivery;
  }

  async function view(): Promise<SiteAlertsView> {
    const [s, row, state, channels] = await Promise.all([settings(), deps.watch(), deps.state.read(), deps.channels()]);
    return { settings: s, watchdog: watchdogView(row, now()), lastAlerts: readLast(state), channels };
  }

  async function save(input: unknown): Promise<SiteAlertsView> {
    const parsed = parseSiteAlertSettings(input);
    if (!parsed.ok) throw new ValidationError(parsed.message);
    await deps.settings.write(parsed.value);
    return view();
  }

  async function sendTest(userId: string): Promise<TestOutcome & { summary: string }> {
    const t = now().getTime();
    const last = tested.get(userId);
    if (last !== undefined && t - last < TEST_EVERY_MS) throw new TooSoonError();
    tested.set(userId, t);
    const outcome = await deps.test(userId);
    return { ...outcome, summary: testSummary(outcome) };
  }

  return { settings, sweep, view, save, sendTest };
}

export type SiteAlerts = ReturnType<typeof createSiteAlerts>;
