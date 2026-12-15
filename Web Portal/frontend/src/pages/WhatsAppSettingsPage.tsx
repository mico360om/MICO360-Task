import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { whatsappApi, type WaKind, type WaKinds, type WaTemplateKey, type WaTemplates, type WhatsAppView } from '../api/whatsapp';
import { dateTimeText } from '../lib/day-words';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { WHATSAPP_CONFIG_KEY, whatsappChip } from '../lib/whatsapp-status';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Toggle } from '../components/ui/Toggle';
import { fieldClass } from '../components/ui/Field';
import { usageBreakdown } from '../components/settings/SmsUsageCard';
import { ApiError } from '../lib/api-client';
import { usePageName } from '../lib/page-meta';

export const WHATSAPP_USAGE_KEY = ['whatsapp', 'usage'] as const;

const words = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);

/** One row per template: what it is for, Meta's category and the suggested text to paste into Meta (design, 15 Dec 2026). */
export const WA_TEMPLATE_ROWS: { key: WaTemplateKey; name: string; category: 'Utility' | 'Authentication' | null; text: string | null }[] = [
  { key: 'superUrgent', name: 'Super Urgent task', category: 'Utility', text: 'MICO360 Tasks - Super Urgent task\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'meeting', name: 'Meeting starting soon', category: 'Utility', text: 'MICO360 Tasks - your meeting starts soon\n\n{{1}}\n\nOpen the meeting: {{2}}' },
  { key: 'approval', name: 'Approval waiting too long', category: 'Utility', text: 'MICO360 Tasks - waiting for your approval\n\n{{1}}\n\nOpen it: {{2}}' },
  { key: 'urgentOverdue', name: 'Urgent task overdue', category: 'Utility', text: 'MICO360 Tasks - Urgent task overdue\n\n{{1}}\n\nOpen the task: {{2}}' },
  { key: 'system', name: 'System alerts', category: 'Utility', text: 'MICO360 Tasks - system alert for administrators\n\n{{1}}\n\nOpen: {{2}}' },
  { key: 'signIn', name: 'Sign-in code', category: 'Authentication', text: '{{1}} is your verification code.' },
  { key: 'test', name: 'Test message', category: null, text: null },
];

/** "What sends a WhatsApp message": one switch per kind, each with one line saying what it sends. */
export const WA_KIND_ROWS: { key: WaKind; name: string; line: string }[] = [
  { key: 'superUrgent', name: 'Super Urgent tasks', line: 'When someone is given a Super Urgent task, before it’s due and while it’s overdue.' },
  { key: 'meeting', name: 'Meeting starting soon', line: '15 minutes before a meeting, to the organizer and everyone who accepted.' },
  { key: 'approval', name: 'Approval waiting too long', line: 'To the people who can approve a task or a room booking that has waited too long.' },
  { key: 'urgentOverdue', name: 'Urgent task overdue', line: 'To each person on an Urgent task the morning after it was due.' },
  { key: 'system', name: 'System alerts', line: 'Admins only: a failed backup, a job failing again and again, or a restart after a crash.' },
  { key: 'signIn', name: 'Sign-in code', line: 'People with two-step sign-in can get their code by WhatsApp. It needs the sign-in template’s name.' },
];

/** The owner's steps at Meta (design doc, 15 Dec 2026), shown on the page. */
export const META_STEPS: string[] = [
  'A Meta Business account (business.facebook.com), verified.',
  'A WhatsApp Business account and a phone number used only for this. It can’t stay on the WhatsApp app.',
  'A Meta app (developers.facebook.com, type Business) with the WhatsApp product, and a System User with a permanent access token (whatsapp_business_messaging and whatsapp_business_management).',
  'Copy the Phone number ID and the WhatsApp Business account ID into Details below, with the token.',
  'Create the message templates below in WhatsApp Manager, with the same names and language, and wait for Meta to approve them.',
  'Optional, for delivery reports: in the app’s WhatsApp → Configuration, enter the Callback URL and Verify token shown below, subscribe to “messages”, and paste the app’s App secret into Details.',
];

/**
 * System Settings → WhatsApp (administrators, 15 Dec 2026): urgent alerts by WhatsApp as well as SMS, through Meta's
 * WhatsApp Business Cloud API. The details (the token and app secret are never shown again), a test message, the on
 * switch (only after a test passed with the current details), the templates, what sends a message, usage and delivery
 * reports.
 */
export function WhatsAppSettingsPage() {
  usePageName('WhatsApp');
  const api = whatsappApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: WHATSAPP_CONFIG_KEY, queryFn: () => api.config() });
  const put = (v: WhatsAppView) => qc.setQueryData(WHATSAPP_CONFIG_KEY, v);
  const view = q.data;

  return (
    <div>
      <PageHeader
        eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">System Settings</Link>}
        title="WhatsApp"
        subtitle="Urgent alerts by WhatsApp as well as SMS, through Meta’s WhatsApp Business Cloud API."
        actions={
          <Link to="/admin/settings/sms/log" className="inline-flex items-center rounded-lg border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:!min-h-11">
            Open SMS log
          </Link>
        }
      />
      {q.isError ? (
        <LoadError what="the WhatsApp settings" onRetry={() => void q.refetch()} />
      ) : !view ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : (
        <div className="grid gap-4">
          <SwitchCard view={view} onView={put} />
          <DetailsCard view={view} onView={put} />
          <TestCard view={view} onView={put} />
          <TemplatesCard view={view} onView={put} />
          <KindsCard view={view} onView={put} />
          <UsageCard />
          <ReportsCard view={view} />
          <MetaStepsCard />
        </div>
      )}
    </div>
  );
}

