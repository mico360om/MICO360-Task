import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { roomsApi, ROOMS_KEY, type DoorStatus } from '../api/rooms';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { fieldClass } from '../components/ui/Field';
import { OrientationToggle } from '../components/rooms/door/OrientationToggle';
import { LazyDoorScreen, TabletFrame } from '../components/rooms/door/DoorPreviewFrame';
import { DOOR_TEMPLATES, DOOR_TEMPLATE_INFO, DOOR_USES, DOOR_USE_LABEL, galleryOrder, normalizeTemplate, type DoorTemplate, type DoorUse } from '../components/rooms/door/door-templates';
import { PreviewStateSwitch, type PreviewState } from '../components/rooms/door/PreviewStateSwitch';
import { useMyCompanies } from '../hooks/useMyCompanies';
import { sampleDoorStatus } from '../components/rooms/door/sample-status';
import type { DoorOrientation } from '../components/rooms/door/door-kit';
import { usePageName } from '../lib/page-meta';
import { t as tx } from '../lib/i18n';
import { Phrase } from '../components/portal/Phrase';
import { Toggle } from '../components/ui/Toggle';
import { WEATHER_ADMIN_KEY, weatherApi, type WeatherNow } from '../api/weather';

/**
 * System Settings → Door screens (administrators; door screen templates, design 4 Dec 2026): a gallery of the 12
 * templates as live previews — a sample room (In use or Available) or a chosen room's real day — landscape or
 * portrait; "Use for all rooms" sets the site default. Below it, every room with the template its screen shows:
 * "Default (…)" or its own. Paired screens change within seconds.
 *
 * 1.34.0 (owner): larger previews (the default first and biggest), filters by what each template is best for ("Big
 * and simple", "Shows the day", …), an In use / Free switch for the sample room, the previews wearing the admin's
 * company logo; the rooms list says what each room shows now, with a quick change.
 */
export const DOOR_TEMPLATES_KEY = [...ROOMS_KEY, 'door-templates'] as const;

/** Weather (16 Dec 2026): the sample room's weather in the previews (a made-up reading, never fetched). */
export const SAMPLE_DOOR_WEATHER: WeatherNow = { place: 'Muscat, Oman', temperature: 29, code: 1, isDay: true, high: 32, low: 23, observedAt: new Date(0).toISOString(), stale: false };

