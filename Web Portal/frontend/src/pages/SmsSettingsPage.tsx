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
import { SmsGatewaysCard } from '../components/settings/SmsGatewaysCard';
import { SmsKindsCard } from '../components/settings/SmsKindsCard';
import { ApiError } from '../lib/api-client';
import { usePageName } from '../lib/page-meta';
import { SMS_COUNTRIES } from '../lib/sms-phone';
import { msg, plural, t } from '../lib/i18n';

export const SMS_CONFIG_KEY = ['sms', 'config'] as const;
export const SMS_REMINDERS_KEY = ['sms', 'reminders'] as const;
export const SMS_COUNTRIES_KEY = ['sms', 'countries'] as const;
export const SMS_HEALTH_KEY = ['sms', 'health'] as const;
export const PICK_A_COUNTRY = msg('Pick at least one country.');

/**
 * Arabic version: the names of lib/sms-phone's countries, for the extract script (that file is kept identical to the
 * server's copy, so its names are translated here, where they are shown).
 */
export const SMS_COUNTRY_NAMES = [
  msg('Oman'), msg('United Arab Emirates'), msg('Saudi Arabia'), msg('Qatar'), msg('Kuwait'), msg('Bahrain'), msg('India'),
  msg('Pakistan'), msg('Bangladesh'), msg('Sri Lanka'), msg('Nepal'), msg('Philippines'), msg('Egypt'), msg('Jordan'),
  msg('Lebanon'), msg('Sudan'), msg('Yemen'), msg('Iran'), msg('Turkey'), msg('United Kingdom'),
  msg('United States, Canada and other +1 countries (Caribbean)'), msg('Germany'), msg('France'), msg('Netherlands'),
  msg('Italy'), msg('South Africa'), msg('Australia'), msg('Malaysia'), msg('Indonesia'), msg('China'),
] as const;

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
export function healthLine(h: SmsGatewayHealth, zone: string, now: Date = new Date(), name = t('Phone')): string {
  if (h.online === null) return t('Not checked yet.');
  if (h.online) {
    if (!h.lastSeen) return t('{name} online', { name });
    const min = Math.max(0, Math.floor((now.getTime() - Date.parse(h.lastSeen)) / 60_000));
    const ago = min < 1 ? t('just now') : min < 60 ? plural(min, { one: '{count} min ago', other: '{count} min ago' }) : plural(Math.floor(min / 60), { one: '{count} h ago', other: '{count} h ago' });
    return t('{name} online · last seen {ago}', { name, ago });
  }
  const off = h.since ? t('{name} offline since {time}', { name, time: clockText(h.since, zone) }) : t('{name} offline', { name });
  return h.reason ? t('{status} — {reason}', { status: off, reason: h.reason }) : off;
}

/**
 * System Settings → SMS (administrators, 11 Dec 2026): SMS alerts for Super Urgent tasks through Android SMS Gateway.
 * The gateway details (the password and signing key are never shown again), a test SMS, the on switch (only after a test
 * passed with the current details), delivery reports and the reminder times.
 */
