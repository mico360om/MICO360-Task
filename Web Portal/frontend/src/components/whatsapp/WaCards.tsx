import { useId } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { whatsappApi, type WaKinds, type WhatsAppRecent, type WhatsAppView } from '../../api/whatsapp';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { WHATSAPP_CONFIG_KEY } from '../../lib/whatsapp-status';
import { nextThing, PAGE_STATE_WORDS, pageState, templateStatus, type LastSends, type WaStep } from '../../lib/whatsapp-setup';
import { Badge, type BadgeTone } from '../ui/Badge';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { SettingIcon } from '../settings-hub/SettingIcon';
import { waWords } from './WaParts';
import { WA_KIND_ROWS, templateRowName } from './wa-rows';
import { whyNotOn } from './WaSetupGuide';
import { msg, t as tx } from '../../lib/i18n';
import { dateTimeTextL } from '../../lib/i18n/day-words-l10n';

/** System Settings → WhatsApp (16 Dec 2026): the status header, message kinds, usage and recent messages. */

export const WHATSAPP_USAGE_KEY = ['whatsapp', 'usage'] as const;
export const WHATSAPP_RECENT_KEY = ['whatsapp', 'recent'] as const;
export const WA_LOG_LINK = '/admin/settings/sms/log?channel=WHATSAPP';

type OnView = (v: WhatsAppView) => void;

/** The page's state in words, the one next thing to do (with a button to its step), and the on switch. */
export function WaStatusHeader({ view, steps, onView, onGoTo }: { view: WhatsAppView; steps: WaStep[]; onView: OnView; onGoTo: (key: WaStep['key']) => void }) {
  const api = whatsappApi(apiClient);
  const zone = useCompanyTimeZone();
  const hint = useId();
  const set = useMutation({ mutationFn: (on: boolean) => api.setEnabled(on), onSuccess: onView });
  const state = pageState(view);
  const w = PAGE_STATE_WORDS[state];
  const why = whyNotOn(view);
  const next = nextThing(view, steps);
  const step = steps.find((s) => !s.done && !s.optional);
  const ring: Record<typeof state, string> = { NOT_SET_UP: 'border-warning/40', SET_UP_OFF: 'border-line', WORKING: 'border-success/40', PROBLEM: 'border-danger/40' };
  return (
    <section className={`card card-pad border-s-4 ${ring[state]}`} aria-labelledby="wa-status-heading" data-wa-status={state}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 gap-3">
          <SettingIcon name="whatsapp" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="wa-status-heading" className="font-display text-lg font-semibold text-ink">{tx(w.title)}</h2>
              <Badge tone={w.tone} dot>{tx(w.chip)}</Badge>
            </div>
            <p id={hint} className={`mt-1 text-sm ${state === 'PROBLEM' ? 'text-danger' : 'text-ink'}`} role={state === 'PROBLEM' ? 'alert' : undefined} data-wa-next>
              <span className="font-semibold">{state === 'WORKING' ? '' : tx('Next: ')}</span>
              {next}
            </p>
            {state === 'WORKING' && view.lastOkAt ? <p className="mt-1 text-xs text-ink-2">{tx('Last message went {when}.', { when: dateTimeTextL(view.lastOkAt, zone) })}</p> : null}
            {state === 'PROBLEM' && view.enabled && view.lastErrorAt ? <p className="mt-1 text-xs text-ink-2">{tx('Since {when}.', { when: dateTimeTextL(view.lastErrorAt, zone) })}</p> : null}
            {step && !view.enabled ? (
              <button type="button" className="tap mt-2 inline-flex items-center gap-1 rounded-lg bg-brand/10 px-3 py-1.5 text-sm font-semibold text-brand hover:bg-brand/15 touch-wide:min-h-11" onClick={() => onGoTo(step.key)} data-wa-goto>
                {tx('Go to step {n}', { n: step.n })}
                <svg viewBox="0 0 24 24" className="h-4 w-4 rtl:-scale-x-100" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
              </button>
            ) : null}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-ink-2" aria-hidden="true">{view.enabled ? tx('On') : tx('Off')}</span>
          <Toggle on={view.enabled} onChange={() => set.mutate(!view.enabled)} label={tx('WhatsApp alerts')} disabled={set.isPending || (!view.enabled && Boolean(why))} describedBy={hint} />
        </div>
      </div>
      {set.isError ? <p role="alert" className="mt-2 text-sm text-danger">{waWords(set.error, tx('Couldn’t change it. Please try again.'))}</p> : null}
    </section>
  );
}

