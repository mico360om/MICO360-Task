import { useId, useRef, useState, type MutableRefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, assetUrl } from '../../api/client';
import { usersApi, type OwnUser } from '../../api/users';
import { smsApi, type SmsPersonSettings } from '../../api/sms';
import { BIRTHDAY_KEYS, birthdaysApi, type OwnBirthday } from '../../api/birthdays';
import { profileSetupApi, type ProfileDetail } from '../../api/profile-setup';
import { ApiError } from '../../lib/api-client';
import type { AutosaveState } from '../../lib/autosaver';
import { useSaver as useAnySaver } from '../useSaver';
import { birthdayProblem, birthdayProblemSoFar, savableBirthday } from '../../lib/birthday';
import { cleanDesignation, designationProblem } from '../../lib/designation';
import { NEEDS_INTERNET_NOW, NeedsInternetError } from '../../lib/offline/online-only';
import { ME_KEY, updateOwnUser } from '../../lib/own-user';
import { designationText, forgetBirthdayDraft, readBirthdayDraft, readDraft, writeBirthdayDraft, writeDraft } from '../../lib/profile-setup';
import { normalizePhone } from '../../lib/sms-phone';
import { initialsOf } from '../../lib/my-settings/profile';
import { useAuthStore } from '../../stores/auth-store';
import { t } from '../../lib/i18n';
import { BirthdayDateFields } from '../birthdays/BirthdayFields';
import { refreshBirthdays } from '../birthdays/birthday-refresh';
import { useOwnPhoto } from '../my-settings/useOwnPhoto';
import { PhoneInput } from '../settings/PhoneInput';
import { phoneDraft, SMS_ME_KEY } from '../settings/SmsSettings';
import { Button } from '../ui/Button';
import { FieldError, FieldLabel, fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { DesignationInput } from './DesignationInput';

/** The step in view puts its "save, then may I move on?" here. */
export type LeaveRef = MutableRefObject<() => Promise<boolean>>;

/** Why a save didn't go, in plain words (the server's own when it said why). */
function reason(e: unknown): string {
  if (e instanceof NeedsInternetError || (typeof navigator !== 'undefined' && navigator.onLine === false)) return t(NEEDS_INTERNET_NOW);
  if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.message && !/^Request failed/.test(e.message)) return e.message;
  return t('Couldn’t save it. What you typed is still here.');
}

/** After a detail is saved: it counts at once everywhere, then the server's own answer. */
function useSavedDetail(detail: ProfileDetail) {
  const qc = useQueryClient();
  return (patch: Partial<OwnUser> = {}) => {
    qc.setQueryData<OwnUser>(ME_KEY, (old) =>
      old ? { ...old, ...patch, ...(old.profile ? { profile: { ...old.profile, missing: old.profile.missing.filter((d) => d !== detail) } } : {}) } : old,
    );
    void qc.invalidateQueries({ queryKey: ME_KEY });
  };
}

const useSaver = <T,>(save: (value: T) => Promise<unknown>) => useAnySaver<T>(save, reason);

/** "Saving…", "Saved", or why not, with Try again. */
function SaveLine({ state, onRetry }: { state: AutosaveState; onRetry: () => void }) {
  return (
    <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-save={state.status}>
      <span role="status" className={state.status === 'saved' ? 'font-medium text-success' : 'text-ink-2'}>
        {state.status === 'saving' ? t('Saving…') : state.status === 'saved' ? t('Saved') : ''}
      </span>
      {state.status === 'error' ? (
        <>
          <span role="alert" className="font-medium text-danger">
            {state.problem}
          </span>
          <button type="button" onClick={onRetry} className="min-h-9 rounded-md px-1 font-semibold text-brand underline touch-wide:min-h-11">
            {t('Try again')}</button>
        </>
      ) : null}
    </div>
  );
}

const Loading = () => <div className="h-24 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" aria-busy="true" aria-label={t('Loading…')} />;

