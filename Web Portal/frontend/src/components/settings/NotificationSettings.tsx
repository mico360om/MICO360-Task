import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ME_KEY } from '../../lib/own-user';
import { apiClient } from '../../api/client';
import { notificationsApi, type NotificationPreferences, type NotificationPreferencesSave, type PersonQuietHours } from '../../api/notifications';
import { notificationSettingsApi, PERSON_POLICY_KEY, type Channels, type PersonPolicy, type PolicyKind } from '../../api/notification-settings';
import { smsApi, type SmsPersonInput, type SmsPersonKinds, type SmsPersonSettings } from '../../api/sms';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { Button } from '../ui/Button';
import { SettingCardTitle, type SettingChip } from '../settings-hub/SettingCardTitle';
import { KIND_WORDS, momentText, pauseChoices, workingDaysText } from '../../lib/notify-kinds';
import { canChange, kindsForPerson, matchingPreset, NOTICE_PRESETS, presetPatch, undoPatch, type NoticePreset } from '../../lib/my-settings/presets';
import { channelWords, groupRows, rowStanding, type RowStanding } from '../../lib/my-settings/notice-groups';
import { urgentChoiceFrom, urgentSwitches } from '../../lib/my-settings/profile';
import type { PushDevice, WebPush } from '../../lib/web-push';
import { useAuthStore } from '../../stores/auth-store';
import { pageWebPush, WEB_PUSH_DEVICE_KEY, WEB_PUSH_STATE_KEY } from './WebPushBanner';
import { SMS_ME_KEY } from './SmsSettings';
import { msg, plural, t as tx } from '../../lib/i18n';
import { zoneName } from '../../lib/time-zone-name';

export const PREFS_KEY = ['notification-prefs'] as const;

/** "Remind me before due": one extra "due soon" reminder for the person's own tasks. `null` = none of their own. */
const LEAD_OPTIONS: { label: string; value: number | null }[] = [
  { label: msg('No extra reminder'), value: null },
  { label: msg('At due time'), value: 0 },
  { label: msg('1 hour before'), value: 60 },
  { label: msg('4 hours before'), value: 240 },
  { label: msg('1 day before'), value: 1440 },
  { label: msg('2 days before'), value: 2880 },
  // Notification clarity: limits in days, like "up to 14 days" for a pause.
  { label: msg('7 days before'), value: 10080 },
];

/** The matrix's columns: the bell, phone push and email always; SMS and WhatsApp only where the site sends them. */
type Column = 'bell' | 'push' | 'email' | 'sms' | 'whatsapp';
const COLUMN_WORDS: Record<Column, { head: string; word: string }> = {
  bell: { head: msg('In the app'), word: msg('in the app') },
  push: { head: msg('Phone'), word: msg('phone push') },
  email: { head: msg('Email'), word: msg('email') },
  sms: { head: 'SMS', word: 'SMS' },
  whatsapp: { head: 'WhatsApp', word: 'WhatsApp' },
};

/** The kinds that can also come by SMS, and the person's switch for each (shown only while the administrator turned it on). */
const SMS_FOR_KIND: Partial<Record<PolicyKind, { key: keyof SmsPersonKinds; site: 'meeting' | 'approval' | 'urgentOverdue'; note: string }>> = {
  meetings: { key: 'smsMeeting', site: 'meeting', note: msg('15 min before') },
  approvalWaiting: { key: 'smsApproval', site: 'approval', note: msg('after a long wait') },
  overdue: { key: 'smsUrgentOverdue', site: 'urgentOverdue', note: msg('Urgent tasks only') },
};

const field = 'rounded-lg border border-line bg-surface px-3 py-1.5 text-sm text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:!min-h-11';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Where the company's notification rules are changed (administrators): required kinds and reminders on the Reminders tab. */
const ADMIN_RULES = '/admin/settings/notifications?tab=reminders';

/** The company's quiet hours in words. */
function companyQuietText(p: PersonPolicy): string {
  if (p.quietHours.mode === 'custom') return tx('From {start} to {end}, and on days off', { start: p.quietHours.start, end: p.quietHours.end });
  return tx('Outside working hours ({days}, {start}–{end}) and on days off', { days: workingDaysText(p.workingDays), start: p.hours.start, end: p.hours.end });
}

/** The card's chip: paused, or the preset in use (or "Your own mix"). */
export function noticesChip(paused: boolean, preset: NoticePreset | null): SettingChip {
  if (paused) return { text: tx('Paused'), tone: 'warning' };
  const p = NOTICE_PRESETS.find((x) => x.value === preset);
  return p ? { text: tx(p.label), tone: 'success' } : { text: tx('Your own mix'), tone: 'info' };
}

/** A row of the matrix: its name, one line, a note (texts), where it stands against the company, and a switch (or nothing) per column. */
interface Row {
  key: string;
  label: string;
  desc: string;
  note?: { text: string; tone: 'brand' | 'muted' } | null;
  standing?: { kind: RowStanding; defaults: string; reset: () => void } | null;
  cells: Partial<Record<Column, { on: boolean; locked: boolean; toggle: () => void; hint?: string } | null>>;
}

/** The small lock drawn before "Required by …" and "Turned off by …". */
const LOCK = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none">
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

