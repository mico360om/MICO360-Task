import type { DoorBooking } from '../../../../api/rooms';
import { timeRange } from '../../door-layout';
import { moreLaterToday, u } from '../door-kit';
import { ActionButtons, DOOR_COLOURS as C, BrandMark, OfflineBadge, fs, WeekButton, StaleTag, StateWord, staleLook, wordMarks } from '../parts';
import type { DoorController } from '../useDoorController';
import { Booker, type TemplateProps } from './common';
import { t } from '../../../../lib/i18n';
import { DoorWeather } from '../DoorWeather';

/**
 * Template 6 "Executive" — dark charcoal with MICO360 red accents and large light type: the room, the clock and the
 * state on one side; the meeting now and the next one as two stacked panels on the other; the rest of today in a
 * thin line; the buttons under the panels.
 */
// Design pass (10 Dec 2026): BUSY a touch lighter (#E0574A was 4.0:1 on the charcoal panel; this is 4.9:1).
const ACCENT = { FREE: '#5CC08C', SOON: '#F0B35A', BUSY: '#EC6B5E' } as const;

function Panel({ ctl, label, booking, empty, accent }: { ctl: DoorController; label: string; booking: DoorBooking | null; empty: string; accent: string }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col justify-center overflow-hidden rounded-3xl" style={{ backgroundColor: C.charcoal2, boxShadow: `inset ${u(0.8)} 0 0 ${accent}, 0 18px 40px -24px rgba(0,0,0,0.8)`, padding: `${u(2.4)} ${u(3)} ${u(2.4)} ${u(3.8)}`, gap: u(1.2) }} data-panel={label.toLowerCase()}>
      <p className="font-bold uppercase tracking-[0.2em]" style={{ ...fs(1.8), color: accent }}>
        {label}
      </p>
      {booking ? (
        <>
          <p className="line-clamp-2 font-display font-bold leading-tight [overflow-wrap:anywhere]" style={fs(4.2)} data-door-title>
            {booking.private ? t('Booked') : booking.title}
          </p>
          <div className="flex min-w-0 flex-wrap items-center justify-between" style={{ gap: u(2) }}>
            <Booker booking={booking} tone="dark" size={5} />
            <p className="font-light tabular-nums" style={{ ...fs(2.4), color: 'rgba(255,255,255,0.85)' }}>
              {timeRange(booking, ctl.tz)}
            </p>
          </div>
        </>
      ) : (
        <p className="font-display font-light" style={{ ...fs(3), color: 'rgba(255,255,255,0.7)' }}>
          {empty}
        </p>
      )}
    </div>
  );
}

export function ExecutiveTemplate({ ctl, orientation }: TemplateProps) {
  const { status, plan } = ctl;
  const wide = orientation === 'landscape';
  const accent = ACCENT[status.state] ?? ACCENT.FREE;
  const nowBooking = status.current ?? (status.state === 'SOON' ? status.next : null);
  const nextBooking = ctl.upcoming.find((r) => r.id !== nowBooking?.id) ? status.today.find((b) => b.id === ctl.upcoming.find((r) => r.id !== nowBooking?.id)!.id) ?? null : null;
  const rest = ctl.upcoming.filter((r) => r.id !== nowBooking?.id && r.id !== nextBooking?.id);
  const later = rest.slice(0, 3);
  return (
    <div className={`flex h-full w-full overflow-hidden ${wide ? 'flex-row' : 'flex-col'}`} style={{ backgroundColor: C.charcoal, color: '#FFFFFF', padding: u(3.4), gap: u(3) }}>
      <section aria-label={t('Room status')} className="flex min-h-0 flex-none flex-col" style={{ width: wide ? '38%' : undefined, gap: u(wide ? 2.4 : 1.6) }}>
        <div className="flex items-center justify-between" style={{ gap: u(2) }}>
          <BrandMark ctl={ctl} height={u(4.6)} chip />
          <span className="h-1 flex-1 rounded-full" style={{ backgroundColor: C.brand }} aria-hidden="true" />
          <WeekButton ctl={ctl} tone="dark" />
        </div>
        <div className="min-w-0">
          <h1 dir="auto" className="rtl:text-right truncate font-display font-semibold leading-tight tracking-tight" style={fs(wide ? 5 : 4.6)}>
            {status.room.name}
          </h1>
          <p className="truncate font-light" style={{ ...fs(2), color: 'rgba(255,255,255,0.7)' }} data-door-subtitle>
            {ctl.subtitle}
          </p>
        </div>
        <div className={wide ? '' : 'flex items-end justify-between'} style={{ gap: u(2) }}>
          <div>
            <p className="font-display font-extralight leading-none tabular-nums" style={fs(wide ? 8.6 : 7)}>
              {ctl.clock}
            </p>
            <p className="font-light" style={{ ...fs(2), color: 'rgba(255,255,255,0.7)', marginTop: u(0.6) }}>
              {ctl.date}
            </p>
            <DoorWeather ctl={ctl} tone="dark" size={2} align="start" />
          </div>
          <div style={{ marginTop: wide ? u(3) : undefined }}>
            <StaleTag ctl={ctl} tone="dark" />
            <p className="flex items-center font-display font-extrabold uppercase tracking-[0.08em]" style={{ ...fs(status.state === 'SOON' ? 4.4 : wide ? 6.4 : 5.6), color: accent, gap: u(1.4), ...staleLook(ctl) }} role="status" aria-live="polite" {...wordMarks(ctl)}>
              <span className="flex-none rounded-full" style={{ width: u(2.2), height: u(2.2), backgroundColor: accent }} aria-hidden="true" />
              <StateWord ctl={ctl} />
            </p>
            {ctl.countdown ?? plan.freeLine ? (
              <p className="font-semibold" style={{ ...fs(3), color: 'rgba(255,255,255,0.92)' }} data-door-countdown>
                {ctl.countdown ?? plan.freeLine}
              </p>
            ) : null}
          </div>
        </div>
        <OfflineBadge ctl={ctl} dark />
      </section>

      <section aria-label={t('Today')} className="flex min-h-0 min-w-0 flex-1 flex-col" style={{ gap: u(2) }}>
        <Panel ctl={ctl} label={status.current ? t('Now') : status.state === 'SOON' ? t('Starting soon') : t('Now')} booking={nowBooking} empty={t('Available — no meeting now')} accent={accent} />
        <Panel ctl={ctl} label={t('Next')} booking={nextBooking} empty={t('Nothing else today')} accent="rgba(255,255,255,0.6)" />
        {later.length ? (
          <ul aria-label={t('Later today')} className="flex min-w-0 flex-none flex-wrap" style={{ gap: `${u(0.6)} ${u(2.4)}`, ...fs(1.8), color: 'rgba(255,255,255,0.75)' }}>
            {later.map((r) => (
              <li key={r.id} className="min-w-0 truncate">
                <span className="tabular-nums" style={{ color: '#FFFFFF' }}>
                  {r.when}
                </span>{' '}
                {r.title}
              </li>
            ))}
            {rest.length > later.length ? (
              <li className="min-w-0 truncate font-semibold" data-door-more>
                {moreLaterToday(rest.length - later.length)}
              </li>
            ) : null}
          </ul>
        ) : null}
        <div className="flex-none">
          <ActionButtons ctl={ctl} tone="dark" />
        </div>
      </section>
    </div>
  );
}
