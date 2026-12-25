import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { configApi } from '../../api/config';
import { roomsApi, ROOMS_KEY, type AdminRoom, type TabletRow } from '../../api/rooms';
import { problemText } from '../company/company-admin';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { fieldClass } from '../ui/Field';
import { RoomViewDialog } from './RoomViewDialog';
import { msg, t as tx } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';

const STATE: Record<TabletRow['state'], { word: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }> = {
  WAITING: { word: msg('Waiting to be paired'), tone: 'neutral' },
  ONLINE: { word: msg('Online'), tone: 'success' },
  OFFLINE: { word: msg('Offline'), tone: 'warning' },
  REVOKED: { word: msg('Turned off'), tone: 'neutral' },
};
/** While a screen waits to be paired its row is read this often, so it turns Online by itself (else every 30 s). */
const WAITING_READ_MS = 5_000;
const READ_MS = 30_000;
/** Text with one element in it: the parts before and after the `{name}` value. */
const around = (text: (hole: string) => string) => text('\u0000').split('\u0000') as [string, string?];
const stamp = (iso: string | null) => (iso ? new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)) : '—');

/** One screen's row: its state, last contact, battery and version; Rename, New code and Turn off. */
function TabletItem({ t, onCode, onTurnOff, codeBusy }: { t: TabletRow; onCode: (t: TabletRow) => void; onTurnOff: (t: TabletRow) => void; codeBusy: boolean }) {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(t.name);
  const rename = useMutation({
    mutationFn: () => api.admin.renameTablet(t.id, name.trim()),
    onSuccess: () => {
      setEditing(false);
      void qc.invalidateQueries({ queryKey: [...ROOMS_KEY, 'tablets'] });
    },
  });
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (name.trim() === t.name) setEditing(false);
    else rename.mutate();
  };
  return (
    <li aria-label={t.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      {editing ? (
        <form onSubmit={save} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <input
            value={name}
            maxLength={80}
            autoFocus
            aria-label={tx('New name for {name}', { name: t.name })}
            dir="auto"
            onChange={(e) => setName(e.target.value)}
            className={fieldClass(!!rename.error, 'min-w-0 flex-1')}
          />
          <Button size="sm" type="submit" loading={rename.isPending} disabled={!name.trim()}>
            {tx('Save')}</Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setEditing(false);
              setName(t.name);
              rename.reset();
            }}
          >
            {tx('Cancel')}</Button>
          {rename.error ? (
            <p role="alert" className="w-full rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {problemText(rename.error, tx('That didn’t work. Please try again.'))}
            </p>
          ) : null}
        </form>
      ) : (
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-ink [overflow-wrap:anywhere]">
            <bdi>{t.name}</bdi> <Badge tone={STATE[t.state].tone}>{tx(STATE[t.state].word)}</Badge>
          </p>
          <p className="text-xs text-ink-2">
            {tx('Last seen {time}', { time: stamp(t.lastSeenAt) })}
            {t.battery != null ? ` · ${tx('Battery {percent}%', { percent: t.battery })}` : ''}
            {t.appVersion ? ` · ${t.appVersion}` : ''}
          </p>
        </div>
      )}
      {t.state !== 'REVOKED' && !editing ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)} aria-label={tx('Rename {name}', { name: t.name })}>
            {tx('Rename')}</Button>
          <Button size="sm" variant="secondary" onClick={() => onCode(t)} disabled={codeBusy} aria-label={tx('New code for {name}', { name: t.name })}>
            {tx('New code')}</Button>
          <Button size="sm" variant="secondary" onClick={() => onTurnOff(t)} aria-label={tx('Turn off {name}', { name: t.name })}>
            {tx('Turn off')}</Button>
        </div>
      ) : null}
    </li>
  );
}

/**
 * Room Display 1.3.0 (16 Dec 2026): the door tablet app's download, from this site's own /downloads (like the phone
 * app). Shown only when the site has the file (/config says so), so the link never leads to "not found".
 */
export function RoomDisplayAppLink() {
  const configQ = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false });
  const app = configQ.data?.roomDisplayApp;
  if (!app?.url || !app.url.startsWith('/downloads/')) return null;
  return (
    <p className="text-sm text-ink-2">
      {tx('For a tablet fixed on the door, install the MICO360 Room Display app for Android:')}{' '}
      <a href={app.url} download className="font-medium text-brand underline underline-offset-2">
        {app.version ? tx('Download the Room Display app {version}', { version: app.version }) : tx('Download the Room Display app')}
      </a>
    </p>
  );
}

/**
 * 1.28 stage 1b: Admin › Manage rooms → Door screens for one room. Add a screen to get a one-time pairing code
 * (15 minutes) to type on the tablet's /door page; see each screen's state, last contact, battery and version; give
 * a new code or turn a screen off (it stops at once).
 * Several doors per room (owner, Dec 2026): a room may have a screen at each of its doors — each with its own name
 * (unique in the room; Rename), Turn off asks first, and turned-off screens are hidden unless asked for.
 */
