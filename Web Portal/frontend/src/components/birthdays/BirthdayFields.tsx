import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { BIRTHDAY_KEYS, birthdaysApi, type BirthdayInput, type OwnBirthday } from '../../api/birthdays';
import { BIRTHDAY_MONTHS, birthdayProblem, birthdayProblemSoFar, birthdayText, daysInBirthdayMonth, savableBirthday } from '../../lib/birthday';
import { forgetBirthdayDraft, readBirthdayDraft, writeBirthdayDraft } from '../../lib/profile-setup';
import { useAuthStore } from '../../stores/auth-store';
import { msg, t } from '../../lib/i18n';
import { ApiError } from '../../lib/api-client';
import { Button } from '../ui/Button';
import { FieldError, fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { Toggle } from '../ui/Toggle';
import { useSaver } from '../useSaver';
import { refreshBirthdays } from './birthday-refresh';

export const BIRTHDAY_WORDS = {
  heading: msg('Birthday'),
  month: msg('Month'),
  day: msg('Day'),
  year: msg('Year (optional)'),
  yearHint: msg('Only you and administrators see the year. Colleagues see the day and month.'),
  preview: msg('Colleagues see “{date}”. Only you and administrators see the year.'),
  share: msg('Let colleagues know about my birthday'),
  shareHint: msg('On your birthday your colleagues get a short notice so they can wish you well. Off: only you get a greeting.'),
  shareTheirs: msg('Colleagues are told on their birthday'),
  shareTheirsOff: msg('They chose to keep their birthday to themselves (only they get a greeting).'),
  none: msg('No birthday yet'),
  noneTheirs: msg('No birthday saved for this person yet.'),
  declinedTheirs: msg('No birthday: they chose “I’d rather not say”.'),
  bySelf: msg('Saved by itself as soon as you choose the day and month.'),
  save: msg('Save birthday'),
  clear: msg('Remove birthday'),
  saved: msg('Saved'),
  today: msg('Today is your birthday — happy birthday!'),
  todayTheirs: msg('Today is their birthday'),
} as const;

/** The server's reason for a refused change (in the reader's language), else our fallback. */
function reason(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message && !/^Request failed/.test(err.message)) return err.message;
  return fallback;
}

interface Draft {
  month: number | null;
  day: number | null;
  year: string;
}
const draftOf = (b: Pick<OwnBirthday, 'month' | 'day' | 'year'> | undefined): Draft => ({ month: b?.month ?? null, day: b?.day ?? null, year: b?.year ? String(b.year) : '' });
const sameDraft = (a: Draft, b: Draft) => a.month === b.month && a.day === b.day && a.year.trim() === b.year.trim();

/**
 * Day, month and the optional year on one compact line, the way a birthday is read ("20 December 1990"); the year goes
 * under them only on a very narrow phone. `shared`: colleagues are told, so the hint shows what they see.
 * (The breakpoint is in em on purpose: with the em screens in tailwind.config, a px `min-[…]` makes no CSS at all.)
 */