export function SmsSettingsPage() {
  usePageName(t('SMS'));
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SMS_CONFIG_KEY, queryFn: () => api.config() });
  const put = (v: SmsGatewayView) => qc.setQueryData(SMS_CONFIG_KEY, v);
  const view = q.data;

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">{t('System Settings')}</Link>}
        title={t('SMS')}
        subtitle={t('Text messages for Super Urgent tasks, sent from an Android phone with the SMS Gateway app.')}
        actions={
          <Link to="/admin/settings/sms/log" className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground touch-wide:!min-h-11">
            {t('Open SMS log')}</Link>
        }
      />
      {q.isError ? (
        <LoadError what={t('the SMS settings')} onRetry={() => void q.refetch()} />
      ) : !view ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <div className="grid gap-4">
          <SwitchCard view={view} onView={put} />
          {view.configured ? <HealthCard /> : null}
          <SmsGatewaysCard
            onChanged={() => {
              void qc.invalidateQueries({ queryKey: SMS_CONFIG_KEY });
              void qc.invalidateQueries({ queryKey: SMS_HEALTH_KEY });
            }}
          />
          <CountriesCard />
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
  const why = !view.configured ? t('Add a gateway first.') : !view.tested ? t('Send a test SMS through the Default gateway first. SMS can be switched on once a test was accepted.') : null;
  return (
    <section className="card card-pad" aria-labelledby="sms-switch-heading" data-sms-switch>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="sms-switch-heading" className="text-base font-semibold text-ink">
            {view.enabled ? t('SMS alerts are on') : t('SMS alerts are off')}
          </h2>
          <p id={hint} className="text-sm text-ink-2">
            {view.enabled
              ? t('People who turned on “SMS for Super Urgent tasks” get a text when they are given one, before it is due and while it is overdue.')
              : (why ?? t('Nothing is sent while SMS alerts are off.'))}
          </p>
          {view.problem ? <p role="alert" className="mt-1 text-sm text-danger">{view.problem}</p> : null}
        </div>
        <Toggle on={view.enabled} onChange={() => set.mutate(!view.enabled)} label={t('SMS alerts')} disabled={set.isPending || (!view.enabled && !canTurnOn)} describedBy={hint} />
      </div>
      {set.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(set.error, t('Couldn’t change it. Please try again.'))}</p> : null}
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
          <h2 id="sms-health-heading" className="eyebrow mb-1">{t('Phone status')}</h2>
          {q.isError ? (
            <LoadError what={t('the phone status')} onRetry={() => void q.refetch()} />
          ) : !h ? (
            <p className="text-sm text-ink-2">{t('Loading…')}</p>
          ) : (
            <div role="status" className="grid gap-0.5 text-sm">
              {h.gateways.length === 0 ? <p className={tone(h.main)}>{healthLine(h.main, zone, new Date())}</p> : null}
              {h.gateways.map((g) => (
                <p key={g.id} dir="auto" className={tone(g)}>
                  {healthLine(g, zone, new Date(), g.name)}
                </p>
              ))}
              {h.gateways.length > 1 && h.gateways.every((g) => g.online === false) ? <p className="font-medium text-danger">{t('All SMS phones are offline.')}</p> : null}
              {h.stuck > 0 ? (
                <p className="text-warning">
                  {plural(h.stuck, {
                    one: '1 message was accepted by the gateway but the phone hasn’t sent it for over 15 minutes.',
                    other: '{count} messages were accepted by the gateway but the phone hasn’t sent them for over 15 minutes.',
                  })}
                </p>
              ) : null}
            </div>
          )}
        </div>
        <Button type="button" variant="secondary" onClick={() => check.mutate()} loading={check.isPending}>
          {t('Check now')}</Button>
      </div>
      {check.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(check.error, t('Couldn’t check the phone. Please try again.'))}</p> : null}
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
    if (picked.length === 0) return setLocal(t(PICK_A_COUNTRY));
    setLocal(null);
    save.mutate(picked);
  };
  return (
    <section className="card card-pad" aria-labelledby="sms-countries-heading" data-sms-countries>
      <h2 id="sms-countries-heading" className="eyebrow mb-1">{t('Allowed countries')}</h2>
      <p className="mb-3 text-sm text-ink-2">{t('SMS go only to mobile numbers of these countries. A message to any other number isn’t sent; the SMS log shows it as Not sent.')}</p>
      {q.isError ? (
        <LoadError what={t('the allowed countries')} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset aria-describedby={local ? 'sms-countries-error' : undefined}>
            <legend className="mb-2 text-sm font-medium text-ink">{t('Send SMS only to these countries')}</legend>
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {SMS_COUNTRIES.map((c) => (
                <label key={c.code} className="flex items-center gap-2 text-sm text-ink touch-wide:min-h-11">
                  <input type="checkbox" checked={picked.includes(c.code)} onChange={() => toggle(c.code)} className="h-4 w-4 cursor-pointer accent-brand touch-wide:h-6 touch-wide:w-6" />
                  <span>
                    {t(c.name)} <span dir="ltr" className="text-ink-2">+{c.dial}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button type="submit" loading={save.isPending}>{t('Save countries')}</Button>
            <p role="status" className="text-sm">
              {local ? <span id="sms-countries-error" className="text-danger">{local}</span> : save.isSuccess ? <span className="text-ink-2">{t('Saved.')}</span> : null}
            </p>
          </div>
          {save.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(save.error, t('Couldn’t save the countries. Please try again.'))}</p> : null}
        </form>
      )}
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
    if (!before) return setLocal(t('Enter the hours before the due time as numbers, like “24, 2”.'));
    if (before.some((m) => m < 15 || m > 7 * 24 * 60)) return setLocal(t('Each time must be between 15 minutes (0.25) and 7 days (168).'));
    if (before.length > 6) return setLocal(t('Up to 6 times before the due time.'));
    const n = Number(max);
    if (!Number.isInteger(n) || n < 1 || n > 30) return setLocal(t('Overdue reminders: 1 to 30.'));
    setLocal(null);
    save.mutate({ beforeMinutes: before, overdueAt: at, overdueMax: n });
  };
  return (
    <section className="card card-pad" aria-labelledby="sms-rem-heading" data-sms-reminders>
      <h2 id="sms-rem-heading" className="eyebrow mb-1">{t('Reminders')}</h2>
      <p className="mb-3 text-sm text-ink-2">
        {t('Before the due time (the end of the working day on the due date) and, once overdue, one a day at a set time. Never more than one SMS an hour for the same task. Reminders wait for the end of a person’s quiet hours; the first message doesn’t.')}</p>
      {q.isError ? (
        <LoadError what={t('the reminder times')} onRetry={() => void q.refetch()} />
      ) : (
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">{t('Hours before due')}</span>
            <input className={fieldClass()} dir="ltr" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="24, 2" />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">{t('Overdue reminder at')}</span>
            <input type="time" className={fieldClass()} value={at} onChange={(e) => setAt(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">{t('Overdue reminders at most')}</span>
            <input type="number" min={1} max={30} className={fieldClass()} value={max} onChange={(e) => setMax(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-3">
            <Button type="submit" loading={save.isPending}>{t('Save reminders')}</Button>
            <p role="status" className="text-sm">
              {local ? <span className="text-danger">{local}</span> : save.isSuccess ? <span className="text-ink-2">{t('Saved.')}</span> : null}
            </p>
          </div>
          {save.isError ? <p role="alert" className="text-sm text-danger sm:col-span-3">{words(save.error, t('Couldn’t save the reminders. Please try again.'))}</p> : null}
        </form>
      )}
    </section>
  );
}
