import type { BadgeTone } from '../components/ui/Badge';
import type { WaCheck, WaKind, WaLastSend, WaTemplate, WaTemplateKey, WhatsAppView } from '../api/whatsapp';
import { msg, t as tx } from './i18n';

/**
 * System Settings → WhatsApp, made easy to set up (owner, 16 Dec 2026: "Improve the WhatsApp page"; the owner isn't
 * technical). The page's state in four words, the seven setup steps that tick themselves, the one next thing to do,
 * each template's status, and the details checked in plain words before they are sent.
 */

export type WaPageState = 'NOT_SET_UP' | 'SET_UP_OFF' | 'WORKING' | 'PROBLEM';

export const PAGE_STATE_WORDS: Record<WaPageState, { title: string; chip: string; tone: BadgeTone }> = {
  NOT_SET_UP: { title: msg('WhatsApp isn’t set up yet'), chip: msg('Not set up'), tone: 'warning' },
  SET_UP_OFF: { title: msg('WhatsApp is set up but off'), chip: msg('Off'), tone: 'neutral' },
  WORKING: { title: msg('WhatsApp alerts are working'), chip: msg('Working'), tone: 'success' },
  PROBLEM: { title: msg('WhatsApp has a problem'), chip: msg('Problem'), tone: 'danger' },
};

export function pageState(v: WhatsAppView): WaPageState {
  if (v.problem) return 'PROBLEM';
  if (!v.configured) return 'NOT_SET_UP';
  if (v.enabled) return v.status === 'ERROR' ? 'PROBLEM' : 'WORKING';
  if (v.check && !v.check.ok) return 'PROBLEM';
  if (v.lastTest && !v.lastTest.ok && !v.tested) return 'PROBLEM';
  return 'SET_UP_OFF';
}

export type WaStepKey = 'meta' | 'app' | 'details' | 'test' | 'templates' | 'reports' | 'on';

export interface WaStep {
  n: number;
  key: WaStepKey;
  title: string;
  done: boolean;
  optional?: boolean;
}

export const STEP_TITLES: Record<WaStepKey, string> = {
  meta: msg('Meta business account and a phone number'),
  app: msg('A Meta app and a permanent access token'),
  details: msg('Paste the IDs and token here, then check the connection'),
  test: msg('Send a test message to your phone'),
  templates: msg('Message templates approved by Meta'),
  reports: msg('Delivery reports'),
  on: msg('Switch WhatsApp alerts on'),
};

/** The templates in use: the kinds switched on (sign-in only with a name), and the test one. */
export function neededTemplates(v: Pick<WhatsAppView, 'kinds' | 'templates'>): WaTemplateKey[] {
  const kinds = (Object.keys(v.kinds) as WaKind[]).filter((k) => v.kinds[k] && (k !== 'signIn' || Boolean(v.templates.signIn?.name)));
  return [...kinds, 'test'];
}

export type LastSends = Partial<Record<WaTemplateKey, WaLastSend | null>>;

export function templatesReady(v: WhatsAppView, last: LastSends): boolean {
  return neededTemplates(v).every((k) => templateStatus(v.templates[k] ?? { name: '', language: '' }, v.check, last[k] ?? null).ready);
}

export function setupSteps(v: WhatsAppView, last: LastSends): WaStep[] {
  const done: Record<WaStepKey, boolean> = {
    meta: v.configured,
    app: v.tokenSaved,
    details: v.configured && v.check?.ok === true,
    test: v.tested,
    templates: v.configured && templatesReady(v, last),
    reports: v.appSecretSaved,
    on: v.enabled,
  };
  return (Object.keys(STEP_TITLES) as WaStepKey[]).map((key, i) => ({ n: i + 1, key, title: tx(STEP_TITLES[key]), done: done[key], ...(key === 'reports' ? { optional: true } : {}) }));
}

/** The first step still to do (optional ones never block); null when everything is done. */
export function currentStep(steps: WaStep[]): WaStep | null {
  return steps.find((s) => !s.done && !s.optional) ?? null;
}

const STEP_NEXT: Record<WaStepKey, string> = {
  meta: msg('Step 1: make a Meta business account and get a phone number for WhatsApp. The guide below shows how.'),
  app: msg('Step 2: make a Meta app and a permanent access token, then paste it in step 3.'),
  details: msg('Step 3: paste the two IDs and the token, save, then press Check connection.'),
  test: msg('Step 4: send a test message to your own phone.'),
  templates: msg('Step 5: create the message templates at Meta, wait for approval, then press Check connection again.'),
  reports: msg('Step 6 (optional): turn on delivery reports.'),
  on: msg('Step 7: switch WhatsApp alerts on.'),
};

/** The one next thing to do, in plain words. */
export function nextThing(v: WhatsAppView, steps: WaStep[]): string {
  if (v.problem) return v.problem;
  if (v.enabled && v.status === 'ERROR') return tx('{error} Fix it, then send a test message to check.', { error: v.lastError ?? tx('The last message didn’t go.') });
  if (v.check && !v.check.ok) return tx('Check connection failed: {reason}', { reason: v.check.reason ?? tx('no reason given.') });
  if (v.lastTest && !v.lastTest.ok && !v.tested) return tx('The last test didn’t go: {reason}', { reason: v.lastTest.reason ?? tx('no reason given.') });
  const step = currentStep(steps);
  // Once on and working, the steps left (a check never pressed) are no longer "the next thing".
  if (!step || v.enabled) return tx('Nothing to do. People who chose WhatsApp in their own Settings get their urgent alerts by WhatsApp.');
  return tx(STEP_NEXT[step.key]);
}