/** A short list under a heading ("Still arrives during a pause"). */
function StillList({ id, title, items }: { id: string; title: string; items: ReactNode[] }) {
  return (
    <div className="mt-2">
      <p id={id} className="text-sm font-medium text-ink">
        {title}</p>
      <ul aria-labelledby={id} className="mt-1 list-disc space-y-0.5 ps-5 text-sm text-ink-2">
        {items.map((it, i) => (
          <li key={i}>{it}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Settings → Notifications → What reaches you (My settings v2, Dec 2026; the Notification & Scheduling centre before):
 * - presets: Everything · Important only · Quiet (one tap; Undo), or the person's own mix;
 * - Pause until… — each choice says when it ends; what a pause affects and what still arrives (what the server lets
 *   through: sign-in codes, MICO AI answers, meeting reminder emails, the daily and weekly emails; required notices
 *   wait for its end);
 * - this browser beside the Phone column: notices allowed, blocked or not asked yet, and subscribed or not (with
 *   "Turn on for this device"), so a Phone column that is on is never mistaken for a working device;
 * - one matrix, grouped (Tasks, Comments & @mentions, Approvals & escalations, Meetings, …) under column names that
 *   stay in view: each kind × In the app · Phone · Email, and SMS / WhatsApp where the site sends them. Each row says
 *   where it stands: required by the company (why, and that only an administrator can change it), turned off by the
 *   company, the company's default (the person may change it), or their own choice (with "Use company default");
 * - quiet hours (saved as they change): quiet now until when, or when they next start, what waits and what comes
 *   through; a reminder before due; "Send me a test notice".
 * `admin` / `runsProjects`: rows that can't reach the person (escalations) are left out; by default every row shows.
 */
export function NotificationSettings({ admin = true, runsProjects = true, webPush = pageWebPush() }: { admin?: boolean; runsProjects?: boolean; webPush?: WebPush } = {}) {
  const qc = useQueryClient();
  const prefsQ = useQuery({ queryKey: PREFS_KEY, queryFn: () => notificationsApi(apiClient).getPreferences() });
  const policyQ = useQuery({ queryKey: PERSON_POLICY_KEY, queryFn: () => notificationSettingsApi(apiClient).personPolicy() });
  const smsQ = useQuery({ queryKey: SMS_ME_KEY, queryFn: () => smsApi(apiClient).me() });
  const userId = useAuthStore((s) => s.user?.id ?? null);
  // This browser: asked again when the window comes back (the person may have changed it in the browser's settings).
  const deviceQ = useQuery({ queryKey: [...WEB_PUSH_DEVICE_KEY, userId], queryFn: () => webPush.device(userId), enabled: !!userId, refetchOnWindowFocus: true });
  const prefs: NotificationPreferences = prefsQ.data ?? { muted: [] };
  const policy = policyQ.data && Array.isArray(policyQ.data.kinds) ? policyQ.data : null;
  const sms: SmsPersonSettings | undefined = smsQ.data;
  const [problem, setProblem] = useState<string | null>(null);
  const [deviceBusy, setDeviceBusy] = useState(false);
  // A channel just switched, shown as switched until the server's answer comes back.
  const [pending, setPending] = useState<Partial<Record<PolicyKind, Partial<Channels>>>>({});
  // Undo after a preset: what the switches showed (`patch`) and the person's own choices exactly as stored (`restore`,
  // so a kind that followed the company's default does so again).
  const [undo, setUndo] = useState<{ label: string; patch: Partial<Record<PolicyKind, Partial<Channels>>>; restore: { channels: NonNullable<NotificationPreferences['channels']>; muted: string[] } } | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const undoShown = useRef<Partial<Record<PolicyKind, Partial<Channels>>>>({});
  // "Use company default": what the switches showed for each kind reset (the company's defaults).
  const resetShown = useRef<Partial<Record<PolicyKind, Partial<Channels>>>>({});
  // One save at a time (a scope): each sends only its change, so two quick flips never overwrite each other.
  const save = useMutation({
    scope: { id: 'notification-preferences' },
    mutationFn: (body: NotificationPreferencesSave) => notificationsApi(apiClient).setPreferences(body),
    onMutate: () => setProblem(null),
    onSuccess: (data) => {
      qc.setQueryData(PREFS_KEY, data);
    },
    onError: () => setProblem(tx('Couldn’t save that change. Please try again.')),
    onSettled: async (_data, _err, body) => {
      await Promise.all([qc.invalidateQueries({ queryKey: PREFS_KEY }), qc.invalidateQueries({ queryKey: PERSON_POLICY_KEY })]);
      // A kind goes back to the server's answer only when nothing was flipped since this save (a later flip
      // still waiting keeps showing its own value — never a flicker back).
      const sent = (
        body?.restoreChannels
          ? undoShown.current
          : body?.resetChannels
            ? Object.fromEntries(body.resetChannels.map((k) => [k, resetShown.current[k as PolicyKind] ?? {}]))
            : (body?.channels ?? {})
      ) as Record<string, Partial<Channels>>;
      setPending((p) =>
        Object.fromEntries(Object.entries(p).filter(([k, v]) => !(sent[k] && Object.entries(sent[k]!).every(([ch, on]) => v[ch as keyof Channels] === on)))),
      );
    },
  });
  // Texts (SMS / WhatsApp): the person's own settings, saved whole as the server takes them.
  const saveSms = useMutation({
    scope: { id: 'sms-me' },
    mutationFn: (input: SmsPersonInput) => smsApi(apiClient).saveMe(input),
    onMutate: () => setProblem(null),
    onSuccess: (v) => {
      qc.setQueryData(SMS_ME_KEY, v);
      // Complete your profile: a number added (or removed) here counts at once.
      void qc.invalidateQueries({ queryKey: ME_KEY });
    },
    onError: () => setProblem(tx('Couldn’t save that change. Please try again.')),
  });
  const test = useMutation({ meta: { quiet: true }, mutationFn: () => notificationsApi(apiClient).sendTest() });

  type Kind = PersonPolicy['kinds'][number];
  const channelOf = (k: Kind): Channels => ({ ...k.current, ...(pending[k.key] ?? {}) });
  const flip = (k: Kind, ch: keyof Channels) => {
    const next = !channelOf(k)[ch];
    setUndo(null);
    setPending((p) => ({ ...p, [k.key]: { ...(p[k.key] ?? {}), [ch]: next, ...(ch === 'bell' && !next ? { push: false } : {}) } }));
    save.mutate({ channels: { [k.key]: { [ch]: next } } });
  };
  const resetKind = (k: Kind) => {
    const shown: Channels = { bell: k.defaults.bell, push: k.defaults.bell && k.defaults.push, email: k.emailChannel && k.defaults.email };
    setUndo(null);
    resetShown.current = { ...resetShown.current, [k.key]: shown };
    setPending((p) => ({ ...p, [k.key]: shown }));
    save.mutate({ resetChannels: [k.key] });
  };

  const kinds = policy ? kindsForPerson(policy.kinds, { admin, runsProjects }) : [];
  const shownKinds = kinds.map((k) => ({ ...k, current: { ...k.current, ...(pending[k.key] ?? {}) } }));
  const preset = policy ? matchingPreset(shownKinds) : null;
  // Training notices off altogether: the mandatory-course emails are too, whatever their own switch says.
  const training = shownKinds.find((k) => k.key === 'training');
  const trainingOff = !!training && !training.current.bell && !training.current.email;
  const take = (patch: Partial<Record<PolicyKind, Partial<Channels>>>) =>
    setPending((cur) => {
      const next = { ...cur };
      for (const [k, v] of Object.entries(patch)) next[k as PolicyKind] = { ...(next[k as PolicyKind] ?? {}), ...v };
      return next;
    });
  const applyPreset = (p: NoticePreset) => {
    const patch = presetPatch(shownKinds, p);
    if (Object.keys(patch).length === 0) return;
    setUndo({ label: tx(NOTICE_PRESETS.find((x) => x.value === p)!.label), patch: undoPatch(shownKinds, patch), restore: { channels: structuredClone(prefs.channels ?? {}), muted: [...prefs.muted] } });
    take(patch);
    save.mutate({ channels: patch });
  };
  const undoPreset = () => {
    if (!undo) return;
    take(undo.patch);
    undoShown.current = undo.patch;
    save.mutate({ restoreChannels: undo.restore });
    setUndo(null);
  };

  const paused = prefs.pauseUntil && Date.parse(prefs.pauseUntil) > now.getTime() ? prefs.pauseUntil : null;
  const zone = policy?.personZone ?? policy?.timeZone ?? 'Asia/Muscat';
  const company = policy?.companyName ?? null;
  const breakThrough = {
    meetings: prefs.breakThrough?.meetings ?? policy?.quietHours.meetings ?? true,
    mentions: prefs.breakThrough?.mentions ?? policy?.quietHours.mentions ?? true,
  };
  const quiet: PersonQuietHours = prefs.quietHours ?? { mode: 'company', start: '22:00', end: '07:00', daysOff: true };
  const [own, setOwn] = useState({ start: quiet.start, end: quiet.end, daysOff: quiet.daysOff });
  const ownKey = `${quiet.start}|${quiet.end}|${quiet.daysOff}`;
  useEffect(() => setOwn({ start: quiet.start, end: quiet.end, daysOff: quiet.daysOff }), [ownKey]);
  const setMode = (mode: PersonQuietHours['mode']) => save.mutate({ quietHours: mode === 'company' ? null : { mode, start: own.start, end: own.end, daysOff: own.daysOff } });
  // Own quiet hours save as they change (a whole time typed, or the switch) — no Save button to forget.
  const saveOwn = (next: typeof own) => {
    setOwn(next);
    if (TIME.test(next.start) && TIME.test(next.end) && `${next.start}|${next.end}|${next.daysOff}` !== ownKey) save.mutate({ quietHours: { mode: 'custom', ...next } });
  };

  // ── Texts ──
  const smsOn = sms?.smsAvailable === true;
  const waOn = sms?.whatsappAvailable === true;
  const textsOn = smsOn || waOn;
  const hasPhone = Boolean(sms?.smsPhone);
  const columns: Column[] = ['bell', 'push', 'email', ...(smsOn ? (['sms'] as const) : []), ...(waOn ? (['whatsapp'] as const) : [])];
  const urgent = sms ? urgentSwitches(sms) : { sms: false, whatsapp: false };
  const personKinds: SmsPersonKinds = { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true, ...(sms?.kinds ?? {}) };
  const smsBase = (): SmsPersonInput => ({ smsPhone: sms?.smsPhone ?? null, smsUrgent: sms?.smsUrgent ?? false, ...(waOn ? { urgentChannel: sms?.urgentChannel ?? 'SMS', whatsappFallback: sms?.whatsappFallback ?? true } : {}) });
  const flipUrgent = (which: 'sms' | 'whatsapp') => {
    const choice = urgentChoiceFrom({ ...urgent, [which]: !urgent[which] }, sms?.urgentChannel);
    saveSms.mutate({ ...smsBase(), smsUrgent: choice.smsUrgent, ...(waOn ? { urgentChannel: choice.urgentChannel } : {}) });
  };
  const flipSmsKind = (key: keyof SmsPersonKinds) => saveSms.mutate({ ...smsBase(), kinds: { ...personKinds, [key]: !personKinds[key] } });

  const rows: Row[] = [];
  if (sms && textsOn) {
    rows.push({
      key: 'superUrgent',
      label: tx('Super Urgent tasks'),
      desc: tx('A text when you’re given one, before it’s due and while it’s overdue'),
      note: hasPhone ? null : { text: tx('Add your mobile number in Profile first'), tone: 'brand' },
      cells: {
        sms: smsOn ? { on: urgent.sms, locked: !hasPhone, toggle: () => flipUrgent('sms') } : null,
        whatsapp: waOn ? { on: urgent.whatsapp, locked: !hasPhone, toggle: () => flipUrgent('whatsapp') } : null,
      },
    });
  }
  for (const k of kinds) {
    const known = KIND_WORDS[k.key];
    const words = known ? { label: tx(known.label), desc: tx(known.desc) } : { label: k.key, desc: '' };
    const ch = channelOf(k);
    const textKind = SMS_FOR_KIND[k.key];
    const textOn = smsOn && textKind !== undefined && sms?.kindsOn?.[textKind.site] !== false;
    rows.push({
      key: k.key,
      label: words.label,
      desc: words.desc,
      standing: { kind: rowStanding(k, ch), defaults: channelWords(k.defaults, k.emailChannel), reset: () => resetKind(k) },
      cells: {
        bell: { on: k.on && ch.bell, locked: !canChange(k, 'bell'), toggle: () => flip(k, 'bell') },
        push: { on: k.on && ch.push, locked: !canChange(k, 'push') || !ch.bell, toggle: () => flip(k, 'push') },
        email: k.emailChannel ? { on: k.on && ch.email, locked: !canChange(k, 'email'), toggle: () => flip(k, 'email') } : null,
        sms: textOn && textKind ? { on: personKinds[textKind.key], locked: !hasPhone, toggle: () => flipSmsKind(textKind.key), hint: tx(textKind.note) } : null,
      },
    });
  }
  // Automatic rules (16 Dec 2026): texts a rule sends — the person's own switch, by their own way (SMS or WhatsApp).
  if (sms && textsOn && sms.kindsOn?.rule === true) {
    const cell = { on: personKinds.smsRule, locked: !hasPhone, toggle: () => flipSmsKind('smsRule'), hint: tx('SMS or WhatsApp') };
    rows.push({
      key: 'ruleTexts',
      label: tx('Texts from automatic rules'),
      desc: tx('When an automatic rule sends a text about a task to you'),
      note: hasPhone ? null : { text: tx('Add your mobile number in Profile first'), tone: 'brand' },
      cells: smsOn ? { sms: cell } : { whatsapp: cell },
    });
  }
  if (admin && smsOn && sms) {
    rows.push({ key: 'system', label: tx('System alerts'), desc: tx('A failed backup, a failing job, a crash or the SMS phone offline'), cells: { sms: { on: personKinds.smsSystem, locked: !hasPhone, toggle: () => flipSmsKind('smsSystem') } } });
  }

  const grid = { gridTemplateColumns: `minmax(0,1fr) repeat(${columns.length}, 5.5rem)` };
  const adminLink = policy?.companyId ? `${ADMIN_RULES}&company=${encodeURIComponent(policy.companyId)}` : ADMIN_RULES;
  const byCompany = (text: string, textNone: string, vars: Record<string, string> = {}) => (company ? tx(text, { company, ...vars }) : tx(textNone, vars));

  /** Where a row stands against the company, in words (and the way back to the company's default). */
  const standingOf = (r: Row) => {
    const s = r.standing;
    if (!s) return null;
    if (s.kind === 'required' || s.kind === 'off') {
      const required = s.kind === 'required';
      return (
        <div data-standing={s.kind} className="mt-1.5">
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-sm font-semibold ${required ? 'bg-brand/10 text-brand' : 'bg-ground text-ink-2'}`}>
            {LOCK}
            {required ? byCompany(msg('Required by {company}'), msg('Required by your company')) : byCompany(msg('Turned off by {company}'), msg('Turned off by your company'))}
          </span>
          <p className="mt-1 text-sm text-ink-2">
            {required
              ? byCompany(msg('{company} makes sure everyone gets this in the app and on their phone. Only an administrator can change that; email stays your choice.'), msg('Your company makes sure everyone gets this in the app and on their phone. Only an administrator can change that; email stays your choice.'))
              : byCompany(msg('{company} doesn’t send this one. Only an administrator can turn it back on.'), msg('Your company doesn’t send this one. Only an administrator can turn it back on.'))}
          </p>
          {admin ? (
            <Link to={adminLink} className="mt-0.5 inline-flex min-h-8 items-center text-sm font-semibold text-brand underline-offset-2 hover:underline touch-wide:min-h-11">
              {tx('Change it in Notification & Scheduling')}</Link>
          ) : null}
        </div>
      );
    }
    if (s.kind === 'default') {
      return (
        <span data-standing="default" className="mt-1.5 inline-flex rounded-full border border-line px-2 py-0.5 text-sm text-ink-2">
          {tx('Company default — you can change it')}</span>
      );
    }
    return (
      <div data-standing="own" className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex rounded-full bg-info-soft px-2 py-0.5 text-sm font-semibold text-info">{tx('Your choice')}</span>
        <span className="text-sm text-ink-2">{tx('Company default: {channels}', { channels: s.defaults })}</span>
        <button
          type="button"
          onClick={s.reset}
          aria-label={tx('Use the company default for {notice}', { notice: r.label })}
          className="inline-flex min-h-8 items-center rounded-md px-1.5 text-sm font-semibold text-brand hover:bg-brand/10 touch-wide:min-h-11"
        >
          {tx('Use company default')}</button>
      </div>
    );
  };

  // ── This browser, beside the Phone column ──
  const device: PushDevice | undefined = deviceQ.data;
  const phoneOn = shownKinds.some((k) => k.on && k.current.bell && k.current.push);
  const deviceWorks = device?.permission === 'granted' && device.subscribed;
  const canTurnOn = !!device && (device.permission === 'default' || (device.permission === 'granted' && !device.subscribed));
  const deviceLine = !device
    ? null
    : device.permission === 'unsupported'
      ? tx('This browser: can’t show notices from the site.')
      : device.permission === 'denied'
        ? tx('This browser: blocked.')
        : device.permission === 'default'
          ? tx('This browser: not asked yet.')
          : device.subscribed
            ? tx('This browser: allowed, and turned on for you. Phone notices arrive here.')
            : tx('This browser: allowed, but not turned on for you here.');
  const deviceShort = !device
    ? null
    : device.permission === 'unsupported'
      ? tx('Not available here')
      : device.permission === 'denied'
        ? tx('Blocked here')
        : device.permission === 'default'
          ? tx('Not asked here')
          : device.subscribed
            ? tx('On here')
            : tx('Off here');
  const turnOnHere = async () => {
    if (!userId || deviceBusy) return;
    setDeviceBusy(true);
    setProblem(null);
    try {
      qc.setQueryData([...WEB_PUSH_STATE_KEY, userId], await webPush.turnOn(userId));
    } catch {
      setProblem(tx('Couldn’t turn notices on. Please try again.'));
    } finally {
      setDeviceBusy(false);
      await qc.invalidateQueries({ queryKey: WEB_PUSH_DEVICE_KEY });
    }
  };

  // ── What a pause and quiet hours let through (the server's rules: notify-policy/delivery.ts, sms-plan.ts) ──
  const requiredNames = kinds.filter((k) => k.on && k.required).map((k) => (KIND_WORDS[k.key] ? tx(KIND_WORDS[k.key].label) : k.key));
  const requiredList = requiredNames.join(tx(', ', undefined, 'list separator'));
  const releaseAt = paused && policy?.pause?.until === paused ? policy.pause.requiredAt : null;
  const requiredVars = { kinds: requiredList, moment: releaseAt ? momentText(releaseAt, zone) : '' };
  const requiredText =
    requiredNames.length === 0
      ? null
      : releaseAt && releaseAt !== paused
        ? byCompany(msg('Required by {company} ({kinds}): on your phone at {moment}, after the quiet hours that follow the pause'), msg('Required by your company ({kinds}): on your phone at {moment}, after the quiet hours that follow the pause'), requiredVars)
        : releaseAt
          ? byCompany(msg('Required by {company} ({kinds}): on your phone when the pause ends, at {moment}'), msg('Required by your company ({kinds}): on your phone when the pause ends, at {moment}'), requiredVars)
          : byCompany(msg('Required by {company} ({kinds}): on your phone once the pause ends'), msg('Required by your company ({kinds}): on your phone once the pause ends'), requiredVars);
  const alwaysThrough = [tx('Sign-in codes'), tx('MICO AI answers to your own questions'), tx('Meeting reminder emails your company sends'), tx('Your daily and weekly emails, at their usual time')];
  const pauseStill = [...(requiredText ? [requiredText] : []), ...alwaysThrough];
  const pauseAffects = textsOn
    ? tx('Affects phone notices, emails and texts. Every notice still lands in the app (the bell).')
    : tx('Affects phone notices and emails. Every notice still lands in the app (the bell).');

  const qs = policy?.quiet;
  const quietLine =
    quiet.mode === 'off'
      ? tx('No quiet hours — phone notices and emails come straight away.')
      : !qs
        ? null
        : qs.now && qs.endsAt
          ? tx('Quiet now — until {moment} ({zone}).', { moment: momentText(qs.endsAt, qs.zone), zone: zoneName(qs.zone) })
          : qs.nextStart
            ? tx('Next quiet hours start {moment} ({zone}).', { moment: momentText(qs.nextStart, qs.zone), zone: zoneName(qs.zone) })
            : null;
  const quietThrough = [
    ...(breakThrough.meetings ? [tx('Meeting reminders')] : []),
    ...(breakThrough.mentions ? [tx('@mentions and direct messages')] : []),
    ...(textsOn ? [tx('The first text about a Super Urgent task, and meeting texts')] : []),
    ...alwaysThrough,
  ];

  return (
    <section id="notifications" className="card card-pad scroll-mt-36 lg:scroll-mt-20" aria-labelledby="notifications-heading">
      <SettingCardTitle id="notifications-heading" icon="bell" chip={policy && prefsQ.data ? noticesChip(paused !== null, preset) : null}>
        {tx('What reaches you')}</SettingCardTitle>
      <p className="mb-4 text-sm text-ink-2">
        {company
          ? tx('{company} sets the defaults; change them for yourself here. During your quiet hours, phone notices and emails wait until they end.', { company })
          : tx('Your company sets the defaults; change them for yourself here. During your quiet hours, phone notices and emails wait until they end.')}</p>
      {problem ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      {prefsQ.isError || policyQ.isError ? (
        <LoadError what={tx('your notification settings')} onRetry={() => void Promise.all([prefsQ.refetch(), policyQ.refetch()])} />
      ) : !policy ? (
        <div aria-hidden="true" className="h-96 animate-pulse rounded-xl bg-ground" />
      ) : (
        <>
          {/* Presets */}
          <div className="mb-4 grid gap-2">
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
              <span id="notice-preset-label" className="text-sm font-medium text-ink">
                {tx('Start from')}</span>
              {undo ? (
                <p role="status" className="flex items-center gap-1 text-xs text-ink-2">
                  {tx('“{preset}” is on.', { preset: undo.label })}
                  <button type="button" onClick={undoPreset} className="inline-flex min-h-8 items-center rounded-md px-2 font-semibold text-brand hover:bg-brand/10 touch-wide:min-h-11">
                    {tx('Undo')}</button>
                </p>
              ) : null}
            </div>
            <div role="group" aria-labelledby="notice-preset-label" className="grid gap-2 sm:grid-cols-3">
              {NOTICE_PRESETS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  aria-pressed={preset === p.value}
                  aria-label={tx(p.label)}
                  aria-describedby={`notice-preset-${p.value}`}
                  onClick={() => applyPreset(p.value)}
                  className={`flex min-h-11 flex-col items-start rounded-xl border px-3 py-2 text-start transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[rgb(var(--c-brand-text))] ${
                    preset === p.value ? 'border-brand bg-brand/10' : 'border-line hover:border-brand/40 hover:bg-ground'
                  }`}
                >
                  <span className={`text-sm font-semibold ${preset === p.value ? 'text-brand' : 'text-ink'}`}>{tx(p.label)}</span>
                  <span id={`notice-preset-${p.value}`} className="text-xs text-ink-2">
                    {tx(p.hint)}
                  </span>
                </button>
              ))}
            </div>
            {preset === null ? <p className="text-xs text-ink-2">{tx('You have your own mix below. A preset replaces it (and you can undo).')}</p> : null}
          </div>

          {/* Pause: when it ends, what it affects, what still arrives */}
          <div data-testid="pause-box" data-pause-box className="mb-4 rounded-xl border border-line bg-ground/60 p-3">
            {paused ? (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <p role="status" className="min-w-0 text-sm text-ink">
                  <span className="font-semibold">{tx('Paused until {moment} ({zone}).', { moment: momentText(paused, zone), zone: zoneName(zone) })}</span>
                </p>
                <Button size="sm" variant="secondary" onClick={() => save.mutate({ pauseUntil: null })} className="touch-wide:!min-h-11">
                  {tx('Resume now')}</Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink">{tx('Pause phone notices and emails')}</div>
                  <div className="text-sm text-ink-2">{tx('Choose how long. You can resume at any time.')}</div>
                </div>
                <div role="group" aria-label={tx('Pause notifications')} className="flex flex-wrap gap-1.5">
                  {pauseChoices(now, zone, policy.weekStart).map((c) => {
                    const ends = tx('until {moment}', { moment: momentText(c.until, zone) });
                    return (
                      <button
                        key={c.key}
                        type="button"
                        aria-label={tx('{choice}, {ends}', { choice: c.label, ends })}
                        onClick={() => save.mutate({ pauseUntil: c.until })}
                        className="inline-flex min-h-11 flex-col items-start justify-center rounded-lg border border-line bg-surface px-3 py-1 text-start transition-colors hover:border-brand/40"
                      >
                        <span className="text-sm font-semibold text-ink">{c.label}</span>
                        <span className="text-xs text-ink-2">{ends}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <p className="mt-2 text-sm text-ink-2">{pauseAffects}</p>
            <StillList id="pause-still" title={tx('Still arrives during a pause')} items={pauseStill} />
          </div>

          {/* This browser, beside the Phone column */}
          <div data-testid="push-device" data-push-device={device ? (deviceWorks ? 'on' : device.permission) : 'loading'} className="mb-4 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 text-sm text-ink">
                <span className="font-semibold">{tx('Phone column')}</span> · {deviceLine ?? tx('Checking this browser…')}</p>
              {canTurnOn ? (
                <Button size="sm" variant="secondary" onClick={() => void turnOnHere()} loading={deviceBusy} className="touch-wide:!min-h-11">
                  {tx('Turn on for this device')}</Button>
              ) : null}
            </div>
            {device && !deviceWorks && phoneOn ? (
              <p data-push-warning className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-sm font-medium text-warning">
                {tx('Your Phone column is on, but this browser won’t show those notices.')}</p>
            ) : null}
            {device?.permission === 'denied' ? <p className="mt-2 text-sm text-ink-2">{tx('Allow notifications for this site in the browser’s settings, then reload this page.')}</p> : null}
            <p className="mt-1 text-sm text-ink-2">{tx('Phone notices also reach the MICO360 Tasks app, and other browsers where you turned them on.')}</p>
          </div>

          {/* Each kind × channel, grouped; the column names stay in view while the list scrolls */}
          <div data-notice-matrix className="text-sm">
            <div
              data-notice-columns
              aria-hidden="true"
              className="sticky top-28 z-[5] hidden items-end gap-x-2 border-b border-line bg-surface pb-2 pt-2 text-xs font-semibold text-ink-2 sm:grid lg:top-14"
              style={grid}
            >
              <span>{tx('Notice')}</span>
              {columns.map((c) => (
                <span key={c} className="flex flex-col items-center text-center">
                  <span className="text-sm text-ink">{tx(COLUMN_WORDS[c].head)}</span>
                  {c === 'push' && deviceShort ? <span className={`text-[11px] font-medium ${deviceWorks ? 'text-success' : 'text-warning'}`}>{deviceShort}</span> : null}
                </span>
              ))}
            </div>
            {groupRows(rows).map(({ group, rows: inGroup }) => (
              <section key={group.id} aria-labelledby={`notice-group-${group.id}`} data-notice-group={group.id} className="pt-3">
                <h4 id={`notice-group-${group.id}`} className="border-b border-line pb-1.5 text-sm font-semibold text-brand">
                  {tx(group.label)}
                </h4>
                <ul>
                  {inGroup.map((r) => (
                    <li key={r.key} data-testid={`notice-row-${r.key}`} data-notice-row={r.key} className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0 sm:grid sm:items-center sm:gap-x-2" style={grid}>
                      <div className="min-w-0">
                        <div className="font-medium text-ink">{r.label}</div>
                        <div className="text-sm text-ink-2">{r.desc}</div>
                        {r.note ? <div className={`mt-0.5 text-sm font-semibold ${r.note.tone === 'brand' ? 'text-brand' : 'text-ink-3'}`}>{r.note.text}</div> : null}
                        {standingOf(r)}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 sm:contents">
                        {columns.map((c) => {
                          const cell = r.cells[c];
                          if (!cell)
                            return (
                              <div key={c} aria-hidden="true" className="hidden text-center text-xs text-ink-3 sm:block">
                                —
                              </div>
                            );
                          return (
                            <div key={c} className="flex items-center gap-2 sm:flex-col sm:justify-center sm:gap-0">
                              {/* Never disabled while saving: a switch keeps keyboard focus (saves queue one after another). */}
                              <Toggle on={cell.on} onChange={cell.toggle} label={tx('{notice}: {channel}', { notice: r.label, channel: tx(COLUMN_WORDS[c].word) })} disabled={cell.locked} />
                              <span aria-hidden="true" className="text-sm text-ink-2 sm:hidden">
                                {cell.hint ? tx('{channel} ({hint})', { channel: tx(COLUMN_WORDS[c].head), hint: cell.hint }) : tx(COLUMN_WORDS[c].head)}
                              </span>
                              {cell.hint ? <span className="hidden text-center text-[11px] leading-tight text-ink-3 sm:block">{cell.hint}</span> : null}
                            </div>
                          );
                        })}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {waOn && urgent.whatsapp && !urgent.sms ? (
              <label className="mt-2 flex items-center gap-2 text-sm text-ink touch-wide:min-h-11">
                <input
                  type="checkbox"
                  checked={sms?.whatsappFallback ?? true}
                  onChange={(e) => saveSms.mutate({ ...smsBase(), whatsappFallback: e.target.checked })}
                  className="h-4 w-4 cursor-pointer accent-brand touch-wide:h-6 touch-wide:w-6"
                />
                {tx('If WhatsApp doesn’t work, send an SMS instead')}</label>
            ) : null}
            {textsOn ? <p className="mt-2 text-sm text-ink-2">{tx('Texts go to your mobile number. Pause holds them until it ends; quiet hours hold reminders.')}</p> : null}
            {sms?.countryNote ? (
              <p data-sms-country-note role="status" className="mt-2 text-sm text-warning">
                {sms.countryNote}
              </p>
            ) : null}
          </div>

          {/* Quiet hours: now or next, what waits, what comes through */}
          <fieldset className="mt-5 border-t border-line pt-4">
            <legend className="text-sm font-medium text-ink">{tx('Quiet hours')}</legend>
            <div data-testid="quiet-box" data-quiet-box className="mb-3 mt-1">
              {quietLine ? (
                <p role="status" className="text-sm font-semibold text-ink">
                  {quietLine}</p>
              ) : null}
              {quiet.mode !== 'off' ? (
                <>
                  <p className="mt-1 text-sm text-ink-2">
                    {tx('Phone notices and emails wait until quiet hours end, then come together. Every notice still lands in the app (the bell).')}
                    {textsOn ? ` ${tx('Text reminders about Super Urgent tasks wait too.')}` : ''}</p>
                  <StillList id="quiet-through" title={tx('Still comes through quiet hours')} items={quietThrough} />
                  <p className="mt-1 text-sm text-ink-2">{tx('Required notices wait too.')}</p>
                </>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              {(
                [
                  { mode: 'company', label: tx('My company’s — {hours}', { hours: companyQuietText(policy) }) },
                  { mode: 'custom', label: tx('My own hours (in my time zone)') },
                  { mode: 'off', label: tx('None — let everything through') },
                ] as const
              ).map((o) => (
                <label key={o.mode} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-ink touch-wide:min-h-11">
                  <input type="radio" name="quiet-hours" className="h-4 w-4 flex-none accent-[rgb(var(--c-brand))]" checked={quiet.mode === o.mode} onChange={() => setMode(o.mode)} />
                  <span>{o.label}</span>
                </label>
              ))}
            </div>
            {quiet.mode === 'custom' ? (
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
                  {tx('Quiet from')}<input type="time" value={own.start} onChange={(e) => saveOwn({ ...own, start: e.target.value })} className={field} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-2">
                  {tx('Until')}<input type="time" value={own.end} onChange={(e) => saveOwn({ ...own, end: e.target.value })} className={field} />
                </label>
                <div className="flex items-center gap-2 text-sm text-ink">
                  <Toggle on={own.daysOff} onChange={() => saveOwn({ ...own, daysOff: !own.daysOff })} label={tx('Quiet on days off')} />
                  <span aria-hidden="true">{tx('Quiet on days off')}</span>
                </div>
              </div>
            ) : null}
          </fieldset>

          {/* What comes through quiet hours */}
          <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
            {(
              [
                { key: 'meetings', label: tx('Meeting reminders come through quiet hours') },
                { key: 'mentions', label: tx('@mentions and direct messages come through quiet hours') },
              ] as const
            ).map((b) => (
              <div key={b.key} className="flex min-h-9 items-center justify-between gap-3">
                <span className="text-sm text-ink">{b.label}</span>
                <Toggle on={breakThrough[b.key]} onChange={() => save.mutate({ breakThrough: { ...breakThrough, [b.key]: !breakThrough[b.key] } })} label={b.label} />
              </div>
            ))}
          </div>

          {/* Mandatory courses, by email too (28 Dec 2026; only while the site sends them) */}
          {typeof policy.trainingDueEmails === 'boolean' ? (
            <div data-testid="training-due-emails" className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">{tx('Email me about my mandatory courses')}</div>
                <div id="training-due-emails-note" className="text-sm text-ink-2">
                  {trainingOff ? tx('Training notices are off for you: turn them on above first.') : tx('When one is due soon or late. A reminder somebody sends you by hand always comes by email.')}
                </div>
              </div>
              <Toggle
                on={save.isPending && save.variables?.trainingDueEmails !== undefined ? save.variables.trainingDueEmails : policy.trainingDueEmails}
                onChange={() => save.mutate({ trainingDueEmails: !policy.trainingDueEmails })}
                label={tx('Email me about my mandatory courses')}
                disabled={trainingOff}
                describedBy="training-due-emails-note"
              />
            </div>
          ) : null}

          {/* One extra "due soon" reminder of their own */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink">{tx('Remind me before due')}</div>
              <div className="text-sm text-ink-2">{tx('One extra “due soon” reminder for your tasks.')}</div>
            </div>
            <select
              aria-label={tx('Reminder timing')}
              value={prefs.reminderLeadMinutes ?? ''}
              onChange={(e) => save.mutate({ reminderLeadMinutes: e.target.value === '' ? null : Number(e.target.value) })}
              className={field}
            >
              {LEAD_OPTIONS.map((o) => (
                <option key={o.label} value={o.value ?? ''}>
                  {tx(o.label)}
                </option>
              ))}
            </select>
          </div>

          {/* A test */}
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <Button size="sm" variant="secondary" onClick={() => test.mutate()} loading={test.isPending} className="touch-wide:!min-h-11">
              {tx('Send me a test notice')}</Button>
            <p role="status" data-test-notice-result className="min-w-0 flex-1 text-sm text-ink-2">
              {test.isError
                ? tx('Couldn’t send the test. Please try again in a minute.')
                : test.data
                  ? test.data.devices > 0
                    ? plural(test.data.devices, {
                        one: 'Sent — look at your bell, and at your phone or browser.',
                        other: 'Sent — look at your bell, and at your {count} phones and browsers.',
                      })
                    : tx('Sent to your bell. No phone or browser has notices on yet — turn them on under “Notices on this device”.')
                  : null}
            </p>
          </div>
        </>
      )}
    </section>
  );
}
