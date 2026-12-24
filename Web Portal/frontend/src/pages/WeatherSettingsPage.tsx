import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { systemSettingsApi } from '../api/system-settings';
import { WEATHER_ADMIN_KEY, WEATHER_KEY, weatherApi, type PlaceMatch, type WeatherPlace } from '../api/weather';
import { PageHeader } from '../components/ui/PageHeader';
import { LoadError } from '../components/ui/LoadError';
import { Toggle } from '../components/ui/Toggle';
import { fieldClass } from '../components/ui/Field';
import { SettingCardTitle } from '../components/settings-hub/SettingCardTitle';
import { usePageName } from '../lib/page-meta';
import { currentLang, t } from '../lib/i18n';
import { ApiError } from '../lib/api-client';

/**
 * System Settings → Weather (owner, 16 Dec 2026): the weather on the top bar and the door screens — on or off for the
 * whole site, and the city of each company and each building. The top bar shows the picked company's city; a door
 * screen its building's, else its company's. The city search asks the server (which asks Open-Meteo's place search);
 * only the city's name and its coordinates are kept. Each door design's own switch is on the Door screens page.
 */
export const WEATHER_SETTING_KEY = 'weather.enabled';

/** "Muscat, Oman" — the name kept for a city the search found (its region only when the country is missing). */
export function placeName(m: PlaceMatch): string {
  return [m.name, m.country ?? m.region].filter(Boolean).join(', ').slice(0, 160);
}

function matchLine(m: PlaceMatch): string {
  return [m.region, m.country].filter((x) => x && x !== m.name).join(', ');
}

function problemWords(err: unknown): string {
  if (err instanceof ApiError && err.status > 0 && err.status < 600 && err.message) return err.message;
  return t('Couldn’t save that change. Please try again.');
}