export function RoomTabletsDialog({ room, onClose }: { room: AdminRoom; onClose: () => void }) {
  const qc = useQueryClient();
  const api = roomsApi(apiClient);
  const key = [...ROOMS_KEY, 'tablets', room.id];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api.admin.tablets(room.id),
    refetchInterval: (q) => (q.state.data?.some((t) => t.state === 'WAITING') ? WAITING_READ_MS : READ_MS),
  });
  const [name, setName] = useState('');
  const [code, setCode] = useState<{ name: string; code: string; expiresAt: string } | null>(null);
  const [hideOff, setHideOff] = useState(true);
  const [turningOff, setTurningOff] = useState<TabletRow | null>(null);
  // Every list of screens (this room's and the room cards' counts) reads again.
  const refresh = () => void qc.invalidateQueries({ queryKey: [...ROOMS_KEY, 'tablets'] });
  const add = useMutation({
    mutationFn: () => api.admin.addTablet({ roomId: room.id, name: name.trim() }),
    onSuccess: (r) => {
      setCode({ name: r.tablet.name, code: r.code, expiresAt: r.expiresAt });
      setName('');
      refresh();
    },
  });
  const again = useMutation({ mutationFn: (t: TabletRow) => api.admin.newCode(t.id).then((r) => ({ ...r, name: t.name })), onSuccess: (r) => { setCode(r); refresh(); } });
  const revoke = useMutation({
    mutationFn: (t: TabletRow) => api.admin.revokeTablet(t.id),
    onSuccess: () => {
      setTurningOff(null);
      refresh();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) add.mutate();
  };
  const failed = add.error ?? again.error;
  const doorUrl = `${window.location.origin}/door`;
  const all = list.data ?? [];
  const off = all.filter((t) => t.state === 'REVOKED');
  const shown = hideOff ? all.filter((t) => t.state !== 'REVOKED') : all;
  const open = around((url) =>
    tx(
      'On the tablet, open {url} and type the pairing code. The screen keeps its own key — no one’s sign-in. A room with several doors can have a screen at each one. Each door’s screen needs its own name, such as North door or South door.',
      { url },
    ),
  );
  const unpair = around((button) =>
    tx(
      'To unpair a screen in the Room Display app, get a {button} for it here, then on the tablet hold the top-left corner for 3 seconds and type that code. To stop a lost tablet, or a screen in a browser, turn it off here.',
      { button },
    ),
  );
  return (
    <RoomViewDialog title={tx('Door screens — {room}', { room: room.name })} onClose={onClose}>
      <p className="text-sm text-ink-2">
        {open[0]}
        <span dir="ltr" className="font-medium text-ink">
          {doorUrl}
        </span>
        {open[1]}
      </p>
      <RoomDisplayAppLink />
      <p className="text-sm text-ink-2">
        {unpair[0]}
        <span className="font-medium text-ink">{tx('New code')}</span>
        {unpair[1]}
      </p>
      {code ? (
        <div role="status" className="rounded-lg bg-success-soft px-3 py-2 text-success">
          <p className="text-sm">{tx('Pairing code for {name} (until {time}):', { name: code.name, time: stamp(code.expiresAt) })}</p>
          <p className="font-display text-3xl font-bold tracking-widest">{code.code}</p>
        </div>
      ) : null}
      {failed ? (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problemText(failed, tx('That didn’t work. Please try again.'))}
        </p>
      ) : null}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-medium text-ink">
          {tx('New door screen')}<input value={name} dir="auto" maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={tx('North door')} className={fieldClass(false, 'w-full')} />
        </label>
        <Button type="submit" loading={add.isPending} disabled={!name.trim()}>
          {tx('Add and get a code')}</Button>
      </form>
      {off.length ? (
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" checked={hideOff} onChange={(e) => setHideOff(e.target.checked)} className="h-4 w-4 accent-brand" />
          {tx('Hide turned-off screens ({count})', { count: off.length })}
        </label>
      ) : null}
      {list.isLoading ? (
        <p className="text-sm text-ink-2">{tx('Loading…')}</p>
      ) : shown.length ? (
        <ul className="divide-y divide-line">
          {shown.map((t) => (
            <TabletItem key={t.id} t={t} onCode={(x) => again.mutate(x)} onTurnOff={setTurningOff} codeBusy={again.isPending} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-2">{all.length ? tx('Only turned-off screens.') : tx('No door screens yet.')}</p>
      )}
      {turningOff ? (
        <ConfirmDialog
          title={tx('Turn off {name}?', { name: turningOff.name })}
          confirmLabel={tx('Turn off')}
          busy={revoke.isPending}
          error={revoke.error ? problemText(revoke.error, tx('That didn’t work. Please try again.')) : null}
          onConfirm={() => revoke.mutate(turningOff)}
          onClose={() => {
            setTurningOff(null);
            revoke.reset();
          }}
        >
          {tx('It stops showing {room} at once. To use that tablet again, add it as a new door screen.', { room: room.name })}
        </ConfirmDialog>
      ) : null}
    </RoomViewDialog>
  );
}
