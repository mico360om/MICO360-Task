import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { ME_KEY } from '../../lib/own-user';
import { apiClient } from '../../api/client';
import { smsApi } from '../../api/sms';
import { whatsappApi, type WaCheck, type WaTemplateKey, type WaTemplates, type WhatsAppView } from '../../api/whatsapp';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { maskPhone, normalizePhone, DEFAULT_SMS_DIAL } from '../../lib/sms-phone';
import { WHATSAPP_CONFIG_KEY } from '../../lib/whatsapp-status';
import { currentStep, detailsProblems, neededTemplates, qualityWords, templateStatus, tokenHint, type DetailsField, type LastSends, type WaStep, type WaStepKey } from '../../lib/whatsapp-setup';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { PhoneInput } from '../settings/PhoneInput';
import { SMS_ME_KEY } from '../settings/SmsSettings';
import { CopyButton, CopyValue, FieldHelp, MetaLink, waWords } from './WaParts';
import { WA_TEMPLATE_ROWS } from './wa-rows';
import { plural, t as tx } from '../../lib/i18n';
import { fill as fillParts } from '../i18n/fill';
import { dateTimeTextL } from '../../lib/i18n/day-words-l10n';

/**
 * The setup guide (owner, 16 Dec 2026): seven numbered steps that tick themselves as they are done. The step to do
 * next is open; the others open with a click. Steps 1–2 happen at Meta (plain instructions with links); 3–7 here.
 */

type OnView = (v: WhatsAppView) => void;
export type CheckMutation = UseMutationResult<{ check: WaCheck | null; view: WhatsAppView }, Error, void>;

export function WaSetupGuide({ view, steps, last, onView, check }: { view: WhatsAppView; steps: WaStep[]; last: LastSends; onView: OnView; check: CheckMutation }) {
  const now = currentStep(steps);
  const [open, setOpen] = useState<Set<WaStepKey>>(() => new Set(now && !view.enabled ? [now.key] : []));
  // When a step gets done, the next one opens by itself.
  useEffect(() => {
    if (now && !view.enabled) setOpen((o) => (o.has(now.key) ? o : new Set([...o, now.key])));
  }, [now?.key, view.enabled]);
  const toggle = (k: WaStepKey) => setOpen((o) => {
    const n = new Set(o);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  });
  // Everything done and on: the steps fold away (one click shows them again).
  const allDone = !now && view.enabled;
  const [showSteps, setShowSteps] = useState(!allDone);
  const doneCount = steps.filter((s) => s.done && !s.optional).length;
  const needed = steps.filter((s) => !s.optional).length;

  const body: Record<WaStepKey, ReactNode> = {
    meta: <MetaAccountStep />,
    app: <MetaAppStep />,
    details: <DetailsStep view={view} onView={onView} check={check} />,
    test: <TestStep view={view} onView={onView} />,
    templates: <TemplatesStep view={view} onView={onView} last={last} check={check} />,
    reports: <ReportsStep view={view} onView={onView} />,
    on: <SwitchOnStep view={view} onView={onView} />,
  };

  return (
    <section className="card card-pad" aria-labelledby="wa-guide-heading" data-wa-guide id="wa-guide">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="wa-guide-heading" className="font-display text-base font-semibold text-ink">{tx('Set up WhatsApp, step by step')}</h2>
          <p className="text-sm text-ink-2">{tx('Each step ticks itself when it’s done. Steps 1 and 2 are done once at Meta, by whoever looks after the company’s Facebook or Meta account.')}</p>
        </div>
        <span className="text-sm font-semibold text-ink-2" data-wa-progress>
          {tx('{done} of {needed} done', { done: doneCount, needed })}
        </span>
      </div>
      <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-ground" aria-hidden="true">
        <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.round((doneCount / needed) * 100)}%` }} />
      </div>
      {allDone ? (
        <button type="button" className="tap mb-2 text-sm font-semibold text-brand underline-offset-2 hover:underline touch-wide:min-h-11" aria-expanded={showSteps} aria-controls="wa-steps" onClick={() => setShowSteps((v) => !v)}>
          {showSteps ? tx('Hide the setup steps') : tx('All done — show the setup steps')}
        </button>
      ) : null}
      {showSteps || !allDone ? (
        <ol id="wa-steps" className="grid gap-2">
          {steps.map((s) => (
            <StepItem key={s.key} step={s} current={now?.key === s.key} open={open.has(s.key)} onToggle={() => toggle(s.key)}>
              {body[s.key]}
            </StepItem>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function StepItem({ step, current, open, onToggle, children }: { step: WaStep; current: boolean; open: boolean; onToggle: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <li
      id={`wa-step-${step.key}`}
      data-wa-step={step.key}
      data-done={step.done ? 'true' : 'false'}
      className={`rounded-xl border transition-colors ${current ? 'border-brand/40 bg-brand/[0.03]' : 'border-line'}`}
    >
      <h3>
        <button type="button" className="flex w-full items-center gap-3 rounded-xl p-3 text-start touch-wide:min-h-11" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <span
            className={`grid h-8 w-8 flex-none place-items-center rounded-full text-sm font-bold ${step.done ? 'bg-success text-white' : current ? 'bg-brand text-white' : 'bg-ground text-ink-2'}`}
            aria-hidden="true"
          >
            {step.done ? (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12l5 5L20 7" />
              </svg>
            ) : (
              step.n
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="sr-only">{tx('Step {n}: ', { n: step.n })}</span>
            <span className="font-semibold text-ink">{step.title}</span>
            <span className="sr-only">{step.done ? tx(' (done)') : current ? tx(' (do this next)') : ''}</span>
          </span>
          {step.done ? <Badge tone="success">{tx('Done')}</Badge> : current ? <Badge tone="brand">{tx('Next')}</Badge> : step.optional ? <Badge>{tx('Optional')}</Badge> : null}
          <svg viewBox="0 0 24 24" className={`h-4 w-4 flex-none text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </h3>
      {open ? (
        <div id={id} className="border-t border-line px-3 pb-4 pt-3 text-sm text-ink sm:ps-14">
          {children}
        </div>
      ) : null}
    </li>
  );
}

