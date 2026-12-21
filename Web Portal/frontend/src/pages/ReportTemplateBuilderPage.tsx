import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { MONTHLY_REPORT_KEYS, TEMPLATE_LIMITS, monthlyReportsApi, type ReportTemplate, type TemplateLang, type TemplateSection } from '../api/monthly-reports';
import { SectionEditor } from '../components/monthly-reports/SectionEditor';
import { TemplatePreview } from '../components/monthly-reports/FieldPreview';
import { ADD_BUTTON, PlusMark } from '../components/monthly-reports/FieldEditor';
import { AnnounceProvider } from '../components/monthly-reports/announce';
import { cleanSections, copySection, firstProblem, move, newSection, type Problem } from '../components/monthly-reports/template-draft';
import { Badge } from '../components/ui/Badge';
import { Breadcrumbs } from '../components/ui/Breadcrumbs';
import { Button } from '../components/ui/Button';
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
const draftOf = (tpl: ReportTemplate): Draft => ({ name: tpl.name, lang: tpl.lang, sections: tpl.sections });
const sameDraft = (a: Draft, b: Draft) => a.name.trim() === b.name.trim() && a.lang === b.lang && JSON.stringify(cleanSections(a.sections)) === JSON.stringify(cleanSections(b.sections));

/**
 * Monthly reports → a template (administrators): its sections and fields — add, move up or down (buttons, so the
 * keyboard can), duplicate, delete — each field's settings for its type, a live preview in the template's language,
 * and its versions. Saving makes a new version; "Apply to reports still in Draft or Pending" (off unless ticked) gives
 * this month's unfinished reports the new version too, otherwise it applies from the next report opened.
 */
export function ReportTemplateBuilderPage() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const api = monthlyReportsApi(apiClient);
  const ids = { name: useId(), lang: useId(), apply: useId(), problem: useId() };
  const q = useQuery({ queryKey: MONTHLY_REPORT_KEYS.template(id), queryFn: () => api.template(id) });
  const versions = useQuery({ queryKey: MONTHLY_REPORT_KEYS.versions(id), queryFn: () => api.templateVersions(id) });
  const options = useQuery({ queryKey: MONTHLY_REPORT_KEYS.options, queryFn: () => api.options(), staleTime: 60_000 });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState<Draft | null>(null);
  const [applyToOpen, setApplyToOpen] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Another template opened in the same page: start again from its saved copy.
  useEffect(() => {
    setDraft(null);
    setBase(null);
    setProblem(null);
    setNotice(null);
  }, [id]);
  useEffect(() => {
    if (q.data && q.data.id === id && !draft) {
      setDraft(draftOf(q.data));
      setBase(draftOf(q.data));
    }
  }, [q.data, draft]);

  const save = useMutation({
    mutationFn: (d: Draft) => api.updateTemplate(id, { name: d.name.trim(), lang: d.lang, sections: cleanSections(d.sections), applyToOpen }),
    onSuccess: ({ template, applied }) => {
      qc.setQueryData(MONTHLY_REPORT_KEYS.template(id), template);
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.templates });
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.versions(id) });
      setDraft(draftOf(template));
      setBase(draftOf(template));
      setApplyToOpen(false);
      const saved = t('Saved as version {n}.', { n: template.version });
      setNotice(applyToOpen ? `${saved} ${plural(applied, { one: '{count} report in Draft or Pending now uses it.', other: '{count} reports in Draft or Pending now use it.' })}` : saved);
    },
    onError: (err) => setProblem({ text: problemOf(err) }),
  });

  const names = new Map((options.data?.people ?? []).map((p) => [p.id, p.name]));
  const tpl = q.data;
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

  const onSave = () => {
    if (!draft) return;
    setNotice(null);
    const found = firstProblem(draft.name, draft.sections);
    setProblem(found);
    if (found) {
      const at = found.fieldId ?? found.sectionId;
      if (at) document.querySelector(`[data-field-editor="${at}"], [data-section-editor="${at}"]`)?.scrollIntoView?.({ block: 'center' });
      return;
    }
    save.mutate(draft);
  };

  const setSections = (sections: TemplateSection[]) => setDraft((d) => (d ? { ...d, sections } : d));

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
            {tpl.status === 'ARCHIVED' ? <Badge tone="warning">{t('Archived')}</Badge> : null}
          </div>
          {notice ? <p role="status" className="mb-3 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-ink">{notice}</p> : null}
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
              <ol aria-label={t('Sections')} className="flex flex-col gap-3">
                {draft.sections.map((s, i) => (
                  <SectionEditor
                    key={s.id}
                    section={s}
                    index={i}
                    count={draft.sections.length}
                    invalid={problem?.sectionId === s.id}
                    problemFieldId={problem?.fieldId}
                    onChange={(ns) => setSections(draft.sections.map((x) => (x.id === s.id ? ns : x)))}
                    onMove={(by) => setSections(move(draft.sections, i, by))}
                    onDuplicate={() => setSections([...draft.sections.slice(0, i + 1), copySection(s), ...draft.sections.slice(i + 1)])}
                    onDelete={() => setSections(draft.sections.filter((x) => x.id !== s.id))}
                  />
                ))}
              </ol>
              <div>
                <button type="button" className={`${ADD_BUTTON} h-12 w-full border-dashed`} disabled={draft.sections.length >= TEMPLATE_LIMITS.sections} onClick={() => setSections([...draft.sections, newSection()])}>
                  <PlusMark />
                  {t('Add section')}
                </button>
              </div>
              <div className="sticky bottom-0 z-10 flex flex-col gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-lift backdrop-blur">
                {problem ? <p id={ids.problem} role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem.text}</p> : null}
                <div className="flex flex-wrap items-center gap-3">
                  <label htmlFor={ids.apply} className="inline-flex min-h-10 flex-1 items-center gap-2 text-sm text-ink">
                    <input id={ids.apply} type="checkbox" className="h-4 w-4 accent-brand" checked={applyToOpen} onChange={(e) => setApplyToOpen(e.target.checked)} />
                    {t('Apply to reports still in Draft or Pending')}
                  </label>
                  {dirty ? <span className="text-xs text-ink-2">{t('Unsaved changes')}</span> : null}
                  <Button onClick={onSave} loading={save.isPending} shortcut="save">{t('Save template')}</Button>
                </div>
                <p className="text-xs text-ink-2">{t('Reports already submitted keep the version they were written in. Without the tick, the change applies from the next report that opens.')}</p>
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
                  <ol className="divide-y divide-line" data-template-versions>
                    {versions.data.map((v) => (
                      <li key={v.version} className="flex flex-wrap items-baseline gap-x-2 py-1.5 text-sm">
                        <span className="font-medium text-ink">{t('Version {n}', { n: v.version })}</span>
                        <span className="text-ink-2" dir="ltr">{dateTimeText(v.createdAt)}</span>
                        {v.createdById && names.get(v.createdById) ? <span className="text-ink-2">{t('by {name}', { name: names.get(v.createdById)! })}</span> : null}
                        <span className="w-full truncate text-xs text-ink-3"><bdi>{v.name}</bdi> · {plural(v.sections.reduce((n, s) => n + s.fields.length, 0), { one: '{count} field', other: '{count} fields' })}</span>
                      </li>
                    ))}
                  </ol>
                ) : null}
              </section>
            </aside>
          </div>
        </>
      ) : null}
    </div>
    </AnnounceProvider>
  );
}