/** Message kinds: a switch per kind, the template it uses (and its status) and who gets it. */
export function WaKindsCard({ view, onView, last }: { view: WhatsAppView; onView: OnView; last: LastSends }) {
  const api = whatsappApi(apiClient);
  const qc = useQueryClient();
  const hint = useId();
  const save = useMutation({
    mutationFn: (k: WaKinds) => api.saveKinds(k),
    onSuccess: (v) => (v && typeof v === 'object' && 'kinds' in v ? onView(v) : void qc.invalidateQueries({ queryKey: WHATSAPP_CONFIG_KEY })),
  });
  const k = view.kinds;
  return (
    <section className="card card-pad" aria-labelledby="wa-kinds-heading" data-wa-kinds>
      <h2 id="wa-kinds-heading" className="font-display text-base font-semibold text-ink">{tx('Message kinds')}</h2>
      <p className="mb-3 text-sm text-ink-2">{tx('What can go by WhatsApp. Each person still chooses WhatsApp, SMS or both for themselves in Settings → Notifications.')}</p>
      <ul className="divide-y divide-line">
        {WA_KIND_ROWS.map((row) => {
          const t = view.templates[row.key];
          const st = templateStatus(t ?? { name: '', language: '' }, view.check, last[row.key] ?? null);
          return (
            <li key={row.key} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0" data-wa-kind={row.key}>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">{tx(row.name)}</p>
                <p id={`${hint}-${row.key}`} className="text-xs text-ink-2">{tx(row.line)}</p>
                <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-1">
                    <dt className="flex-none text-ink-2">{tx('Template:')}</dt>
                    <dd className="flex flex-wrap items-center gap-1">
                      {t?.name ? (
                        <>
                          <code dir="ltr" className="font-mono text-ink">{t.name}</code>
                          {k[row.key] ? <Badge tone={st.tone}>{st.text.length > 28 ? st.text.slice(0, 26) + '…' : st.text}</Badge> : null}
                        </>
                      ) : (
                        <span className="text-warning">{tx('No template name yet')}</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex gap-1">
                    <dt className="flex-none text-ink-2">{tx('Who gets it:')}</dt>
                    <dd className="text-ink">{tx(row.who)}</dd>
                  </div>
                </dl>
              </div>
              <Toggle on={Boolean(k[row.key])} onChange={() => save.mutate({ ...k, [row.key]: !k[row.key] })} label={tx('WhatsApp: {kind}', { kind: tx(row.name) })} disabled={save.isPending || !view.configured} describedBy={`${hint}-${row.key}`} />
            </li>
          );
        })}
      </ul>
      {!view.configured ? <p className="mt-2 text-xs text-ink-2">{tx('These switches work once the details are saved (step 3).')}</p> : null}
      {save.isError ? <p role="alert" className="mt-2 text-sm text-danger">{waWords(save.error, tx('Couldn’t save it. Please try again.'))}</p> : null}
    </section>
  );
}

/** Usage: this month, the last 30 days, failures and the messages that went by SMS instead. */
export function WaUsageCard() {
  const q = useQuery({ queryKey: WHATSAPP_USAGE_KEY, queryFn: () => whatsappApi(apiClient).usage() });
  const u = q.data;
  const tiles: { label: string; value: number; note: string; tone?: string }[] = u
    ? [
        { label: msg('This month'), value: u.thisMonth.accepted, note: tx('messages sent') },
        { label: msg('Last 30 days'), value: u.last30Days?.accepted ?? 0, note: tx('{count} delivered', { count: u.last30Days?.delivered ?? 0 }) },
        { label: msg('Failed (30 days)'), value: u.last30Days?.failed ?? 0, note: tx('didn’t reach WhatsApp'), tone: (u.last30Days?.failed ?? 0) > 0 ? 'text-danger' : undefined },
        { label: msg('By SMS instead (30 days)'), value: u.last30Days?.fallback ?? 0, note: tx('after WhatsApp failed') },
      ]
    : [];
  return (
    <section className="card card-pad" aria-labelledby="wa-usage-heading" data-wa-usage>
      <h2 id="wa-usage-heading" className="font-display text-base font-semibold text-ink">{tx('Usage')}</h2>
      <p className="mb-3 text-sm text-ink-2">{tx('Messages given to WhatsApp — what Meta may charge for.')}</p>
      {q.isError ? (
        <LoadError what={tx('the WhatsApp usage')} onRetry={() => void q.refetch()} />
      ) : !u ? (
        <p className="text-sm text-ink-2">{tx('Loading…')}</p>
      ) : (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-lg border border-line p-3" data-wa-usage-tile={t.label}>
              <dt className="text-xs font-medium text-ink-2">{tx(t.label)}</dt>
              <dd className={`text-2xl font-semibold tabular-nums ${t.tone ?? 'text-ink'}`}>{t.value}</dd>
              <dd className="text-xs text-ink-2">{t.note}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

const STATUS: Record<string, { text: string; tone: BadgeTone }> = {
  SENT: { text: msg('Sent'), tone: 'info' },
  DELIVERED: { text: msg('Delivered'), tone: 'success' },
  FAILED: { text: msg('Failed'), tone: 'danger' },
  SENDING: { text: msg('Sending'), tone: 'neutral' },
  WAITING: { text: msg('Waiting'), tone: 'neutral' },
  HELD: { text: msg('Held'), tone: 'neutral' },
  CANCELLED: { text: msg('Cancelled'), tone: 'neutral' },
  BLOCKED: { text: msg('Not sent'), tone: 'warning' },
};

/** The last 10 WhatsApp messages and a link to the full log, filtered to WhatsApp. */
export function WaRecentCard({ recent, isError, onRetry }: { recent: WhatsAppRecent | undefined; isError: boolean; onRetry: () => void }) {
  const zone = useCompanyTimeZone();
  return (
    <section className="card card-pad" aria-labelledby="wa-recent-heading" data-wa-recent>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="wa-recent-heading" className="font-display text-base font-semibold text-ink">{tx('Recent messages')}</h2>
        <Link to={WA_LOG_LINK} className="tap text-sm font-semibold text-brand underline-offset-2 hover:underline touch-wide:min-h-11 touch-wide:inline-flex touch-wide:items-center">
          {tx('Open the full log')}</Link>
      </div>
      {isError ? (
        <LoadError what={tx('the recent WhatsApp messages')} onRetry={onRetry} />
      ) : !recent ? (
        <p className="text-sm text-ink-2">{tx('Loading…')}</p>
      ) : recent.messages.length === 0 ? (
        <p className="text-sm text-ink-2">{tx('No WhatsApp messages yet. The test message in step 4 shows here.')}</p>
      ) : (
        <ul className="divide-y divide-line">
          {recent.messages.map((m) => {
            const s = STATUS[m.status] ?? { text: m.status, tone: 'neutral' as const };
            return (
              <li key={m.id} className="grid gap-0.5 py-2 first:pt-0 last:pb-0 text-sm" data-wa-recent-row={m.status}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium text-ink">{templateRowName(m.template)}</span>
                  <Badge tone={s.tone} dot>{s.text === 'Held' ? tx('Held', undefined, 'message') : tx(s.text)}</Badge>
                  <span className="ms-auto text-xs text-ink-2">{dateTimeTextL(m.at, zone)}</span>
                </div>
                <p className="text-xs text-ink-2">
                  <bdi>{m.userName ?? (m.kind === 'TEST' ? tx('Test') : tx('Someone'))}</bdi> · <span dir="ltr">{m.phone}</span>
                </p>
                {m.status === 'FAILED' && m.reason ? <p dir="auto" className="text-xs text-danger">{m.reason}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
