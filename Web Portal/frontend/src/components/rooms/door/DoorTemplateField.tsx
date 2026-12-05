import { useId, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../api/client';
import { roomsApi, ROOMS_KEY } from '../../../api/rooms';
import { DOOR_TEMPLATES, DOOR_TEMPLATE_INFO, isDoorTemplate, normalizeTemplate, type DoorTemplate } from './door-templates';
import { LazyDoorScreen, TabletFrame } from './DoorPreviewFrame';
import { sampleDoorStatus } from './sample-status';

/**
 * Door screen templates (Dec 2026): the room's Edit dialog → Door screen tab — "Default (…)" or the room's own
 * template. Picture cards (5 Dec 2026, owner): every choice is a card with a small live preview of a sample room, the
 * same previews as Settings → Door screens; the chosen card has a brand border and a tick. Plain radios underneath,
 * so arrow keys and screen readers work as a normal radio group.
 */
export function DoorTemplateField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const id = useId();
  const q = useQuery({ queryKey: [...ROOMS_KEY, 'door-templates'], queryFn: () => roomsApi(apiClient).admin.doorTemplates(), staleTime: 60_000 });
  const def = normalizeTemplate(q.data?.default);
  const own = isDoorTemplate(value) ? value : '';
  const sample = useMemo(() => sampleDoorStatus('BUSY'), []);
  const choices: Array<{ key: string; template: DoorTemplate; label: string; hint: string }> = [
    { key: '', template: def, label: `Default (${DOOR_TEMPLATE_INFO[def].label})`, hint: 'Follows the template chosen for all rooms in System Settings → Door screens.' },
    ...DOOR_TEMPLATES.map((t) => ({ key: t, template: t, label: DOOR_TEMPLATE_INFO[t].label, hint: DOOR_TEMPLATE_INFO[t].hint })),
  ];
  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-labelledby={`${id}-legend`}>
      <p id={`${id}-legend`} className="text-sm font-medium text-ink">
        Screen template
      </p>
      <p className="text-xs text-ink-2">Previews show a sample room. The room’s door screens change within seconds after you save.</p>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-template-choices>
        {choices.map((c) => {
          const checked = own === c.key;
          const base = `${id}-${c.key || 'default'}`;
          return (
            <li key={c.key || 'default'}>
              <label
                className={`relative flex h-full cursor-pointer flex-col gap-2 rounded-xl border p-2 transition-colors hover:bg-ground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/50 ${checked ? 'border-brand bg-brand/5 ring-2 ring-brand/20' : 'border-line bg-surface'}`}
                data-template-card={c.key || 'default'}
              >
                <input
                  type="radio"
                  name={`${id}-tpl`}
                  value={c.key}
                  checked={checked}
                  onChange={() => onChange(c.key || null)}
                  className="sr-only"
                  aria-labelledby={`${base}-name`}
                  aria-describedby={`${base}-hint`}
                />
                <TabletFrame label={`${c.label} preview`}>
                  <LazyDoorScreen status={sample} online readOnly template={c.template} orientation="landscape" />
                </TabletFrame>
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span id={`${base}-name`} className="block text-sm font-semibold text-ink">
                      {c.label}
                    </span>
                    <span id={`${base}-hint`} className="block text-xs leading-snug text-ink-2">
                      {c.hint}
                    </span>
                  </span>
                  {checked ? (
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-brand text-xs font-bold text-white" aria-hidden>
                      ✓
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
