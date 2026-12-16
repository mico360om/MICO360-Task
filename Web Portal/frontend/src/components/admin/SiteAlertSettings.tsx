import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { SITE_ALERTS_KEY, siteAlertsApi, type SiteAlertSettings as Limits, type SiteAlertsView } from '../../api/site-alerts';
import { ApiError } from '../../lib/api-client';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { TOUCH_TALL } from '../../lib/touch';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { SettingCardTitle, type SettingChip } from '../settings-hub/SettingCardTitle';
import { msg, t } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

/** The card's address on the page (alert emails link to it). */
export const SITE_ALERTS_ANCHOR = 'site-alerts';

const LIMITS: { key: Exclude<keyof Limits, 'on'>; label: string; min: number; max: number }[] = [
  { key: 'serverErrors', label: msg('Server errors in 15 minutes'), min: 3, max: 500 },
  { key: 'anyErrors', label: msg('Errors of any kind in 15 minutes'), min: 5, max: 1000 },
  { key: 'newErrorRepeats', label: msg('A new server error happens (times)'), min: 2, max: 100 },
];

function isView(v: unknown): v is SiteAlertsView {
  const o = v as Partial<SiteAlertsView> | null | undefined;
  return Boolean(o && typeof o === 'object' && !Array.isArray(o) && o.settings && o.watchdog && o.channels);
}

const problemText = (e: unknown, fallback: string) => (e instanceof ApiError && e.status < 500 && e.message ? e.message : fallback);

/** The title's chip: the site check's state at a glance. */
export function siteAlertsChip(v: SiteAlertsView | null): SettingChip | null {
  if (!v) return null;
  if (v.watchdog.warning) return { text: t('Site check not running'), tone: 'warning' };
  if (v.watchdog.state === 'down') return { text: t('Site not answering'), tone: 'danger' };
  return { text: t('Site check running'), tone: 'success' };
}

/**
 * System Settings → Site alerts (owner, Dec 2026: "Admins get an SMS or email if the site stops answering or new errors
 * pile up in the Error log"): the error alerts' switch and limits, the site check's last run (a cron job on the host,
 * scripts/site-watchdog.mjs) with a clear warning when it isn't running, and "Send test alert".
 */
