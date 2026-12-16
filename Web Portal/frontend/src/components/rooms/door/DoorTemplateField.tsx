import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../api/client';
import { roomsApi, ROOMS_KEY, type DoorCompany } from '../../../api/rooms';
import { DOOR_TEMPLATES, DOOR_TEMPLATE_INFO, isDoorTemplate, normalizeTemplate, type DoorTemplate } from './door-templates';
import { LazyDoorScreen, TabletFrame } from './DoorPreviewFrame';
import { PreviewStateSwitch, type PreviewState } from './PreviewStateSwitch';
import { sampleDoorStatus } from './sample-status';
import { t as tx } from '../../../lib/i18n';

/**
 * Door screen templates (Dec 2026): the room's Edit dialog → Door screen tab — "Default (…)" or the room's own
 * template. Picture cards (5 Dec 2026, owner): every choice is a card with a live preview of a sample room, the same
 * previews as Settings → Door screens. Plain radios underneath, so arrow keys and screen readers work as a normal
 * radio group.
 *
 * 1.34.0 (owner): bigger previews (two to a row), an "In use" / "Free" switch to see both states, the chosen card
 * clearly marked (a thick brand outline and "✓ Chosen" in words), a few words on each; the previews wear the
 * building's company logo (`brand`), as the room's screens will.
 */
export function DoorTemplateField({ value, onChange, brand = null }: { value: string | null; onChange: (v: string | null) => void; brand?: DoorCompany | null }) {
  const id = useId();
  const q = useQuery({ queryKey: [...ROOMS_KEY, 'door-templates'], queryFn: () => roomsApi(apiClient).admin.doorTemplates(), staleTime: 60_000 });
  const def = normalizeTemplate(q.data?.default);
  const own = isDoorTemplate(value) ? value : '';
  const [state, setState] = useState<PreviewState>('BUSY');
  const sample = useMemo(() => sampleDoorStatus(state, new Date(), 'Asia/Muscat', brand), [state, brand]);
  const choices: Array<{ key: string; template: DoorTemplate; label: string; short: string }> = [
    { key: '', template: def, label: tx('Default ({name})', { name: tx(DOOR_TEMPLATE_INFO[def].label) }), short: tx('Follows System Settings → Door screens.') },
    ...DOOR_TEMPLATES.map((t) => ({ key: t, template: t, label: tx(DOOR_TEMPLATE_INFO[t].label), short: tx(DOOR_TEMPLATE_INFO[t].short) })),
  ];
  return (
    <div className="flex flex-col gap-3" role="radiogroup" aria-labelledby={`${id}-legend`}>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p id={`${id}-legend`} className="text-sm font-semibold text-ink">
            {tx('Screen template')}</p>
          <p className="text-xs text-ink-2">{tx('Previews show a sample room. The room’s door screens change within seconds after you save.')}</p>
        </div>
        <PreviewStateSwitch value={state} onChange={setState} />
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-template-choices>
        {choices.map((c) => {
          const checked = own === c.key;
          const base = `${id}-${c.key || 'default'}`;
          return (
            <li key={c.key || 'default'}>
              <label
                className={`relative flex h-full cursor-pointer flex-col gap-2.5 rounded-2xl p-2.5 transition-[box-shadow,background-color] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${checked ? 'bg-brand/5 ring-[3px] ring-brand' : 'bg-surface ring-1 ring-line hover:bg-ground'}`}
                data-template-card={c.key || 'default'}
                data-chosen={checked ? 'yes' : undefined}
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
                <TabletFrame label={tx('{name} preview', { name: c.label })}>
                  <LazyDoorScreen status={sample} online readOnly template={c.template} orientation="landscape" />
                </TabletFrame>
                <span className="flex items-start justify-between gap-2 px-0.5">
                  <span className="min-w-0">
                    <span id={`${base}-name`} className="block text-sm font-semibold text-ink">
                      {c.label}
                    </span>
                    <span id={`${base}-hint`} className="block text-xs leading-snug text-ink-2">
                      {c.short}
                    </span>
                  </span>
                  {checked ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-2.5 py-1 text-xs font-bold text-white">
                      <span aria-hidden="true">✓</span> {tx('Chosen')}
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
