import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY } from '../../api/rooms';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { TOUCH_TALL } from '../../lib/touch';
import { t } from '../../lib/i18n';

const PIN_KEY = [...ROOMS_KEY, 'pin'] as const;

/**
 * 1.28 Meeting rooms (owner change 3 Dec): Rooms → Your room PIN. At a room's door screen people tap their name,
 * then type this PIN (Check in, End early, Extend). Everyone starts with 1234; anyone may choose their own 4 to 6
 * digits (typed twice, with Show the digits), or go back to 1234. Compact: it sits in the Rooms page's side column. The rooms are for internal use only, so it is kept simple.
 */
export function RoomPinCard() {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const status = useQuery({ queryKey: PIN_KEY, queryFn: () => api.pin.status() });
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [shown, setShown] = useState(false);
  const done = () => void qc.invalidateQueries({ queryKey: PIN_KEY });
  const save = useMutation({
    mutationFn: (p: string) => api.pin.set(p),
    onSuccess: (r) => {
      qc.setQueryData(PIN_KEY, r);
      setPin('');
      setAgain('');
      setSaved(true);
      done();
    },
  });
  const reset = useMutation({
    mutationFn: () => api.pin.reset(),
    onSuccess: () => {
      setSaved(false);
      done();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    if (!/^\d{4,6}$/.test(pin)) return setProblem(t('Use 4 to 6 digits.'));
    if (pin !== again) return setProblem(t('The two PINs don’t match.'));
    setProblem(null);
    save.mutate(pin);
  };
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  const isDefault = status.data?.isDefault ?? true;
  const field = fieldClass(false, 'mt-1 block w-full');
  return (
    <section className="card card-pad" aria-labelledby="room-pin-title">
      {/* 1.34.0 tidy: a key mark, the state as a tinted line, the two short fields side by side, the problem by the fields. */}
      <div className="flex items-center gap-2">
        <span className="grid h-8 w-8 flex-none place-items-center rounded-lg bg-brand/10 text-brand" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="7.5" cy="15.5" r="4.5" />
            <path d="m10.7 12.3 9.3-9.3M17 6l3 3M14.5 8.5l2 2" />
          </svg>
        </span>
        <h2 id="room-pin-title" className="font-display text-base font-bold text-ink">
          {t('Your room PIN')}</h2>
      </div>
      <p className="mt-1 text-xs text-ink-2">{t('At a room’s door screen, tap your name, then type this PIN to check in, end early or extend.')}</p>
      <p className={`mt-3 rounded-lg px-3 py-2 text-sm ${!status.isLoading && !isDefault ? 'bg-success-soft text-success' : 'bg-ground text-ink'}`} role="status">
        {status.isLoading ? t('Loading…') : isDefault ? t('You’re using the starting PIN 1234.') : t('You chose your own PIN.')}
        {saved ? ` ${t('Saved.')}` : ''}
      </p>
      <form onSubmit={submit} className="mt-3 space-y-3" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-medium text-ink">
            {t('New PIN')}<input type={shown ? 'text' : 'password'} inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value))} className={field} />
          </label>
          <label className="block text-sm font-medium text-ink">
            {t('Type it again')}<input type={shown ? 'text' : 'password'} inputMode="numeric" autoComplete="off" value={again} onChange={(e) => setAgain(digits(e.target.value))} className={field} />
          </label>
        </div>
        <label className={`flex min-h-10 items-center gap-2 text-sm text-ink-2 ${TOUCH_TALL}`}>
          <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} className="h-4 w-4 accent-brand" />
          {t('Show the digits')}</label>
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : save.isError || reset.isError ? (
          <p role="alert" className="text-sm text-danger">
            {t('Couldn’t change your room PIN. Please try again.')}</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="submit" loading={save.isPending} className={TOUCH_TALL}>
            {t('Save PIN')}</Button>
          {!isDefault ? (
            <Button size="sm" variant="secondary" type="button" onClick={() => reset.mutate()} loading={reset.isPending} className={TOUCH_TALL}>
              {t('Back to 1234')}</Button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
