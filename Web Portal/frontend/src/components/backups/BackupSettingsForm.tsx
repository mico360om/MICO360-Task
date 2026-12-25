import { useEffect, useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { backupsApi, type BackupFrequency, type BackupSettingsValue } from '../../api/backups';
import { ApiError } from '../../lib/api-client';
import { plural, t } from '../../lib/i18n';
import { zoneName } from '../../lib/time-zone-name';
import { sizeText } from '../admin/backup-words';
import { Button } from '../ui/Button';
import { FieldLabel, fieldClass } from '../ui/Field';
import { FREQUENCIES, FREQUENCY_LABEL, hourText, scheduleSummary, weekDayName } from './backup-page-words';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const DAYS = [0, 1, 2, 3, 4, 5, 6];
/** Up to 28, so every month has the day. */
const MONTH_DAYS = Array.from({ length: 28 }, (_, d) => d + 1);
/** The server's own limits (backup-settings.ts). */
const LIMITS = { keepDaily: [1, 60], keepWeekly: [0, 52], keepManual: [1, 20], keepHourly: [1, 48], keepMonthly: [0, 24] } as const;
type CountKey = keyof typeof LIMITS;
const COUNT_KEYS = Object.keys(LIMITS) as CountKey[];
const countTexts = (s: BackupSettingsValue) => Object.fromEntries(COUNT_KEYS.map((k) => [k, String(s[k])])) as Record<CountKey, string>;

interface Props {
  saved: BackupSettingsValue;
  timeZone: string;
  /** The newest copy's size (null: no copy yet) and the free disk space, for the estimate. */
  lastCopyBytes: number | null;
  freeBytes: number | null;
  driveConnected: boolean;
}

function Switch({ id, checked, onChange, label, help }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; help?: string }) {
  return (
    <div className="flex items-start gap-3">
      <input id={id} type="checkbox" className="mt-0.5 h-5 w-5 flex-none accent-brand touch-wide:h-6 touch-wide:w-6" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={help ? `${id}-help` : undefined} />
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-ink touch-wide:inline-block touch-wide:min-h-6">
          {label}
        </label>
        {help ? (
          <p id={`${id}-help`} className="text-xs text-ink-2">
            {help}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Admin → Backups → Settings: how often, when, how many copies to keep, Google Drive and the "copy made" notice. */
export function BackupSettingsForm({ saved, timeZone, lastCopyBytes, freeBytes, driveConnected }: Props) {
  const id = useId();
  const qc = useQueryClient();
  const [form, setForm] = useState<BackupSettingsValue>(saved);
  // The counts as typed (a box may be empty for a moment).
  const [counts, setCounts] = useState<Record<CountKey, string>>(() => countTexts(saved));
  const [note, setNote] = useState<{ text: string; problem: boolean } | null>(null);
  const savedKey = JSON.stringify(saved);
  // Saved here or in another window: show what the server holds.
  useEffect(() => {
    setForm(saved);
    setCounts(countTexts(saved));
    // `saved` is a new object at every read; its contents decide.
  }, [savedKey]);

  const set = <K extends keyof BackupSettingsValue>(key: K, value: BackupSettingsValue[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setNote(null);
  };
  const countOf = (key: CountKey): number | null => {
    const text = counts[key].trim();
    const n = Number(text);
    return text && Number.isInteger(n) && n >= LIMITS[key][0] && n <= LIMITS[key][1] ? n : null;
  };
  const hourly = form.frequency === 'hourly';
  /** The hourly number is asked for, checked and counted only while copies are made every hour. */
  const isWrong = (key: CountKey) => (key !== 'keepHourly' || hourly) && countOf(key) === null;
  const valid = !COUNT_KEYS.some(isWrong);
  const chosen: BackupSettingsValue = { ...form };
  for (const key of COUNT_KEYS) chosen[key] = countOf(key) ?? form[key];
  const total = chosen.keepDaily + chosen.keepWeekly + chosen.keepMonthly + chosen.keepManual + (hourly ? chosen.keepHourly : 0);
  const needBytes = lastCopyBytes && lastCopyBytes > 0 ? total * lastCopyBytes : null;
  const tight = needBytes !== null && freeBytes !== null && needBytes > freeBytes;

  const save = useMutation({
    mutationFn: () => backupsApi(apiClient).saveSettings(chosen),
    onSuccess: () => {
      setNote({ text: t('Backup settings saved.'), problem: false });
      void qc.invalidateQueries({ queryKey: ['backups'] });
    },
    onError: (err) => setNote({ text: err instanceof ApiError && err.status < 500 && err.message ? err.message : t('The backup settings could not be saved. Try again.'), problem: true }),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) {
      setNote({ text: t('Check the numbers of copies to keep.'), problem: true });
      return;
    }
    save.mutate();
  };

  const countField = (key: CountKey, label: string) => (
    <div className="flex w-full flex-col gap-1">
      <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
      <input
        id={`${id}-${key}`}
        type="number"
        inputMode="numeric"
        dir="ltr"
        min={LIMITS[key][0]}
        max={LIMITS[key][1]}
        step={1}
        aria-invalid={isWrong(key) || undefined}
        aria-describedby={`${id}-${key}-help`}
        className={fieldClass(isWrong(key), 'w-full')}
        value={counts[key]}
        onChange={(e) => {
          setCounts((c) => ({ ...c, [key]: e.target.value }));
          setNote(null);
        }}
      />
      <p id={`${id}-${key}-help`} className={`text-xs ${isWrong(key) ? 'font-medium text-danger' : 'text-ink-2'}`}>
        {t('From {min} to {max}', { min: LIMITS[key][0], max: LIMITS[key][1] })}
      </p>
    </div>
  );

  return (
    <form onSubmit={submit} noValidate data-backup-settings>
      <div className="grid gap-x-12 gap-y-6 2xl:grid-cols-[minmax(0,46rem)_minmax(0,1fr)]">
      <div className="min-w-0">
      <Switch id={`${id}-automatic`} checked={form.automatic} onChange={(v) => set('automatic', v)} label={t('Make backups automatically')} help={t('When this is off, copies are made only with Back up now.')} />

      <fieldset disabled={!form.automatic} className="mt-4 flex flex-wrap gap-4 disabled:opacity-60">
        <legend className="sr-only">{t('When automatic backups are made')}</legend>
        <div className="flex w-full flex-col gap-1 sm:w-56">
          <FieldLabel htmlFor={`${id}-frequency`}>{t('How often')}</FieldLabel>
          <select id={`${id}-frequency`} className={fieldClass(false, 'w-full')} value={form.frequency} onChange={(e) => set('frequency', e.target.value as BackupFrequency)}>
            {FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {t(FREQUENCY_LABEL[f])}
              </option>
            ))}
          </select>
        </div>
        {form.frequency === 'weekly' ? (
          <div className="flex w-full flex-col gap-1 sm:w-56">
            <FieldLabel htmlFor={`${id}-day`}>{t('Day of the week')}</FieldLabel>
            <select id={`${id}-day`} className={fieldClass(false, 'w-full')} value={form.weekDay} onChange={(e) => set('weekDay', Number(e.target.value))}>
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {weekDayName(d)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {form.frequency === 'monthly' ? (
          <div className="flex w-full flex-col gap-1 sm:w-56">
            <FieldLabel htmlFor={`${id}-month-day`}>{t('Day of the month')}</FieldLabel>
            <select id={`${id}-month-day`} dir="ltr" className={fieldClass(false, 'w-full')} value={form.monthDay} onChange={(e) => set('monthDay', Number(e.target.value))}>
              {MONTH_DAYS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {hourly ? null : (
          <div className="flex w-full flex-col gap-1 sm:w-56">
            <FieldLabel htmlFor={`${id}-hour`}>{t('Start time ({zone} time)', { zone: zoneName(timeZone) })}</FieldLabel>
            <select id={`${id}-hour`} dir="ltr" className={fieldClass(false, 'w-full')} value={form.hour} onChange={(e) => set('hour', Number(e.target.value))}>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {hourText(h)}
                </option>
              ))}
            </select>
          </div>
        )}
      </fieldset>
      <p className="mt-2 text-sm text-ink-2" data-schedule-summary>
        {scheduleSummary(form)}
      </p>

      <h3 className="mt-5 text-sm font-semibold text-ink">{t('How many copies to keep')}</h3>
      <div className="mt-2 grid gap-4 sm:max-w-[46rem] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(13rem,1fr)]">
        {hourly ? countField('keepHourly', t('Hourly copies')) : null}
        {countField('keepDaily', t('Daily copies'))}
        {countField('keepWeekly', t('Weekly copies'))}
        {countField('keepMonthly', t('Monthly copies'))}
        {countField('keepManual', t('Copies made with Back up now'))}
      </div>
      <p className={`mt-3 rounded-lg px-3 py-2 text-sm ${tight ? 'bg-warning-soft text-warning' : 'bg-ground text-ink-2'}`} data-space-estimate role={tight ? 'alert' : undefined}>
        {needBytes === null
          ? plural(total, { one: 'The server keeps up to {count} copy. The space it needs is shown after the first copy is made.', other: 'The server keeps up to {count} copies. The space they need is shown after the first copy is made.' })
          : plural(total, { one: 'The server keeps up to {count} copy: about {size} of disk space.', other: 'The server keeps up to {count} copies: about {size} of disk space.' }, { size: sizeText(needBytes) })}{' '}
        {freeBytes !== null ? t('Free disk space now: {size}.', { size: sizeText(freeBytes) }) : null}{' '}
        {tight ? (hourly ? t('That is more than the free space: keep fewer hourly copies, or make backups less often.') : t('That is more than the free space: keep fewer copies.')) : null}
      </p>
      <p className="mt-2 text-xs text-ink-2">{t('Older copies are removed by themselves. A safety backup made before a restore is kept for 7 days and is not counted.')}</p>

      </div>
      <div className="min-w-0 space-y-4 2xl:border-s 2xl:border-line 2xl:ps-12">
        <Switch
          id={`${id}-drive`}
          checked={form.driveCopy}
          onChange={(v) => set('driveCopy', v)}
          label={t('Also send each copy to Google Drive')}
          help={driveConnected ? t('A second copy in your own Google Drive, in case the server is lost.') : t('Google Drive is not connected yet. Connect it below, then copies go there too.')}
        />
        <Switch id={`${id}-notify`} checked={form.notifySuccess} onChange={(v) => set('notifySuccess', v)} label={t('Tell administrators when a backup is made')} help={t('A failed backup is always told to administrators, by notification and email.')} />
      </div>

      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button type="submit" loading={save.isPending} className="touch-wide:!min-h-11" data-shortcut-save>
          {t('Save backup settings')}
        </Button>
        {note ? (
          <p role={note.problem ? 'alert' : 'status'} className={`text-sm font-medium ${note.problem ? 'text-danger' : 'text-success'}`}>
            {note.text}
          </p>
        ) : null}
      </div>
    </form>
  );
}
