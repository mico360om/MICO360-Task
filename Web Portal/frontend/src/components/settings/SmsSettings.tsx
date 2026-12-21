import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { ME_KEY } from '../../lib/own-user';
import { smsApi, type SmsPersonInput, type SmsPersonKinds, type SmsPersonSettings, type UrgentChannel } from '../../api/sms';
import { useAuthStore } from '../../stores/auth-store';
import { ApiError } from '../../lib/api-client';
import { DEFAULT_SMS_DIAL, normalizePhone, splitPhone } from '../../lib/sms-phone';
import { Button } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { fieldClass } from '../ui/Field';
import { PhoneInput } from './PhoneInput';
import { SettingCardTitle, type SettingChip } from '../settings-hub/SettingCardTitle';
import { msg, t } from '../../lib/i18n';

export const SMS_ME_KEY = ['sms', 'me'] as const;
export const SMS_NEEDS_PHONE = msg('Add a mobile number first to get SMS for Super Urgent tasks.');
export const URGENT_NEEDS_PHONE = msg('Add a mobile number first to get urgent alerts.');

/** WhatsApp notifications (15 Dec 2026): "Urgent alerts by" — Off is the existing smsUrgent false. */
export type UrgentChoice = 'OFF' | UrgentChannel;
export const URGENT_CHOICES: { value: UrgentChoice; label: string }[] = [
  { value: 'OFF', label: msg('Off') },
  { value: 'SMS', label: msg('SMS') },
  { value: 'WHATSAPP', label: 'WhatsApp' },
  { value: 'BOTH', label: msg('SMS and WhatsApp') },
];

/** The select's value from what the server says. */
export function urgentChoiceOf(v: Pick<SmsPersonSettings, 'smsUrgent' | 'urgentChannel'>): UrgentChoice {
  return v.smsUrgent ? (v.urgentChannel ?? 'SMS') : 'OFF';
}

/**
 * Arabic version: lib/sms-phone's fixed reasons (that file is kept identical to the server's copy), for the extract
 * script; shown with t(reason). The per-country length reason stays English until the server texts (stage E).
 */
export const PHONE_REASON_WORDS = [
  msg('Enter a mobile number.'),
  msg('Use digits only (spaces, dashes and a leading + are fine).'),
  msg('Start the number with + and the country code, e.g. +968 9123 4567.'),
  msg('That country code isn’t on the list. Pick the country instead.'),
  msg('An Oman mobile number has 8 digits and starts with 7 or 9.'),
] as const;

/** The number form's starting values from a saved number (+968… → Oman, "91234567"). */
export function phoneDraft(saved: string | null | undefined): { dial: string; national: string } {
  return saved ? splitPhone(saved) : { dial: DEFAULT_SMS_DIAL, national: '' };
}

/**
 * A person's mobile number and "SMS for Super Urgent tasks" (11 Dec 2026) — their own in Settings → Notifications, or
 * someone's in User Management → Edit user. No verification code (owner). The number is checked as the server checks it.
 */
