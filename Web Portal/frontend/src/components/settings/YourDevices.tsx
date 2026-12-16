import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { devicesApi, MY_DEVICES_KEY, personDevicesKey, type DeviceRow } from '../../api/devices';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LoadError } from '../ui/LoadError';
import { neighbourId, useFocusAfterRemove } from '../../lib/focus-after-remove';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { plural, t as tx } from '../../lib/i18n';
import { fmtDate } from '../../lib/i18n/format';

/**
 * 1.28 Your devices: where a person is signed in — the browser or app, the address it was last used from,
 * when it signed in and was last used — with Sign out for each other device and for all of them. Signing out
 * is immediate (the device's next request is refused and its live connection closes) and audit-logged.
 * Without `person`: the signed-in person's own (Settings → Security). With it: an administrator's view of
 * that person (User Management → person → Devices).
 */
const dayFormat: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
const momentFormat: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };

/** A date as the list shows it, in the language in force ('' when the server sent none). */
function when(format: Intl.DateTimeFormatOptions, iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : fmtDate(new Date(t), format);
}

function DeviceIcon({ kind }: { kind: DeviceRow['kind'] }) {
  const common = { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (kind === 'phone' || kind === 'tablet') {
    return (
      <svg {...common}>
        <rect x={kind === 'phone' ? 7 : 5} y="3" width={kind === 'phone' ? 10 : 14} height="18" rx="2" />
        <path d="M11 18h2" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

function Frame({ person, headingRef, count, children }: { person: boolean; headingRef: RefObject<HTMLElement | null>; count: number | null; children: ReactNode }) {
  if (person) return <div data-your-devices className="flex flex-col gap-2">{children}</div>;
  return (
    <section data-your-devices className="card card-pad flex h-full flex-col gap-2" aria-labelledby="your-devices-heading">
      <SettingCardTitle
        id="your-devices-heading"
        icon="devices"
        headingRef={headingRef as RefObject<HTMLHeadingElement>}
        focusable
        chip={count === null ? null : { text: plural(count, { one: '1 device', other: '{count} devices' }), tone: 'neutral' }}
      >
        {tx('Your devices')}</SettingCardTitle>
      {children}
    </section>
  );
}

export function YourDevices({ person }: { person?: { id: string; name: string } }) {
  const qc = useQueryClient();
  const api = devicesApi(apiClient);
  const key = person ? personDevicesKey(person.id) : MY_DEVICES_KEY;
  const q = useQuery({ queryKey: key, queryFn: () => (person ? api.ofPerson(person.id) : api.mine()) });
  const [asking, setAsking] = useState<null | { kind: 'one'; device: DeviceRow } | { kind: 'all' }>(null);
  const [done, setDone] = useState<string | null>(null);
  const headingRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // QA 1.28: after signing out, focus goes to the next device's Sign out (else the heading), never the page body.
  const focusLater = useFocusAfterRemove(asking !== null);

  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const one = useMutation({
    mutationFn: (d: DeviceRow) => (person ? api.signOutPerson(person.id, d.id) : api.signOutMine(d.id)),
    onSuccess: async (_r, d) => {
      const next = neighbourId(rows.filter((x) => !x.current), d.id);
      focusLater(() => [...(listRef.current?.querySelectorAll<HTMLElement>('[data-device]') ?? [])].find((li) => li.dataset.device === next)?.querySelector('button') ?? headingRef.current);
      setAsking(null);
      setDone(tx('{device} was signed out.', { device: d.label }));
      await refresh();
    },
  });
  const all = useMutation({
    mutationFn: () => (person ? api.signOutAllOfPerson(person.id) : api.signOutOthers()),
    onSuccess: async (r) => {
      focusLater(() => headingRef.current);
      setAsking(null);
      setDone(plural(r.signedOut, { one: 'Signed out of 1 device.', other: 'Signed out of {count} devices.' }));
      await refresh();
    },
  });

  // Defensive: an answer that isn't a list (an older server) shows none.
  const rows = Array.isArray(q.data) ? q.data.filter((d) => d && typeof d.id === 'string' && typeof d.label === 'string') : [];
  const others = rows.filter((d) => !d.current);
  const listName = person ? tx('{name}’s devices', { name: person.name }) : tx('Your devices');

  return (
    // Their own (Settings → Sign-in & security): a hub card with its title and how many devices; a person's: a plain block.
    <Frame person={!!person} headingRef={headingRef} count={q.isSuccess ? rows.length : null}>
      <div className={`flex flex-wrap items-center justify-between gap-2 ${person ? '' : 'mb-3'}`}>
        <div>
          {person ? (
            <div ref={headingRef as RefObject<HTMLDivElement>} tabIndex={-1} className="text-sm font-medium text-ink outline-none">
              {tx('Devices')}</div>
          ) : null}
          <div className="text-xs text-ink-2">
            {person ? tx('Where they are signed in. Signing a device out takes effect at once.') : tx('Where you are signed in. Signing a device out takes effect at once.')}
          </div>
        </div>
        {(person ? rows.length > 0 : others.length > 0) ? (
          <button
            type="button"
            onClick={() => {
              setDone(null);
              setAsking({ kind: 'all' });
            }}
            className="rounded-lg border border-line px-3 py-1.5 text-sm text-danger hover:bg-danger-soft touch-wide:min-h-11"
          >
            {person ? tx('Sign out of every device') : tx('Sign out all other devices')}
          </button>
        ) : null}
      </div>
      {done ? (
        <p role="status" className="text-xs text-ink-2">
          {done}
        </p>
      ) : null}
      {q.isError ? (
        <LoadError what={tx('the devices')} onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <p className="text-sm text-ink-2">{tx('Loading…')}</p>
      ) : (
        <>
          <ul ref={listRef} aria-label={listName} className="flex flex-col divide-y divide-line rounded-lg border border-line">
            {rows.map((d) => (
              <li key={d.id} data-device={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                <span className="flex-none text-ink-2">
                  <DeviceIcon kind={d.kind} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    <span dir="auto" className="[overflow-wrap:anywhere]">{d.label}</span>
                    {d.current ? <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success">{tx('This device')}</span> : null}
                  </div>
                  <div className="text-xs text-ink-2">
                    {d.ip ? <bdi dir="ltr">{d.ip}</bdi> : <span>{tx('Address not known')}</span>}
                    <span> · {tx('Signed in {day}', { day: when(dayFormat, d.firstSignedInAt) })}</span>
                    <span> · {tx('Last used {moment}', { moment: when(momentFormat, d.lastUsedAt) })}</span>
                  </div>
                </div>
                {d.current ? null : (
                  <button
                    type="button"
                    aria-label={tx('Sign out {device}', { device: d.label })}
                    onClick={() => {
                      setDone(null);
                      setAsking({ kind: 'one', device: d });
                    }}
                    className="rounded-lg border border-line px-3 py-1 text-sm text-ink hover:bg-ground touch-wide:min-h-11"
                  >
                    {tx('Sign out')}</button>
                )}
              </li>
            ))}
          </ul>
          {rows.length === 0 ? <p className="text-xs text-ink-2">{tx('Not signed in anywhere.')}</p> : null}
          {!person && rows.length > 0 && others.length === 0 ? <p className="text-xs text-ink-2">{tx('You’re signed in on this device only.')}</p> : null}
        </>
      )}
      {asking?.kind === 'one' ? (
        <ConfirmDialog
          title={tx('Sign out this device?')}
          confirmLabel={tx('Sign out')}
          keepLabel={tx('Cancel')}
          busy={one.isPending}
          error={one.isError ? tx('Couldn’t sign it out. Please try again.') : null}
          onConfirm={() => one.mutate(asking.device)}
          onClose={() => setAsking(null)}
        >
          {person
            ? tx('{device} is signed out at once.', { device: asking.device.label })
            : tx('{device} is signed out at once and needs your password to sign in again.', { device: asking.device.label })}
        </ConfirmDialog>
      ) : null}
      {asking?.kind === 'all' ? (
        <ConfirmDialog
          title={person ? tx('Sign {name} out everywhere?', { name: person.name }) : tx('Sign out all other devices?')}
          confirmLabel={tx('Sign out all')}
          keepLabel={tx('Cancel')}
          busy={all.isPending}
          error={all.isError ? tx('Couldn’t sign them out. Please try again.') : null}
          onConfirm={() => all.mutate()}
          onClose={() => setAsking(null)}
        >
          {person ? tx('Every device they are signed in on is signed out at once.') : tx('Every device but this one is signed out at once. You stay signed in here.')}
        </ConfirmDialog>
      ) : null}
    </Frame>
  );
}