export function NameStep({ user, leave }: { user: { id: string; firstName: string; lastName: string }; leave: LeaveRef }) {
  const id = useId();
  const counted = useSavedDetail('name');
  const [draft] = useState(() => readDraft<{ first: string; last: string }>(user.id, 'name'));
  const [first, setFirst] = useState(draft?.first ?? user.firstName ?? '');
  const [last, setLast] = useState(draft?.last ?? user.lastName ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const { saver, state } = useSaver<{ first: string; last: string }>(async (v) => {
    const u = await usersApi(apiClient).updateMe({ firstName: v.first, lastName: v.last });
    updateOwnUser({ id: u.id, firstName: u.firstName, lastName: u.lastName });
    writeDraft(user.id, 'name', null);
    counted({ firstName: u.firstName, lastName: u.lastName });
  });
  const wrong = (f: string, l: string) => (!f.trim() ? t('Enter your first name.') : !l.trim() ? t('Enter your last name.') : null);
  const same = (f: string, l: string) => f.trim() === (user.firstName ?? '').trim() && l.trim() === (user.lastName ?? '').trim();
  function change(f: string, l: string) {
    setFirst(f);
    setLast(l);
    setProblem(null);
    writeDraft(user.id, 'name', same(f, l) ? null : { first: f, last: l });
    if (wrong(f, l) || same(f, l)) saver.cancel();
    else saver.later({ first: f.trim(), last: l.trim() });
  }
  leave.current = async () => {
    const w = wrong(first, last);
    setProblem(w);
    if (w) return false;
    if (!same(first, last)) return saver.now({ first: first.trim(), last: last.trim() });
    return saver.flush();
  };
  const badFirst = !!problem && !first.trim();
  const badLast = !!problem && !badFirst;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-f`} required>{t('First name')}</FieldLabel>
          <input id={`${id}-f`} value={first} onChange={(e) => change(e.target.value, last)} onBlur={() => void saver.flush()} autoComplete="given-name" dir="auto" maxLength={100} aria-required="true" aria-invalid={badFirst || undefined} aria-describedby={problem ? `${id}-p` : undefined} className={fieldClass(badFirst, 'w-full')} />
        </div>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={`${id}-l`} required>{t('Last name')}</FieldLabel>
          <input id={`${id}-l`} value={last} onChange={(e) => change(first, e.target.value)} onBlur={() => void saver.flush()} autoComplete="family-name" dir="auto" maxLength={100} aria-required="true" aria-invalid={badLast || undefined} aria-describedby={problem ? `${id}-p` : undefined} className={fieldClass(badLast, 'w-full')} />
        </div>
      </div>
      <FieldError id={`${id}-p`}>{problem}</FieldError>
      <SaveLine state={state} onRetry={() => void saver.retry()} />
    </>
  );
}

/**
 * The designation is saved with Next (or Enter), not while typing: once saved only an administrator can change it, so a
 * half-typed word must never be the one that stays.
 */
export function DesignationStep({ userId, saved, leave }: { userId: string; saved: string | null; leave: LeaveRef }) {
  const id = useId();
  const counted = useSavedDetail('designation');
  const [value, setValue] = useState(() => readDraft<string>(userId, 'designation') ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const { saver, state } = useSaver<string>(async (v) => {
    const r = await profileSetupApi(apiClient).setDesignation(v);
    writeDraft(userId, 'designation', null);
    counted({ jobTitle: r.designation });
  });
  leave.current = async () => {
    if (saved) return saver.flush();
    const clean = cleanDesignation(value);
    const wrong = designationProblem(clean);
    setProblem(designationText(wrong));
    return wrong ? false : saver.now(clean);
  };
  if (saved) {
    return (
      <div className="rounded-lg border border-line bg-ground/60 px-3 py-3">
        <p dir="auto" className="font-semibold text-ink" data-own-designation>
          {saved}
        </p>
        <p className="mt-0.5 text-sm text-ink-2">{t('Ask an administrator to change it.')}</p>
      </div>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor={`${id}-d`} required>{t('Designation')}</FieldLabel>
        <DesignationInput
          id={`${id}-d`}
          value={value}
          required
          invalid={!!problem}
          describedBy={problem ? `${id}-h ${id}-p` : `${id}-h`}
          onChange={(v) => {
            setValue(v);
            setProblem(null);
            writeDraft(userId, 'designation', v.trim() ? v : null);
          }}
        />
        <p id={`${id}-h`} className="text-xs text-ink-2">
          {t('Saved when you press Next. After that, only an administrator can change it.')}
        </p>
        <FieldError id={`${id}-p`}>{problem}</FieldError>
      </div>
      <SaveLine state={state} onRetry={() => void saver.retry()} />
    </>
  );
}

export function PhoneStep({ userId, sms, leave }: { userId: string; sms: SmsPersonSettings | undefined; leave: LeaveRef }) {
  const id = useId();
  const qc = useQueryClient();
  const counted = useSavedDetail('phone');
  const kept = phoneDraft(sms?.smsPhone);
  const [start] = useState(() => readDraft<{ dial: string; text: string }>(userId, 'phone') ?? { dial: kept.dial, text: kept.national });
  const [dial, setDial] = useState(start.dial);
  const [text, setText] = useState(start.text);
  const [problem, setProblem] = useState<string | null>(null);
  const { saver, state } = useSaver<{ dial: string; text: string }>(async (v) => {
    const answer = await smsApi(apiClient).savePhone(v.text, v.dial);
    writeDraft(userId, 'phone', null);
    qc.setQueryData(SMS_ME_KEY, answer);
    counted();
  });
  const same = (d: string, v: string) => {
    const n = normalizePhone(v.trim(), d);
    return !!sms?.smsPhone && n.ok && n.e164 === sms.smsPhone;
  };
  function change(d: string, v: string) {
    setDial(d);
    setText(v);
    setProblem(null);
    writeDraft(userId, 'phone', !v.trim() || same(d, v) ? null : { dial: d, text: v });
    // Emptied: nothing is removed here (Settings → Notifications removes a number).
    if (!v.trim() || same(d, v) || !normalizePhone(v.trim(), d).ok) saver.cancel();
    else saver.later({ dial: d, text: v.trim() });
  }
  const check = (): string | null => {
    if (!text.trim()) return sms?.smsPhone ? null : t('Enter your mobile number, or skip this step.');
    const n = normalizePhone(text.trim(), dial);
    return n.ok ? null : t(n.reason);
  };
  leave.current = async () => {
    const wrong = check();
    setProblem(wrong);
    if (wrong) return false;
    if (text.trim() && !same(dial, text)) return saver.now({ dial, text: text.trim() });
    return saver.flush();
  };
  return (
    <>
      <div
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget)) return;
          void saver.flush();
          if (text.trim()) setProblem(check());
        }}
      >
        <PhoneInput dial={dial} onDial={(d) => change(d, text)} value={text} onChange={(v) => change(dial, v)} label={t('Mobile number')} invalid={!!problem} describedBy={problem ? `${id}-h ${id}-p` : `${id}-h`} />
        <p id={`${id}-h`} className="mt-1.5 text-xs text-ink-2">
          {t('Saving it doesn’t turn on any messages. You choose SMS and WhatsApp alerts in Settings → Notifications.')}
        </p>
        <FieldError id={`${id}-p`}>{problem}</FieldError>
      </div>
      {sms?.countryNote ? (
        <p role="status" data-sms-country-note className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
          {sms.countryNote}
        </p>
      ) : null}
      <SaveLine state={state} onRetry={() => void saver.retry()} />
    </>
  );
}

export function PhotoStep({ leave, missing }: { leave: LeaveRef; missing: boolean }) {
  const user = useAuthStore((s) => s.user);
  const photo = useOwnPhoto();
  const [problem, setProblem] = useState<string | null>(null);
  leave.current = async () => {
    // Next while it uploads (a slow phone): wait for it, then go on. A refused photo says why and stays here.
    const upload = photo.saved();
    if (upload) return (await upload) || !missing;
    const none = missing && !user?.avatarUrl;
    setProblem(none ? t('Choose a photo, or skip this step.') : null);
    return !none;
  };
  const says = photo.problem ? t(photo.problem) : problem;
  return (
    <div className="flex flex-wrap items-center gap-4">
      {user?.avatarUrl ? (
        <img src={assetUrl(user.avatarUrl)} alt={t('Your photo')} className="h-20 w-20 flex-none rounded-2xl border border-line object-cover" />
      ) : (
        <span aria-hidden="true" className="grid h-20 w-20 flex-none place-items-center rounded-2xl bg-brand-gradient text-2xl font-bold text-white">
          {initialsOf(user)}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
        <input
          ref={photo.inputRef}
          type="file"
          accept="image/*"
          hidden
          data-guide-photo
          onChange={(e) => {
            setProblem(null);
            void photo.onPick(e);
          }}
        />
        <Button type="button" variant="secondary" size="sm" className="!min-h-11" onClick={photo.choose} loading={photo.busy}>
          {user?.avatarUrl ? t('Change photo') : t('Choose a photo')}
        </Button>
        <p role="status" className="text-xs text-ink-2">
          {photo.busy ? t('Uploading…') : user?.avatarUrl ? t('Saved') : t('A clear picture of your face works best.')}
        </p>
        <FieldError>{says}</FieldError>
      </div>
    </div>
  );
}

interface DateDraft {
  month: number | null;
  day: number | null;
  year: string;
}
type BirthdayChange = { month: number; day: number; year: number | null } | { declined: boolean };

export function BirthdayStep({ userId, declined, leave }: { userId: string; declined: boolean; leave: LeaveRef }) {
  const q = useQuery({ queryKey: BIRTHDAY_KEYS.mine, queryFn: () => birthdaysApi(apiClient).mine() });
  if (q.data) return <BirthdayForm userId={userId} own={q.data} declined={declined} leave={leave} />;
  return q.isError ? <LoadError what={t('your birthday')} onRetry={() => void q.refetch()} /> : <Loading />;
}

function BirthdayForm({ userId, own, declined, leave }: { userId: string; own: OwnBirthday; declined: boolean; leave: LeaveRef }) {
  const id = useId();
  const qc = useQueryClient();
  const counted = useSavedDetail('birthday');
  const [value, setValue] = useState<DateDraft>(() => readBirthdayDraft(userId) ?? { month: own.month, day: own.day, year: own.year ? String(own.year) : '' });
  const [problem, setProblem] = useState<string | null>(null);
  const has = !!(own.month && own.day);
  const [notSaying, setNotSaying] = useState(declined && !has);
  const { saver, state } = useSaver<BirthdayChange>(async (v) => {
    if ('declined' in v) {
      await profileSetupApi(apiClient.forUser(userId)).setBirthdayDeclined(v.declined);
      if (v.declined) counted();
      else await qc.invalidateQueries({ queryKey: ME_KEY });
      return;
    }
    const draft = readBirthdayDraft(userId);
    const b = await birthdaysApi(apiClient.forUser(userId)).setMine(v);
    forgetBirthdayDraft(userId, draft);
    qc.setQueryData(BIRTHDAY_KEYS.mine, b);
    counted();
    refreshBirthdays(qc, userId, BIRTHDAY_KEYS.mine);
  });
  const empty = (v: DateDraft) => !v.month && !v.day && !v.year.trim();
  const yearOf = (v: DateDraft) => (v.year.trim() ? Number(v.year.trim()) : null);
  const same = (v: DateDraft) => v.month === own.month && v.day === own.day && yearOf(v) === own.year;
  const wrong = (v: DateDraft): string | null => (empty(v) ? t('Choose the day and month, or skip this step.') : birthdayProblem(v.month, v.day, yearOf(v), new Date().getFullYear()));
  const change = (v: DateDraft) => {
    setValue(v);
    setProblem(birthdayProblemSoFar(v, new Date().getFullYear()));
    writeBirthdayDraft(userId, same(v) || empty(v) ? null : v);
    // 24 Dec 2026 (owner: "some users filled but still it's not showing"): a day and month are saved even while the
    // year is half typed — before, an unfinished year threw them away when the window was closed.
    const b = savableBirthday(v, own, new Date().getFullYear());
    if (!b || (b.month === own.month && b.day === own.day && b.year === own.year)) saver.cancel();
    else saver.later(b);
  };
  leave.current = async () => {
    if (notSaying) return saver.flush();
    const w = wrong(value);
    setProblem(w);
    if (w) return false;
    if (!same(value)) return saver.now({ month: value.month!, day: value.day!, year: yearOf(value) });
    return saver.flush();
  };
  return (
    <>
      {notSaying ? null : <BirthdayDateFields value={value} onChange={change} error={problem} idPrefix={`${id}-bd`} shared={own.shared} />}
      {has ? null : (
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
          <input
            type="checkbox"
            checked={notSaying}
            data-birthday-declined
            onChange={(e) => {
              setNotSaying(e.target.checked);
              setProblem(null);
              if (e.target.checked) {
                writeDraft(userId, 'birthday', null);
                setValue({ month: null, day: null, year: '' });
              }
              void saver.now({ declined: e.target.checked });
            }}
            className="h-5 w-5 flex-none accent-brand"
          />
          {t('I’d rather not say')}
        </label>
      )}
      <SaveLine state={state} onRetry={() => void saver.retry()} />
    </>
  );
}