/** Why WhatsApp can't be switched on yet; null when it can. */
export function whyNotOn(view: Pick<WhatsAppView, 'configured' | 'tested'>): string | null {
  if (!view.configured) return 'Save the details first.';
  if (!view.tested) return 'Send a test message first. WhatsApp can be switched on once a test went.';
  return null;
}

function SwitchCard({ view, onView }: { view: WhatsAppView; onView: (v: WhatsAppView) => void }) {
  const api = whatsappApi(apiClient);
  const zone = useCompanyTimeZone();
  const hint = useId();
  const set = useMutation({ mutationFn: (on: boolean) => api.setEnabled(on), onSuccess: onView });
  const why = whyNotOn(view);
  const chip = whatsappChip(view);
  return (
    <section className="card card-pad" aria-labelledby="wa-switch-heading" data-wa-switch>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="wa-switch-heading" className="text-base font-semibold text-ink">
              WhatsApp alerts are {view.enabled ? 'on' : 'off'}
            </h2>
            {chip ? <Badge tone={chip.tone} dot>{chip.text}</Badge> : null}
          </div>
          <p id={hint} className="text-sm text-ink-2">
            {view.enabled
              ? 'People who chose WhatsApp for urgent alerts get them by WhatsApp. If WhatsApp doesn’t work, they get an SMS when they allowed it.'
              : (why ?? 'Nothing is sent by WhatsApp while it is off.')}
          </p>
          {view.status === 'ERROR' && view.lastError ? (
            <p role="alert" className="mt-1 text-sm text-danger">
              Last error{view.lastErrorAt ? ` ${dateTimeText(view.lastErrorAt, zone)}` : ''}: {view.lastError}
            </p>
          ) : null}
          {view.problem ? <p role="alert" className="mt-1 text-sm text-danger">{view.problem}</p> : null}
        </div>
        <Toggle on={view.enabled} onChange={() => set.mutate(!view.enabled)} label="WhatsApp alerts" disabled={set.isPending || (!view.enabled && Boolean(why))} describedBy={hint} />
      </div>
      {set.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(set.error, 'Couldn’t change it. Please try again.')}</p> : null}
    </section>
  );
}