const Steps = ({ children }: { children: ReactNode }) => <ol className="grid list-decimal gap-1.5 ps-5 text-sm leading-relaxed text-ink">{children}</ol>;

function MetaAccountStep() {
  return (
    <div className="grid gap-2">
      <Steps>
        <li>
          {fillParts(tx('Open {link} and make (or open) your company’s Meta Business account. Verify the business when Meta asks — it lifts the low starting limits.'), {
            link: <MetaLink href="https://business.facebook.com"><bdi dir="ltr" translate="no">business.facebook.com</bdi></MetaLink>,
          })}
        </li>
        <li>{tx('Get a phone number only for these alerts: a new SIM or a landline that can receive a code by SMS or call. It can’t be used in the WhatsApp app at the same time.')}</li>
        <li>
          {fillParts(tx('In {link}, add the number and choose the display name people will see (for example “Contoso Projects”).'), {
            link: <MetaLink href="https://business.facebook.com/wa/manage/home/"><span translate="no">WhatsApp Manager</span></MetaLink>,
          })}
        </li>
      </Steps>
      <p className="text-xs text-ink-2">{tx('This step ticks itself once the details are saved in step 3. Only Meta’s official WhatsApp Business Cloud API is used; Meta charges per message.')}</p>
    </div>
  );
}

function MetaAppStep() {
  return (
    <div className="grid gap-2">
      <Steps>
        <li>
          {fillParts(tx('Open {link} → Create app → type {business}, and add the {whatsapp} product.'), {
            link: <MetaLink href="https://developers.facebook.com/apps"><bdi dir="ltr" translate="no">developers.facebook.com → My Apps</bdi></MetaLink>,
            business: <b translate="no">Business</b>,
            whatsapp: <b translate="no">WhatsApp</b>,
          })}
        </li>
        <li>
          {fillParts(tx('In {link}, add a system user (Admin) and give it the app and your WhatsApp account.'), {
            link: <MetaLink href="https://business.facebook.com/settings/system-users"><span translate="no">Business settings → System users</span></MetaLink>,
          })}
        </li>
        <li>
          {fillParts(tx('Press {button}: pick the app, expiry {never}, and the permissions {messaging} and {management}.'), {
            button: <b translate="no">Generate new token</b>,
            never: <b translate="no">Never</b>,
            messaging: <code className="font-mono text-xs">whatsapp_business_messaging</code>,
            management: <code className="font-mono text-xs">whatsapp_business_management</code>,
          })}
        </li>
        <li>{tx('Copy the token (it starts with “EAA”). Meta shows it only once — paste it in step 3 straight away.')}</li>
      </Steps>
      <p className="text-xs text-ink-2">{tx('Don’t use the temporary token on the API Setup page: it stops working after 24 hours.')}</p>
    </div>
  );
}