export function BirthdayDateFields({ value, onChange, error, idPrefix, disabled, shared = false, onLeave, actions }: { value: Draft; onChange: (d: Draft) => void; error?: string | null; idPrefix: string; disabled?: boolean; shared?: boolean; /** The focus went out of the fields and their buttons. */ onLeave?: () => void; actions?: ReactNode }) {
  const days = daysInBirthdayMonth(value.month);
  const errId = `${idPrefix}-error`;
  const seen = shared ? birthdayText({ month: value.month, day: value.day }) : '';
  const label = 'text-sm font-medium text-ink';
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between" role="group" aria-label={t(BIRTHDAY_WORDS.heading)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && onLeave?.()}>
      <div className="grid w-full max-w-md grid-cols-[4.75rem_minmax(0,1fr)] gap-2 min-[22.5em]:grid-cols-[4.75rem_minmax(0,1fr)_6.75rem] sm:gap-3">
        <label className="flex min-w-0 flex-col gap-1">
          <span className={label}>{t(BIRTHDAY_WORDS.day)}</span>
          <select
            id={`${idPrefix}-day`}
            value={value.day ?? ''}
            disabled={disabled}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? errId : undefined}
            onChange={(e) => onChange({ ...value, day: e.target.value ? Number(e.target.value) : null })}
            className={fieldClass(!!error, 'w-full')}
          >
            <option value="">{t('—')}</option>
            {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1">
          <span className={label}>{t(BIRTHDAY_WORDS.month)}</span>
          <select
            id={`${idPrefix}-month`}
            value={value.month ?? ''}
            disabled={disabled}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? errId : undefined}
            onChange={(e) => {
              const month = e.target.value ? Number(e.target.value) : null;
              const day = value.day && value.day > daysInBirthdayMonth(month) ? null : value.day;
              onChange({ ...value, month, day });
            }}
            className={fieldClass(!!error, 'w-full')}
          >
            <option value="">{t('—')}</option>
            {BIRTHDAY_MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {t(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="col-span-2 flex min-w-0 flex-col gap-1 min-[22.5em]:col-span-1">
          <span className={`${label} whitespace-nowrap`}>{t(BIRTHDAY_WORDS.year)}</span>
          <input
            id={`${idPrefix}-year`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={value.year}
            disabled={disabled}
            aria-invalid={!!error || undefined}
            aria-describedby={`${idPrefix}-hint${error ? ` ${errId}` : ''}`}
            onChange={(e) => onChange({ ...value, year: e.target.value.replace(/[^0-9]/g, '') })}
            className={fieldClass(!!error, 'w-full')}
          />
        </label>
      </div>
      <div className="flex flex-col gap-1 lg:order-last lg:basis-full">
        <FieldError id={errId}>{error}</FieldError>
        <p id={`${idPrefix}-hint`} className="text-xs text-ink-2">
          {seen ? t(BIRTHDAY_WORDS.preview, { date: seen }) : t(BIRTHDAY_WORDS.yearHint)}
        </p>
      </div>
      {actions}
    </div>
  );
}

/** Save and Remove for a birthday draft (their own button; the server's words on a refusal). */
export function useBirthdayForm(saved: OwnBirthday | undefined, save: (b: BirthdayInput) => Promise<OwnBirthday>, onSaved: (b: OwnBirthday) => void) {
  const [draft, setDraft] = useState<Draft>(draftOf(saved));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // What is saved now shows, unless something newer is being typed (a year half typed while the date was saved).
  const shown = useRef(draftOf(saved));
  useEffect(() => {
    const before = shown.current;
    shown.current = draftOf(saved);
    setDraft((d) => (sameDraft(d, before) ? shown.current : d));
  }, [saved?.month, saved?.day, saved?.year]);
  const mut = useMutation({
    mutationFn: save,
    onSuccess: (b) => {
      setError(null);
      setDone(true);
      onSaved(b);
    },
    onError: (e) => setError(reason(e, t('Couldn’t save the birthday. Try again.'))),
  });
  const dirty = !sameDraft(draft, draftOf(saved));
  const yearTyped = () => (draft.year.trim() ? Number(draft.year.trim()) : null);
  /** Check the draft and say what is wrong with it (null: fine). */
  const check = (): string | null => {
    const problem = birthdayProblem(draft.month, draft.day, yearTyped(), new Date().getFullYear());
    setError(problem);
    return problem;
  };
  const submit = (clear = false) => {
    setDone(false);
    if (clear) {
      setDraft({ month: null, day: null, year: '' });
      mut.mutate({ month: null, day: null, year: null });
      return;
    }
    if (check()) return;
    mut.mutate({ month: draft.month, day: draft.day, year: yearTyped() });
  };
  /** Save the draft as part of a bigger form's Save (throws when it is refused; the reason shows here too). */
  const saveNow = () => mut.mutateAsync({ month: draft.month, day: draft.day, year: yearTyped() });
  return { draft, setDraft: (d: Draft, problem: string | null = null) => (setDone(false), setError(problem), setDraft(d)), error, done, dirty, check, submit, saveNow, pending: mut.isPending };
}

export function FormButtons({ f, hasOne }: { f: ReturnType<typeof useBirthdayForm>; hasOne: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span role="status" aria-live="polite" className="me-auto text-xs font-medium text-success lg:me-1">
        {f.done && !f.dirty ? t(BIRTHDAY_WORDS.saved) : ''}
      </span>
      {hasOne ? (
        <Button type="button" variant="ghost" className="touch-wide:min-h-11" disabled={f.pending} onClick={() => f.submit(true)}>
          {t(BIRTHDAY_WORDS.clear)}
        </Button>
      ) : null}
      <Button type="button" className="touch-wide:min-h-11" loading={f.pending} disabled={!f.dirty} onClick={() => f.submit()}>
        {t(BIRTHDAY_WORDS.save)}
      </Button>
    </div>
  );
}

/** My settings → Profile → Birthday: the person's own date and the share switch. */
export function MyBirthdaySettings() {
  const qc = useQueryClient();
  const myId = useAuthStore((s) => s.user?.id);
  // Only ever as this person: a date still waiting when someone else signs in is not sent as theirs.
  const api = birthdaysApi(myId ? apiClient.forUser(myId) : apiClient);
  const q = useQuery({ queryKey: BIRTHDAY_KEYS.mine, queryFn: () => api.mine() });
  const onSaved = (b: OwnBirthday) => {
    qc.setQueryData(BIRTHDAY_KEYS.mine, b);
    refreshBirthdays(qc, myId, BIRTHDAY_KEYS.mine);
  };
  const saveMine = async (b: BirthdayInput) => {
    const draft = readBirthdayDraft(myId);
    const saved = await api.setMine(b);
    forgetBirthdayDraft(myId, draft);
    return saved;
  };
  const f = useBirthdayForm(q.data, saveMine, onSaved);
  // 24 Dec 2026: the date saves by itself (as in "Complete your profile"), so leaving the page never loses it.
  const { saver, state } = useSaver<BirthdayInput>(async (b) => onSaved(await saveMine(b)), (e) => reason(e, t('Couldn’t save the birthday. Try again.')));
  const change = (d: Draft) => {
    const thisYear = new Date().getFullYear();
    f.setDraft(d, birthdayProblemSoFar(d, thisYear));
    const own = q.data!;
    const b = savableBirthday(d, own, thisYear);
    const unsaved = !!b && !(b.month === own.month && b.day === own.day && b.year === own.year);
    // Kept on this device too until the server has it (closed at once, or no internet).
    writeBirthdayDraft(myId, unsaved ? d : null);
    if (!unsaved) saver.cancel();
    // Only the day or only the month of a saved one changed: it waits until the person leaves the fields, so 5 March to
    // 12 June never saves 5 June on the way.
    else if (own.month && own.day && (b.month === own.month) !== (b.day === own.day)) saver.hold(b);
    else saver.later(b);
  };
  /** The button: what waits is sent with the whole form instead (never twice, never out of order). */
  const submit = async (clear = false) => {
    saver.cancel();
    await saver.flush();
    f.submit(clear);
  };
  const share = useMutation({ mutationFn: (shared: boolean) => api.setMine({ shared }), onSuccess: onSaved });
  const sharedNow = share.isPending && share.variables !== undefined ? share.variables : (q.data?.shared ?? true);
  const id = useId();
  if (q.isError) return <LoadError what={t('your birthday')} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="h-40 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" aria-busy="true" aria-label={t('Loading…')} />;
  return (
    <div className="flex flex-col gap-4" data-birthday-settings>
      {q.data.today ? (
        <p className="flex items-center gap-2 rounded-lg bg-brand/10 px-3 py-2 text-sm font-medium text-brand" data-birthday-today>
          <span aria-hidden="true">🎂</span>
          {t(BIRTHDAY_WORDS.today)}
        </p>
      ) : null}
      <BirthdayDateFields
        value={f.draft}
        onChange={change}
        error={f.error ?? (state.status === 'error' ? state.problem : null)}
        idPrefix={`${id}-bd`}
        disabled={f.pending}
        shared={sharedNow}
        onLeave={() => void saver.flush()}
        actions={<FormButtons f={{ ...f, submit, done: f.done || state.status === 'saved' }} hasOne={!!(q.data.month && q.data.day)} />}
      />
      <p className="-mt-2 text-xs text-ink-2">{t(BIRTHDAY_WORDS.bySelf)}</p>
      <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t(BIRTHDAY_WORDS.share)}</div>
          <div id={`${id}-share-hint`} className="text-xs text-ink-2">
            {t(BIRTHDAY_WORDS.shareHint)}
          </div>
        </div>
        <Toggle on={sharedNow} onChange={() => share.mutate(!sharedNow)} label={t(BIRTHDAY_WORDS.share)} describedBy={`${id}-share-hint`} disabled={share.isPending} />
      </div>
      {share.isError ? <FieldError>{reason(share.error, t('Couldn’t save. Try again.'))}</FieldError> : null}
    </div>
  );
}

/**
 * Edit user → Birthday (administrators): the date only; whether colleagues are told stays the person's own choice.
 * 24 Dec 2026: the window's own Save changes saves it too (`form`), so a date typed here can't be left behind.
 */
export function usePersonBirthday(userId: string) {
  const qc = useQueryClient();
  const api = birthdaysApi(apiClient);
  const q = useQuery({ queryKey: BIRTHDAY_KEYS.user(userId), queryFn: () => api.ofUser(userId) });
  const form = useBirthdayForm(q.data, (b) => api.setForUser(userId, b), (b) => {
    qc.setQueryData(BIRTHDAY_KEYS.user(userId), b);
    refreshBirthdays(qc, userId, BIRTHDAY_KEYS.user(userId));
  });
  return { q, form, dirty: !!q.data && form.dirty };
}

export function PersonBirthday({ of: { q, form: f } }: { of: ReturnType<typeof usePersonBirthday> }) {
  const id = useId();
  if (q.isError) return <LoadError what={t('their birthday')} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="h-32 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" aria-busy="true" aria-label={t('Loading…')} />;
  const has = !!(q.data.month && q.data.day);
  return (
    <div className="flex flex-col gap-3" data-person-birthday>
      <BirthdayDateFields value={f.draft} onChange={f.setDraft} error={f.error} idPrefix={`${id}-pbd`} disabled={f.pending} />
      <p className="text-xs text-ink-2">
        {!has ? t(q.data.declined ? BIRTHDAY_WORDS.declinedTheirs : BIRTHDAY_WORDS.noneTheirs) : q.data.shared ? t(BIRTHDAY_WORDS.shareTheirs) : t(BIRTHDAY_WORDS.shareTheirsOff)}
        {q.data.today ? ` · ${t(BIRTHDAY_WORDS.todayTheirs)}` : ''}
      </p>
      <FormButtons f={f} hasOne={has} />
    </div>
  );
}

