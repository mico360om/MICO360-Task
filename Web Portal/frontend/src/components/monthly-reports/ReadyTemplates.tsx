import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { MONTHLY_REPORT_KEYS, READY_KEYS, monthlyReportsApi, type ReadyKey, type ReadyTemplate, type TemplateLang } from '../../api/monthly-reports';
import { ApiError } from '../../lib/api-client';
import { currentLang, plural, t } from '../../lib/i18n';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { Segmented } from '../ui/Segmented';
import { fieldClass } from '../ui/Field';
import { TemplateDialog } from './TemplateDialog';

const problemOf = (err: unknown) => (err instanceof ApiError && err.message && !/^Request failed/.test(err.message) ? err.message : t('Please try again.'));
/** Letters compared as people type them: no capitals, accents or Arabic vowel marks, and every alef alike. */
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
/** Every word looked for is in the template's name, its description or one of its sections. */
function matches(r: ReadyTemplate, find: string): boolean {
  const words = plain(find).split(/\s+/).filter(Boolean);
  const text = plain([r.name, r.about, ...r.sections.map((s) => s.title)].join(' '));
  return words.every((w) => text.includes(w));
}
const fieldCount = (r: ReadyTemplate) => r.sections.reduce((n, s) => n + s.fields.length, 0);

/**
 * "Ready-made templates" (owner, 21 Dec 2026): complete report forms (24 since 25 Dec 2026) in English or Arabic, with a preview and an
 * Import each, and Import all. An imported one is published at once and can be assigned with no editing; one
 * imported again is a second copy, and nothing that exists is ever changed.
 */
export function ReadyTemplates({ startOpen, onNotice }: { startOpen: boolean; onNotice: (text: string) => void }) {
  const qc = useQueryClient();
  const api = monthlyReportsApi(apiClient);
  const [open, setOpen] = useState(startOpen);
  const [lang, setLang] = useState<TemplateLang>(currentLang() === 'ar' ? 'ar' : 'en');
  const [find, setFind] = useState('');
  const [preview, setPreview] = useState<ReadyKey | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const q = useQuery({ queryKey: MONTHLY_REPORT_KEYS.ready(lang), queryFn: () => api.readyTemplates(lang), enabled: open });
  const run = useMutation({
    mutationFn: (keys: readonly ReadyKey[]) => api.importReady({ keys: [...keys], lang, ...(keys.length > 1 ? { missingOnly: true } : {}) }),
    onMutate: () => setProblem(null),
    onSuccess: ({ made, already }) => {
      setPreview(null);
      const done = made.length === 1 ? t('{name} imported. It is published and ready to assign.', { name: made[0]!.name }) : plural(made.length, { one: '{count} template imported. It is published and ready to assign.', other: '{count} templates imported. They are published and ready to assign.' });
      onNotice([made.length ? done : '', already ? plural(already, { one: '{count} was already there and was left as it is.', other: '{count} were already there and were left as they are.' }) : ''].filter(Boolean).join(' '));
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.templates });
      void qc.invalidateQueries({ queryKey: MONTHLY_REPORT_KEYS.options });
    },
    onError: (err) => setProblem(problemOf(err)),
  });
  const list = q.data ?? [];
  const found = list.filter((r) => matches(r, find));
  const missing = list.filter((r) => r.imported === 0).length;
  const shown = list.find((r) => r.key === preview);
  const busyWith = run.isPending ? (run.variables as readonly ReadyKey[]) : [];
  return (
    <section data-ready-templates className="card card-pad mb-4" aria-labelledby="ready-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="ready-title" className="text-sm font-semibold text-ink">{t('Ready-made templates')}</h2>
          <p className="mt-0.5 text-sm text-ink-2">{t('Complete forms for every department and for projects, with risk, responsibility and performance matrices already filled in. Import one and assign it straight away; you can change it later like any other.')}</p>
        </div>
        <Button variant="secondary" size="sm" aria-expanded={open} aria-controls="ready-list" onClick={() => setOpen((v) => !v)} className="touch-wide:!min-h-11">{open ? t('Hide') : t('Show')}</Button>
      </div>
      <div id="ready-list" hidden={!open}>
        {open ? (
          <>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <Segmented label={t('Written in')} value={lang} options={[{ value: 'en', label: t('English') }, { value: 'ar', label: t('Arabic') }]} onPick={setLang} />
              <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label={t('Find a template')} placeholder={t('Find a template')} className={fieldClass(false, 'min-w-0 flex-1 basis-48 sm:max-w-xs')} />
              {/* Not while searching: it imports every template, not only the ones found. */}
              {find.trim() ? null : <Button size="sm" className="touch-wide:!min-h-11 sm:ms-auto" disabled={!q.data || missing === 0 || run.isPending} loading={busyWith.length > 1} onClick={() => run.mutate(READY_KEYS)}>
                {q.data && missing === 0 ? t('All are imported') : t('Import all')}
              </Button>}
            </div>
            {problem && !preview ? <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{problem}</p> : null}
            {q.isError ? <LoadError what={t('the ready-made templates')} onRetry={() => void q.refetch()} /> : null}
            {q.isLoading ? <div className="skeleton mt-3 h-40 rounded-xl" aria-hidden="true" /> : null}
            <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {found.map((r) => (
                <li key={r.key} data-ready={r.key} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3">
                  <div className="flex items-start gap-2">
                    <bdi className="min-w-0 flex-1 text-sm font-semibold text-ink">{r.name}</bdi>
                    {r.imported ? <Badge tone="success">{t('Imported')}</Badge> : null}
                  </div>
                  <p className="text-sm text-ink-2" lang={r.lang} dir={r.lang === 'ar' ? 'rtl' : 'ltr'}>{r.about}</p>
                  <p className="text-xs text-ink-2">
                    {plural(r.sections.length, { one: '{count} section', other: '{count} sections' })} · {plural(fieldCount(r), { one: '{count} field', other: '{count} fields' })}
                  </p>
                  <div className="mt-auto flex flex-wrap gap-2 pt-1">
                    <Button variant="secondary" size="sm" className="touch-wide:!min-h-11" aria-label={t('Preview {name}', { name: r.name })} onClick={() => { setProblem(null); setPreview(r.key); }}>{t('Preview')}</Button>
                    <Button variant="secondary" size="sm" className={`touch-wide:!min-h-11 ${r.imported ? '' : '!border-brand/40 !text-brand hover:!bg-brand/5'}`} aria-label={r.imported ? t('Import {name} again as a second copy', { name: r.name }) : t('Import {name}', { name: r.name })} loading={busyWith.length === 1 && busyWith[0] === r.key} disabled={run.isPending} onClick={() => run.mutate([r.key])}>
                      {r.imported ? t('Import again') : t('Import')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <p role="status" className="text-sm text-ink-2 empty:hidden">{list.length > 0 && found.length === 0 ? t('No template matches.') : ''}</p>
          </>
        ) : null}
      </div>
      {shown ? (
        <TemplateDialog
          title={<bdi>{shown.name}</bdi>}
          note={shown.imported ? t('Already imported. Importing it again makes a second copy; the first is not changed.') : t('Nothing is imported until you press Import.')}
          sections={shown.sections}
          lang={shown.lang}
          error={problem}
          busy={run.isPending}
          action={{ label: shown.imported ? t('Import again') : t('Import'), onClick: () => run.mutate([shown.key]) }}
          onClose={() => setPreview(null)}
        />
      ) : null}
    </section>
  );
}
