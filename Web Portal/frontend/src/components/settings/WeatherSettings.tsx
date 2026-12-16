import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { PREFERENCES_SCOPE, preferencesApi, type DatePreferences } from '../../api/preferences';
import { usePersonWeatherPrefs } from '../weather/TopBarWeather';
import { DATE_PREFS_KEY } from '../../lib/useDatePrefs';
import type { TemperatureUnit } from '../../lib/weather';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { Segmented } from '../ui/Segmented';
import { Toggle } from '../ui/Toggle';
import { msg, t } from '../../lib/i18n';

export const WEATHER_SETTING_WORDS = {
  heading: msg('Weather'),
  show: msg('Show the weather on the top bar'),
  showHint: msg('Your company’s city, set by an administrator. Only you see this choice.'),
  unit: msg('Temperature'),
  unitHint: msg('Celsius or Fahrenheit, on the top bar.'),
} as const;

/**
 * Settings → Look & language → Weather (owner, 16 Dec 2026): the top bar's weather shown or hidden, and °C or °F —
 * the person's own, saved on their account with their other preferences.
 */
export function WeatherSettings() {
  const { shown, unit } = usePersonWeatherPrefs();
  const qc = useQueryClient();
  const save = useMutation({
    scope: PREFERENCES_SCOPE,
    mutationFn: (patch: Pick<DatePreferences, 'weatherShown' | 'temperatureUnit'>) => preferencesApi(apiClient).set(patch),
    onSuccess: (prefs) => qc.setQueryData(DATE_PREFS_KEY, prefs),
  });
  const shownNow = save.isPending && save.variables?.weatherShown !== undefined ? save.variables.weatherShown : shown;
  const unitNow: TemperatureUnit = save.isPending && save.variables?.temperatureUnit ? save.variables.temperatureUnit : unit;
  return (
    <section className="card card-pad" aria-labelledby="weather-heading" data-weather-settings>
      <SettingCardTitle id="weather-heading" icon="weather" chip={shownNow ? { text: t('On'), tone: 'success' } : { text: t('Off'), tone: 'neutral' }}>
        {t(WEATHER_SETTING_WORDS.heading)}
      </SettingCardTitle>
      <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t(WEATHER_SETTING_WORDS.show)}</div>
          <div id="settings-weather-hint" className="text-xs text-ink-2">{t(WEATHER_SETTING_WORDS.showHint)}</div>
        </div>
        <Toggle on={shownNow!} onChange={() => save.mutate({ weatherShown: !shownNow })} label={t(WEATHER_SETTING_WORDS.show)} describedBy="settings-weather-hint" disabled={save.isPending} />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t(WEATHER_SETTING_WORDS.unit)}</div>
          <div className="text-xs text-ink-2">{t(WEATHER_SETTING_WORDS.unitHint)}</div>
        </div>
        <Segmented
          label={t(WEATHER_SETTING_WORDS.unit)}
          value={unitNow}
          options={[
            { value: 'C', label: '°C' },
            { value: 'F', label: '°F' },
          ]}
          onPick={(u: TemperatureUnit) => save.mutate({ temperatureUnit: u })}
        />
      </div>
    </section>
  );
}