/** The Meta details. The access token and app secret are typed, sent once and never shown again: only "Saved". */
function DetailsCard({ view, onView }: { view: WhatsAppView; onView: (v: WhatsAppView) => void }) {
  const api = whatsappApi(apiClient);
  const [phoneNumberId, setPhoneNumberId] = useState(view.phoneNumberId);
  const [businessAccountId, setBusinessAccountId] = useState(view.businessAccountId);
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [removeSecret, setRemoveSecret] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    setPhoneNumberId(view.phoneNumberId);
    setBusinessAccountId(view.businessAccountId);
  }, [view.phoneNumberId, view.businessAccountId]);
  const save = useMutation({
    mutationFn: () =>
      api.saveConfig({
        phoneNumberId: phoneNumberId.trim(),
        businessAccountId: businessAccountId.trim(),
        ...(token.trim() ? { token: token.trim() } : {}),
        ...(removeSecret ? { appSecret: null } : secret.trim() ? { appSecret: secret.trim() } : {}),
      }),
    onSuccess: (r) => {
      onView(r.data);
      setToken('');
      setSecret('');
      setRemoveSecret(false);
      setNote(
        r.meta.changed.length === 0
          ? 'Nothing changed.'
          : r.meta.turnedOff
            ? 'Saved. WhatsApp alerts were switched off: send a test message, then switch them on again.'
            : 'Saved. Send a test message with these details.',
      );
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setNote(null);
    if (!phoneNumberId.trim() || !businessAccountId.trim()) return setLocal('Enter the Phone number ID and the WhatsApp Business account ID.');
    if (!view.tokenSaved && !token.trim()) return setLocal('Enter the access token.');
    setLocal(null);
    save.mutate();
  };
  return (
    <section className="card card-pad" aria-labelledby="wa-details-heading" data-wa-details>
      <h2 id="wa-details-heading" className="eyebrow mb-1">Details</h2>
      <p className="mb-3 text-sm text-ink-2">From your Meta app. Changing any detail switches WhatsApp alerts off until a new test passes.</p>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit} autoComplete="off">
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Phone number ID</span>
          <input className={fieldClass()} value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} inputMode="numeric" spellCheck={false} autoComplete="off" />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">WhatsApp Business account ID</span>
          <input className={fieldClass()} value={businessAccountId} onChange={(e) => setBusinessAccountId(e.target.value)} inputMode="numeric" spellCheck={false} autoComplete="off" />
        </label>
        <div className="grid gap-1 text-sm">
          <label htmlFor="wa-token" className="font-medium text-ink">Access token</label>
          <input id="wa-token" type="password" className={fieldClass()} value={token} onChange={(e) => setToken(e.target.value)} autoComplete="new-password" spellCheck={false} placeholder={view.tokenSaved ? 'Saved' : ''} aria-describedby="wa-token-hint" />
          <span id="wa-token-hint" className="text-xs text-ink-2">{view.tokenSaved ? 'Saved. Leave it blank to keep it.' : 'The System User’s permanent token.'}</span>
        </div>
        <div className="grid gap-1 text-sm">
          <label htmlFor="wa-app-secret" className="font-medium text-ink">
            App secret <span className="font-normal text-ink-2">(optional, for delivery reports)</span>
          </label>
          {removeSecret ? (
            <p id="wa-app-secret" className="text-sm text-ink-2">
              Removed when you save.{' '}
              <button type="button" className="text-brand underline" onClick={() => setRemoveSecret(false)}>Keep it</button>
            </p>
          ) : (
            <>
              <input id="wa-app-secret" type="password" className={fieldClass()} value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" spellCheck={false} placeholder={view.appSecretSaved ? 'Saved' : ''} />
              <span className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                {view.appSecretSaved ? 'Saved. Leave it blank to keep it.' : 'Not saved.'}
                {view.appSecretSaved ? (
                  <button type="button" className="text-danger underline" onClick={() => (setSecret(''), setRemoveSecret(true))}>Remove</button>
                ) : null}
              </span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={save.isPending}>Save details</Button>
          <p role="status" className="text-sm">
            {local ? <span className="text-danger">{local}</span> : note ? <span className="text-ink-2">{note}</span> : null}
          </p>
        </div>
        {save.isError ? <p role="alert" className="text-sm text-danger sm:col-span-2">{words(save.error, 'Couldn’t save the details. Please try again.')}</p> : null}
      </form>
    </section>
  );
}

/** The test message (the test template) to the administrator's own mobile number. */
function TestCard({ view, onView }: { view: WhatsAppView; onView: (v: WhatsAppView) => void }) {
  const api = whatsappApi(apiClient);
  const zone = useCompanyTimeZone();
  const test = useMutation({ mutationFn: () => api.test(), onSuccess: (r) => onView(r.view) });
  const r = test.data;
  return (
    <section className="card card-pad" aria-labelledby="wa-test-heading" data-wa-test>
      <h2 id="wa-test-heading" className="eyebrow mb-1">Test message</h2>
      <p className="mb-3 text-sm text-ink-2">
        Sends the test template to your own mobile number, the one in{' '}
        <Link to="/settings" className="text-brand underline">Settings → Notifications</Link>. WhatsApp can be switched on once a test went.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={() => test.mutate()} loading={test.isPending} disabled={!view.configured}>
          Send test message
        </Button>
        <p role="status" className="text-sm">
          {r ? (
            r.ok ? (
              <span className="text-success">{r.message ?? `Meta accepted the test${r.to ? ` to ${r.to}` : ''}. Check your WhatsApp.`}</span>
            ) : (
              <span className="text-danger">{r.message ?? `The test didn’t go: ${r.reason ?? 'no reason given.'}`}</span>
            )
          ) : null}
        </p>
      </div>
      {r && !r.ok && r.message && r.reason ? <p className="mt-1 text-xs text-ink-2">{r.reason}</p> : null}
      {test.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(test.error, 'Couldn’t send the test. Please try again.')}</p> : null}
      {!r && view.tested && view.testedAt ? <p className="mt-2 text-xs text-ink-2">Test passed to {view.testedTo ?? 'a phone'} {dateTimeText(view.testedAt, zone)}.</p> : null}
    </section>
  );
}

