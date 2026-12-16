import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { smsApi, type SmsGatewayItem } from '../../api/sms';
import { useDialog } from '../../hooks/useDialog';
import { ApiError } from '../../lib/api-client';
import { DEFAULT_SMS_DIAL, normalizePhone } from '../../lib/sms-phone';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { ModalPortal } from '../ui/ModalPortal';
import { Toggle } from '../ui/Toggle';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { PhoneInput } from './PhoneInput';
import { currentLang, plural, t as tx } from '../../lib/i18n';
import { intlLocale } from '../../lib/i18n/format';
import { fillParts } from '../whatsapp/fill-parts';

/** The browser's own locale in English (as before), the language's locale otherwise. */
const localeArg = () => (currentLang() === 'en' ? [] : intlLocale());

export const SMS_GATEWAYS_KEY = ['sms', 'gateways'] as const;
export const MAX_GATEWAYS = 5;
const words = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);

/** "Online · last seen 3 min ago" / "Offline since 10:42 — reason" / "Not checked yet". */
export function gatewayStatus(g: SmsGatewayItem, now: Date = new Date()): { text: string; tone: 'success' | 'danger' | 'neutral' } {
  const h = g.health;
  if (!g.configured) return { text: tx('Details not saved'), tone: 'neutral' };
  if (!h || h.online === null) return { text: tx('Not checked yet'), tone: 'neutral' };
  if (h.online) {
    if (!h.lastSeen) return { text: tx('Online'), tone: 'success' };
    const min = Math.max(0, Math.floor((now.getTime() - Date.parse(h.lastSeen)) / 60_000));
    const ago = min < 1 ? tx('just now') : min < 60 ? plural(min, { one: '{count} min ago', other: '{count} min ago' }) : plural(Math.floor(min / 60), { one: '{count} h ago', other: '{count} h ago' });
    return { text: tx('Online · last seen {ago}', { ago }), tone: 'success' };
  }
  const since = h.since ? new Date(h.since).toLocaleTimeString(localeArg(), { hour: '2-digit', minute: '2-digit' }) : null;
  const off = since ? tx('Offline since {time}', { time: since }) : tx('Offline');
  return { text: h.reason ? tx('{status} — {reason}', { status: off, reason: h.reason }) : off, tone: 'danger' };
}

/**
 * System Settings → SMS → Gateways (owner, 12 Dec 2026: "Admin can add/configure multiple Gateway details. one default
 * and remaining considered as backup"). Up to 5 phones with the SMS Gateway app. Messages go through the Default; when it
 * is offline or can't be reached, the next switched-on gateway whose test passed sends them, by order.
 */
