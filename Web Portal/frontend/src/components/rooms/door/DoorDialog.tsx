import { useState } from 'react';
import { assetUrl } from '../../../api/client';
import type { DoorStaff } from '../../../api/rooms';
import { QrCode } from '../../training/QrCode';
import { initialsColour, initialsOf } from '../door-layout';
import { DOOR_COLOURS as C } from './parts';
import { u } from './door-kit';
import { FitPager } from './fit';
import type { DoorController } from './useDoorController';
import { plural, t } from '../../../lib/i18n';

/** A person in the staff list: their small photo, or their initials. */
function PersonFace({ person }: { person: DoorStaff }) {
  const src = person.avatarUrl ? assetUrl(person.avatarUrl) : undefined;
  const [failed, setFailed] = useState(false);
  if (src && !failed) return <img src={src} alt="" onError={() => setFailed(true)} className="h-11 w-11 flex-none rounded-full object-cover" />;
  return (
    <span aria-hidden="true" className="grid h-11 w-11 flex-none place-items-center rounded-full text-base font-bold text-white" style={{ backgroundColor: initialsColour(person.id) }}>
      {initialsOf(person.name)}
    </span>
  );
}

/**
 * Door screen templates (Dec 2026): the one "who is at the door" window every template opens — tap your name then
 * your PIN, the staff list for a booking made at the door, or the QR code for a signed-in phone. The same light
 * window on every template (moved unchanged from the 1.30 DoorScreen).
 */
