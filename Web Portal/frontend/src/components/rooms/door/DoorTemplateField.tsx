import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../api/client';
import { roomsApi, ROOMS_KEY } from '../../../api/rooms';
import { fieldClass } from '../../ui/Field';
import { DOOR_TEMPLATES, DOOR_TEMPLATE_INFO, isDoorTemplate, normalizeTemplate } from './door-templates';

/**
 * Door screen templates (Dec 2026): the room's Edit dialog → Door screen tab — "Default (Classic)" or the room's own
 * template; the same choice as Settings → Door screens (which shows them all as previews).
 */
export function DoorTemplateField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const id = useId();
  const q = useQuery({ queryKey: [...ROOMS_KEY, 'door-templates'], queryFn: () => roomsApi(apiClient).admin.doorTemplates(), staleTime: 60_000 });
  const def = DOOR_TEMPLATE_INFO[normalizeTemplate(q.data?.default)].label;
  const own = isDoorTemplate(value) ? value : '';
  return (
    <div className="flex flex-col gap-1.5 sm:w-80">
      <label htmlFor={`${id}-tpl`} className="text-sm font-medium text-ink">
        Screen template
      </label>
      <select id={`${id}-tpl`} value={own} onChange={(e) => onChange(e.target.value || null)} className={fieldClass(false, 'w-full')} aria-describedby={`${id}-tpl-hint`}>
        <option value="">Default ({def})</option>
        {DOOR_TEMPLATES.map((t) => (
          <option key={t} value={t}>
            {DOOR_TEMPLATE_INFO[t].label}
          </option>
        ))}
      </select>
      <p id={`${id}-tpl-hint`} className="text-xs text-ink-2">
        {own ? DOOR_TEMPLATE_INFO[own].hint : 'Follows the template chosen for all rooms in System Settings → Door screens.'}
      </p>
    </div>
  );
}
