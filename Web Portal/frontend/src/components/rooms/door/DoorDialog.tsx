import { useState } from 'react';
import { assetUrl } from '../../../api/client';
import type { DoorStaff } from '../../../api/rooms';
import { QrCode } from '../../training/QrCode';
import { initialsColour, initialsOf } from '../door-layout';
import { DOOR_COLOURS as C } from './parts';
import type { DoorController } from './useDoorController';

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
  return (
    <div ref={d.dialogRef} onKeyDown={d.onDialogKey} role="dialog" aria-modal="true" aria-label={asking.label} className="absolute inset-0 z-20 grid place-items-center bg-scrim p-4">
      <div className="w-full max-w-md space-y-4 rounded-3xl p-5 text-center shadow-lift" style={{ backgroundColor: C.surface, color: C.ink }}>
        <p className="font-display text-2xl font-bold">{asking.label}</p>
        {qrCode ? (
          <>
            <div className="mx-auto w-fit rounded-xl bg-white p-2 text-black">
              <QrCode value={qrCode.url} size={220} label="QR code to confirm on your phone" />
            </div>
            <p className="text-sm" style={{ color: C.ink2 }}>Scan with your phone (signed in to MICO360 Tasks) and confirm.</p>
          </>
        ) : !who && asking.anyone ? (
          <>
            <p className="text-base font-semibold">Who are you?</p>
            <input
              type="search"
              value={search}
              onChange={(e) => d.setSearch(e.target.value)}
              placeholder="Type your name"
              aria-label="Type your name"
              autoComplete="off"
              spellCheck={false}
              className="min-h-14 w-full rounded-xl border-2 px-4 text-lg outline-none focus:border-[#8B1E1E]"
              style={{ borderColor: C.line, backgroundColor: C.surface, color: C.ink }}
            />
            <div className="grid max-h-72 gap-2 overflow-y-auto text-left" aria-label="People" role="group">
              {!found ? (
                <p className="py-3 text-center text-sm" style={{ color: C.ink2 }}>Loading the names…</p>
              ) : staffShown.length ? (
                staffShown.map((p) => (
                  <button key={p.id} type="button" onClick={() => d.setWho({ id: p.id, name: p.name })} className="flex min-h-14 items-center gap-3 rounded-xl border px-3 text-lg font-semibold hover:bg-[#F5F2F0] [overflow-wrap:anywhere]" style={{ borderColor: C.line }}>
                    <PersonFace person={p} />
                    <span className="min-w-0 text-left">
                      <span className="block">{p.name}</span>
                      {p.jobTitle ? (
                        <span data-job-title className="block text-sm font-normal" style={{ color: C.ink2 }}>
                          {p.jobTitle}
                        </span>
                      ) : null}
                    </span>
                  </button>
                ))
              ) : (
                <p className="py-3 text-center text-sm" style={{ color: C.ink2 }}>No one by that name can book this room.</p>
              )}
              {found?.more ? <p className="text-center text-xs" style={{ color: C.ink2 }}>Keep typing to find your name.</p> : null}
            </div>
          </>
        ) : !who ? (
          asking.people.length ? (
            <>
              <p className="text-base font-semibold">Who are you?</p>
              <div className="grid max-h-72 gap-2 overflow-y-auto">
                {asking.people.map((p) => (
                  <button key={p.id} type="button" onClick={() => d.setWho(p)} className="min-h-14 rounded-xl border px-3 text-lg font-semibold hover:bg-[#F5F2F0] [overflow-wrap:anywhere]" style={{ borderColor: C.line }}>
                    {p.name}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm" style={{ color: C.ink2 }}>No one from this booking can do this here. Use the Rooms page on the website instead.</p>
          )
        ) : (
          <>
            <p className="text-sm" style={{ color: C.ink2 }}>
              {who.name}, enter your room PIN. <span className="whitespace-nowrap">(It starts as 1234 — change it on the Rooms page.)</span>
            </p>
            <p aria-live="polite" aria-label={`${pin.length} digits`} className="flex min-h-4 justify-center gap-2">
              {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
                <span key={i} className="h-4 w-4 rounded-full" style={{ backgroundColor: i < pin.length ? C.ink : C.line }} />
              ))}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'].map((k) => (
                <button
                  key={k}
                  type="button"
                  disabled={busy}
                  aria-label={k === 'clear' ? 'Clear' : k === 'back' ? 'Delete a digit' : k}
                  onClick={() => {
                    if (k === 'clear') return d.setPin('');
                    if (k === 'back') return d.setPin(pin.slice(0, -1));
                    d.setPin((pin + k).slice(0, 6));
                  }}
                  className="min-h-14 rounded-xl border text-xl font-semibold hover:bg-[#F5F2F0] disabled:opacity-50"
                  style={{ borderColor: C.line }}
                >
                  {k === 'clear' ? 'Clear' : k === 'back' ? '⌫' : k}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={busy || pin.length < 4}
              onClick={() => void d.run(asking, { userId: who.id, pin })}
              className="min-h-14 w-full rounded-xl text-lg font-bold text-white disabled:opacity-45"
              style={{ backgroundColor: C.brand }}
            >
              OK
            </button>
            {asking.people.length > 1 || asking.anyone ? (
              <button
                type="button"
                onClick={() => {
                  d.setWho(null);
                  d.setPin('');
                }}
                className="text-sm font-medium underline"
                style={{ color: C.ink2 }}
              >
                Not {who.name}?
              </button>
            ) : null}
          </>
        )}
        {message && !message.ok ? <p className="text-sm font-medium" style={{ color: C.danger }}>{message.text}</p> : null}
        <button type="button" onClick={d.close} className="min-h-12 w-full rounded-xl border font-semibold hover:bg-[#F5F2F0]" style={{ borderColor: C.line }}>
          Cancel
        </button>
      </div>
    </div>
  );
}
