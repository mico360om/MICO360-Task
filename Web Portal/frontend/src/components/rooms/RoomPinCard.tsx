import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY } from '../../api/rooms';
import { Button } from '../ui/Button';

const PIN_KEY = [...ROOMS_KEY, 'pin'] as const;

/**
 * 1.28 Meeting rooms stage 1b: Profile → Room PIN. Six digits that say who you are at a meeting room's door screen
 * (Book now, Check in, End early, Extend). The system makes it and shows it once; making a new one replaces it.
 */
export function RoomPinCard() {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const status = useQuery({ queryKey: PIN_KEY, queryFn: () => api.pin.status() });
  const [shown, setShown] = useState<string | null>(null);
  const make = useMutation({
    mutationFn: () => api.pin.make(),
    onSuccess: (r) => {
      setShown(r.pin);
      void qc.invalidateQueries({ queryKey: PIN_KEY });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.pin.remove(),
    onSuccess: () => {
      setShown(null);
      void qc.invalidateQueries({ queryKey: PIN_KEY });
    },
  });
  const has = status.data?.hasPin ?? false;
  return (
    <section className="card p-6" aria-labelledby="room-pin-title">
      <h3 id="room-pin-title" className="eyebrow mb-2">
        Room PIN
      </h3>
      <p className="mb-3 text-sm text-ink-2">Six digits to say who you are at a meeting room’s door screen. Keep it to yourself.</p>
      {shown ? (
        <div role="status" className="mb-3 rounded-lg bg-success-soft px-3 py-2 text-success">
          <p className="text-sm">Your new room PIN (shown only now — note it down):</p>
          <p className="font-display text-3xl font-bold tracking-[0.3em] tabular-nums">{shown}</p>
        </div>
      ) : (
        <p className="mb-3 text-sm text-ink">{status.isLoading ? 'Loading…' : has ? 'You have a room PIN.' : 'You don’t have a room PIN yet.'}</p>
      )}
      {make.isError || remove.isError ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          Couldn’t change your room PIN. Please try again.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => make.mutate()} loading={make.isPending}>
          {has ? 'Make a new PIN' : 'Make my PIN'}
        </Button>
        {has ? (
          <Button size="sm" variant="secondary" onClick={() => remove.mutate()} loading={remove.isPending}>
            Remove my PIN
          </Button>
        ) : null}
      </div>
    </section>
  );
}
