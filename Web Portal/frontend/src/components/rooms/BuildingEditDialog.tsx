import { useId, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { ApiCompany } from '../../api/companies';
import { roomsApi, type Building, type BuildingInput } from '../../api/rooms';
import { companyZoneChoice, sortedZoneOptions, zoneHelp } from '../../lib/zone-labels';
import { problemText } from '../company/company-admin';
import { FieldLabel, fieldClass } from '../ui/Field';
import { RoomFormDialog } from './RoomFormDialog';
import { t } from '../../lib/i18n';

/** Every time zone this browser knows (picked from a list: a typed one could be misspelt). */
const ZONES: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['Asia/Muscat', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Bahrain', 'Europe/London', 'UTC'];
  } catch {
    return ['Asia/Muscat', 'Asia/Dubai', 'UTC'];
  }
})();

const BOX = 'flex min-h-10 items-center gap-2 text-sm text-ink touch-wide:min-h-11';

/**
 * 1.28 Admin › Rooms → Add building / Edit building. 1.29 (owner, 4 Dec 2026): its companies — "All companies"
 * (also ones added later) or some of them, changeable later — and a time zone that says what it is.
 */
export function BuildingEditDialog({ building, companies, onClose, onSaved }: { building: Building | null; companies: ApiCompany[]; onClose: () => void; onSaved: () => void }) {
  const id = useId();
  const [name, setName] = useState(building?.name ?? '');
  const [all, setAll] = useState(building?.companies === 'all');
  const [picked, setPicked] = useState<string[]>(() =>
    building ? (Array.isArray(building.companies) ? building.companies : [building.companyId]) : companies.length === 1 ? [companies[0]!.id] : [],
  );
  const [timeZone, setTimeZone] = useState(building?.timeZone ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  // The offsets and "now" are read once, when the dialog opens.
  const [now] = useState(() => new Date());
  const zones = useMemo(() => sortedZoneOptions(ZONES, now), [now]);
  const save = useMutation({
    mutationFn: (input: BuildingInput) => roomsApi(apiClient).admin.saveBuilding(input, building?.id),
    onSuccess: onSaved,
  });

  // An archived company is offered only while the building is still in it.
  const offered = companies.filter((c) => c.status !== 'ARCHIVED' || picked.includes(c.id));
  const chosen = all ? offered : offered.filter((c) => picked.includes(c.id));
  const companyZone = companyZoneChoice((chosen.length ? chosen : offered).map((c) => ({ name: c.name, timeZone: c.effective.timeZone })), now);

  function submit() {
    const ids = offered.filter((c) => picked.includes(c.id)).map((c) => c.id);
    const why = !name.trim() ? t('Give the building a name.') : !all && !ids.length ? t('Pick at least one company for the building.') : null;
    setProblem(why);
    if (!why) save.mutate({ companies: all ? 'all' : ids, name: name.trim(), timeZone: timeZone.trim() || null });
  }
  const toggle = (cid: string, on: boolean) => setPicked(on ? [...picked, cid] : picked.filter((x) => x !== cid));
  const error = problem ?? (save.isError ? problemText(save.error, t('Couldn’t save the building. Please try again.')) : null);
  return (
    <RoomFormDialog title={building ? t('Edit building') : t('Add building')} saving={save.isPending} error={error} onSubmit={submit} onClose={onClose}>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-n`} required>
          {t('Building name')}</FieldLabel>
        <input id={`${id}-n`} dir="auto" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={fieldClass(false, 'w-full')} />
      </div>
      <fieldset className="space-y-1" aria-describedby={`${id}-ch`}>
        <legend className="text-sm font-medium text-ink">
          {t('Companies')} <span className="text-danger" aria-hidden="true">*</span>
        </legend>
        <p id={`${id}-ch`} className="text-xs text-ink-2">
          {t('Staff of these companies can book the rooms in this building.')}</p>
        <label className={BOX}>
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="h-4 w-4 accent-brand" />
          <span>
            {t('All companies')} <span className="text-ink-2">{t('(also ones added later)')}</span>
          </span>
        </label>
        <div className="ms-6 grid gap-x-4 sm:grid-cols-2">
          {offered.map((c) => (
            <label key={c.id} className={`${BOX} ${all ? 'text-ink-2' : ''}`}>
              <input type="checkbox" checked={all || picked.includes(c.id)} disabled={all} onChange={(e) => toggle(c.id, e.target.checked)} className="h-4 w-4 accent-brand" />
              <span dir="auto" className="[overflow-wrap:anywhere]">{c.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-t`}>{t('Time zone')}</FieldLabel>
        <select id={`${id}-t`} value={timeZone} onChange={(e) => setTimeZone(e.target.value)} aria-describedby={`${id}-th`} className={fieldClass(false, 'w-full')}>
          <option value="">{companyZone.label}</option>
          {zones.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </select>
        <p id={`${id}-th`} className="text-xs text-ink-2">
          {timeZone ? zoneHelp(timeZone, now) : companyZone.help}
        </p>
      </div>
    </RoomFormDialog>
  );
}