export function SmsGatewaysCard({ onChanged }: { onChanged?: () => void }) {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SMS_GATEWAYS_KEY, queryFn: () => api.gateways() });
  const [editing, setEditing] = useState<SmsGatewayItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<SmsGatewayItem | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const put = (list: SmsGatewayItem[]) => {
    qc.setQueryData(SMS_GATEWAYS_KEY, list);
    onChanged?.();
  };
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: SMS_GATEWAYS_KEY });
    onChanged?.();
  };
  const act = useMutation({
    mutationFn: async (a: { kind: 'active'; g: SmsGatewayItem; on: boolean } | { kind: 'default'; g: SmsGatewayItem } | { kind: 'move'; g: SmsGatewayItem; dir: 'up' | 'down' } | { kind: 'hooks'; g: SmsGatewayItem }) => {
      if (a.kind === 'active') return { list: await api.setGatewayActive(a.g.id, a.on), note: null };
      if (a.kind === 'move') return { list: await api.moveGateway(a.g.id, a.dir), note: null };
      if (a.kind === 'hooks') return { list: await api.registerGatewayWebhooks(a.g.id), note: tx('Delivery reports registered for ‘{name}’.', { name: a.g.name }) };
      const r = await api.makeDefault(a.g.id);
      return {
        list: r.data,
        note: r.meta.turnedOff
          ? tx('‘{name}’ is the Default now. SMS alerts were switched off: send a test SMS through it, then switch them on again.', { name: a.g.name })
          : tx('‘{name}’ is the Default now.', { name: a.g.name }),
      };
    },
    onSuccess: (r) => {
      put(r.list);
      setNote(r.note);
    },
  });
  const remove = useMutation({
    mutationFn: (g: SmsGatewayItem) => api.removeGateway(g.id),
    onSuccess: (list, g) => {
      put(list);
      setRemoving(null);
      setNote(tx('‘{name}’ was deleted.', { name: g.name }));
    },
  });
  const list = q.data;
  return (
    <section className="card card-pad" aria-labelledby="sms-gateways-heading" data-sms-gateways>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="sms-gateways-heading" className="eyebrow mb-1">{tx('Gateways')}</h2>
          <p className="text-sm text-ink-2">
            {tx('Phones with the SMS Gateway app, up to {max}. Messages go through the Default. When it is offline or can’t be reached, the next switched-on gateway whose test passed sends them, in this order.', { max: MAX_GATEWAYS })}
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => setEditing('new')} disabled={!list || list.length >= MAX_GATEWAYS}>
          {tx('Add gateway')}</Button>
      </div>
      {q.isError ? (
        <LoadError what={tx('the gateways')} onRetry={() => void q.refetch()} />
      ) : !list ? (
        <p className="mt-3 text-sm text-ink-2">{tx('Loading…')}</p>
      ) : list.length === 0 ? (
        <p className="mt-3 text-sm text-ink-2">{tx('No gateway yet. Add the phone’s details to start.')}</p>
      ) : (
        <ol className="mt-3 grid gap-3" aria-label={tx('Gateways, in sending order')}>
          {list.map((g, i) => (
            <GatewayRow
              key={g.id}
              g={g}
              first={i === 0}
              last={i === list.length - 1}
              busy={act.isPending}
              onEdit={() => setEditing(g)}
              onRemove={() => setRemoving(g)}
              onAct={(a) => {
                setNote(null);
                act.mutate(a);
              }}
              onTested={(l) => put(l)}
            />
          ))}
        </ol>
      )}
      <p role="status" className="mt-2 text-sm text-ink-2">{note}</p>
      {act.isError ? <p role="alert" className="mt-1 text-sm text-danger">{words(act.error, tx('Couldn’t change it. Please try again.'))}</p> : null}
      {list && list.length >= MAX_GATEWAYS ? <p className="mt-1 text-xs text-ink-2">{tx('You have {max} gateways, the most there can be.', { max: MAX_GATEWAYS })}</p> : null}
      {editing ? (
        <GatewayDialog
          gateway={editing === 'new' ? null : editing}
          cloudServerUrl={list?.[0]?.cloudServerUrl ?? 'https://api.sms-gate.app/3rdparty/v1'}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            setNote(message);
            void refresh();
          }}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          title={tx('Delete ‘{name}’?', { name: removing.name })}
          confirmLabel={tx('Delete gateway')}
          busy={remove.isPending}
          error={remove.isError ? words(remove.error, tx('Couldn’t delete it. Please try again.')) : null}
          onConfirm={() => remove.mutate(removing)}
          onClose={() => setRemoving(null)}
        >
          {tx('Its details are removed. Messages it already sent stay in the SMS log.')}</ConfirmDialog>
      ) : null}
    </section>
  );
}

type RowAction = { kind: 'active'; g: SmsGatewayItem; on: boolean } | { kind: 'default'; g: SmsGatewayItem } | { kind: 'move'; g: SmsGatewayItem; dir: 'up' | 'down' } | { kind: 'hooks'; g: SmsGatewayItem };