const DETAIL_HELP: Record<'phoneNumberId' | 'businessAccountId' | 'token', ReactNode> = {
  phoneNumberId: (
    <>
      {fillParts(tx('In {link} → WhatsApp → {setup}, pick your number under “From”: the {id} is shown below it. It’s a long number like 106540352242922 — not the phone number itself.'), {
        link: <MetaLink href="https://developers.facebook.com/apps">{tx('your Meta app')}</MetaLink>,
        setup: <b translate="no">API Setup</b>,
        id: <b translate="no">Phone number ID</b>,
      })}
    </>
  ),
  businessAccountId: (
    <>
      {fillParts(tx('The same API Setup page shows the {id} just below the Phone number ID. It’s also in WhatsApp Manager → Account tools.'), {
        id: <b translate="no">WhatsApp Business Account ID</b>,
      })}
    </>
  ),
  token: <>{tx('The permanent token you made for the system user in step 2. It starts with “EAA” and is long (about 200 letters and numbers).')}</>,
};

function DetailsStep({ view, onView, check }: { view: WhatsAppView; onView: OnView; check: CheckMutation }) {
  const api = whatsappApi(apiClient);
  const zone = useCompanyTimeZone();
  const [phoneNumberId, setPhoneNumberId] = useState(view.phoneNumberId);
  const [businessAccountId, setBusinessAccountId] = useState(view.businessAccountId);
  const [token, setToken] = useState('');
  const [problems, setProblems] = useState<Partial<Record<DetailsField, string>>>({});
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    setPhoneNumberId(view.phoneNumberId);
    setBusinessAccountId(view.businessAccountId);
  }, [view.phoneNumberId, view.businessAccountId]);
  const save = useMutation({
    mutationFn: () => api.saveConfig({ phoneNumberId: phoneNumberId.trim(), businessAccountId: businessAccountId.trim(), ...(token.trim() ? { token: token.trim() } : {}) }),
    onSuccess: (r) => {
      onView(r.data);
      setToken('');
      check.reset();
      setNote(
        r.meta.changed.length === 0
          ? tx('Nothing changed.')
          : r.meta.turnedOff
            ? tx('Saved. WhatsApp alerts were switched off: press Check connection, send a test, then switch them on again.')
            : tx('Saved. Now press Check connection.'),
      );
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setNote(null);
    const p = detailsProblems({ phoneNumberId, businessAccountId, token, tokenSaved: view.tokenSaved, appSecret: '' });
    setProblems(p);
    if (Object.keys(p).length) {
      document.getElementById(`wa-${Object.keys(p)[0]}`)?.focus();
      return;
    }
    save.mutate();
  };
  const hint = tokenHint(token);
  const field = (key: 'phoneNumberId' | 'businessAccountId', label: string, value: string, set: (v: string) => void) => (
    <div className="grid content-start gap-1 text-sm">
      <label htmlFor={`wa-${key}`} className="font-medium text-ink">{label}</label>
      <input
        id={`wa-${key}`}
        className={fieldClass(Boolean(problems[key]))}
        value={value}
        // Pasted IDs often bring spaces along: kept out.
        onChange={(e) => (set(e.target.value.replace(/\s+/g, '')), setProblems((p) => ({ ...p, [key]: undefined })))}
        inputMode="numeric"
        spellCheck={false}
        autoComplete="off"
        dir="ltr"
        placeholder={tx('e.g. {example}', { example: '106540352242922' })}
        aria-invalid={Boolean(problems[key])}
        aria-describedby={problems[key] ? `wa-${key}-err` : undefined}
      />
      {problems[key] ? <p id={`wa-${key}-err`} className="text-xs text-danger">{problems[key]}</p> : null}
      <FieldHelp>{DETAIL_HELP[key]}</FieldHelp>
    </div>
  );
  const c = view.check;
  return (
    <div className="grid gap-4">
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit} autoComplete="off" noValidate data-shortcut-save data-wa-details>
        {field('phoneNumberId', tx('Phone number ID'), phoneNumberId, setPhoneNumberId)}
        {field('businessAccountId', tx('WhatsApp Business account ID'), businessAccountId, setBusinessAccountId)}
        <div className="grid content-start gap-1 text-sm sm:col-span-2">
          <label htmlFor="wa-token" className="font-medium text-ink">
            {tx('Access token')}{' '}{view.tokenSaved ? <Badge tone="success">{tx('Saved')}</Badge> : null}
          </label>
          <input
            id="wa-token"
            type="password"
            className={fieldClass(Boolean(problems.token))}
            value={token}
            onChange={(e) => (setToken(e.target.value), setProblems((p) => ({ ...p, token: undefined })))}
            autoComplete="new-password"
            spellCheck={false}
            dir="ltr"
            placeholder={view.tokenSaved ? tx('Saved — leave empty to keep it') : tx('Paste the token (starts with EAA)')}
            aria-invalid={Boolean(problems.token)}
            aria-describedby="wa-token-hint"
          />
          <p id="wa-token-hint" className={`text-xs ${problems.token ? 'text-danger' : hint ? 'text-warning' : 'text-ink-2'}`}>
            {problems.token ?? hint ?? (view.tokenSaved ? tx('Kept secret: it is never shown again. Paste a new one only to replace it.') : tx('Kept secret: once saved, it is never shown again, not even to you.'))}
          </p>
          <FieldHelp>{DETAIL_HELP.token}</FieldHelp>
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" shortcut="save" showShortcut loading={save.isPending}>{tx('Save details')}</Button>
          <Button type="button" variant="secondary" onClick={() => check.mutate()} loading={check.isPending} disabled={!view.configured} data-wa-check>
            {tx('Check connection')}</Button>
          <p role="status" className="text-sm text-ink-2">{note}</p>
        </div>
        {save.isError ? <p role="alert" className="text-sm text-danger sm:col-span-2">{waWords(save.error, tx('Couldn’t save the details. Please try again.'))}</p> : null}
      </form>
      {!view.configured ? <p className="text-xs text-ink-2">{tx('Check connection asks Meta about your number with these details. Nothing is sent to anyone. Save the details first.')}</p> : null}
      {check.isError ? <p role="alert" className="text-sm text-danger">{waWords(check.error, tx('Couldn’t check the connection. Please try again.'))}</p> : null}
      {c ? <CheckResult check={c} zone={zone} /> : null}
    </div>
  );
}

