import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import type { ApiCompany } from '../../api/companies';
import { roomsApi, type Building, type BuildingInput } from '../../api/rooms';
import { problemText } from '../company/company-admin';
import { FieldLabel, fieldClass } from '../ui/Field';
import { RoomFormDialog } from './RoomFormDialog';

/** Every time zone this browser knows (picked from a list: a typed one could be misspelt). */
const ZONES: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['Asia/Muscat', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Kuwait', 'Asia/Bahrain', 'Europe/London', 'UTC'];
  } catch {
    return ['Asia/Muscat', 'Asia/Dubai', 'UTC'];
  }
})();

/** 1.28 Admin › Rooms → Add building / Edit building (its company and, if it differs from the site's, its time zone). */
export function BuildingEditDialog({ building, companies, onClose, onSaved }: { building: Building | null; companies: ApiCompany[]; onClose: () => void; onSaved: () => void }) {
  const id = useId();
  const [companyId, setCompanyId] = useState(building?.companyId ?? companies[0]?.id ?? '');
  const [name, setName] = useState(building?.name ?? '');
  const [timeZone, setTimeZone] = useState(building?.timeZone ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: BuildingInput) => roomsApi(apiClient).admin.saveBuilding(input, building?.id),
    onSuccess: onSaved,
  });
  function submit() {
    const why = !name.trim() ? 'Give the building a name.' : !companyId ? 'Pick the building’s company.' : null;
    setProblem(why);
    if (!why) save.mutate({ companyId, name: name.trim(), timeZone: timeZone.trim() || null });
  }
  const error = problem ?? (save.isError ? problemText(save.error, 'Couldn’t save the building. Please try again.') : null);
  return (
    <RoomFormDialog title={building ? 'Edit building' : 'Add building'} saving={save.isPending} error={error} onSubmit={submit} onClose={onClose}>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-n`} required>
          Building name
        </FieldLabel>
        <input id={`${id}-n`} dir="auto" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={fieldClass(false, 'w-full')} />
      </div>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-c`} required>
          Company
        </FieldLabel>
        <select id={`${id}-c`} value={companyId} disabled={!!building} onChange={(e) => setCompanyId(e.target.value)} className={fieldClass(false, 'w-full')}>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <FieldLabel htmlFor={`${id}-t`}>Time zone</FieldLabel>
        <select id={`${id}-t`} value={timeZone} onChange={(e) => setTimeZone(e.target.value)} className={fieldClass(false, 'w-full')}>
          <option value="">The company’s time zone</option>
          {ZONES.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <p className="text-xs text-ink-2">Only for a building in another time zone, for example Asia/Dubai.</p>
      </div>
    </RoomFormDialog>
  );
}