function GatewayRow({ g, first, last, busy, onEdit, onRemove, onAct, onTested }: { g: SmsGatewayItem; first: boolean; last: boolean; busy: boolean; onEdit: () => void; onRemove: () => void; onAct: (a: RowAction) => void; onTested: (list: SmsGatewayItem[]) => void }) {
  const api = smsApi(apiClient);
  const status = gatewayStatus(g);
  const [testing, setTesting] = useState(false);
  const [dial, setDial] = useState(DEFAULT_SMS_DIAL);
  const [phone, setPhone] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const test = useMutation({ mutationFn: () => api.testGateway(g.id, phone, dial), onSuccess: (r) => onTested(r.gateways) });
  const small = 'rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:bg-ground disabled:opacity-50 touch-wide:min-h-11';
  return (
    <li className="rounded-lg border border-line p-3" data-gateway={g.name}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span dir="auto" className="font-medium text-ink">{g.name}</span>
            {g.isDefault ? <Badge tone="brand">{tx('Default')}</Badge> : null}
            {!g.isDefault && g.configured && !g.tested ? <Badge tone="warning">{tx('Not tested')}</Badge> : null}
          </div>
          <p className={`text-xs ${status.tone === 'danger' ? 'text-danger' : status.tone === 'success' ? 'text-success' : 'text-ink-2'}`}>{status.text}</p>
          {g.problem ? <p role="alert" dir="auto" className="text-xs text-danger">{g.problem}</p> : null}
        </div>
        <Toggle on={g.active} onChange={() => onAct({ kind: 'active', g, on: !g.active })} label={tx('Use {name}', { name: g.name })} disabled={busy || g.isDefault} />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={small} onClick={() => setTesting((t) => !t)} disabled={!g.configured} aria-expanded={testing}>
          {tx('Test SMS')}</button>
        <button type="button" className={small} onClick={onEdit}>{tx('Edit')}</button>
        {!g.isDefault ? (
          <button type="button" className={small} onClick={() => onAct({ kind: 'default', g })} disabled={busy || !g.configured}>
            {tx('Make default')}</button>
        ) : null}
        <button type="button" className={small} onClick={() => onAct({ kind: 'move', g, dir: 'up' })} disabled={busy || first} aria-label={tx('Move {name} up', { name: g.name })}>
          {tx('Move up')}</button>
        <button type="button" className={small} onClick={() => onAct({ kind: 'move', g, dir: 'down' })} disabled={busy || last} aria-label={tx('Move {name} down', { name: g.name })}>
          {tx('Move down')}</button>
        <button type="button" className={small} onClick={() => onAct({ kind: 'hooks', g })} disabled={busy || !g.configured}>
          {g.webhooks.length ? tx('Register delivery reports again') : tx('Register delivery reports')}
        </button>
        {!g.isDefault ? (
          <button type="button" className={`${small} text-danger`} onClick={onRemove}>
            {tx('Delete')}</button>
        ) : null}
      </div>
      {testing ? (
        <div className="mt-3">
          <div className="flex flex-wrap items-end gap-2">
            <PhoneInput dial={dial} onDial={setDial} value={phone} onChange={setPhone} label={tx('Mobile number for the test through {name}', { name: g.name })} />
            <Button
              type="button"
              loading={test.isPending}
              disabled={!phone.trim()}
              onClick={() => {
                const n = normalizePhone(phone, dial);
                if (!n.ok) return setLocal(tx(n.reason));
                setLocal(null);
                test.mutate();
              }}
            >
              {tx('Send test SMS')}</Button>
          </div>
          <p role="status" className="mt-1 text-sm">
            {local ? (
              <span className="text-danger">{local}</span>
            ) : test.data ? (
              test.data.ok ? (
                <span className="text-success">{test.data.message ?? fillParts(tx('The gateway accepted the test to {to}.'), { to: <bdi dir="ltr">{test.data.to}</bdi> })}</span>
              ) : (
                <span className="text-danger">{tx('The test didn’t go: {reason}', { reason: test.data.reason ?? '' })}</span>
              )
            ) : null}
          </p>
          {test.isError ? <p role="alert" className="text-sm text-danger">{words(test.error, tx('Couldn’t send the test. Please try again.'))}</p> : null}
        </div>
      ) : g.tested && g.testedAt ? (
        <p className="mt-2 text-xs text-ink-2">
          {fillParts(tx('Test passed to {to} on {when}.'), { to: g.testedTo ? <bdi dir="ltr">{g.testedTo}</bdi> : tx('a phone'), when: new Date(g.testedAt).toLocaleString(localeArg()) })}
        </p>
      ) : null}
    </li>
  );
}

