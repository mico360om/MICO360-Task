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
import { DOOR_TEMPLATES, DOOR_TEMPLATE_INFO, normalizeTemplate, type DoorTemplate } from '../components/rooms/door/door-templates';
import { sampleDoorStatus } from '../components/rooms/door/sample-status';
import type { DoorOrientation } from '../components/rooms/door/door-kit';
import { usePageName } from '../lib/page-meta';

/**
 * System Settings → Door screens (administrators; door screen templates, design 4 Dec 2026): a gallery of the 11
 * templates as live previews — a sample room (In use or Available) or a chosen room's real day — landscape or
 * portrait; "Use for all rooms" sets the site default. Below it, every room with the template its screen shows:
 * "Default (…)" or its own. Paired screens change within seconds.
 */
export const DOOR_TEMPLATES_KEY = [...ROOMS_KEY, 'door-templates'] as const;

export function DoorScreensSettingsPage() {
  usePageName('Door screens');
  const qc = useQueryClient();
  const api = roomsApi(apiClient).admin;
  const q = useQuery({ queryKey: DOOR_TEMPLATES_KEY, queryFn: () => api.doorTemplates() });
  const [orientation, setOrientation] = useState<DoorOrientation>('landscape');
  const [source, setSource] = useState<string>('sample-busy');
  const [problem, setProblem] = useState<string | null>(null);
  const roomId = source.startsWith('sample') ? null : source;
  const real = useQuery({ queryKey: [...ROOMS_KEY, 'door-preview', roomId], queryFn: () => api.doorPreview(roomId!), enabled: !!roomId, refetchInterval: 30_000 });
  const sample = useMemo(() => sampleDoorStatus(source === 'sample-free' ? 'FREE' : 'BUSY'), [source]);
  const shown: DoorStatus | null = roomId ? (real.data ?? null) : sample;
  const done = () => {
    setProblem(null);
    // The overview, the previews and Manage rooms' list (each room's own template).
    void qc.invalidateQueries({ queryKey: ROOMS_KEY });
  };
  const failed = () => setProblem('Couldn’t save the template. Please try again.');
  const setDefault = useMutation({ mutationFn: (t: DoorTemplate) => api.setDoorTemplateDefault(t), onSuccess: done, onError: failed });
  const setRoom = useMutation({ mutationFn: (v: { roomId: string; template: string | null }) => api.setRoomDoorTemplate(v.roomId, v.template), onSuccess: done, onError: failed });
  const data = q.data;
  const def = normalizeTemplate(data?.default);

  return (
    <div data-page="door-screens">
      <PageHeader eyebrow="Admin" title="Door screens" subtitle="Choose how the meeting room door screens look — for every room, or room by room." />
      <p className="mb-3 text-sm">
        <Link to="/admin/settings" className="font-semibold text-brand hover:underline">
          ← System Settings
        </Link>
      </p>
      {q.isError ? (
        <LoadError what="the door screen templates" onRetry={() => void q.refetch()} />
      ) : !data ? (
        <p className="text-sm text-ink-2">Loading…</p>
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
                  Templates
                </h2>
                <p className="text-sm text-ink-2">
                  Every room uses <span className="font-semibold text-ink">{DOOR_TEMPLATE_INFO[def].label}</span> unless it has its own below.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm font-medium text-ink">
                  Preview with
                  <select value={source} onChange={(e) => setSource(e.target.value)} className={fieldClass(false, 'min-h-9 py-1')} aria-label="Preview with">
                    <option value="sample-busy">Sample room — in use</option>
                    <option value="sample-free">Sample room — available</option>
                    {data.rooms.length ? (
                      <optgroup label="A room’s real day">
                        {data.rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} · {r.buildingName}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </label>
                <OrientationToggle value={orientation} onChange={setOrientation} />
              </div>
            </div>
            {roomId && real.isError ? <LoadError what="the room’s day" onRetry={() => void real.refetch()} /> : null}
            <ul className={`grid gap-4 ${orientation === 'portrait' ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4' : 'sm:grid-cols-2 xl:grid-cols-3'}`} aria-label="Door screen templates">
              {DOOR_TEMPLATES.map((t) => {
                const isDefault = t === def;
                return (
                  <li key={t} className={`flex flex-col gap-2 rounded-2xl border p-3 ${isDefault ? 'border-brand ring-2 ring-brand/20' : 'border-line'}`} data-template-card={t}>
                    {shown ? (
                      <TabletFrame orientation={orientation} label={`${DOOR_TEMPLATE_INFO[t].label} preview`}>
                        <LazyDoorScreen status={shown} online readOnly template={t} orientation={orientation} />
                      </TabletFrame>
                    ) : (
                      <div className="grid aspect-[16/10] place-items-center rounded-xl border border-line text-sm text-ink-2">Loading…</div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink">
                          {DOOR_TEMPLATE_INFO[t].label}
                          {isDefault ? <span className="ms-2 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-bold text-brand">Default</span> : null}
                        </p>
                        <p className="text-xs text-ink-2">{DOOR_TEMPLATE_INFO[t].hint}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isDefault || setDefault.isPending}
                      onClick={() => setDefault.mutate(t)}
                      aria-label={isDefault ? `${DOOR_TEMPLATE_INFO[t].label} is used for all rooms` : `Use ${DOOR_TEMPLATE_INFO[t].label} for all rooms`}
                      className="mt-auto min-h-10 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:cursor-default disabled:border-brand/30 disabled:bg-brand/5 disabled:text-brand [@media(pointer:coarse)]:min-h-11"
                    >
                      {isDefault ? 'Used for all rooms' : 'Use for all rooms'}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="card card-pad space-y-3" aria-labelledby="door-rooms-heading">
            <div>
              <h2 id="door-rooms-heading" className="eyebrow mb-1">
                Rooms
              </h2>
              <p className="text-sm text-ink-2">A room follows the default, or has its own template. Its door screens change within seconds.</p>
            </div>
            {data.rooms.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-2">
                      <th scope="col" className="py-2 pr-3 font-semibold">Building</th>
                      <th scope="col" className="py-2 pr-3 font-semibold">Room</th>
                      <th scope="col" className="py-2 font-semibold">Template</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rooms.map((r) => (
                      <tr key={r.id} className="border-b border-line last:border-0" data-room-row={r.id}>
                        <td className="py-2 pr-3 text-ink-2">{r.buildingName}</td>
                        <td className="py-2 pr-3 font-medium text-ink">{r.name}</td>
                        <td className="py-2">
                          <select
                            aria-label={`Template for ${r.name}`}
                            value={r.doorTemplate ?? ''}
                            disabled={setRoom.isPending}
                            onChange={(e) => setRoom.mutate({ roomId: r.id, template: e.target.value || null })}
                            className={fieldClass(false, 'min-h-9 w-full max-w-xs py-1')}
                          >
                            <option value="">Default ({DOOR_TEMPLATE_INFO[def].label})</option>
                            {DOOR_TEMPLATES.map((t) => (
                              <option key={t} value={t}>
                                {DOOR_TEMPLATE_INFO[t].label}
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
                No rooms yet. Add them in{' '}
                <Link to="/admin/rooms" className="font-semibold text-brand hover:underline">
                  Manage rooms
                </Link>
                .
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