export function SmsNumberForm({
  value,
  onSave,
  saving,
  error,
  savedNote,
  who = 'you',
}: {
  value: SmsPersonSettings;
  onSave: (input: SmsPersonInput) => void;
  saving: boolean;
  error: string | null;
  savedNote: string | null;
  /** "you" (their own) or a name (an administrator editing someone). */
  who?: string;
}) {
  const hint = useId();
  const start = phoneDraft(value.smsPhone);
  const [dial, setDial] = useState(start.dial);
  const [phone, setPhone] = useState(start.national);
  const [urgent, setUrgent] = useState(value.smsUrgent);
  const [choice, setChoice] = useState<UrgentChoice>(urgentChoiceOf(value));
  const [fallback, setFallback] = useState(value.whatsappFallback ?? true);
  const [local, setLocal] = useState<string | null>(null);
  useEffect(() => {
    const d = phoneDraft(value.smsPhone);
    setDial(d.dial);
    setPhone(d.national);
    setUrgent(value.smsUrgent);
    setChoice(urgentChoiceOf({ smsUrgent: value.smsUrgent, urgentChannel: value.urgentChannel }));
    setFallback(value.whatsappFallback ?? true);
  }, [value.smsPhone, value.smsUrgent, value.urgentChannel, value.whatsappFallback]);
  const own = who === 'you';
  // While WhatsApp is on, a person's own card chooses the channel; otherwise it is exactly the SMS switch.
  const whatsapp = own && value.whatsappAvailable === true;

  const submit = () => {
    const typed = phone.trim();
    if (typed) {
      const n = normalizePhone(typed, dial);
      if (!n.ok) return setLocal(t(n.reason));
    }
    if (whatsapp) {
      const on = choice !== 'OFF';
      if (on && !typed) return setLocal(t(URGENT_NEEDS_PHONE));
      setLocal(null);
      return onSave({ smsPhone: typed || null, smsUrgent: on, dial, urgentChannel: on ? (choice as UrgentChannel) : (value.urgentChannel ?? 'SMS'), whatsappFallback: fallback });
    }
    if (urgent && !typed) return setLocal(t(SMS_NEEDS_PHONE));
    setLocal(null);
    onSave({ smsPhone: typed || null, smsUrgent: urgent, dial });
  };

  return (
    // Not a <form>: it also sits inside the Edit user form (its own Save).
    <div data-sms-number className="grid gap-3">
      <PhoneInput dial={dial} onDial={setDial} value={phone} onChange={setPhone} label={t('Mobile number')} invalid={Boolean(local)} describedBy={hint} />
      {whatsapp ? (
        <div className="grid gap-2">
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-ink">{t('Urgent alerts by')}</span>
            <select className={fieldClass(false, 'w-auto')} value={choice} onChange={(e) => setChoice(e.target.value as UrgentChoice)} aria-describedby={hint}>
              {URGENT_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>{t(c.label)}</option>
              ))}
            </select>
          </label>
          <p id={hint} className="text-xs text-ink-2">
            {t('A message when you’re given a Super Urgent task, before it’s due and while it’s overdue, to the number above. Your quiet hours and Pause hold the reminders.')}</p>
          {choice === 'WHATSAPP' ? (
            <label className="flex items-center gap-2 text-sm text-ink touch-wide:min-h-11">
              <input type="checkbox" checked={fallback} onChange={(e) => setFallback(e.target.checked)} className="h-4 w-4 cursor-pointer accent-brand touch-wide:h-6 touch-wide:w-6" />
              {t('If WhatsApp doesn’t work, send an SMS instead')}</label>
          ) : null}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{t('SMS for Super Urgent tasks')}</p>
            <p id={hint} className="text-xs text-ink-2">
              {own ? t('A text when you’re given a Super Urgent task, before it’s due and while it’s overdue. Your quiet hours and Pause hold the reminders.') : t('Texts {name} about Super Urgent tasks they’re given.', { name: who })}
            </p>
          </div>
          <Toggle on={urgent} onChange={() => setUrgent(!urgent)} label={t('SMS for Super Urgent tasks')} describedBy={hint} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={submit} size="sm" variant="secondary" loading={saving} className="touch-wide:!min-h-11">
          {t('Save')}</Button>
        <p aria-live="polite" className="text-sm">
          {local ? <span className="text-danger">{local}</span> : error ? <span className="text-danger">{error}</span> : savedNote ? <span className="text-ink-2">{savedNote}</span> : null}
        </p>
      </div>
      {/* Owner: a number of a country that isn't allowed is still saved — the server says so here. */}
      {value.countryNote ? (
        <p data-sms-country-note dir="auto" className="text-sm text-warning" role="status">
          {value.countryNote}
        </p>
      ) : null}
    </div>
  );
}

const words = (e: unknown) => (e instanceof ApiError && e.status < 500 && e.message ? e.message : t('Couldn’t save it. Please try again.'));

/** The SMS card's chip: texts come (a number and the switch on) or not. */
export function smsMeChip(v: SmsPersonSettings | undefined): SettingChip | null {
  if (!v) return null;
  return v.smsUrgent && v.smsPhone ? { text: t('On'), tone: 'success' } : { text: t('Off'), tone: 'neutral' };
}