export function SiteAlertSettings() {
  const qc = useQueryClient();
  const tz = useCompanyTimeZone();
  const ids = useId();
  const q = useQuery({ queryKey: SITE_ALERTS_KEY, queryFn: () => siteAlertsApi(apiClient).get(), refetchInterval: 60_000 });
  const view = isView(q.data) ? q.data : null;
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [testNote, setTestNote] = useState<{ ok: boolean; text: string } | null>(null);

  // The boxes follow what is saved until someone types in one.
  useEffect(() => {
    if (view && draft === null) setDraft(Object.fromEntries(LIMITS.map((l) => [l.key, String(view.settings[l.key])])));
  }, [view, draft]);

  const save = useMutation({
    mutationFn: (s: Limits) => siteAlertsApi(apiClient).save(s),
    onSuccess: (v) => {
      qc.setQueryData(SITE_ALERTS_KEY, v);
      setDraft(Object.fromEntries(LIMITS.map((l) => [l.key, String(v.settings[l.key])])));
      setNote({ ok: true, text: t('Saved.') });
    },
    onError: (e) => setNote({ ok: false, text: problemText(e, t('Couldn’t save the alert settings. Please try again.')) }),
  });
  const test = useMutation({
    mutationFn: () => siteAlertsApi(apiClient).test(),
    onSuccess: (r) => setTestNote({ ok: r.sms === 'sent' || r.email === 'sent', text: r.summary }),
    onError: (e) => setTestNote({ ok: false, text: problemText(e, t('Couldn’t send the test alert. Please try again.')) }),
  });

  const fmt = (iso: string, withDay: boolean) =>
    new Intl.DateTimeFormat(intlLocale(), { ...(withDay ? { day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(iso));

  const s = view?.settings;
  const changed = !!s && !!draft && LIMITS.some((l) => draft[l.key] !== String(s[l.key]));
  const numbers = () => Object.fromEntries(LIMITS.map((l) => [l.key, Number(draft?.[l.key])])) as Omit<Limits, 'on'>;
  const busy = !view || save.isPending;
  const w = view?.watchdog;

  return (
    <section id={SITE_ALERTS_ANCHOR} className="card card-pad h-full scroll-mt-32" aria-labelledby="site-alerts-heading">
      <SettingCardTitle id="site-alerts-heading" icon="pulse" chip={siteAlertsChip(view)}>
        {t('Site alerts')}</SettingCardTitle>
      <p className="mb-3 text-sm text-ink-2">
        {t('Administrators get an SMS and an email when errors pile up in the Error log or the site stops answering. SMS go to administrators with System alerts on (System Settings → SMS); quiet hours apply to the error alerts.')}</p>
      {q.isError ? <LoadError what={t('the site alerts')} onRetry={() => void q.refetch()} /> : null}
      {view ? (
        view.channels.sms || view.channels.email ? (
          <p className="mb-3 text-sm text-ink-2">{view.channels.sms && view.channels.email ? t('Alerts go by SMS and email.') : view.channels.sms ? t('Alerts go by SMS (email isn’t set up).') : t('Alerts go by email (SMS System alerts are off).')}</p>
        ) : (
          <p className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">{t('Alerts can’t reach anyone yet: switch on System alerts in System Settings → SMS, or set up email.')}</p>
        )
      ) : null}

      <div className="flex items-center justify-between gap-3 border-t border-line py-3">
        <div>
          <div className="text-sm font-medium text-ink">{t('Alert when errors pile up')}</div>
          <div id={`${ids}-on-hint`} className="text-xs text-ink-2">
            {t('At most one alert an hour for each limit. People’s own network and blocked errors don’t count.')}</div>
        </div>
        <Toggle on={!!s?.on} disabled={busy} onChange={() => s && save.mutate({ ...s, on: !s.on })} label={t('Alert when errors pile up')} describedBy={`${ids}-on-hint`} />
      </div>

      <form
        noValidate
        className="border-t border-line py-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (s && changed) save.mutate({ on: s.on, ...numbers() });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {LIMITS.map((l) => (
            <div key={l.key} className="flex flex-col gap-1">
              <label htmlFor={`${ids}-${l.key}`} className="text-sm font-medium text-ink">
                {t(l.label)}
              </label>
              <input
                id={`${ids}-${l.key}`}
                type="number"
                inputMode="numeric"
                min={l.min}
                max={l.max}
                step={1}
                className={fieldClass(false, 'w-full')}
                value={draft?.[l.key] ?? ''}
                disabled={busy || !s?.on}
                onChange={(e) => {
                  setNote(null);
                  setDraft((d) => ({ ...(d ?? {}), [l.key]: e.target.value }));
                }}
              />
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" variant="secondary" className={TOUCH_TALL} loading={save.isPending} disabled={!changed || busy}>
            {t('Save limits')}</Button>
          {note ? (
            <span role={note.ok ? 'status' : 'alert'} className={`text-sm ${note.ok ? 'text-ink-2' : 'text-danger'}`}>
              {note.text}
            </span>
          ) : null}
        </div>
      </form>

      <div className="border-t border-line py-3">
        <div className="text-sm font-medium text-ink">{t('Site check')}</div>
        {w?.warning ? (
          <p role="alert" dir="auto" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
            {w.warning}
          </p>
        ) : null}
        {w?.checkedAt ? (
          <p className="mt-2 text-sm text-ink">
            {w.state === 'down' || (w.state === 'stale' && w.detail)
              ? w.downSince
                ? w.detail
                  ? t('Last site check: {when} — the site was NOT answering ({detail}), since {since}.', { when: fmt(w.checkedAt, true), detail: w.detail, since: fmt(w.downSince, false) })
                  : t('Last site check: {when} — the site was NOT answering, since {since}.', { when: fmt(w.checkedAt, true), since: fmt(w.downSince, false) })
                : w.detail
                  ? t('Last site check: {when} — the site was NOT answering ({detail}).', { when: fmt(w.checkedAt, true), detail: w.detail })
                  : t('Last site check: {when} — the site was NOT answering.', { when: fmt(w.checkedAt, true) })
              : t('Last site check: {when} — the site answered.', { when: fmt(w.checkedAt, true) })}
          </p>
        ) : w ? (
          <p className="mt-2 text-sm text-ink-2">{t('No site check has run yet.')}</p>
        ) : null}
        <p className="mt-2 text-xs text-ink-2">
          {t('The site can’t report itself when it is down, so a small check (a cron job on the host, every 5 minutes — see docs/SITE-ALERTS.md) asks it and texts and emails the administrators. It runs on the same server as the site, so it notices the site stopping, crashing or its database going down — not when the whole server or host is down (that needs an outside uptime monitor).')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <Button size="sm" variant="secondary" className={TOUCH_TALL} loading={test.isPending} disabled={!view} onClick={() => test.mutate()}>
          {t('Send test alert')}</Button>
        {testNote ? (
          <span role={testNote.ok ? 'status' : 'alert'} className={`text-sm ${testNote.ok ? 'text-ink-2' : 'text-danger'}`}>
            {testNote.text}
          </span>
        ) : null}
      </div>
    </section>
  );
}
