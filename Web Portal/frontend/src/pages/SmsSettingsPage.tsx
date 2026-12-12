import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { smsApi, type SmsGatewayHealth, type SmsGatewayView, type SmsReminderSettings } from '../api/sms';
import { clockText } from '../lib/day-words';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { Button } from '../components/ui/Button';
import { Toggle } from '../components/ui/Toggle';
import { fieldClass } from '../components/ui/Field';
import { PhoneInput } from '../components/settings/PhoneInput';
import { SmsBackupCard } from '../components/settings/SmsBackupCard';
import { SmsKindsCard } from '../components/settings/SmsKindsCard';
import { ApiError } from '../lib/api-client';
import { usePageName } from '../lib/page-meta';
import { DEFAULT_SMS_DIAL, normalizePhone, SMS_COUNTRIES } from '../lib/sms-phone';

export const SMS_CONFIG_KEY = ['sms', 'config'] as const;
export const SMS_REMINDERS_KEY = ['sms', 'reminders'] as const;
export const SMS_COUNTRIES_KEY = ['sms', 'countries'] as const;
export const SMS_HEALTH_KEY = ['sms', 'health'] as const;
export const PICK_A_COUNTRY = 'Pick at least one country.';

const words = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);

/** "24 h, 2 h" from minutes; "1 day 12 h" stays hours ("36 h") so it reads as typed. */
export function hoursText(minutes: number[]): string {
  return minutes.map((m) => (m % 60 === 0 ? `${m / 60}` : `${Math.round((m / 60) * 100) / 100}`)).join(', ');
}

/** "24, 2" (hours; 0.25 = 15 minutes) to minutes, longest first; null when something isn't a number. */
export function parseHours(text: string): number[] | null {
  const parts = text.split(/[,;\s]+/).filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    const n = Number(p.replace(/h$/i, ''));
    if (!Number.isFinite(n) || n <= 0) return null;
    out.push(Math.round(n * 60));
  }
  return [...new Set(out)].sort((a, b) => b - a);
}

