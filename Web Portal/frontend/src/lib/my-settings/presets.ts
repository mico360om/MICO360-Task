import type { Channels, PersonPolicy, PolicyKind } from '../../api/notification-settings';
import { msg } from '../i18n';

/**
 * Settings → Notifications presets (My settings v2, Dec 2026): one tap sets every kind's channels. Only what the
 * person may change moves — a kind the company turned off, and a required kind's bell and phone, stay as they are.
 */
export type NoticePreset = 'everything' | 'important' | 'quiet';
export const NOTICE_PRESETS: { value: NoticePreset; label: string; hint: string }[] = [
  { value: 'everything', label: msg('Everything'), hint: msg('Every notice in the app, on your phone and by email.') },
  { value: 'important', label: msg('Important only'), hint: msg('Your tasks, deadlines, approvals, @mentions and meetings on your phone; the rest in the app only.') },
  { value: 'quiet', label: msg('Quiet'), hint: msg('Everything in the app only — no phone notices or emails (except what your company requires).') },
];

/** What “Important only” keeps on the phone. */
export const IMPORTANT_KINDS: readonly PolicyKind[] = ['assigned', 'dueSoon', 'reminders', 'overdue', 'escalation', 'escalationAdmin', 'approvals', 'approvalWaiting', 'mentions', 'meetings'];

type Kind = PersonPolicy['kinds'][number];
type Channel = keyof Channels;
const CHANNELS: Channel[] = ['bell', 'push', 'email'];

/** May the person change this kind's channel? (The switch is not locked.) Push follows the bell: checked on save. */
export function canChange(k: Pick<Kind, 'on' | 'required' | 'emailChannel'>, ch: Channel): boolean {
  if (!k.on) return false;
  if (ch === 'email') return k.emailChannel;
  return !k.required;
}

function wanted(k: Kind, preset: NoticePreset): Channels {
  if (preset === 'everything') return { bell: true, push: true, email: true };
  if (preset === 'important' && IMPORTANT_KINDS.includes(k.key)) return { bell: true, push: true, email: false };
  return { bell: true, push: false, email: false };
}

/** The save for a preset: per kind, only the channels that change and may change. */
export function presetPatch(kinds: readonly Kind[], preset: NoticePreset): Partial<Record<PolicyKind, Partial<Channels>>> {
  const out: Partial<Record<PolicyKind, Partial<Channels>>> = {};
  for (const k of kinds) {
    const want = wanted(k, preset);
    const change: Partial<Channels> = {};
    for (const ch of CHANNELS) if (canChange(k, ch) && k.current[ch] !== want[ch]) change[ch] = want[ch];
    if (Object.keys(change).length) out[k.key] = change;
  }
  return out;
}

/** The preset the person's choices are, or null (their own mix). */
export function matchingPreset(kinds: readonly Kind[]): NoticePreset | null {
  for (const p of NOTICE_PRESETS) if (Object.keys(presetPatch(kinds, p.value)).length === 0) return p.value;
  return null;
}

/** The channels a patch undoes to (the values before it). */
export function undoPatch(kinds: readonly Kind[], patch: Partial<Record<PolicyKind, Partial<Channels>>>): Partial<Record<PolicyKind, Partial<Channels>>> {
  const out: Partial<Record<PolicyKind, Partial<Channels>>> = {};
  for (const k of kinds) {
    const p = patch[k.key];
    if (!p) continue;
    out[k.key] = Object.fromEntries(Object.keys(p).map((ch) => [ch, k.current[ch as Channel]]));
  }
  return out;
}

/**
 * The kinds that can reach this person: escalations and approvals waiting too long go to the people who run a
 * project (and to administrators); escalations to admins, to administrators only. The rest reach everyone.
 */
export function kindsForPerson<K extends Pick<Kind, 'key'>>(kinds: readonly K[], a: { admin: boolean; runsProjects: boolean }): K[] {
  return kinds.filter((k) => {
    if (k.key === 'escalationAdmin') return a.admin;
    if (k.key === 'escalation' || k.key === 'approvalWaiting') return a.admin || a.runsProjects;
    return true;
  });
}