function CheckResult({ check, zone }: { check: WaCheck; zone: string }) {
  if (!check.ok) {
    return (
      <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft p-3 text-sm" data-wa-check-result="failed">
        <p className="font-semibold text-danger">{tx('Meta didn’t accept these details')}</p>
        <p dir="auto" className="text-ink">{check.reason}</p>
        <p className="mt-1 text-xs text-ink-2">{tx('Checked {when}. Fix the detail it names, save, and check again.', { when: dateTimeTextL(check.at, zone) })}</p>
      </div>
    );
  }
  const q = qualityWords(check.qualityRating);
  return (
    <div className="rounded-lg border border-success/30 bg-success-soft p-3 text-sm" data-wa-check-result="ok">
      <p className="font-semibold text-success">{tx('Connected to Meta')}</p>
      <dl className="mt-1 grid gap-x-4 gap-y-1 text-ink sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-2">{tx('Business name')}</dt>
        <dd dir="auto">{check.verifiedName ?? '—'}</dd>
        <dt className="text-ink-2">{tx('Number')}</dt>
        <dd dir="ltr" className="text-start">{check.displayPhoneNumber ?? '—'}</dd>
        <dt className="text-ink-2">{tx('Quality rating')}</dt>
        <dd>
          <Badge tone={q.tone} dot>{q.text}</Badge>
        </dd>
        <dt className="text-ink-2">{tx('Templates')}</dt>
        <dd>{check.templates ? plural(check.templates.length, { one: '{count} at Meta (their approval is in step 5)', other: '{count} at Meta (their approval is in step 5)' }) : (check.templatesReason ?? tx('Couldn’t be read.'))}</dd>
      </dl>
      <p className="mt-1 text-xs text-ink-2">{tx('Checked {when}.', { when: dateTimeTextL(check.at, zone) })}</p>
    </div>
  );
}