export interface TemplateStatus {
  text: string;
  tone: BadgeTone;
  /** Approved at Meta or went: nothing to do for it. */
  ready: boolean;
}

const META_STATUS: Record<string, TemplateStatus> = {
  APPROVED: { text: msg('Approved at Meta'), tone: 'success', ready: true },
  PENDING: { text: msg('Waiting for Meta’s approval'), tone: 'warning', ready: false },
  IN_APPEAL: { text: msg('Waiting for Meta’s approval'), tone: 'warning', ready: false },
  REJECTED: { text: msg('Rejected by Meta'), tone: 'danger', ready: false },
  PAUSED: { text: msg('Paused at Meta'), tone: 'danger', ready: false },
  DISABLED: { text: msg('Turned off at Meta'), tone: 'danger', ready: false },
};

/** A template's status: the newer of the last Check connection and its last real send. */
export function templateStatus(t: WaTemplate, check: WaCheck | null | undefined, last: WaLastSend | null): TemplateStatus {
  if (!t.name) return { text: tx('Not used'), tone: 'neutral', ready: true };
  const list = check?.ok && check.templates ? check.templates : null;
  const lastWins = last && (!list || Date.parse(last.at) >= Date.parse(check!.at));
  if (lastWins) return last.ok ? { text: tx('Sent OK'), tone: 'success', ready: true } : { text: tx('Failed: {reason}', { reason: last.reason ?? tx('no reason given') }), tone: 'danger', ready: false };
  if (!list) return { text: tx('Not checked'), tone: 'neutral', ready: false };
  const named = list.filter((m) => m.name === t.name);
  if (!named.length) return { text: tx('Not found at Meta'), tone: 'danger', ready: false };
  const exact = named.find((m) => m.language === t.language);
  if (!exact) return { text: tx('At Meta in another language ({languages})', { languages: named.map((m) => m.language).join(', ') }), tone: 'warning', ready: false };
  const known = META_STATUS[exact.status];
  return known ? { ...known, text: tx(known.text) } : { text: tx('At Meta: {status}', { status: exact.status.toLowerCase() }), tone: 'neutral', ready: false };
}

export type DetailsField = 'phoneNumberId' | 'businessAccountId' | 'token' | 'appSecret';

export interface DetailsInput {
  phoneNumberId: string;
  businessAccountId: string;
  token: string;
  tokenSaved: boolean;
  appSecret: string;
}

function idProblem(value: string, name: string): string | null {
  const v = value.trim();
  if (!v) return tx('Enter the {name}.', { name });
  if (!/^\d+$/.test(v)) return tx('The {name} is only digits, like 106540352242922 — no letters, spaces or dashes.', { name });
  if (v.length < 5) return tx('That’s too short for a {name}. Copy the whole number.', { name });
  if (v.length > 30) return tx('That’s too long for a {name}. Copy just the number.', { name });
  return null;
}

/** The same checks the server makes, in plain words, per field. Empty: good to save. */
export function detailsProblems(d: DetailsInput): Partial<Record<DetailsField, string>> {
  const out: Partial<Record<DetailsField, string>> = {};
  const p = idProblem(d.phoneNumberId, tx('Phone number ID'));
  if (p) out.phoneNumberId = p;
  const b = idProblem(d.businessAccountId, tx('WhatsApp Business account ID'));
  if (b) out.businessAccountId = b;
  const t = d.token.trim();
  if (!t && !d.tokenSaved) out.token = tx('Paste the access token from Meta.');
  else if (t && /\s/.test(t)) out.token = tx('The token has a space or a line break in it. Copy it again in one piece.');
  else if (t && t.length < 20) out.token = tx('That’s too short for an access token. Copy the whole token.');
  const s = d.appSecret.trim();
  if (s && !/^[A-Za-z0-9]{8,200}$/.test(s)) out.appSecret = tx('The app secret is letters and numbers only (usually 32 of them). Copy it again.');
  return out;
}

/** A gentle hint (never a block) when a typed token doesn't look like Meta's. */
export function tokenHint(token: string): string | null {
  const t = token.trim();
  if (!t || t.startsWith('EAA')) return null;
  return tx('Meta’s access tokens usually start with “EAA”. Check you copied the access token, not the app secret or the app ID.');
}

/** Meta's quality rating for the phone number, in words. */
const QUALITY: Record<string, { text: string; tone: BadgeTone }> = {
  green: { text: msg('High'), tone: 'success' },
  yellow: { text: msg('Medium'), tone: 'warning' },
  red: { text: msg('Low'), tone: 'danger' },
};

export function qualityWords(rating: string | null | undefined): { text: string; tone: BadgeTone } {
  const q = QUALITY[(rating ?? '').toLowerCase()];
  return q ? { ...q, text: tx(q.text) } : { text: tx('Not rated yet'), tone: 'neutral' };
}
