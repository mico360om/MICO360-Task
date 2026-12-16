import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { urgentChoiceFrom, urgentSwitches } from '../../lib/my-settings/profile';
import { SMS_ME_KEY } from './SmsSettings';
import { msg, plural, t as tx } from '../../lib/i18n';

export const PREFS_KEY = ['notification-prefs'] as const;

/** "Remind me before due": one extra "due soon" reminder for the person's own tasks. `null` = none of their own. */
const LEAD_OPTIONS: { label: string; value: number | null }[] = [
  { label: msg('No extra reminder'), value: null },
  { label: msg('At due time'), value: 0 },
  { label: msg('1 hour before'), value: 60 },
  { label: msg('4 hours before'), value: 240 },
  { label: msg('1 day before'), value: 1440 },
  { label: msg('2 days before'), value: 2880 },
  { label: msg('1 week before'), value: 10080 },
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

/** A row of the matrix: its name, one line, a note (required, off), and a switch (or nothing) per column. */
interface Row {
  key: string;
  label: string;
  desc: string;
  note?: { text: string; tone: 'brand' | 'muted' } | null;
  cells: Partial<Record<Column, { on: boolean; locked: boolean; toggle: () => void; hint?: string } | null>>;
}

/**
 * Settings → Notifications → What reaches you (My settings v2, Dec 2026; the Notification & Scheduling centre before):
 * - presets: Everything · Important only · Quiet (one tap; Undo), or the person's own mix;
 * - one matrix: each kind × In the app · Phone · Email, and SMS / WhatsApp where the site sends them (Super Urgent
 *   tasks by text; meeting, approval and overdue texts). The company sets the defaults and may make some required;
 * - Pause until…, quiet hours (saved as they change), what comes through them, a reminder before due;
 * - "Send me a test notice".
 * `admin` / `runsProjects`: rows that can't reach the person (escalations) are left out; by default every row shows.
 */
export function NotificationSettings({ admin = true, runsProjects = true }: { admin?: boolean; runsProjects?: boolean } = {}) {
  const qc = useQueryClient();
  const prefsQ = useQuery({ queryKey: PREFS_KEY, queryFn: () => notificationsApi(apiClient).getPreferences() });
  const policyQ = useQuery({ queryKey: PERSON_POLICY_KEY, queryFn: () => notificationSettingsApi(apiClient).personPolicy() });
  const smsQ = useQuery({ queryKey: SMS_ME_KEY, queryFn: () => smsApi(apiClient).me() });
  const prefs: NotificationPreferences = prefsQ.data ?? { muted: [] };
  const policy = policyQ.data && Array.isArray(policyQ.data.kinds) ? policyQ.data : null;
  const sms: SmsPersonSettings | undefined = smsQ.data;
  const [problem, setProblem] = useState<string | null>(null);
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
      const sent = (body?.restoreChannels ? undoShown.current : (body?.channels ?? {})) as Record<string, Partial<Channels>>;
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
    onSuccess: (v) => qc.setQueryData(SMS_ME_KEY, v),
    onError: () => setProblem(tx('Couldn’t save that change. Please try again.')),
  });
  const undoShown = useRef<Partial<Record<PolicyKind, Partial<Channels>>>>({});
  const test = useMutation({ meta: { quiet: true }, mutationFn: () => notificationsApi(apiClient).sendTest() });

  type Kind = PersonPolicy['kinds'][number];
  const channelOf = (k: Kind): Channels => ({ ...k.current, ...(pending[k.key] ?? {}) });
  const flip = (k: Kind, ch: keyof Channels) => {
    const next = !channelOf(k)[ch];
    setUndo(null);
    setPending((p) => ({ ...p, [k.key]: { ...(p[k.key] ?? {}), [ch]: next, ...(ch === 'bell' && !next ? { push: false } : {}) } }));
    save.mutate({ channels: { [k.key]: { [ch]: next } } });
  };

  const kinds = policy ? kindsForPerson(policy.kinds, { admin, runsProjects }) : [];
  const shownKinds = kinds.map((k) => ({ ...k, current: { ...k.current, ...(pending[k.key] ?? {}) } }));
  const preset = policy ? matchingPreset(shownKinds) : null;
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
  if (sms && (smsOn || waOn)) {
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
      note: !k.on ? { text: tx('Off for your company'), tone: 'muted' } : k.required ? { text: tx('Required by your company'), tone: 'brand' } : null,
      cells: {
        bell: { on: k.on && ch.bell, locked: !canChange(k, 'bell'), toggle: () => flip(k, 'bell') },
        push: { on: k.on && ch.push, locked: !canChange(k, 'push') || !ch.bell, toggle: () => flip(k, 'push') },
        email: k.emailChannel ? { on: k.on && ch.email, locked: !canChange(k, 'email'), toggle: () => flip(k, 'email') } : null,
        sms: textOn && textKind ? { on: personKinds[textKind.key], locked: !hasPhone, toggle: () => flipSmsKind(textKind.key), hint: tx(textKind.note) } : null,
      },
    });
  }
  // Automatic rules (16 Dec 2026): texts a rule sends — the person's own switch, by their own way (SMS or WhatsApp).
  if (sms && (smsOn || waOn) && sms.kindsOn?.rule === true) {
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

  const grid = { gridTemplateColumns: `minmax(0,1fr) repeat(${columns.length}, 4.5rem)` };

  return (
    <section id="notifications" className="card card-pad scroll-mt-36 lg:scroll-mt-20" aria-labelledby="notifications-heading">
      <SettingCardTitle id="notifications-heading" icon="bell" chip={policy && prefsQ.data ? noticesChip(paused !== null, preset) : null}>
        {tx('What reaches you')}</SettingCardTitle>
      <p className="mb-4 text-sm text-ink-2">
        {policy?.companyName
          ? tx('{company} sets the defaults; change them for yourself here. Outside working hours, phone notices and emails wait for the next working morning.', { company: policy.companyName })
          : tx('Your company sets the defaults; change them for yourself here. Outside working hours, phone notices and emails wait for the next working morning.')}</p>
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

          {/* Pause */}
          <div className="mb-4 rounded-xl border border-line bg-ground/60 p-3">
            {paused ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p role="status" className="text-sm text-ink">
                  <span className="font-semibold">{tx('Paused until {moment}.', { moment: momentText(paused, zone) })}</span>{' '}
                  {tx('Only what your company requires still comes through.')}
                </p>
                <Button size="sm" variant="secondary" onClick={() => save.mutate({ pauseUntil: null })} className="touch-wide:!min-h-11">
                  {tx('Resume now')}</Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ink">{tx('Pause everything except required')}</div>
                  <div className="text-xs text-ink-2">{tx('The bell still fills; nothing else reaches you until then.')}</div>
                </div>
                <div role="group" aria-label={tx('Pause notifications')} className="flex flex-wrap gap-1.5">
                  {pauseChoices(now, zone, policy.weekStart).map((c) => (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => save.mutate({ pauseUntil: c.until })}
                      className="inline-flex min-h-8 items-center rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink transition-colors hover:border-brand/40 touch-wide:!min-h-11"
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Each kind × channel */}
          <div data-notice-matrix className="text-sm">
            <div aria-hidden="true" className="hidden items-end gap-x-2 border-b border-line pb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-3 sm:grid" style={grid}>
              <span>{tx('Notice')}</span>
              {columns.map((c) => (
                <span key={c} className="text-center">
                  {tx(COLUMN_WORDS[c].head)}
                </span>
              ))}
            </div>
            <ul aria-label={tx('What reaches you, and how')}>
              {rows.map((r) => (
                <li key={r.key} data-notice-row={r.key} className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0 sm:grid sm:items-center sm:gap-x-2 sm:py-2.5" style={grid}>
                  <div className="min-w-0">
                    <div className="font-medium text-ink">{r.label}</div>
                    <div className="text-xs text-ink-2">{r.desc}</div>
                    {r.note ? <div className={`mt-0.5 text-xs font-semibold ${r.note.tone === 'brand' ? 'text-brand' : 'text-ink-3'}`}>{r.note.text}</div> : null}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 sm:contents">
                    {columns.map((c) => {
                      const cell = r.cells[c];
                      if (!cell)
                        return (
                          <div key={c} aria-hidden="true" className="hidden text-center text-[11px] text-ink-3 sm:block">
                            —
                          </div>
                        );
                      return (
                        <div key={c} className="flex items-center gap-2 sm:flex-col sm:justify-center sm:gap-0">
                          {/* Never disabled while saving: a switch keeps keyboard focus (saves queue one after another). */}
                          <Toggle on={cell.on} onChange={cell.toggle} label={tx('{notice}: {channel}', { notice: r.label, channel: tx(COLUMN_WORDS[c].word) })} disabled={cell.locked} />
                          <span aria-hidden="true" className="text-xs text-ink-2 sm:hidden">
                            {cell.hint ? tx('{channel} ({hint})', { channel: tx(COLUMN_WORDS[c].head), hint: cell.hint }) : tx(COLUMN_WORDS[c].head)}
                          </span>
                          {cell.hint ? <span className="hidden text-center text-[10px] leading-tight text-ink-3 sm:block">{cell.hint}</span> : null}
                        </div>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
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
            {smsOn || waOn ? <p className="mt-2 text-xs text-ink-2">{tx('Texts go to your mobile number. Your quiet hours and Pause hold reminders; meeting texts come anyway.')}</p> : null}
            {sms?.countryNote ? (
              <p data-sms-country-note role="status" className="mt-2 text-sm text-warning">
                {sms.countryNote}
              </p>
            ) : null}
          </div>

          {/* Quiet hours */}
          <fieldset className="mt-5 border-t border-line pt-4">
            <legend className="text-sm font-medium text-ink">{tx('Quiet hours')}</legend>
            <p className="mb-2 text-xs text-ink-2">{tx('Phone notices and emails wait until quiet hours end; the bell still fills.')}</p>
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

          {/* One extra "due soon" reminder of their own */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink">{tx('Remind me before due')}</div>
              <div className="text-xs text-ink-2">{tx('One extra “due soon” reminder for your tasks.')}</div>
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