/** Step 4: the test goes to the administrator's own number; one can be added here (Oman by default). */
function TestStep({ view, onView }: { view: WhatsAppView; onView: OnView }) {
  const api = whatsappApi(apiClient);
  const sms = smsApi(apiClient);
  const qc = useQueryClient();
  const zone = useCompanyTimeZone();
  const me = useQuery({ queryKey: SMS_ME_KEY, queryFn: () => sms.me() });
  const [dial, setDial] = useState(DEFAULT_SMS_DIAL);
  const [phone, setPhone] = useState('');
  const [phoneProblem, setPhoneProblem] = useState<string | null>(null);
  const saveMe = useMutation({
    mutationFn: (e164: string) => sms.saveMe({ smsPhone: e164, smsUrgent: me.data?.smsUrgent ?? false, dial }),
    onSuccess: (v) => {
      qc.setQueryData(SMS_ME_KEY, v);
      // Complete your profile: a number added (or removed) here counts at once.
      void qc.invalidateQueries({ queryKey: ME_KEY });
    },
  });
  const test = useMutation({ mutationFn: () => api.test(), onSuccess: (r) => onView(r.view) });
  const own = me.data?.smsPhone ?? null;
  const r = test.data;
  const addNumber = (e: FormEvent) => {
    e.preventDefault();
    const n = normalizePhone(phone, dial);
    if (!n.ok) return setPhoneProblem(tx(n.reason));
    setPhoneProblem(null);
    saveMe.mutate(n.e164);
  };
  const lt = view.lastTest;
  return (
    <div className="grid gap-3">
      <p>
        {fillParts(tx('A test message goes to {own} WhatsApp, with the test template (Meta gives every new account one called {name}). Nothing goes to anyone else.'), {
          own: <b>{tx('your own')}</b>,
          name: <code className="font-mono text-xs">hello_world</code>,
        })}
      </p>
      {me.isLoading ? null : own ? (
        <p className="text-ink-2">
          {fillParts(tx('Your number: {number}'), { number: <span dir="ltr" className="font-medium text-ink">{maskPhone(own)}</span> })} ·{' '}
          <Link to="/settings" className="text-brand underline">{tx('change it in Settings → Notifications')}</Link>
        </p>
      ) : (
        <form className="grid gap-2 sm:max-w-md" onSubmit={addNumber} data-wa-own-number>
          <p className="text-ink-2">{tx('First add your mobile number (it’s also kept in your Settings → Notifications):')}</p>
          <PhoneInput dial={dial} onDial={setDial} value={phone} onChange={setPhone} label={tx('Your mobile number')} invalid={Boolean(phoneProblem)} describedBy="wa-own-phone-err" />
          <p id="wa-own-phone-err" className="text-xs text-danger">{phoneProblem ?? (saveMe.isError ? waWords(saveMe.error, tx('Couldn’t save your number.')) : '')}</p>
          <div>
            <Button type="submit" variant="secondary" loading={saveMe.isPending}>{tx('Save my number')}</Button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => test.mutate()} loading={test.isPending} disabled={!view.configured || !own} data-wa-send-test>
          {tx('Send test message')}</Button>
        <p role="status" className="text-sm">
          {r ? (
            r.ok ? (
              <span className="text-success">{r.message ?? tx('Meta accepted the test. Check WhatsApp on your phone.')}</span>
            ) : (
              <span className="text-danger">{r.message ?? tx('The test didn’t go: {reason}', { reason: r.reason ?? tx('no reason given.') })}</span>
            )
          ) : !view.configured ? (
            <span className="text-ink-2">{tx('Save the details in step 3 first.')}</span>
          ) : null}
        </p>
      </div>
      {test.isError ? <p role="alert" className="text-sm text-danger">{waWords(test.error, tx('Couldn’t send the test. Please try again.'))}</p> : null}
      {!r && lt ? (
        <p className={`text-xs ${lt.ok ? 'text-success' : 'text-danger'}`} data-wa-last-test>
          {lt.ok
            ? tx('Last test went to {to} {when}.', { to: lt.to ?? tx('your phone'), when: dateTimeTextL(lt.at, zone) })
            : tx('Last test {when} didn’t go: {reason}', { when: dateTimeTextL(lt.at, zone), reason: lt.reason ?? tx('no reason given.') })}
        </p>
      ) : null}
      <FieldHelp label={tx('The test didn’t arrive?')}>
        {tx('Until Meta verifies your business, a new number can only message phones on its test list: in your Meta app → WhatsApp → API Setup, add your number under “To”. Also check that WhatsApp is installed on your phone with this number.')}</FieldHelp>
    </div>
  );
}

const LANGUAGES = ['en', 'en_US', 'en_GB', 'ar'];

/** Step 5: each template's name, text to copy, category, language and status (Meta's approval or the last send). */
function TemplatesStep({ view, onView, last, check }: { view: WhatsAppView; onView: OnView; last: LastSends; check: CheckMutation }) {
  const api = whatsappApi(apiClient);
  const qc = useQueryClient();
  const [draft, setDraft] = useState<WaTemplates>(view.templates);
  const [local, setLocal] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setDraft(view.templates), [view.templates]);
  const save = useMutation({
    mutationFn: (t: WaTemplates) => api.saveTemplates(t),
    onSuccess: (v) => (v && typeof v === 'object' && 'templates' in v ? onView(v) : void qc.invalidateQueries({ queryKey: WHATSAPP_CONFIG_KEY })),
  });
  const needed = new Set<WaTemplateKey>(neededTemplates(view));
  const rows = WA_TEMPLATE_ROWS.filter((r) => showAll || needed.has(r.key));
  const hidden = WA_TEMPLATE_ROWS.length - WA_TEMPLATE_ROWS.filter((r) => needed.has(r.key)).length;
  const change = (key: WaTemplateKey, field: 'name' | 'language', value: string) => {
    save.reset();
    setDraft((d) => ({ ...d, [key]: { ...d[key], [field]: value } }));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const clean = Object.fromEntries(WA_TEMPLATE_ROWS.map((r) => [r.key, { name: (draft[r.key]?.name ?? '').trim(), language: (draft[r.key]?.language ?? '').trim() }])) as WaTemplates;
    const missing = WA_TEMPLATE_ROWS.find((r) => r.key !== 'signIn' && (!clean[r.key].name || !clean[r.key].language));
    if (missing) return setLocal(tx('Enter the name and language of the “{name}” template.', { name: tx(missing.name) }));
    if (clean.signIn.name && !clean.signIn.language) return setLocal(tx('Enter the language of the “Sign-in code” template.'));
    const bad = WA_TEMPLATE_ROWS.find((r) => !/^[a-z0-9_]*$/.test(clean[r.key].name));
    if (bad) return setLocal(tx('The “{name}” template’s name can only have small letters, numbers and _ (like mico360_super_urgent).', { name: tx(bad.name) }));
    const badLang = WA_TEMPLATE_ROWS.find((r) => clean[r.key].language && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(clean[r.key].language));
    if (badLang) return setLocal(tx('The “{name}” template’s language looks like en, en_US or ar.', { name: tx(badLang.name) }));
    setLocal(null);
    save.mutate(clean);
  };
  return (
    <div className="grid gap-3">
      <p>
        {fillParts(tx('WhatsApp lets a business start a chat only with a message template Meta approved. For each template below: in {link} press {button}, choose the category, type the name and language exactly as shown, and paste the text. In the text, {one} is the alert and {two} is the link. Approval takes from a few minutes to a day.'), {
          link: <MetaLink href="https://business.facebook.com/wa/manage/message-templates/"><span translate="no">WhatsApp Manager → Message templates</span></MetaLink>,
          button: <b translate="no">Create template</b>,
          one: <bdi dir="ltr">{'{{1}}'}</bdi>,
          two: <bdi dir="ltr">{'{{2}}'}</bdi>,
        })}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" onClick={() => check.mutate()} loading={check.isPending} disabled={!view.configured}>
          {tx('Check approval at Meta')}</Button>
        <span className="text-xs text-ink-2">{view.check?.ok ? tx('Updated with Check connection.') : tx('Not checked yet: press it once the templates are made.')}</span>
      </div>
      {view.check?.ok && !view.check.templates && view.check.templatesReason ? <p dir="auto" className="text-sm text-warning">{view.check.templatesReason}</p> : null}
      <form onSubmit={submit} data-wa-templates noValidate>
        <ul className="grid gap-3">
          {rows.map((row) => {
            const t = draft[row.key] ?? { name: '', language: '' };
            const status = templateStatus(view.templates[row.key] ?? t, view.check, last[row.key] ?? null);
            const inUse = needed.has(row.key);
            return (
              <li key={row.key} className="rounded-lg border border-line p-3" data-wa-template={row.key}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">{tx(row.name)}</span>
                  {/* Meta's own category names, as Meta's form shows them. */}
                  {row.category ? <Badge tone={row.category === 'Authentication' ? 'info' : 'neutral'}><span translate="no">{row.category}</span></Badge> : null}
                  <span className="ms-auto" data-wa-template-status>
                    <Badge tone={inUse ? status.tone : 'neutral'} dot>{inUse ? status.text : tx('Not in use')}</Badge>
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
                  <label className="grid gap-1 text-sm">
                    <span className="font-medium text-ink">{tx('Name at Meta')}</span>
                    <span className="flex gap-2">
                      <input className={fieldClass(false, 'min-w-0 flex-1 font-mono')} value={t.name} onChange={(e) => change(row.key, 'name', e.target.value)} aria-label={tx('{name} template name', { name: tx(row.name) })} spellCheck={false} autoComplete="off" dir="ltr" />
                      {t.name ? <CopyButton value={t.name} label={tx('{name} template name', { name: tx(row.name) })} /> : null}
                    </span>
                  </label>
                  <label className="grid gap-1 text-sm">
                    <span className="font-medium text-ink">{tx('Language')}</span>
                    <input className={fieldClass(false, 'font-mono')} value={t.language} onChange={(e) => change(row.key, 'language', e.target.value)} aria-label={tx('{name} language', { name: tx(row.name) })} spellCheck={false} autoComplete="off" list="wa-languages" dir="ltr" placeholder="en" translate="no" />
                  </label>
                </div>
                {row.text ? (
                  <div className="mt-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-ink-2">{tx('Text to paste at Meta')}</span>
                      <CopyButton value={row.text} label={tx('{name} text', { name: tx(row.name) })} />
                    </div>
                    <pre dir="ltr" className="mt-1 text-start whitespace-pre-wrap rounded-lg bg-ground p-2 font-sans text-xs text-ink [overflow-wrap:anywhere]">{row.text}</pre>
                    {row.key === 'signIn' ? <p className="mt-1 text-xs text-ink-2">{tx('Meta writes this text itself; add the “Copy code” button. Leave the name empty and codes never go by WhatsApp.')}</p> : null}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-ink-2">{tx('Meta makes “hello_world” (language en_US) for every new account: nothing to create. Or name another approved template without placeholders.')}</p>
                )}
              </li>
            );
          })}
        </ul>
        <datalist id="wa-languages">
          {LANGUAGES.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
        {hidden > 0 ? (
          <button type="button" className="tap mt-2 text-sm font-medium text-brand underline-offset-2 hover:underline touch-wide:min-h-11" aria-expanded={showAll} onClick={() => setShowAll((s) => !s)}>
            {showAll ? tx('Show only the templates in use') : plural(hidden, { one: 'Show the other {count} template (kinds switched off)', other: 'Show the other {count} templates (kinds switched off)' })}
          </button>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" loading={save.isPending} disabled={!view.configured}>{tx('Save template names')}</Button>
          <p role="status" className="text-sm">
            {local ? <span className="text-danger">{local}</span> : save.isSuccess ? <span className="text-ink-2">{tx('Saved.')}</span> : !view.configured ? <span className="text-ink-2">{tx('Save the details in step 3 first.')}</span> : null}
          </p>
        </div>
        {save.isError ? <p role="alert" className="mt-2 text-sm text-danger">{waWords(save.error, tx('Couldn’t save the templates. Please try again.'))}</p> : null}
      </form>
    </div>
  );
}

/** Step 6 (optional): Meta's webhook — the Callback URL and Verify token to paste there, and the app secret here. */
function ReportsStep({ view, onView }: { view: WhatsAppView; onView: OnView }) {
  const api = whatsappApi(apiClient);
  const [secret, setSecret] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (appSecret: string | null) => api.saveConfig({ phoneNumberId: view.phoneNumberId, businessAccountId: view.businessAccountId, appSecret }),
    onSuccess: (r) => (onView(r.data), setSecret('')),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = detailsProblems({ phoneNumberId: view.phoneNumberId, businessAccountId: view.businessAccountId, token: '', tokenSaved: true, appSecret: secret }).appSecret;
    if (!secret.trim()) return setProblem(tx('Paste the app secret.'));
    if (p) return setProblem(p);
    setProblem(null);
    save.mutate(secret.trim());
  };
  return (
    <div className="grid gap-3">
      <p>
        {tx('Optional. With delivery reports, the messages log shows when a WhatsApp message was delivered or failed — and a failed one can go by SMS instead. Without them, messages still go.')}</p>
      <Steps>
        <li>
          {fillParts(tx('In your Meta app → WhatsApp → {configuration} → Webhook → Edit, paste:'), { configuration: <b translate="no">Configuration</b> })}
          <dl className="mt-2 grid gap-2">
            <div className="grid gap-1">
              <dt className="text-xs font-medium text-ink-2">{tx('Callback URL')}</dt>
              <dd><CopyValue value={view.webhookUrl} label={tx('Callback URL')} /></dd>
            </div>
            <div className="grid gap-1">
              <dt className="text-xs font-medium text-ink-2">{tx('Verify token')}</dt>
              <dd>{view.verifyToken ? <CopyValue value={view.verifyToken} label={tx('Verify token')} /> : <span className="text-ink-2">{tx('Made when you save the details in step 3.')}</span>}</dd>
            </div>
          </dl>
        </li>
        <li>{fillParts(tx('Press {button}, then under Webhook fields subscribe to {field}.'), { button: <b translate="no">Verify and save</b>, field: <b translate="no">messages</b> })}</li>
        <li>{fillParts(tx('In App settings → Basic, press Show beside {secret} and paste it here:'), { secret: <b translate="no">App secret</b> })}</li>
      </Steps>
      {view.configured ? (
        <form className="grid gap-1 text-sm sm:max-w-md" onSubmit={submit} noValidate data-wa-app-secret>
          <label htmlFor="wa-app-secret" className="font-medium text-ink">
            {tx('App secret')}{' '}{view.appSecretSaved ? <Badge tone="success">{tx('Saved')}</Badge> : null}
          </label>
          <span className="flex gap-2">
            <input id="wa-app-secret" type="password" className={fieldClass(Boolean(problem), 'min-w-0 flex-1')} value={secret} onChange={(e) => (setSecret(e.target.value), setProblem(null))} autoComplete="new-password" spellCheck={false} dir="ltr" placeholder={view.appSecretSaved ? tx('Saved — paste a new one to replace it') : ''} aria-invalid={Boolean(problem)} aria-describedby="wa-app-secret-hint" />
            <Button type="submit" variant="secondary" loading={save.isPending && save.variables !== null}>{tx('Save')}</Button>
          </span>
          <span id="wa-app-secret-hint" className={`text-xs ${problem ? 'text-danger' : 'text-ink-2'}`}>
            {problem ?? (view.appSecretSaved ? tx('Saved. Delivery reports are checked with it; it is never shown again.') : tx('Not saved: delivery reports are ignored until it is.'))}
          </span>
          {view.appSecretSaved ? (
            <button type="button" className="tap justify-self-start text-xs font-medium text-danger underline touch-wide:min-h-11" onClick={() => save.mutate(null)}>
              {tx('Remove the app secret')}</button>
          ) : null}
          {save.isError ? <p role="alert" className="text-sm text-danger">{waWords(save.error, tx('Couldn’t save it. Please try again.'))}</p> : null}
        </form>
      ) : (
        <p className="text-xs text-ink-2">{tx('Save the details in step 3 first.')}</p>
      )}
    </div>
  );
}

/** Step 7: switch on (the server allows it only after a test passed with the current details). */
function SwitchOnStep({ view, onView }: { view: WhatsAppView; onView: OnView }) {
  const api = whatsappApi(apiClient);
  const set = useMutation({ mutationFn: (on: boolean) => api.setEnabled(on), onSuccess: onView });
  const why = whyNotOn(view);
  return (
    <div className="grid gap-2">
      {view.enabled ? (
        <p className="text-success">{tx('WhatsApp alerts are on. Use the switch at the top of the page to turn them off.')}</p>
      ) : (
        <>
          <p>
            {fillParts(tx('Once on, people who choose WhatsApp for urgent alerts in their own {settings} get them by WhatsApp. If WhatsApp doesn’t work, they get an SMS instead when they allowed it.'), {
              settings: <b>{tx('Settings → Notifications')}</b>,
            })}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => set.mutate(true)} loading={set.isPending} disabled={Boolean(why)}>{tx('Switch WhatsApp alerts on')}</Button>
            {why ? <span className="text-sm text-ink-2">{why}</span> : null}
          </div>
        </>
      )}
      {set.isError ? <p role="alert" className="text-sm text-danger">{waWords(set.error, tx('Couldn’t switch it on. Please try again.'))}</p> : null}
    </div>
  );
}

/** Why WhatsApp can't be switched on yet; null when it can. */
export function whyNotOn(view: Pick<WhatsAppView, 'configured' | 'tested'>): string | null {
  if (!view.configured) return tx('Save the details first (step 3).');
  if (!view.tested) return tx('Send a test message first (step 4). WhatsApp can be switched on once a test went.');
  return null;
}
