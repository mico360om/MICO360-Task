import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { smsApi, type SmsGatewayView } from '../../api/sms';
import { ApiError } from '../../lib/api-client';
import { DEFAULT_SMS_DIAL, normalizePhone } from '../../lib/sms-phone';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { PhoneInput } from './PhoneInput';

export const SMS_BACKUP_KEY = ['sms', 'backup'] as const;
const words = (e: unknown, fallback: string) => (e instanceof ApiError && e.message && e.status < 500 ? e.message : fallback);

/**
 * System Settings → SMS → Backup phone (owner, 12 Dec 2026). A second phone with the SMS Gateway app: its own details
 * (the password sealed the same way, never shown) and its own test. SMS go through the main phone; the backup is used
 * when the health check says the main phone is offline or the main gateway can't be reached — once it passed a test.
 */
export function SmsBackupCard() {
  const api = smsApi(apiClient);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: SMS_BACKUP_KEY, queryFn: () => api.backup() });
  const put = (v: SmsGatewayView) => qc.setQueryData(SMS_BACKUP_KEY, v);
  const [adding, setAdding] = useState(false);
  const view = q.data;
  return (
    <section className="card card-pad" aria-labelledby="sms-backup-heading" role="region" aria-label="Backup phone (optional)" data-sms-backup>
      <h2 id="sms-backup-heading" className="eyebrow mb-1">Backup phone (optional)</h2>
      <p className="mb-3 text-sm text-ink-2">A second phone with the SMS Gateway app. Messages go through the main phone; the backup sends them when the main phone is offline or can’t be reached. It is used only after a test through it passes.</p>
      {q.isError ? (
        <LoadError what="the backup phone" onRetry={() => void q.refetch()} />
      ) : !view ? (
        <p className="text-sm text-ink-2">Loading…</p>
      ) : !view.configured && !adding ? (
        <Button type="button" variant="secondary" onClick={() => setAdding(true)}>Add a backup phone</Button>
      ) : (
        <BackupForm view={view} onView={put} onRemoved={(v) => (put(v), setAdding(false))} />
      )}
    </section>
  );
}

function BackupForm({ view, onView, onRemoved }: { view: SmsGatewayView; onView: (v: SmsGatewayView) => void; onRemoved: (v: SmsGatewayView) => void }) {
  const api = smsApi(apiClient);
  const [serverUrl, setServerUrl] = useState(view.serverUrl || view.cloudServerUrl);
  const [username, setUsername] = useState(view.username);
  const [password, setPassword] = useState('');
  const [replacing, setReplacing] = useState(!view.passwordSaved);
  const [signingKey, setSigningKey] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [dial, setDial] = useState(DEFAULT_SMS_DIAL);
  const [phone, setPhone] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.saveBackup({ serverUrl, username, ...(replacing ? { password } : {}), ...(signingKey.trim() ? { signingKey: signingKey.trim() } : {}) }),
    onSuccess: (r) => {
      onView(r.data);
      setPassword('');
      setSigningKey('');
      setReplacing(!r.data.passwordSaved);
      setNote(r.meta.changed.length === 0 ? 'Nothing changed.' : 'Saved. Send a test through the backup phone.');
    },
  });
  const test = useMutation({ mutationFn: () => api.testBackup(phone, dial), onSuccess: (r) => onView(r.view) });
  const hooks = useMutation({ mutationFn: () => api.registerBackupWebhooks(), onSuccess: onView });
  const remove = useMutation({ mutationFn: () => api.removeBackup(), onSuccess: onRemoved });
  const send = () => {
    const n = normalizePhone(phone, dial);
    if (!n.ok) return setLocal(n.reason);
    setLocal(null);
    test.mutate();
  };
  return (
    <div className="grid gap-4">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          setNote(null);
          save.mutate();
        }}
      >
        <label className="grid gap-1 text-sm sm:col-span-2">
          <span className="font-medium text-ink">Server address</span>
          <input className={fieldClass()} value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} inputMode="url" autoComplete="off" spellCheck={false} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium text-ink">Username</span>
          <input className={fieldClass()} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" spellCheck={false} />
        </label>
        <div className="grid gap-1 text-sm">
          <label htmlFor="sms-backup-password" className="font-medium text-ink">Password</label>
          {replacing ? (
            <input id="sms-backup-password" type="password" className={fieldClass()} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          ) : (
            <div className="flex items-center gap-2">
              <span id="sms-backup-password" className="text-sm text-ink-2">Saved</span>
              <button type="button" className="text-sm text-brand underline" onClick={() => setReplacing(true)}>Replace</button>
            </div>
          )}
        </div>
        <label className="grid gap-1 text-sm sm:col-span-2">
          <span className="font-medium text-ink">Webhook signing key <span className="font-normal text-ink-2">(optional{view.signingKeySaved ? '; one is saved — type a new one to replace it' : ''})</span></span>
          <input type="password" className={fieldClass()} value={signingKey} onChange={(e) => setSigningKey(e.target.value)} autoComplete="off" />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={save.isPending}>Save backup phone</Button>
          {view.configured ? (
            <Button type="button" variant="secondary" loading={remove.isPending} onClick={() => remove.mutate()}>Remove backup phone</Button>
          ) : null}
          <p role="status" className="text-sm text-ink-2">{note}</p>
        </div>
        {save.isError ? <p role="alert" className="text-sm text-danger sm:col-span-2">{words(save.error, 'Couldn’t save the backup phone. Please try again.')}</p> : null}
        {remove.isError ? <p role="alert" className="text-sm text-danger sm:col-span-2">{words(remove.error, 'Couldn’t remove the backup phone. Please try again.')}</p> : null}
      </form>
      {view.configured ? (
        <div className="grid gap-2 border-t border-line pt-3">
          <p className="text-sm text-ink-2">
            {view.tested && view.testedAt ? `Passed a test to ${view.testedTo ?? 'a phone'} on ${new Date(view.testedAt).toLocaleString()} — ready to take over.` : 'Not used yet: send a test through it first.'}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <PhoneInput dial={dial} onDial={setDial} value={phone} onChange={setPhone} label="Backup test number" />
            <Button type="button" onClick={send} loading={test.isPending} disabled={!phone.trim()}>Send test through the backup phone</Button>
            <Button type="button" variant="secondary" onClick={() => hooks.mutate()} loading={hooks.isPending}>Register delivery reports</Button>
          </div>
          <p role="status" className="text-sm">
            {local ? <span className="text-danger">{local}</span> : test.data ? (test.data.ok ? <span className="text-success">{test.data.message ?? `The gateway accepted the test to ${test.data.to}.`}</span> : <span className="text-danger">The test didn’t go: {test.data.reason}</span>) : null}
          </p>
          {test.isError ? <p role="alert" className="text-sm text-danger">{words(test.error, 'Couldn’t send the test. Please try again.')}</p> : null}
          {hooks.isError ? <p role="alert" className="text-sm text-danger">{words(hooks.error, 'Couldn’t register the delivery reports. Please try again.')}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
