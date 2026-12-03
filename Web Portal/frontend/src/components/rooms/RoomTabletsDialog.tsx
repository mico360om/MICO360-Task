import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { roomsApi, ROOMS_KEY, type AdminRoom, type TabletRow } from '../../api/rooms';
import { problemText } from '../company/company-admin';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { RoomViewDialog } from './RoomViewDialog';

const STATE: Record<TabletRow['state'], { word: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }> = {
  WAITING: { word: 'Waiting to be paired', tone: 'neutral' },
  ONLINE: { word: 'Online', tone: 'success' },
  OFFLINE: { word: 'Offline', tone: 'warning' },
  REVOKED: { word: 'Turned off', tone: 'neutral' },
};
const stamp = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)) : '—');

/**
 * 1.28 stage 1b: Admin › Manage rooms → Door screens for one room. Add a screen to get a one-time pairing code
 * (15 minutes) to type on the tablet's /door page; see each screen's state, last contact, battery and version; give
 * a new code or turn a screen off (it stops at once).
 */
export function RoomTabletsDialog({ room, onClose }: { room: AdminRoom; onClose: () => void }) {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const key = [...ROOMS_KEY, 'tablets', room.id];
  const list = useQuery({ queryKey: key, queryFn: () => api.admin.tablets(room.id), refetchInterval: 30_000 });
  const [name, setName] = useState('');
  const [code, setCode] = useState<{ name: string; code: string; expiresAt: string } | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: () => api.admin.addTablet({ roomId: room.id, name: name.trim() }),
    onSuccess: (r) => {
      setCode({ name: r.tablet.name, code: r.code, expiresAt: r.expiresAt });
      setName('');
      refresh();
    },
  });
  const again = useMutation({ mutationFn: (t: TabletRow) => api.admin.newCode(t.id).then((r) => ({ ...r, name: t.name })), onSuccess: (r) => { setCode(r); refresh(); } });
  const revoke = useMutation({ mutationFn: (t: TabletRow) => api.admin.revokeTablet(t.id), onSuccess: refresh });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) add.mutate();
  };
  const failed = add.error ?? again.error ?? revoke.error;
  const doorUrl = `${window.location.origin}/door`;
  return (
    <RoomViewDialog title={`Door screens — ${room.name}`} onClose={onClose}>
      <p className="text-sm text-ink-2">
        On the tablet, open <span className="font-medium text-ink">{doorUrl}</span> and type the pairing code. The screen keeps its own key — no one’s sign-in.
      </p>
      <p className="text-sm text-ink-2">
        To unpair a screen, get a <span className="font-medium text-ink">New code</span> for it here, then on the tablet hold the room’s name for 3 seconds and type that code. To stop a lost tablet, turn it off here.
      </p>
      {code ? (
        <div role="status" className="rounded-lg bg-success-soft px-3 py-2 text-success">
          <p className="text-sm">Pairing code for {code.name} (until {stamp(code.expiresAt)}):</p>
          <p className="font-display text-3xl font-bold tracking-widest">{code.code}</p>
        </div>
      ) : null}
      {failed ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problemText(failed, 'That didn’t work. Please try again.')}
        </p>
      ) : null}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium text-ink">
          New door screen
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Lobby door" className={fieldClass(false, 'w-full')} />
        </label>
        <Button type="submit" loading={add.isPending} disabled={!name.trim()}>
          Add and get a code
        </Button>
      </form>
      {list.isLoading ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : (list.data ?? []).length ? (
        <ul className="divide-y divide-line">
          {(list.data ?? []).map((t) => (
            <li key={t.id} aria-label={t.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                  {t.name} <Badge tone={STATE[t.state].tone}>{STATE[t.state].word}</Badge>
                </p>
                <p className="text-xs text-ink-2">
                  Last seen {stamp(t.lastSeenAt)}
                  {t.battery != null ? ` · Battery ${t.battery}%` : ''}
                  {t.appVersion ? ` · ${t.appVersion}` : ''}
                </p>
              </div>
              {t.state !== 'REVOKED' ? (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => again.mutate(t)} disabled={again.isPending}>
                    New code
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => revoke.mutate(t)} disabled={revoke.isPending} aria-label={`Turn off ${t.name}`}>
                    Turn off
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-2">No door screens yet.</p>
      )}
    </RoomViewDialog>
  );
}