/** Add or edit a gateway: the same rules as before — changing any detail makes it untested. */
function GatewayDialog({ gateway, cloudServerUrl, onClose, onSaved }: { gateway: SmsGatewayItem | null; cloudServerUrl: string; onClose: () => void; onSaved: (message: string) => void }) {
  const api = smsApi(apiClient);
  const [name, setName] = useState(gateway?.name ?? '');
  const [serverUrl, setServerUrl] = useState(gateway?.serverUrl || cloudServerUrl);
  const [username, setUsername] = useState(gateway?.username ?? '');
  const [password, setPassword] = useState('');
  const [replacing, setReplacing] = useState(!gateway?.passwordSaved);
  const [signingKey, setSigningKey] = useState('');
  const [keyMode, setKeyMode] = useState<'keep' | 'replace' | 'remove'>(gateway?.signingKeySaved ? 'keep' : 'replace');
  const save = useMutation({
    mutationFn: async () => {
      const key = keyMode === 'remove' ? { signingKey: null } : keyMode === 'replace' && signingKey.trim() ? { signingKey: signingKey.trim() } : {};
      if (!gateway) {
        await api.addGateway({ name, serverUrl, username, password, ...key });
        return tx('Added. Send a test SMS through it: it is used only after a test passes.');
      }
      const r = await api.editGateway(gateway.id, { name, serverUrl, username, ...(replacing ? { password } : {}), ...key });
      const changed = r.meta.changed.filter((c) => c !== 'name');
      return r.meta.changed.length === 0
        ? tx('Nothing changed.')
        : r.meta.turnedOff
          ? tx('Saved. SMS alerts were switched off: send a test SMS, then switch them on again.')
          : changed.length
            ? tx('Saved. Send a test SMS with these details.')
            : tx('Saved.');
    },
    onSuccess: onSaved,
  });
  const dialogRef = useDialog(save.isPending ? () => {} : onClose);
  const insecure = /^http:\/\//i.test(serverUrl.trim());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const title = gateway ? tx('Edit ‘{name}’', { name: gateway.name }) : tx('Add gateway');
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={save.isPending ? undefined : onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="gateway-dialog-title" className={`card relative ${dialogPanel('form')} animate-scale-in overflow-y-auto p-5`}>
          <h2 id="gateway-dialog-title" className="font-display text-lg font-semibold text-ink">{title}</h2>
          <p className="mt-1 text-sm text-ink-2">{tx('From the SMS Gateway app on the phone. Changing the address, username, password or signing key makes it untested until a new test passes.')}</p>
          <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={submit}>
            <label className="grid gap-1 text-sm sm:col-span-2">
              <span className="font-medium text-ink">{tx('Name')}</span>
              <input className={fieldClass()} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={tx('Office phone')} autoComplete="off" />
            </label>
            <label className="grid gap-1 text-sm sm:col-span-2">
              <span className="font-medium text-ink">{tx('Server address')}</span>
              <input className={fieldClass()} dir="ltr" value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} inputMode="url" autoComplete="off" spellCheck={false} />
              <span className="text-xs text-ink-2">
                {fillParts(tx('The Cloud server is {url}.'), { url: <bdi dir="ltr">{cloudServerUrl}</bdi> })}{' '}
                {serverUrl !== cloudServerUrl ? (
                  <button type="button" className="text-brand underline" onClick={() => setServerUrl(cloudServerUrl)}>
                    {tx('Use it')}</button>
                ) : null}
              </span>
              {insecure ? <span className="text-xs text-warning">{tx('This address isn’t https: the password and the messages travel unencrypted. Use it only on a private network.')}</span> : null}
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium text-ink">{tx('Username')}</span>
              <input className={fieldClass()} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} />
            </label>
            <div className="grid gap-1 text-sm">
              <label htmlFor="gateway-password" className="font-medium text-ink">{tx('Password')}</label>
              {replacing ? (
                <input id="gateway-password" type="password" className={fieldClass()} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              ) : (
                <div className="flex items-center gap-2">
                  <span id="gateway-password" className="text-sm text-ink-2">{tx('Saved')}</span>
                  <button type="button" className="text-sm text-brand underline" onClick={() => setReplacing(true)}>{tx('Replace')}</button>
                </div>
              )}
            </div>
            <div className="grid gap-1 text-sm sm:col-span-2">
              <label htmlFor="gateway-key" className="font-medium text-ink">{tx('Webhook signing key')} <span className="font-normal text-ink-2">{tx('(optional)')}</span></label>
              {keyMode === 'keep' ? (
                <div className="flex items-center gap-2">
                  <span id="gateway-key" className="text-sm text-ink-2">{tx('Saved')}</span>
                  <button type="button" className="text-sm text-brand underline" onClick={() => setKeyMode('replace')}>{tx('Replace')}</button>
                  <button type="button" className="text-sm text-danger underline" onClick={() => setKeyMode('remove')}>{tx('Remove')}</button>
                </div>
              ) : keyMode === 'remove' ? (
                <p id="gateway-key" className="text-sm text-ink-2">
                  {tx('Removed when you save.')}{' '}
                  <button type="button" className="text-brand underline" onClick={() => setKeyMode('keep')}>{tx('Keep it')}</button>
                </p>
              ) : (
                <input id="gateway-key" type="password" className={fieldClass()} value={signingKey} onChange={(e) => setSigningKey(e.target.value)} autoComplete="off" />
              )}
            </div>
            {save.isError ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger sm:col-span-2">{words(save.error, tx('Couldn’t save the gateway. Please try again.'))}</p> : null}
            <div className="mt-2 flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={onClose} disabled={save.isPending}>{tx('Cancel')}</Button>
              <Button type="submit" loading={save.isPending}>{gateway ? tx('Save') : tx('Add gateway')}</Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
