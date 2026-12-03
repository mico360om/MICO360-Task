import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY } from '../../api/rooms';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';

const PIN_KEY = [...ROOMS_KEY, 'pin'] as const;

/**
 * 1.28 Meeting rooms (owner change 3 Dec): Rooms → Your room PIN. At a room's door screen people tap their name,
 * then type this PIN (Check in, End early, Extend). Everyone starts with 1234; anyone may choose their own 4 to 6
 * digits (typed twice), or go back to 1234. The rooms are for internal use only, so it is kept simple.
 */
export function RoomPinCard() {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const status = useQuery({ queryKey: PIN_KEY, queryFn: () => api.pin.status() });
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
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
    if (!/^\d{4,6}$/.test(pin)) return setProblem('Use 4 to 6 digits.');
    if (pin !== again) return setProblem('The two PINs don’t match.');
    setProblem(null);
    save.mutate(pin);
  };
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  const isDefault = status.data?.isDefault ?? true;
  return (
    <section className="card card-pad" aria-labelledby="room-pin-title">
      <h2 id="room-pin-title" className="font-display text-lg font-bold text-ink">
        Your room PIN
      </h2>
      <p className="mb-3 text-sm text-ink-2">At a room’s door screen, tap your name, then type this PIN to check in, end early or extend.</p>
      <p className="mb-3 text-sm text-ink" role="status">
        {status.isLoading ? 'Loading…' : isDefault ? 'You’re using the starting PIN 1234. You can choose your own below.' : 'You chose your own PIN.'}
        {saved ? ' Saved.' : ''}
      </p>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate>
        <label className="text-sm font-medium text-ink">
          New PIN
          <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(digits(e.target.value))} className={fieldClass(false, 'mt-1 block w-32')} />
        </label>
        <label className="text-sm font-medium text-ink">
          Type it again
          <input type="password" inputMode="numeric" autoComplete="off" value={again} onChange={(e) => setAgain(digits(e.target.value))} className={fieldClass(false, 'mt-1 block w-32')} />
        </label>
        <Button size="sm" type="submit" loading={save.isPending}>
          Save PIN
        </Button>
        {!isDefault ? (
          <Button size="sm" variant="secondary" type="button" onClick={() => reset.mutate()} loading={reset.isPending}>
            Back to 1234
          </Button>
        ) : null}
      </form>
      {problem ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {problem}
        </p>
      ) : save.isError || reset.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          Couldn’t change your room PIN. Please try again.
        </p>
      ) : null}
    </section>
  );
}