/** A small Copy button for a value shown on the page. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:bg-ground [@media(pointer:coarse)]:min-h-11"
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function TemplatesCard({ view, onView }: { view: WhatsAppView; onView: (v: WhatsAppView) => void }) {
  const api = whatsappApi(apiClient);
  const qc = useQueryClient();
  const [draft, setDraft] = useState<WaTemplates>(view.templates);
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => setDraft(view.templates), [view.templates]);
  const save = useMutation({
    mutationFn: (t: WaTemplates) => api.saveTemplates(t),
    onSuccess: (v) => (v && typeof v === 'object' && 'templates' in v ? onView(v) : void qc.invalidateQueries({ queryKey: WHATSAPP_CONFIG_KEY })),
  });
  const change = (key: WaTemplateKey, field: 'name' | 'language', value: string) => {
    save.reset();
    setDraft((d) => ({ ...d, [key]: { ...d[key], [field]: value } }));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const clean = Object.fromEntries(WA_TEMPLATE_ROWS.map((r) => [r.key, { name: (draft[r.key]?.name ?? '').trim(), language: (draft[r.key]?.language ?? '').trim() }])) as WaTemplates;
    const missing = WA_TEMPLATE_ROWS.find((r) => r.key !== 'signIn' && (!clean[r.key].name || !clean[r.key].language));
    if (missing) return setLocal(`Enter the name and language of the “${missing.name}” template.`);
    if (clean.signIn.name && !clean.signIn.language) return setLocal('Enter the language of the “Sign-in code” template.');
    setLocal(null);
    save.mutate(clean);
  };
  return (
    <section className="card card-pad" aria-labelledby="wa-templates-heading" data-wa-templates>
      <h2 id="wa-templates-heading" className="eyebrow mb-1">Templates</h2>
      <p className="mb-3 text-sm text-ink-2">
        WhatsApp lets a business start a chat only with a template Meta approved. Create each one at Meta with this name, language and text, then save the names here. In the text,{' '}
        {'{{1}}'} is the alert and {'{{2}}'} is the link.
      </p>
      <form onSubmit={submit}>
        <ul className="grid gap-4">
          {WA_TEMPLATE_ROWS.map((row) => {
            const t = draft[row.key] ?? { name: '', language: '' };
            return (
              <li key={row.key} className="rounded-lg border border-line p-3" data-wa-template={row.key}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink">{row.name}</span>
                  {row.category ? <Badge tone={row.category === 'Authentication' ? 'info' : 'neutral'}>{row.category}</Badge> : null}
                </div>
                <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                  <label className="grid gap-1 text-sm">
                    <span className="font-medium text-ink">Template name</span>
                    <input className={fieldClass()} value={t.name} onChange={(e) => change(row.key, 'name', e.target.value)} aria-label={`${row.name} template name`} spellCheck={false} autoComplete="off" />
                  </label>
                  <label className="grid gap-1 text-sm">
                    <span className="font-medium text-ink">Language</span>
                    <input className={fieldClass()} value={t.language} onChange={(e) => change(row.key, 'language', e.target.value)} aria-label={`${row.name} language`} spellCheck={false} autoComplete="off" placeholder="en" />
                  </label>
                </div>
                {row.text ? (
                  <div className="mt-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-ink-2">Suggested text</span>
                      <CopyButton value={row.text} label={`${row.name} text`} />
                    </div>
                    <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-ground p-2 font-mono text-xs text-ink [overflow-wrap:anywhere]">{row.text}</pre>
                    {row.key === 'signIn' ? (
                      <p className="mt-1 text-xs text-ink-2">Meta writes this text itself; add the “Copy code” button. Leave the name empty and codes never go by WhatsApp.</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-ink-2">Meta makes “hello_world” (language en_US) for every new account. Use it, or another approved template without placeholders.</p>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" loading={save.isPending}>Save templates</Button>
          <p role="status" className="text-sm">
            {local ? <span className="text-danger">{local}</span> : save.isSuccess ? <span className="text-ink-2">Saved.</span> : null}
          </p>
        </div>
        {save.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(save.error, 'Couldn’t save the templates. Please try again.')}</p> : null}
      </form>
    </section>
  );
}

function KindsCard({ view, onView }: { view: WhatsAppView; onView: (v: WhatsAppView) => void }) {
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
      <h2 id="wa-kinds-heading" className="eyebrow mb-1">What sends a WhatsApp message</h2>
      <p className="mb-3 text-sm text-ink-2">Each kind needs its template’s name. People choose WhatsApp, SMS or both for themselves in Settings → Notifications.</p>
      <ul className="grid gap-3">
        {WA_KIND_ROWS.map((row) => (
          <li key={row.key} className="flex items-center justify-between gap-3" data-wa-kind={row.key}>
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">{row.name}</p>
              <p id={`${hint}-${row.key}`} className="text-xs text-ink-2">
                {row.line}
                {!view.templates[row.key]?.name ? <span className="text-warning"> No template name yet.</span> : null}
              </p>
            </div>
            <Toggle on={Boolean(k[row.key])} onChange={() => save.mutate({ ...k, [row.key]: !k[row.key] })} label={`WhatsApp: ${row.name}`} disabled={save.isPending} describedBy={`${hint}-${row.key}`} />
          </li>
        ))}
      </ul>
      {save.isError ? <p role="alert" className="mt-2 text-sm text-danger">{words(save.error, 'Couldn’t save it. Please try again.')}</p> : null}
    </section>
  );
}

function UsageCard() {
  const q = useQuery({ queryKey: WHATSAPP_USAGE_KEY, queryFn: () => whatsappApi(apiClient).usage() });
  const u = q.data;
  return (
    <section className="card card-pad" aria-labelledby="wa-usage-heading" data-wa-usage>
      <h2 id="wa-usage-heading" className="eyebrow mb-1">Usage</h2>
      <p className="mb-3 text-sm text-ink-2">Messages given to WhatsApp — what Meta may charge for. The SMS log lists each one.</p>
      {q.isError ? (
        <LoadError what="the WhatsApp usage" onRetry={() => void q.refetch()} />
      ) : !u ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-3">
          {(
            [
              ['Today', u.today],
              ['This month', u.thisMonth],
              ['Last month', u.lastMonth],
            ] as const
          ).map(([label, c]) => (
            <div key={label} className="rounded-lg border border-line p-3">
              <dt className="text-xs font-medium uppercase tracking-wide text-ink-2">{label}</dt>
              <dd className="text-2xl font-semibold text-ink">{c.accepted}</dd>
              <dd className="text-xs text-ink-2">{usageBreakdown(c)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function ReportsCard({ view }: { view: WhatsAppView }) {
  return (
    <section className="card card-pad" aria-labelledby="wa-reports-heading" data-wa-reports>
      <h2 id="wa-reports-heading" className="eyebrow mb-1">Delivery reports</h2>
      <p className="mb-3 text-sm text-ink-2">
        Optional. With them, the SMS log shows when a WhatsApp message was delivered or failed, and a failed one can go by SMS instead. Enter these in your Meta app’s WhatsApp → Configuration and subscribe to “messages”.
      </p>
      <dl className="grid gap-3 text-sm">
        <div>
          <dt className="font-medium text-ink">Callback URL</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2">
            <code dir="ltr" className="break-all rounded bg-ground px-2 py-1 font-mono text-xs text-ink">{view.webhookUrl}</code>
            <CopyButton value={view.webhookUrl} label="Callback URL" />
          </dd>
        </div>
        <div>
          <dt className="font-medium text-ink">Verify token</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-2">
            {view.verifyToken ? (
              <>
                <code dir="ltr" className="break-all rounded bg-ground px-2 py-1 font-mono text-xs text-ink">{view.verifyToken}</code>
                <CopyButton value={view.verifyToken} label="Verify token" />
              </>
            ) : (
              <span className="text-ink-2">Made when you first save the details.</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-ink">App secret</dt>
          <dd className={`mt-1 ${view.appSecretSaved ? 'text-success' : 'text-ink-2'}`}>
            {view.appSecretSaved ? 'Saved. Reports are checked with it.' : 'Not saved. Reports are ignored until you add it under Details.'}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function MetaStepsCard() {
  return (
    <section className="card card-pad" aria-labelledby="wa-meta-heading" data-wa-meta-steps>
      <h2 id="wa-meta-heading" className="eyebrow mb-1">Set up at Meta</h2>
      <p className="mb-2 text-sm text-ink-2">Done once, by the company’s Meta account owner. Only Meta’s official WhatsApp Business Cloud API is used.</p>
      <ol className="grid list-decimal gap-1.5 pl-5 text-sm text-ink">
        {META_STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </section>
  );
}