/** "Phone online · last seen 3 min ago" / "Phone offline since 10:42 — <reason>" (12 Dec 2026). */
export function healthLine(h: SmsGatewayHealth, zone: string, now: Date = new Date(), name = 'Phone'): string {
  if (h.online === null) return 'Not checked yet.';
  if (h.online) {
    if (!h.lastSeen) return `${name} online`;
    const min = Math.max(0, Math.floor((now.getTime() - Date.parse(h.lastSeen)) / 60_000));
    const ago = min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`;
    return `${name} online · last seen ${ago}`;
  }
  return `${name} offline${h.since ? ` since ${clockText(h.since, zone)}` : ''}${h.reason ? ` — ${h.reason}` : ''}`;
}

/**
 * System Settings → SMS (administrators, 11 Dec 2026): SMS alerts for Super Urgent tasks through Android SMS Gateway.
 * The gateway details (the password and signing key are never shown again), a test SMS, the on switch (only after a test
 * passed with the current details), delivery reports and the reminder times.
 */
export function SmsSettingsPage() {
  usePageName('SMS');
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SMS_CONFIG_KEY, queryFn: () => api.config() });
  const put = (v: SmsGatewayView) => qc.setQueryData(SMS_CONFIG_KEY, v);
  const view = q.data;

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">System Settings</Link>}
        title="SMS"
        subtitle="Text messages for Super Urgent tasks, sent from an Android phone with the SMS Gateway app."
        actions={
          <Link to="/admin/settings/sms/log" className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:!min-h-11">
            Open SMS log
          </Link>
        }
      />
      {q.isError ? (
        <LoadError what="the SMS settings" onRetry={() => void q.refetch()} />
      ) : !view ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : (
        <div className="grid gap-4">
          <SwitchCard view={view} onView={put} />
          {view.configured ? <HealthCard /> : null}
          <DetailsCard view={view} onView={put} />
          <CountriesCard />
          <TestCard view={view} onView={put} />
          <WebhooksCard view={view} onView={put} />
          <SmsBackupCard />
          <SmsKindsCard />
          <RemindersCard />
        </div>
      )}
    </div>
  );
}

function SwitchCard({ view, onView }: { view: SmsGatewayView; onView: (v: SmsGatewayView) => void }) {
  const api = smsApi(apiClient);
  const hint = useId();
  const set = useMutation({ mutationFn: (on: boolean) => api.setEnabled(on), onSuccess: onView });
  const canTurnOn = view.configured && view.tested;
  const why = !view.configured ? 'Save the gateway details first.' : !view.tested ? 'Send a test SMS with the current details first. SMS can be switched on once a test was accepted.' : null;
  return (
    <section className="card card-pad" aria-labelledby="sms-switch-heading" data-sms-switch>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="sms-switch-heading" className="text-base font-semibold text-ink">
            SMS alerts are {view.enabled ? 'on' : 'off'}
          </h2>
          <p id={hint} className="text-sm text-ink-2">
            {view.enabled
              ? 'People who turned on “SMS for Super Urgent tasks” get a text when they are given one, before it is due and while it is overdue.'
              : (why ?? 'Nothing is sent while SMS alerts are off.')}
          </p>
          {view.problem ? <p role="alert" className="mt-1 text-sm text-danger">{view.problem}</p> : null}
        </div>
        <Toggle on={view.enabled} onChange={() => set.mutate(!view.enabled)} label="SMS alerts" disabled={set.isPending || (!view.enabled && !canTurnOn)} describedBy={hint} />
      </div>
      {set.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(set.error, 'Couldn’t change it. Please try again.')}</p> : null}
    </section>
  );
}

/** 12 Dec 2026: is the gateway phone online? Checked every 15 minutes while SMS alerts are on; "Check now" asks at once. */
function HealthCard() {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const zone = useCompanyTimeZone();
  const q = useQuery({ queryKey: SMS_HEALTH_KEY, queryFn: () => api.health() });
  const check = useMutation({ mutationFn: () => api.checkHealth(), onSuccess: (v) => qc.setQueryData(SMS_HEALTH_KEY, v) });
  const h = q.data;
  const tone = (g: SmsGatewayHealth) => (g.online === false ? 'text-danger' : g.online ? 'text-success' : 'text-ink-2');
  return (
    <section className="card card-pad" aria-labelledby="sms-health-heading" data-sms-health>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="sms-health-heading" className="eyebrow mb-1">Phone status</h2>
          {q.isError ? (
            <LoadError what="the phone status" onRetry={() => void q.refetch()} />
          ) : !h ? (
            <p className="text-sm text-ink-2">Loading…</p>
          ) : (
            <div role="status" className="grid gap-0.5 text-sm">
              <p className={tone(h.main)}>{healthLine(h.main, zone, new Date(), h.backup ? 'Main phone' : 'Phone')}</p>
              {h.backup ? <p className={tone(h.backup)}>{healthLine(h.backup, zone, new Date(), 'Backup phone')}</p> : null}
              {h.stuck > 0 ? (
                <p className="text-warning">{h.stuck === 1 ? '1 message was' : `${h.stuck} messages were`} accepted by the gateway but the phone hasn’t sent {h.stuck === 1 ? 'it' : 'them'} for over 15 minutes.</p>
              ) : null}
            </div>
          )}
        </div>
        <Button type="button" variant="secondary" onClick={() => check.mutate()} loading={check.isPending}>
          Check now
        </Button>
      </div>
      {check.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(check.error, 'Couldn’t check the phone. Please try again.')}</p> : null}
    </section>
  );
}

function DetailsCard({ view, onView }: { view: SmsGatewayView; onView: (v: SmsGatewayView) => void }) {
  const api = smsApi(apiClient);
  const [serverUrl, setServerUrl] = useState(view.serverUrl || view.cloudServerUrl);
  const [username, setUsername] = useState(view.username);
  const [password, setPassword] = useState('');
  const [replacing, setReplacing] = useState(!view.passwordSaved);
  const [signingKey, setSigningKey] = useState('');
  const [keyMode, setKeyMode] = useState<'keep' | 'replace' | 'remove'>(view.signingKeySaved ? 'keep' : 'replace');
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setReplacing(!view.passwordSaved), [view.passwordSaved]);
  const save = useMutation({
    mutationFn: () =>
      api.saveConfig({
        serverUrl,
        username,
        ...(replacing ? { password } : {}),
        // Only Remove removes the saved key; Replace with the box left empty keeps it.
        ...(keyMode === 'remove' ? { signingKey: null } : keyMode === 'replace' && signingKey.trim() ? { signingKey: signingKey.trim() } : {}),
      }),
    onSuccess: (r) => {
      onView(r.data);
      setPassword('');
      setSigningKey('');
      setKeyMode(r.data.signingKeySaved ? 'keep' : 'replace');
      setNote(r.meta.changed.length === 0 ? 'Nothing changed.' : r.meta.turnedOff ? 'Saved. SMS alerts were switched off: send a test SMS, then switch them on again.' : 'Saved. Send a test SMS with these details.');
    },
  });
  const insecure = /^http:\/\//i.test(serverUrl.trim());
  return (
    <section className="card card-pad" aria-labelledby="sms-details-heading" data-sms-details>
      <h2 id="sms-details-heading" className="eyebrow mb-1">Gateway details</h2>
      <p className="mb-3 text-sm text-ink-2">From the SMS Gateway app on the phone: its Cloud server (or Local/Private server) address, username and password. Changing any of them switches SMS alerts off until a new test passes.</p>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          setNote(null);
          save.mutate();
        }}
      >
        <label className="grid gap-1 text-sm sm:col-span-2">
          <span className="font-medium text-ink">Server address</span>
          <input className={fieldClass()} value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} inputMode="url" autoComplete="off" spellCheck={false} />
          <span className="text-xs text-ink-2">
            The Cloud server is {view.cloudServerUrl}.{' '}
            {serverUrl !== view.cloudServerUrl ? (
              <button type="button" className="text-brand underline" onClick={() => setServerUrl(view.cloudServerUrl)}>
                Use it
              </button>
            ) : null}
          </span>
          {insecure ? <span className="text-xs text-warning">This address isn’t https: the password and the messages travel unencrypted. Use it only on a private network.</span> : null}
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Username</span>
          <input className={fieldClass()} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <div className="grid gap-1 text-sm">
          <label htmlFor="sms-password" className="font-medium text-ink">Password</label>
          {replacing ? (
            <input id="sms-password" type="password" className={fieldClass()} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          ) : (
            <div className="flex items-center gap-2">
              <span id="sms-password" className="text-sm text-ink-2">Saved</span>
              <button type="button" className="text-sm text-brand underline" onClick={() => setReplacing(true)}>
                Replace
              </button>
            </div>
          )}
        </div>
        <div className="grid gap-1 text-sm sm:col-span-2">
          <label htmlFor="sms-key" className="font-medium text-ink">Webhook signing key <span className="font-normal text-ink-2">(optional)</span></label>
          {keyMode === 'keep' ? (
            <div className="flex items-center gap-2">
              <span id="sms-key" className="text-sm text-ink-2">Saved</span>
              <button type="button" className="text-sm text-brand underline" onClick={() => setKeyMode('replace')}>Replace</button>
              <button type="button" className="text-sm text-danger underline" onClick={() => setKeyMode('remove')}>Remove</button>
            </div>
          ) : keyMode === 'remove' ? (
            <p id="sms-key" className="text-sm text-ink-2">
              Removed when you save.{' '}
              <button type="button" className="text-brand underline" onClick={() => setKeyMode('keep')}>Keep it</button>
            </p>
          ) : (
            <input id="sms-key" type="password" className={fieldClass()} value={signingKey} onChange={(e) => setSigningKey(e.target.value)} autoComplete="off" />
          )}
          <span className="text-xs text-ink-2">The app’s Settings → Webhooks → Signing key. With it, delivery reports are checked; without it, each report is confirmed with the gateway first.</span>
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={save.isPending}>Save details</Button>
          <p role="status" className="text-sm text-ink-2">{note}</p>
        </div>
        {save.isError ? <p role="alert" className="text-sm text-danger sm:col-span-2">{words(save.error, 'Couldn’t save the details. Please try again.')}</p> : null}
      </form>
    </section>
  );
}

/** Owner (11 Dec 2026): SMS go only to numbers of these countries (Oman alone at first); the server checks each SMS. */
function CountriesCard() {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SMS_COUNTRIES_KEY, queryFn: () => api.countries() });
  const [picked, setPicked] = useState<string[]>([]);
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    if (q.data) setPicked(q.data);
  }, [q.data]);
  const save = useMutation({ mutationFn: (codes: string[]) => api.saveCountries(codes), onSuccess: (v) => qc.setQueryData(SMS_COUNTRIES_KEY, v) });
  const toggle = (code: string) => {
    save.reset();
    setLocal(null);
    setPicked((p) => (p.includes(code) ? p.filter((c) => c !== code) : SMS_COUNTRIES.filter((c) => c.code === code || p.includes(c.code)).map((c) => c.code)));
  };
  const submit = () => {
    if (picked.length === 0) return setLocal(PICK_A_COUNTRY);
    setLocal(null);
    save.mutate(picked);
  };
  return (
    <section className="card card-pad" aria-labelledby="sms-countries-heading" data-sms-countries>
      <h2 id="sms-countries-heading" className="eyebrow mb-1">Allowed countries</h2>
      <p className="mb-3 text-sm text-ink-2">SMS go only to mobile numbers of these countries. A message to any other number isn’t sent; the SMS log shows it as Not sent.</p>
      {q.isError ? (
        <LoadError what="the allowed countries" onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset aria-describedby={local ? 'sms-countries-error' : undefined}>
            <legend className="mb-2 text-sm font-medium text-ink">Send SMS only to these countries</legend>
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {SMS_COUNTRIES.map((c) => (
                <label key={c.code} className="flex items-center gap-2 text-sm text-ink [@media(pointer:coarse)]:min-h-11">
                  <input type="checkbox" checked={picked.includes(c.code)} onChange={() => toggle(c.code)} className="h-4 w-4 cursor-pointer accent-brand [@media(pointer:coarse)]:h-6 [@media(pointer:coarse)]:w-6" />
                  <span>
                    {c.name} <span className="text-ink-2">+{c.dial}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button type="submit" loading={save.isPending}>Save countries</Button>
            <p role="status" className="text-sm">
              {local ? <span id="sms-countries-error" className="text-danger">{local}</span> : save.isSuccess ? <span className="text-ink-2">Saved.</span> : null}
            </p>
          </div>
          {save.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(save.error, 'Couldn’t save the countries. Please try again.')}</p> : null}
        </form>
      )}
    </section>
  );
}

function TestCard({ view, onView }: { view: SmsGatewayView; onView: (v: SmsGatewayView) => void }) {
  const api = smsApi(apiClient);
  const [dial, setDial] = useState(DEFAULT_SMS_DIAL);
  const [phone, setPhone] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const test = useMutation({ mutationFn: () => api.test(phone, dial), onSuccess: (r) => onView(r.view) });
  const send = () => {
    const n = normalizePhone(phone, dial);
    if (!n.ok) return setLocal(n.reason);
    setLocal(null);
    test.mutate();
  };
  return (
    <section className="card card-pad" aria-labelledby="sms-test-heading" data-sms-test>
      <h2 id="sms-test-heading" className="eyebrow mb-1">Send a test SMS</h2>
      <p className="mb-3 text-sm text-ink-2">
        {view.tested && view.testedAt ? `The current details passed a test to ${view.testedTo ?? 'a phone'} on ${new Date(view.testedAt).toLocaleString()}.` : 'A test that the gateway accepts lets you switch SMS alerts on.'}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <PhoneInput dial={dial} onDial={setDial} value={phone} onChange={setPhone} label="Mobile number" disabled={!view.configured} />
        <Button type="button" onClick={send} loading={test.isPending} disabled={!view.configured || !phone.trim()}>
          Send test SMS
        </Button>
      </div>
      <p role="status" className="mt-2 text-sm">
        {local ? <span className="text-danger">{local}</span> : test.data ? (test.data.ok ? <span className="text-success">{test.data.message ?? `The gateway accepted the test to ${test.data.to}. Check the phone.`}</span> : <span className="text-danger">The test didn’t go: {test.data.reason}</span>) : null}
      </p>
      {test.isError ? <p role="alert" className="text-sm text-danger">{words(test.error, 'Couldn’t send the test. Please try again.')}</p> : null}
    </section>
  );
}

function WebhooksCard({ view, onView }: { view: SmsGatewayView; onView: (v: SmsGatewayView) => void }) {
  const api = smsApi(apiClient);
  const reg = useMutation({ mutationFn: () => api.registerWebhooks(), onSuccess: onView });
  return (
    <section className="card card-pad" aria-labelledby="sms-hooks-heading" data-sms-webhooks>
      <h2 id="sms-hooks-heading" className="eyebrow mb-1">Delivery reports</h2>
      <p className="mb-2 text-sm text-ink-2">The gateway tells this address when a message is sent, delivered or fails. Without reports, each message is checked with the gateway after 10 minutes.</p>
      <input readOnly value={view.webhookUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Webhook address" className="w-full rounded-lg border border-line bg-ground px-3 py-1.5 font-mono text-xs text-ink [@media(pointer:coarse)]:min-h-11" />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={() => reg.mutate()} loading={reg.isPending} disabled={!view.configured}>
          Register delivery reports
        </Button>
        {view.webhooks.length ? (
          <ul className="text-sm text-ink-2" aria-label="Registered reports">
            {view.webhooks.map((h) => (
              <li key={h.event}>
                {h.event} <span className="text-xs">({h.id})</span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="text-sm text-ink-2">None registered yet.</span>
        )}
      </div>
      {reg.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(reg.error, 'Couldn’t register the reports. Please try again.')}</p> : null}
    </section>
  );
}

function RemindersCard() {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SMS_REMINDERS_KEY, queryFn: () => api.reminders() });
  const [hours, setHours] = useState('');
  const [at, setAt] = useState('09:00');
  const [max, setMax] = useState('7');
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data) return;
    setHours(hoursText(q.data.beforeMinutes));
    setAt(q.data.overdueAt);
    setMax(String(q.data.overdueMax));
  }, [q.data]);
  const save = useMutation({ mutationFn: (v: SmsReminderSettings) => api.saveReminders(v), onSuccess: (v) => qc.setQueryData(SMS_REMINDERS_KEY, v) });
  const submit = () => {
    const before = parseHours(hours);
    if (!before) return setLocal('Enter the hours before the due time as numbers, like “24, 2”.');
    if (before.some((m) => m < 15 || m > 7 * 24 * 60)) return setLocal('Each time must be between 15 minutes (0.25) and 7 days (168).');
    if (before.length > 6) return setLocal('Up to 6 times before the due time.');
    const n = Number(max);
    if (!Number.isInteger(n) || n < 1 || n > 30) return setLocal('Overdue reminders: 1 to 30.');
    setLocal(null);
    save.mutate({ beforeMinutes: before, overdueAt: at, overdueMax: n });
  };
  return (
    <section className="card card-pad" aria-labelledby="sms-rem-heading" data-sms-reminders>
      <h2 id="sms-rem-heading" className="eyebrow mb-1">Reminders</h2>
      <p className="mb-3 text-sm text-ink-2">
        Before the due time (the end of the working day on the due date) and, once overdue, one a day at a set time. Never more than one SMS an hour for the same task. Reminders wait for the
        end of a person’s quiet hours; the first message doesn’t.
      </p>
      {q.isError ? (
        <LoadError what="the reminder times" onRetry={() => void q.refetch()} />
      ) : (
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">Hours before due</span>
            <input className={fieldClass()} value={hours} onChange={(e) => setHours(e.target.value)} placeholder="24, 2" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">Overdue reminder at</span>
            <input type="time" className={fieldClass()} value={at} onChange={(e) => setAt(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">Overdue reminders at most</span>
            <input type="number" min={1} max={30} className={fieldClass()} value={max} onChange={(e) => setMax(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            <Button type="submit" loading={save.isPending}>Save reminders</Button>
            <p role="status" className="text-sm">
              {local ? <span className="text-danger">{local}</span> : save.isSuccess ? <span className="text-ink-2">Saved.</span> : null}
            </p>
          </div>
          {save.isError ? <p role="alert" className="text-sm text-danger sm:col-span-3">{words(save.error, 'Couldn’t save the reminders. Please try again.')}</p> : null}
        </form>
      )}
    </section>
  );
}
