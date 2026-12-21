import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { MONTHLY_REPORT_KEYS, TEMPLATE_LIMITS, monthlyReportsApi, type ReportTemplate, type TemplateLang, type TemplateSection, type TemplateVersion } from '../api/monthly-reports';
import { SectionEditor } from '../components/monthly-reports/SectionEditor';
import { TemplateDialog } from '../components/monthly-reports/TemplateDialog';
import { TemplatePreview } from '../components/monthly-reports/FieldPreview';
import { ADD_BUTTON, PlusMark } from '../components/monthly-reports/FieldEditor';
import { AnnounceProvider } from '../components/monthly-reports/announce';
import { cleanSections, copySection, firstProblem, move, newSection, type Problem } from '../components/monthly-reports/template-draft';
import { Badge } from '../components/ui/Badge';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { FieldLabel, fieldClass } from '../components/ui/Field';
import { LoadError } from '../components/ui/LoadError';
import { PageTitle } from '../components/ui/PageHeader';
import { PageProblem } from '../components/ui/PageProblem';
import { ApiError } from '../lib/api-client';
import { dateTimeText } from '../lib/day-words';
import { plural, t } from '../lib/i18n';

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : err instanceof TypeError ? t('The server couldn’t be reached.') : t('Couldn’t save. Try again.'));

interface Draft {
  name: string;
  lang: TemplateLang;
  sections: TemplateSection[];
}
/** What the editor starts from: the unpublished draft when there is one, else the published version. */
const draftOf = (tpl: ReportTemplate): Draft => ({ name: (tpl.draft ?? tpl).name, lang: (tpl.draft ?? tpl).lang, sections: (tpl.draft ?? tpl).sections });
const sameDraft = (a: Draft, b: Draft) => a.name.trim() === b.name.trim() && a.lang === b.lang && JSON.stringify(cleanSections(a.sections)) === JSON.stringify(cleanSections(b.sections));

/**
 * Monthly reports → a template (administrators): its sections (dragged by their handle, or moved with the up and down
 * buttons) and fields, each field's settings for its type, and a live preview in the template's language.
 * Save draft keeps changes no report sees; Publish makes the next version, and "Apply to reports still in Draft or
 * Pending" (off unless ticked) gives this month's unfinished reports it too. Every version can be opened and restored
 * into the draft. Someone else's change is never overwritten: the server refuses (409) and the page says so.
 */
