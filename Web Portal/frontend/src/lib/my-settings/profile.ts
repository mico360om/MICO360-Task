import type { UrgentChannel } from '../../api/sms';

/**
 * My settings v2 (Dec 2026): the profile header's "what's missing" hints — only for what this site can use (a mobile
 * number only matters while SMS or WhatsApp alerts go out).
 */
export type ProfileHint = 'photo' | 'phone';
export function profileHints(p: { avatarUrl: string | null | undefined; phone: string | null | undefined; textsAvailable: boolean }): ProfileHint[] {
  const out: ProfileHint[] = [];
  if (p.textsAvailable && !p.phone) out.push('phone');
  if (!p.avatarUrl) out.push('photo');
  return out;
}

/** The person's full name, or their username while they have none. */
export function displayName(u: { firstName?: string | null; lastName?: string | null; username?: string | null } | null | undefined): string {
  const name = `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim();
  return name || u?.username || '—';
}

/** Up to two initials, from the name (or the username). */
export function initialsOf(u: { firstName?: string | null; lastName?: string | null; username?: string | null } | null | undefined): string {
  const first = (u?.firstName ?? '').trim();
  const last = (u?.lastName ?? '').trim();
  if (first || last) return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase() || '?';
  return (u?.username ?? '?').slice(0, 2).toUpperCase();
}

/** Super Urgent alerts: the SMS and WhatsApp switches of the matrix from the saved choice… */
export function urgentSwitches(v: { smsUrgent: boolean; urgentChannel?: UrgentChannel | null }): { sms: boolean; whatsapp: boolean } {
  if (!v.smsUrgent) return { sms: false, whatsapp: false };
  const ch = v.urgentChannel ?? 'SMS';
  return { sms: ch === 'SMS' || ch === 'BOTH', whatsapp: ch === 'WHATSAPP' || ch === 'BOTH' };
}

/** …and the choice from the switches (both off: off, the channel kept as it was). */
export function urgentChoiceFrom(s: { sms: boolean; whatsapp: boolean }, before: UrgentChannel | null | undefined): { smsUrgent: boolean; urgentChannel: UrgentChannel } {
  if (s.sms && s.whatsapp) return { smsUrgent: true, urgentChannel: 'BOTH' };
  if (s.sms) return { smsUrgent: true, urgentChannel: 'SMS' };
  if (s.whatsapp) return { smsUrgent: true, urgentChannel: 'WHATSAPP' };
  return { smsUrgent: false, urgentChannel: before ?? 'SMS' };
}
