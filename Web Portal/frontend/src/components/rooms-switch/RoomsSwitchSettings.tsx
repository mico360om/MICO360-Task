import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { systemSettingsApi } from '../../api/system-settings';
import { Toggle } from '../ui/Toggle';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { t } from '../../lib/i18n';

export const ROOMS_SETTING_KEY = 'rooms.enabled';

/**
 * Dec 2026 System Settings → "Meeting rooms: On/Off" (on unless an administrator turns it off). Off: Rooms is hidden
 * for everyone — administrators too — and door screens show that rooms are not in use; nothing is deleted, and turning
 * it on again brings everything back. Turning it off asks first. This switch itself always stays here.
 */
export function RoomsSwitchSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-settings'], queryFn: () => systemSettingsApi(apiClient).list() });
  const settings = Array.isArray(q.data) ? q.data : [];
  const on = settings.find((s) => s.key === ROOMS_SETTING_KEY)?.value !== false;
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (value: boolean) => systemSettingsApi(apiClient).set(ROOMS_SETTING_KEY, value),
    onSuccess: () => {
      setProblem(null);
      setAsking(false);
      void qc.invalidateQueries({ queryKey: ['system-settings'] });
      // The menus, pages and meeting form follow /config.
      void qc.invalidateQueries({ queryKey: ['app-config'] });
    },
    onError: () => setProblem(t('Couldn’t save the setting. Please try again.')),
  });
  return (
    <section className="card card-pad h-full" aria-labelledby="rooms-switch-heading">
      <SettingCardTitle id="rooms-switch-heading" icon="rooms">{t('Meeting rooms')}</SettingCardTitle>
      <p id="rooms-switch-hint" className="mb-4 text-sm text-ink-2">
        {t('When off, Rooms is hidden for everyone and door screens show that rooms are not in use. Nothing is deleted.')}</p>
      {problem && !asking ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
      <div className="flex items-center justify-between gap-3 border-t border-line py-3">
        <div className="text-sm font-medium text-ink">{on ? t('On') : t('Off')}</div>
        <Toggle
          on={on}
          disabled={q.isLoading || save.isPending}
          onChange={() => (on ? setAsking(true) : save.mutate(true))}
          label={t('Meeting rooms')}
          describedBy="rooms-switch-hint"
        />
      </div>
      {asking ? (
        <ConfirmDialog
          title={t('Turn off meeting rooms?')}
          confirmLabel={t('Turn off')}
          keepLabel={t('Keep it on')}
          busy={save.isPending}
          error={problem}
          onConfirm={() => save.mutate(false)}
          onClose={() => {
            setAsking(false);
            setProblem(null);
          }}
        >
          {t('Rooms will be hidden for everyone, including administrators. Door screens will show that rooms are not in use. Rooms, bookings and settings are kept, and come back when you turn it on again.')}</ConfirmDialog>
      ) : null}
    </section>
  );
}