export function ReportTemplateBuilderPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const api = monthlyReportsApi(apiClient);
  const ids = { name: useId(), lang: useId(), apply: useId(), problem: useId() };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const q = useQuery({ queryKey: MONTHLY_REPORT_KEYS.template(id), queryFn: () => api.template(id) });
  const versions = useQuery({ queryKey: MONTHLY_REPORT_KEYS.versions(id), queryFn: () => api.templateVersions(id) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState<Draft | null>(null);
  const [applyToOpen, setApplyToOpen] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The change count this page was opened with: the server refuses a save made on an older one. */
  const [rev, setRev] = useState(0);
  const [clash, setClash] = useState(false);
  const [compact, setCompact] = useState(false);
  const [asking, setAsking] = useState<'publish' | 'discard' | null>(null);
  const [viewing, setViewing] = useState<TemplateVersion | null>(null);
  const take = (x: ReportTemplate) => {
    setDraft(draftOf(x));
    setBase(draftOf(x));
    setRev(x.draftRev ?? 0);
    setClash(false);
    setProblem(null);
  };

  // Another template opened in the same page: start again from its saved copy.
  useEffect(() => {
    setDraft(null);
    setBase(null);
    setProblem(null);
    setNotice(null);
    setClash(false);
    setAsking(null);
    setViewing(null);
  }, [id]);
  useEffect(() => {
    if (q.data && q.data.id === id && !draft) {
      take(q.data);
    }
  }, [q.data, draft]);

  const bodyOf = (d: Draft) => ({ rev, name: d.name.trim(), lang: d.lang, sections: cleanSections(d.sections) });
  /** Saved: the page goes on from the copy the server answered with. */
  const saved = (x: ReportTemplate, said: string) => {
    qc.setQueryData(MONTHLY_REPORT_KEYS.template(id), x);
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.templates, refetchType: 'none' });
    void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.versions(id) });
    take(x);
    setAsking(null);
    setViewing(null);
    setNotice(said);
  };
  const failed = (err: unknown) => {
    setAsking(null);
    setViewing(null);
    setClash(err instanceof ApiError && err.status === 409);
    setProblem({ text: problemOf(err) });
  };
  const save = useMutation({
    mutationFn: (d: Draft) => api.saveTemplateDraft(id, bodyOf(d)),
    onSuccess: (x) => saved(x, x.draft ? t('Draft saved. Reports use version {n} until you publish.', { n: x.version }) : t('Saved. There are no draft changes: it is the same as version {n}.', { n: x.version })),
    onError: failed,
  });
  const publish = useMutation({
    mutationFn: (d: Draft) => api.publishTemplate(id, { ...bodyOf(d), applyToOpen }),
    onSuccess: ({ template, applied }) => {
      const said = t('Published as version {n}.', { n: template.version });
      saved(template, applyToOpen ? `${said} ${plural(applied, { one: '{count} report in Draft or Pending now uses it.', other: '{count} reports in Draft or Pending now use it.' })}` : said);
      setApplyToOpen(false);
    },
    onError: failed,
  });
  const discard = useMutation({
    mutationFn: () => api.discardTemplateDraft(id, rev),
    onSuccess: (x) => saved(x, t('Draft discarded. This is version {n}, as published.', { n: x.version })),
    onError: failed,
  });
  const restore = useMutation({
    mutationFn: (version: number) => api.restoreTemplateVersion(id, version, rev),
    onSuccess: (x, version) => saved(x, t('Version {n} is now in the draft. Publish it to use it for new reports.', { n: version })),
    onError: failed,
  });
  const reload = async () => {
    const fresh = await q.refetch();
    if (fresh.data) {
      take(fresh.data);
      setNotice(t('This is the newest copy.'));
    }
  };
  const busy = save.isPending || publish.isPending || discard.isPending || restore.isPending;

  const tpl = q.data;
  const hasDraft = !!tpl?.draft;
  const dirty = !!draft && !!base && !sameDraft(draft, base);
  // Leaving the page (reload, another address, closing the tab) with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const hold = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', hold);
    return () => window.removeEventListener('beforeunload', hold);
  }, [dirty]);

  /** Checks the template first (the server's rules, in its words), then does it. */
  const checked = (go: (d: Draft) => void) => {
    if (!draft) return;
    setNotice(null);
    const found = firstProblem(draft.name, draft.sections);
    setProblem(found);
    if (found) {
      const at = found.fieldId ?? found.sectionId;
      if (at) document.querySelector(`[data-field-editor="${at}"], [data-section-editor="${at}"]`)?.scrollIntoView?.({ block: 'center' });
      return;
    }
    go(draft);
  };

  const setSections = (sections: TemplateSection[]) => setDraft((d) => (d ? { ...d, sections } : d));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id || !draft) return;
    const at = (x: string | number) => draft.sections.findIndex((s) => s.id === x);
    if (at(active.id) >= 0 && at(over.id) >= 0) setSections(arrayMove(draft.sections, at(active.id), at(over.id)));
  };
  const sectionName = (x: string | number) => {
    const i = draft?.sections.findIndex((s) => s.id === x) ?? -1;
    const title = draft?.sections[i]?.title.trim();
    return title ? `“${title}”` : t('section {n}', { n: i + 1 });
  };
  const place = (x: string | number) => (draft?.sections.findIndex((s) => s.id === x) ?? 0) + 1;
  const announcements = {
    onDragStart: ({ active }: { active: { id: string | number } }) => t('Picked up {name}. Use the arrow keys to move it, Space to drop it, Escape to cancel.', { name: sectionName(active.id) }),
    onDragOver: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) => (over ? t('{name} moved to position {n} of {count}.', { name: sectionName(active.id), n: place(over.id), count: draft?.sections.length ?? 0 }) : undefined),
    onDragEnd: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) => t('{name} moved to position {n} of {count}.', { name: sectionName(active.id), n: place(over?.id ?? active.id), count: draft?.sections.length ?? 0 }),
    onDragCancel: ({ active }: { active: { id: string | number } }) => t('{name} stays where it was.', { name: sectionName(active.id) }),
  };

  return (
    <AnnounceProvider>
    <div className="mx-auto w-full max-w-7xl" data-template-builder>
      <Breadcrumbs items={[{ label: t('Monthly reports setup'), to: '/admin/monthly-reports' }, { label: tpl ? <bdi>{tpl.name}</bdi> : t('Template') }]} className="mb-2" />
      {q.isError ? (
        q.error instanceof ApiError && q.error.status === 404 ? <PageProblem title={t('This template isn’t here.')} message={t('It may have been deleted, or the link is wrong.')} backTo="/admin/monthly-reports" backLabel={t('Back to Monthly reports setup')} /> : <LoadError what={t('the template')} onRetry={() => void q.refetch()} />
      ) : null}
      {q.isLoading ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" aria-hidden="true">
          <div className="flex flex-col gap-4">
            <div className="skeleton h-24 rounded-xl" />
            <div className="skeleton h-64 rounded-xl" />
          </div>
          <div className="skeleton hidden h-80 rounded-xl lg:block" />
        </div>
      ) : null}
      {tpl && draft ? (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <PageTitle title={<bdi>{draft.name.trim() || tpl.name}</bdi>} />
            <Badge tone="neutral">{t('Version {n}', { n: tpl.version })}</Badge>
            {tpl.status === 'ARCHIVED' ? <Badge tone="warning">{t('Not active')}</Badge> : null}
            {hasDraft ? <Badge tone="info">{t('Draft changes')}</Badge> : null}
          </div>
          {notice ? <p role="status" className="mb-3 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-ink">{notice}</p> : null}
          {hasDraft ? (
            <div data-draft-banner className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-info/30 bg-info-soft px-3 py-2 text-sm text-ink">
              <p className="min-w-0 flex-1 basis-64">
                {tpl.draftBy ? t('You are editing a draft, last saved by {name} on {when}.', { name: tpl.draftBy, when: dateTimeText(tpl.draft!.at) }) : t('You are editing a draft, last saved on {when}.', { when: dateTimeText(tpl.draft!.at) })}{' '}
                {t('Reports use version {n} until you publish.', { n: tpl.version })}
              </p>
              <Button variant="secondary" size="sm" className="touch-wide:!min-h-11" disabled={busy} onClick={() => setAsking('discard')}>{t('Discard draft')}</Button>
            </div>
          ) : null}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="flex min-w-0 flex-col gap-4">
              <section className="card card-pad grid gap-3 sm:grid-cols-[1fr_auto]" aria-label={t('Template details')}>
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor={ids.name} required>{t('Template name')}</FieldLabel>
                  <input id={ids.name} value={draft.name} maxLength={TEMPLATE_LIMITS.name} dir="auto" onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={fieldClass(false)} />
                </div>
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor={ids.lang}>{t('Written in')}</FieldLabel>
                  <select id={ids.lang} value={draft.lang} onChange={(e) => setDraft({ ...draft, lang: e.target.value as TemplateLang })} className={fieldClass(false)}>
                    <option value="en">{t('English')}</option>
                    <option value="ar">{t('Arabic')}</option>
                  </select>
                </div>
              </section>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-ink-2">{t('Drag a section by its handle, or use the arrow buttons.')}</p>
                <Button variant="secondary" size="sm" className="touch-wide:!min-h-11" aria-pressed={compact} onClick={() => setCompact((v) => !v)}>{compact ? t('Show the fields') : t('Show titles only')}</Button>
              </div>
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={{ announcements }}>
              <SortableContext items={draft.sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
              <ol aria-label={t('Sections')} className="flex flex-col gap-3">
                {draft.sections.map((s, i) => (
                  <SectionEditor
                    key={s.id}
                    section={s}
                    index={i}
                    count={draft.sections.length}
                    invalid={problem?.sectionId === s.id}
                    compact={compact}
                    problemFieldId={problem?.fieldId}
                    onChange={(ns) => setSections(draft.sections.map((x) => (x.id === s.id ? ns : x)))}
                    onMove={(by) => setSections(move(draft.sections, i, by))}
                    onDuplicate={() => setSections([...draft.sections.slice(0, i + 1), copySection(s), ...draft.sections.slice(i + 1)])}
                    onDelete={() => setSections(draft.sections.filter((x) => x.id !== s.id))}
                  />
                ))}
              </ol>
              </SortableContext>
              </DndContext>
              <div>
                <button type="button" className={`${ADD_BUTTON} h-12 w-full border-dashed`} disabled={draft.sections.length >= TEMPLATE_LIMITS.sections} onClick={() => setSections([...draft.sections, newSection()])}>
                  <PlusMark />
                  {t('Add section')}
                </button>
              </div>
              <div className="sticky bottom-0 z-10 flex flex-col gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-lift backdrop-blur">
                {problem ? (
                  <div id={ids.problem} role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                    <p className="min-w-0 flex-1 basis-60">{problem.text}</p>
                    {clash ? <Button variant="secondary" size="sm" className="touch-wide:!min-h-11" loading={q.isFetching} onClick={() => void reload()}>{t('Reload the newest copy')}</Button> : null}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 basis-44 text-xs text-ink-2">{dirty ? t('Unsaved changes') : hasDraft ? t('The draft is saved, not published.') : t('Everything is published.')}</p>
                  <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => checked((d) => save.mutate(d))} loading={save.isPending} disabled={!dirty || busy} shortcut="save">{t('Save draft')}</Button>
                  <Button className="flex-1 sm:flex-none" onClick={() => checked(() => setAsking('publish'))} disabled={busy}>{t('Publish')}</Button>
                </div>
              </div>
            </div>
            <aside className="flex min-w-0 flex-col gap-4">
              <section className="card card-pad lg:sticky lg:top-20" aria-labelledby="tpl-preview-title">
                <h2 id="tpl-preview-title" className="mb-3 text-sm font-semibold text-ink">{t('Preview')}</h2>
                <TemplatePreview sections={draft.sections} lang={draft.lang} />
              </section>
              <section className="card card-pad" aria-labelledby="tpl-versions-title">
                <h2 id="tpl-versions-title" className="mb-2 text-sm font-semibold text-ink">{t('Versions')}</h2>
                {versions.isError ? <LoadError what={t('the versions')} onRetry={() => void versions.refetch()} /> : null}
                {versions.isLoading ? <div className="skeleton h-16 rounded-lg" aria-hidden="true" /> : null}
                {versions.data ? (
                  <ol className="divide-y divide-line" data-template-versions aria-label={t('Versions')}>
                    {versions.data.map((v) => (
                      <li key={v.version} className="flex items-center gap-2 py-2 text-sm">
                        <div className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="font-medium text-ink">{t('Version {n}', { n: v.version })}</span>
                          {v.version === tpl.version ? <Badge tone="success">{t('In use')}</Badge> : null}
                        </span>
                        <span className="block text-xs text-ink-2"><bdi>{dateTimeText(v.createdAt)}</bdi>{v.createdBy ? <> · {t('by {name}', { name: v.createdBy })}</> : null}</span>
                        <span className="block truncate text-xs text-ink-2"><bdi>{v.name}</bdi> · {plural(v.sections.reduce((n, s) => n + s.fields.length, 0), { one: '{count} field', other: '{count} fields' })}</span>
                        </div>
                        <Button variant="secondary" size="sm" className="touch-wide:!min-h-11" aria-label={t('Open version {n}', { n: v.version })} onClick={() => setViewing(v)}>{t('Open')}</Button>
                      </li>
                    ))}
                  </ol>
                ) : null}
              </section>
            </aside>
          </div>
          {asking === 'publish' ? (
            <ConfirmDialog
              title={t('Publish this template?')}
              tone="primary"
              confirmLabel={t('Publish')}
              keepLabel={t('Cancel')}
              busy={publish.isPending}
              onConfirm={() => publish.mutate(draft)}
              onClose={() => setAsking(null)}
            >
              <p>{t('It becomes version {n}. New reports use it. Reports already submitted or approved keep the version they were written in and don’t change.', { n: tpl.version + 1 })}</p>
              <label htmlFor={ids.apply} className="mt-3 flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-ink">
                <input id={ids.apply} type="checkbox" className="h-4 w-4 shrink-0 accent-brand" checked={applyToOpen} onChange={(e) => setApplyToOpen(e.target.checked)} />
                {t('Apply to reports still in Draft or Pending')}
              </label>
            </ConfirmDialog>
          ) : null}
          {asking === 'discard' ? (
            <ConfirmDialog title={t('Discard the draft?')} confirmLabel={t('Discard draft')} busy={discard.isPending} onConfirm={() => discard.mutate()} onClose={() => setAsking(null)}>
              {t('The changes in the draft are lost, and the template goes back to version {n}. No report changes.', { n: tpl.version })}
            </ConfirmDialog>
          ) : null}
          {viewing ? (
            <TemplateDialog
              title={t('Version {n}', { n: viewing.version })}
              note={<><bdi>{viewing.name}</bdi> · <bdi>{dateTimeText(viewing.createdAt)}</bdi>{viewing.createdBy ? <> · {t('by {name}', { name: viewing.createdBy })}</> : null}</>}
              sections={viewing.sections}
              lang={viewing.lang}
              warning={viewing.version !== tpl.version || hasDraft || dirty ? (hasDraft || dirty ? t('Restoring replaces the draft changes you have now. Old versions never change.') : t('Restoring copies it into the draft. Nothing changes for reports until you publish.')) : undefined}
              action={viewing.version !== tpl.version || hasDraft || dirty ? { label: t('Restore this version'), onClick: () => restore.mutate(viewing.version) } : undefined}
              busy={restore.isPending}
              onClose={() => setViewing(null)}
            />
          ) : null}
        </>
      ) : null}
    </div>
    </AnnounceProvider>
  );
}