/** Settings → Notifications & emails → SMS: the person's own number and switch. */
export function SmsSettings() {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SMS_ME_KEY, queryFn: () => api.me() });
  const save = useMutation({ mutationFn: (input: SmsPersonInput) => api.saveMe(input), onSuccess: (v) => (qc.setQueryData(SMS_ME_KEY, v), void qc.invalidateQueries({ queryKey: ME_KEY })) });
  return (
    <section data-sms-settings className="card card-pad h-full" aria-labelledby="sms-me-heading">
      <SettingCardTitle id="sms-me-heading" icon="sms" chip={smsMeChip(q.data)}>
        {q.data?.whatsappAvailable ? t('SMS & WhatsApp') : t('SMS')}
      </SettingCardTitle>
      {q.isError ? (
        <LoadError what={t('your SMS settings')} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <>
          <SmsNumberForm value={q.data} onSave={(v) => save.mutate(v)} saving={save.isPending} error={save.isError ? words(save.error) : null} savedNote={save.isSuccess ? t('Saved.') : null} />
          <SmsKindSwitches value={q.data} onSave={(kinds) => q.data && save.mutate({ smsPhone: q.data.smsPhone, smsUrgent: q.data.smsUrgent, kinds })} saving={save.isPending} />
        </>
      )}
    </section>
  );
}

/** More SMS (owner, 12 Dec 2026): the person's own switch per kind — on unless they turn it off. */
const PERSON_KIND_ROWS: { key: keyof SmsPersonKinds; name: string; line: string; adminOnly?: boolean }[] = [
  { key: 'smsMeeting', name: msg('Meeting starting soon'), line: msg('15 minutes before a meeting you organize or accepted.') },
  { key: 'smsApproval', name: msg('Approval waiting too long'), line: msg('When something you can approve has waited too long.') },
  { key: 'smsUrgentOverdue', name: msg('Urgent task overdue'), line: msg('The morning after an Urgent task of yours was due.') },
  { key: 'smsSystem', name: msg('System alerts'), line: msg('A failed backup, a failing job, a crash or the SMS phone offline.'), adminOnly: true },
  { key: 'smsRule', name: msg('Texts from automatic rules'), line: msg('When an automatic rule sends a text about a task to you.') },
];

export function SmsKindSwitches({ value, onSave, saving }: { value: SmsPersonSettings; onSave: (kinds: SmsPersonKinds) => void; saving: boolean }) {
  const admin = useAuthStore((s) => s.isAdmin());
  const kinds: SmsPersonKinds = { smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true, ...(value.kinds ?? {}) };
  const hint = useId();
  return (
    <div data-sms-kinds-me className="mt-3 grid gap-2 border-t border-line pt-3">
      <p id={hint} className="text-xs text-ink-2">
        {value.smsUrgent ? t('Also text me about:') : t('Turn on SMS above to get these too.')} {' '}{t('Only the ones your admin turned on are sent.')}</p>
      {PERSON_KIND_ROWS.filter((r) => !r.adminOnly || admin).map((r) => (
        <div key={r.key} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{t(r.name)}</p>
            <p id={`${hint}-${r.key}`} className="text-xs text-ink-2">{t(r.line)}</p>
          </div>
          <Toggle on={kinds[r.key]} onChange={() => onSave({ ...kinds, [r.key]: !kinds[r.key] })} label={t(r.name)} disabled={saving} describedBy={`${hint}-${r.key}`} />
        </div>
      ))}
    </div>
  );
}

/** User Management → Edit user → SMS: an administrator sets someone's number and switch (audited, masked). */
export function PersonSmsSettings({ userId, name }: { userId: string; name: string }) {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const key = ['sms', 'person', userId] as const;
  const q = useQuery({ queryKey: key, queryFn: () => api.person(userId) });
  const save = useMutation({ mutationFn: (input: SmsPersonInput) => api.savePerson(userId, input), onSuccess: (v) => qc.setQueryData(key, v) });
  if (q.isError) return <LoadError what={t('their SMS settings')} onRetry={() => void q.refetch()} />;
  if (!q.data) return <p className="text-sm text-ink-2">{t('Loading…')}</p>;
  return <SmsNumberForm who={name} value={q.data} onSave={(v) => save.mutate(v)} saving={save.isPending} error={save.isError ? words(save.error) : null} savedNote={save.isSuccess ? t('Saved.') : null} />;
}