export function DoorDialog({ ctl }: { ctl: DoorController }) {
  const d = ctl.dialog;
  const asking = d.asking;
  if (!asking) return null;
  const { who, pin, qrCode, found, staffShown, search } = d;
  const busy = ctl.busy;
  const message = ctl.message;
  // Owner rule (4 Dec 2026): the window fits the screen with no scrollbar — a list of names pages (Previous / Next)
  // instead, the keypad's keys shrink on a short screen.
  const listing = !qrCode && !who && (asking.anyone || asking.people.length > 0);
  const key = { minHeight: `max(44px, ${u(7)})` };
  return (
    <div ref={d.dialogRef} onKeyDown={d.onDialogKey} role="dialog" aria-modal="true" aria-label={asking.label} className="absolute inset-0 z-20 flex items-center justify-center overflow-hidden bg-scrim" style={{ padding: `max(8px, ${u(2)})` }}>
      <div
        className="flex w-full max-w-md flex-col overflow-hidden rounded-3xl text-center shadow-lift"
        style={{ backgroundColor: C.surface, color: C.ink, maxHeight: '100%', height: listing ? 'min(100%, 44rem)' : undefined, padding: `max(12px, ${u(2.4)})`, gap: `max(8px, ${u(1.6)})` }}
      >
        <p className="flex-none font-display text-2xl font-bold">{asking.label}</p>
        {qrCode ? (
          <>
            <div className="mx-auto w-fit flex-none rounded-xl bg-white p-2 text-black">
              <QrCode value={qrCode.url} size={220} label={t('QR code to confirm on your phone')} />
            </div>
            <p className="flex-none text-sm" style={{ color: C.ink2 }}>{t('Scan with your phone (signed in to MICO360 Tasks) and confirm.')}</p>
          </>
        ) : !who && asking.anyone ? (
          <>
            <p className="flex-none text-base font-semibold">{t('Who are you?')}</p>
            <input
              type="search"
              value={search}
              onChange={(e) => d.setSearch(e.target.value)}
              placeholder={t('Type your name')}
              aria-label={t('Type your name')}
              autoComplete="off"
              spellCheck={false}
              className="min-h-14 w-full flex-none rounded-xl border-2 px-4 text-lg outline-none focus:border-[#8B1E1E]"
              style={{ borderColor: C.line, backgroundColor: C.surface, color: C.ink }}
            />
            {!found ? (
              <p className="py-3 text-center text-sm" style={{ color: C.ink2 }}>{t('Loading the names…')}</p>
            ) : staffShown.length ? (
              <FitPager
                items={staffShown}
                keyOf={(p) => p.id}
                label={t('People')}
                className="text-start"
                buttonStyle={{ borderColor: C.line }}
                render={(p) => (
                  <button type="button" data-person onClick={() => d.setWho({ id: p.id, name: p.name })} className="flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 text-lg font-semibold hover:bg-[#F5F2F0]" style={{ borderColor: C.line }}>
                    <PersonFace person={p} />
                    <span className="min-w-0 text-start">
                      <span className="block truncate">{p.name}</span>
                      {p.jobTitle ? (
                        <span data-job-title className="block truncate text-sm font-normal" style={{ color: C.ink2 }}>
                          {p.jobTitle}
                        </span>
                      ) : null}
                    </span>
                  </button>
                )}
              />
            ) : (
              <p className="py-3 text-center text-sm" style={{ color: C.ink2 }}>{t('No one by that name can book this room.')}</p>
            )}
            {found?.more ? <p className="flex-none text-center text-xs" style={{ color: C.ink2 }}>{t('Keep typing to find your name.')}</p> : null}
          </>
        ) : !who ? (
          asking.people.length ? (
            <>
              <p className="flex-none text-base font-semibold">{t('Who are you?')}</p>
              <FitPager
                items={asking.people}
                keyOf={(p) => p.id}
                label={t('People')}
                buttonStyle={{ borderColor: C.line }}
                render={(p) => (
                  <button type="button" data-person onClick={() => d.setWho(p)} className="min-h-14 w-full truncate rounded-xl border px-3 text-lg font-semibold hover:bg-[#F5F2F0]" style={{ borderColor: C.line }}>
                    {p.name}
                  </button>
                )}
              />
            </>
          ) : (
            <p className="text-sm" style={{ color: C.ink2 }}>{t('No one from this booking can do this here. Use the Rooms page on the website instead.')}</p>
          )
        ) : (
          <>
            <p className="flex-none text-sm" style={{ color: C.ink2 }}>
              {t('{name}, enter your room PIN.', { name: who.name })} <span className="whitespace-nowrap">{t('(It starts as 1234 — change it on the Rooms page.)')}</span>
            </p>
            <p aria-live="polite" aria-label={plural(pin.length, { one: '{count} digit', other: '{count} digits' })} dir="ltr" className="flex min-h-4 flex-none justify-center gap-2">
              {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
                <span key={i} className="h-4 w-4 rounded-full" style={{ backgroundColor: i < pin.length ? C.ink : C.line }} />
              ))}
            </p>
            <div dir="ltr" className="grid flex-none grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'].map((k) => (
                <button
                  key={k}
                  type="button"
                  disabled={busy}
                  aria-label={k === 'clear' ? t('Clear') : k === 'back' ? t('Delete a digit') : k}
                  onClick={() => {
                    if (k === 'clear') return d.setPin('');
                    if (k === 'back') return d.setPin(pin.slice(0, -1));
                    d.setPin((pin + k).slice(0, 6));
                  }}
                  className="rounded-xl border text-xl font-semibold hover:bg-[#F5F2F0] disabled:opacity-50"
                  style={{ borderColor: C.line, ...key }}
                >
                  {k === 'clear' ? t('Clear') : k === 'back' ? '⌫' : k}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={busy || pin.length < 4}
              onClick={() => void d.run(asking, { userId: who.id, pin })}
              className="w-full flex-none rounded-xl text-lg font-bold text-white disabled:opacity-45"
              style={{ backgroundColor: C.brand, ...key }}
            >
              {t('OK')}</button>
            {asking.people.length > 1 || asking.anyone ? (
              <button
                type="button"
                onClick={() => {
                  d.setWho(null);
                  d.setPin('');
                }}
                className="flex-none text-sm font-medium underline"
                style={{ color: C.ink2 }}
              >
                {t('Not {name}?', { name: who.name })}
              </button>
            ) : null}
          </>
        )}
        {message && !message.ok ? <p className="text-sm font-medium" style={{ color: C.danger }}>{message.text}</p> : null}
        <button type="button" onClick={d.close} className="min-h-12 w-full flex-none rounded-xl border font-semibold hover:bg-[#F5F2F0]" style={{ borderColor: C.line }}>
          {t('Cancel')}</button>
      </div>
    </div>
  );
}