export function DoorScreensSettingsPage() {
  usePageName(tx('Door screens'));
  const qc = useQueryClient();
  const api = roomsApi(apiClient).admin;
  const q = useQuery({ queryKey: DOOR_TEMPLATES_KEY, queryFn: () => api.doorTemplates() });
  const [orientation, setOrientation] = useState<DoorOrientation>('landscape');
  const [source, setSource] = useState<string>('sample');
  const [sampleState, setSampleState] = useState<PreviewState>('BUSY');
  const [use, setUse] = useState<DoorUse | null>(null);
  const brand = useMyCompanies().effective;
  const [problem, setProblem] = useState<string | null>(null);
  const roomId = source === 'sample' ? null : source;
  const real = useQuery({ queryKey: [...ROOMS_KEY, 'door-preview', roomId], queryFn: () => api.doorPreview(roomId!), enabled: !!roomId, refetchInterval: 30_000 });
  const sample = useMemo(
    () => sampleDoorStatus(sampleState, new Date(), 'Asia/Muscat', brand ? { id: brand.id, name: brand.name, logoUrl: brand.logoUrl } : null),
    [sampleState, brand],
  );
  const shown: DoorStatus | null = roomId ? (real.data ?? null) : sample;
  const done = () => {
    setProblem(null);
    // The overview, the previews and Manage rooms' list (each room's own template).
    void qc.invalidateQueries({ queryKey: ROOMS_KEY });
  };
  const failed = () => setProblem(tx('Couldn’t save the template. Please try again.'));
  // Weather (16 Dec 2026): on or off for each design; the site switch (System Settings → Weather) is over them all.
  const siteWeather = useQuery({ queryKey: WEATHER_ADMIN_KEY, queryFn: () => weatherApi(apiClient).admin.overview(), staleTime: 60_000 });
  const setWeather = useMutation({ mutationFn: (v: { template: DoorTemplate; on: boolean }) => api.setDoorTemplateWeather(v.template, v.on), onSuccess: done, onError: () => setProblem(tx('Couldn’t save the weather setting. Please try again.')) });
  const setDefault = useMutation({ mutationFn: (t: DoorTemplate) => api.setDoorTemplateDefault(t), onSuccess: done, onError: failed });
  const setRoom = useMutation({ mutationFn: (v: { roomId: string; template: string | null }) => api.setRoomDoorTemplate(v.roomId, v.template), onSuccess: done, onError: failed });
  const data = q.data;
  const def = normalizeTemplate(data?.default);
  const shownTemplates = galleryOrder(def, use);
  const portrait = orientation === 'portrait';
  const weatherOff = new Set(setWeather.isPending && setWeather.variables ? (setWeather.variables.on ? (data?.weatherOff ?? []).filter((x) => x !== setWeather.variables!.template) : [...(data?.weatherOff ?? []), setWeather.variables.template]) : (data?.weatherOff ?? []));
  const siteWeatherOn = siteWeather.data?.enabled !== false;

  return (
    <div data-page="door-screens">
      {/* Design pass (10 Dec 2026): the way back is the "System Settings /" link before the title, as on every System Settings page. */}
      <PageHeader eyebrow={<Link to="/admin/settings" className="tap hover:text-ink hover:underline">{tx('System Settings')}</Link>} title={tx('Door screens')} subtitle={tx('Choose how the meeting room door screens look — for every room, or room by room.')} />
      {q.isError ? (
        <LoadError what="the door screen templates" onRetry={() => void q.refetch()} />
      ) : !data ? (
        <p className="text-sm text-ink-2">{tx('Loading…')}</p>
      ) : (
        <div className="space-y-6">
          {problem ? (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {problem}
            </p>
          ) : null}
          <section className="card card-pad space-y-4" aria-labelledby="door-gallery-heading">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <h2 id="door-gallery-heading" className="eyebrow mb-1">
                  {tx('Templates')}</h2>
                <p className="text-sm text-ink-2">
                  <Phrase text={tx('Every room uses {template} unless it has its own below.')} parts={{ template: <span className="font-semibold text-ink">{tx(DOOR_TEMPLATE_INFO[def].label)}</span> }} />
                </p>
              </div>
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                <label className="flex min-w-0 max-w-full items-center gap-2 text-sm font-medium text-ink">
                  {tx('Preview with')}{/* Design pass (10 Dec 2026): a long room name no longer pushes the box past a phone's edge. */}
                  <select value={source} onChange={(e) => setSource(e.target.value)} className={fieldClass(false, 'min-h-9 min-w-0 max-w-full flex-1 py-1')} aria-label={tx('Preview with')}>
                    <option value="sample">{tx('Sample room')}</option>
                    {data.rooms.length ? (
                      <optgroup label={tx('A room’s real day')}>
                        {data.rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} · {r.buildingName}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </label>
                {roomId ? null : <PreviewStateSwitch value={sampleState} onChange={setSampleState} />}
                <OrientationToggle value={orientation} onChange={setOrientation} />
              </div>
            </div>
            <div role="group" aria-label={tx('Best for')} className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-ink-2">{tx('Best for')}</span>
              {([null, ...DOOR_USES] as const).map((k) => (
                <button
                  key={k ?? 'all'}
                  type="button"
                  aria-pressed={use === k}
                  onClick={() => setUse(k)}
                  className={`min-h-9 rounded-full border px-3.5 text-sm font-semibold transition-colors touch-wide:min-h-11 ${use === k ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink hover:bg-ground'}`}
                >
                  {k ? tx(DOOR_USE_LABEL[k]) : tx('All')}
                </button>
              ))}
            </div>
            {roomId && real.isError ? <LoadError what="the room’s day" onRetry={() => void real.refetch()} /> : null}
            <ul className={`grid gap-5 ${portrait ? 'grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2'}`} aria-label={tx('Door screen templates')}>
              {shownTemplates.map((t, i) => {
                const isDefault = t === def;
                // The default leads, twice the size (landscape, when it is first).
                const hero = isDefault && i === 0 && !portrait;
                return (
                  <li key={t} className={`flex flex-col gap-2.5 rounded-2xl p-3 ${hero ? 'sm:col-span-2' : ''} ${isDefault ? 'bg-brand/5 ring-[3px] ring-brand' : 'bg-surface ring-1 ring-line'}`} data-template-card={t}>
                    {shown ? (
                      <TabletFrame orientation={orientation} label={tx('{name} preview', { name: tx(DOOR_TEMPLATE_INFO[t].label) })} className={hero ? 'mx-auto max-w-4xl' : ''}>
                        <LazyDoorScreen status={shown} online readOnly template={t} orientation={orientation} weather={!roomId && siteWeatherOn && !weatherOff.has(t) ? SAMPLE_DOOR_WEATHER : null} />
                      </TabletFrame>
                    ) : (
                      <div className="grid aspect-[16/10] place-items-center rounded-xl border border-line text-sm text-ink-2">{tx('Loading…')}</div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">
                          {tx(DOOR_TEMPLATE_INFO[t].label)}
                          {isDefault ? <span className="ms-2 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-bold text-brand">{tx('Default')}</span> : null}
                        </p>
                        <p className="text-xs text-ink-2">{tx(DOOR_TEMPLATE_INFO[t].hint)}</p>
                        <p className="mt-1.5 flex flex-wrap gap-1.5">
                          <span className="sr-only">{tx('Best for:')}{' '}</span>
                          {DOOR_TEMPLATE_INFO[t].bestFor.map((k) => (
                            <span key={k} className="rounded-full bg-ground px-2 py-0.5 text-xs font-medium text-ink">
                              {tx(DOOR_USE_LABEL[k])}
                            </span>
                          ))}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5" data-template-weather>
                      <span id={`weather-${t}`} className="text-sm font-medium text-ink">
                        {tx('Show the weather')}
                        {siteWeatherOn ? null : <span className="block text-xs font-normal text-ink-2">{tx('Off for the whole site')}</span>}
                      </span>
                      <Toggle
                        on={!weatherOff.has(t)}
                        onChange={() => setWeather.mutate({ template: t, on: weatherOff.has(t) })}
                        label={tx('Show the weather on {name}', { name: tx(DOOR_TEMPLATE_INFO[t].label) })}
                        describedBy={`weather-${t}`}
                        disabled={setWeather.isPending}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={isDefault || setDefault.isPending}
                      onClick={() => setDefault.mutate(t)}
                      aria-label={isDefault ? tx('{name} is used for all rooms', { name: tx(DOOR_TEMPLATE_INFO[t].label) }) : tx('Use {name} for all rooms', { name: tx(DOOR_TEMPLATE_INFO[t].label) })}
                      className="mt-auto min-h-10 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:cursor-default disabled:border-brand/30 disabled:bg-brand/5 disabled:text-brand touch-wide:min-h-11"
                    >
                      {isDefault ? tx('Used for all rooms') : tx('Use for all rooms')}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="card card-pad space-y-3" aria-labelledby="door-rooms-heading">
            <div>
              <h2 id="door-rooms-heading" className="eyebrow mb-1">
                {tx('Rooms')}</h2>
              <p className="text-sm text-ink-2">{tx('A room follows the default, or has its own template. Its door screens change within seconds.')}</p>
            </div>
            {data.rooms.length ? (
              <div className="table-scroll overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm">
                  <thead>
                    <tr className="border-b border-line text-start text-xs uppercase tracking-wide text-ink-2">
                      <th scope="col" className="py-2 pe-3 font-semibold">{tx('Building')}</th>
                      <th scope="col" className="py-2 pe-3 font-semibold">{tx('Room')}</th>
                      <th scope="col" className="py-2 pe-3 font-semibold">{tx('Shows now')}</th>
                      <th scope="col" className="py-2 font-semibold">{tx('Change')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rooms.map((r) => (
                      <tr key={r.id} className="border-b border-line last:border-0" data-room-row={r.id}>
                        <td className="py-2 pe-3 text-ink-2" dir="auto">{r.buildingName}</td>
                        <td className="py-2 pe-3 font-medium text-ink" dir="auto">{r.name}</td>
                        <td className="py-2 pe-3 text-ink">
                          <span data-room-shows>{tx(DOOR_TEMPLATE_INFO[normalizeTemplate(r.doorTemplate ?? def)].label)}</span>
                          {r.doorTemplate ? null : <span className="text-ink-2">{' '}{tx('(default)')}</span>}
                        </td>
                        <td className="py-2">
                          <select
                            aria-label={tx('Template for {name}', { name: r.name })}
                            value={r.doorTemplate ?? ''}
                            disabled={setRoom.isPending}
                            onChange={(e) => setRoom.mutate({ roomId: r.id, template: e.target.value || null })}
                            className={fieldClass(false, 'min-h-9 w-full max-w-xs py-1')}
                          >
                            <option value="">{tx('Default ({name})', { name: tx(DOOR_TEMPLATE_INFO[def].label) })}</option>
                            {DOOR_TEMPLATES.map((t) => (
                              <option key={t} value={t}>
                                {tx(DOOR_TEMPLATE_INFO[t].label)}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-ink-2">
                <Phrase
                  text={tx('No rooms yet. Add them in {link}.')}
                  parts={{
                    link: (
                      <Link to="/admin/rooms" className="font-semibold text-brand hover:underline">
                        {tx('Manage rooms')}
                      </Link>
                    ),
                  }}
                />
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