/** Pick a city: type two letters or more, choose one of the places found. */
function PlacePicker({ label, onPick, onCancel }: { label: string; onPick: (p: WeatherPlace) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const id = useId();
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const lang = currentLang() === 'ar' ? 'ar' : 'en';
  const found = useQuery({ queryKey: [...WEATHER_ADMIN_KEY, 'places', q, lang], queryFn: () => weatherApi(apiClient).admin.search(q, lang), enabled: q.length >= 2, staleTime: 5 * 60_000, retry: false });
  return (
    <div className="mt-2 rounded-xl border border-line bg-ground/50 p-3" data-place-picker>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input
          id={id}
          type="search"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
          maxLength={80}
          placeholder={t('Type a city, e.g. Muscat')}
          autoComplete="off"
          className={fieldClass(false, 'min-h-10 min-w-0 flex-1')}
        />
        <button type="button" onClick={onCancel} className="min-h-10 rounded-lg px-3 text-sm font-semibold text-ink-2 hover:bg-ground hover:text-ink touch-wide:min-h-11">
          {t('Cancel')}
        </button>
      </div>
      <div aria-live="polite" className="mt-2">
        {q.length < 2 ? (
          <p className="text-xs text-ink-2">{t('Type at least two letters.')}</p>
        ) : found.isError ? (
          <p role="alert" className="text-sm text-danger">
            {found.error instanceof ApiError && found.error.message ? found.error.message : t('The city search isn’t available right now. Please try again in a moment.')}
          </p>
        ) : !found.data ? (
          <p className="text-xs text-ink-2">{t('Searching…')}</p>
        ) : found.data.length === 0 ? (
          <p className="text-sm text-ink-2">{t('No city by that name. Check the spelling or try a nearby city.')}</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface" aria-label={t('Cities found')}>
            {found.data.map((m) => (
              <li key={`${m.latitude},${m.longitude},${m.name}`}>
                <button
                  type="button"
                  onClick={() => onPick({ name: placeName(m), latitude: m.latitude, longitude: m.longitude })}
                  className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-start hover:bg-ground focus-visible:bg-ground"
                  data-place-option
                >
                  <span dir="auto" className="text-sm font-semibold text-ink">
                    {m.name}
                  </span>
                  {matchLine(m) ? (
                    <span dir="auto" className="text-xs text-ink-2">
                      {matchLine(m)}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** One company or building: its city (or what it falls back to), Change and Remove. */
function PlaceRow({ kind, id, name, sub, place, fallback }: { kind: 'company' | 'building'; id: string; name: string; sub?: string; place: WeatherPlace | null; fallback: string }) {
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const save = useMutation({
    mutationFn: (p: WeatherPlace | null) => (kind === 'company' ? weatherApi(apiClient).admin.setCompany(id, p) : weatherApi(apiClient).admin.setBuilding(id, p)),
    onSuccess: () => {
      setPicking(false);
      void qc.invalidateQueries({ queryKey: WEATHER_KEY });
    },
  });
  return (
    <li className="py-3" data-weather-row={`${kind}:${id}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p dir="auto" className="truncate font-semibold text-ink">
            {name}
            {sub ? <span className="ms-2 text-xs font-normal text-ink-2">{sub}</span> : null}
          </p>
          <p dir="auto" className={`text-sm ${place ? 'text-ink' : 'text-ink-2'}`} data-weather-place>
            {place ? place.name : fallback}
          </p>
        </div>
        <div className="flex flex-none items-center gap-2">
          <button
            type="button"
            onClick={() => setPicking((x) => !x)}
            aria-expanded={picking}
            aria-label={place ? t('Change the city of {name}', { name }) : t('Set the city of {name}', { name })}
            className="min-h-9 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink hover:bg-ground touch-wide:min-h-11"
          >
            {place ? t('Change') : t('Set city')}
          </button>
          {place ? (
            <button
              type="button"
              onClick={() => save.mutate(null)}
              disabled={save.isPending}
              aria-label={t('Remove the city of {name}', { name })}
              className="min-h-9 rounded-lg px-3 text-sm font-semibold text-ink-2 hover:bg-ground hover:text-ink disabled:opacity-50 touch-wide:min-h-11"
            >
              {t('Remove')}
            </button>
          ) : null}
        </div>
      </div>
      {save.isError ? (
        <p role="alert" className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {problemWords(save.error)}
        </p>
      ) : null}
      {picking ? <PlacePicker label={t('City of {name}', { name })} onPick={(p) => save.mutate(p)} onCancel={() => setPicking(false)} /> : null}
    </li>
  );
}

export function WeatherSettingsPage() {
  usePageName(t('Weather'));
  const qc = useQueryClient();
  const q = useQuery({ queryKey: WEATHER_ADMIN_KEY, queryFn: () => weatherApi(apiClient).admin.overview() });
  const toggle = useMutation({
    mutationFn: (on: boolean) => systemSettingsApi(apiClient).set(WEATHER_SETTING_KEY, on),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: WEATHER_KEY });
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
    },
  });
  const data = q.data;
  const on = toggle.isPending ? toggle.variables === true : data?.enabled !== false;
  return (
    <div data-page="weather-settings">
      <PageHeader
        eyebrow={
          <Link to="/admin/settings" className="tap hover:text-ink hover:underline">
            {t('System Settings')}
          </Link>
        }
        title={t('Weather')}
        subtitle={t('The weather on the top bar and the meeting room door screens.')}
      />
      {q.isError ? (
        <LoadError what="the weather settings" onRetry={() => void q.refetch()} />
      ) : !data ? (
        <p className="text-sm text-ink-2">{t('Loading…')}</p>
      ) : (
        <div className="space-y-6">
          <section className="card card-pad" aria-labelledby="weather-switch-heading">
            <SettingCardTitle level="h2" id="weather-switch-heading" icon="weather" chip={on ? { text: t('On'), tone: 'success' } : { text: t('Off'), tone: 'neutral' }}>
              {t('Weather on this site')}
            </SettingCardTitle>
            {toggle.isError ? (
              <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                {problemWords(toggle.error)}
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-4 border-t border-line pt-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">{t('Show the weather')}</div>
                <div id="weather-switch-hint" className="text-xs text-ink-2">
                  {t('On the top bar for everyone (each person may hide it) and on the door screens. Off: nowhere.')}
                </div>
              </div>
              <Toggle on={on} onChange={() => toggle.mutate(!on)} label={t('Show the weather')} describedBy="weather-switch-hint" disabled={toggle.isPending} />
            </div>
            <p className="mt-3 text-xs text-ink-2">
              {t('Weather data by Open-Meteo.com. Only a city’s coordinates are sent — never names or anything about people.')}{' '}
              <Link to="/admin/settings/door-screens" className="font-semibold text-brand hover:underline">
                {t('Each door design’s own switch is on Door screens.')}
              </Link>
            </p>
          </section>

          <section className="card card-pad" aria-labelledby="weather-companies-heading">
            <h2 id="weather-companies-heading" className="eyebrow mb-1">
              {t('Companies')}
            </h2>
            <p className="text-sm text-ink-2">{t('The top bar shows the weather of the company that is picked (else the person’s own).')}</p>
            {data.companies.length ? (
              <ul className="mt-2 divide-y divide-line">
                {data.companies.map((c) => (
                  <PlaceRow key={c.id} kind="company" id={c.id} name={c.name} place={c.place} fallback={t('No city — no weather')} />
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-ink-2">{t('No companies yet.')}</p>
            )}
          </section>

          <section className="card card-pad" aria-labelledby="weather-buildings-heading">
            <h2 id="weather-buildings-heading" className="eyebrow mb-1">
              {t('Buildings')}
            </h2>
            <p className="text-sm text-ink-2">{t('A door screen shows its building’s weather; a building without a city uses its company’s.')}</p>
            {data.buildings.length ? (
              <ul className="mt-2 divide-y divide-line">
                {data.buildings.map((b) => {
                  const company = data.companies.find((c) => c.name === b.companyName);
                  return (
                    <PlaceRow
                      key={b.id}
                      kind="building"
                      id={b.id}
                      name={b.name}
                      sub={b.companyName}
                      place={b.place}
                      fallback={company?.place ? t('Uses {company}’s city: {place}', { company: b.companyName, place: company.place.name }) : t('No city — no weather')}
                    />
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-ink-2">{t('No buildings yet. Add them in Manage rooms.')}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
