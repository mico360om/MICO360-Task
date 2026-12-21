import { useId, useMemo, useState } from 'react';
import { SUMMARY_PARTS, type ManagementReportDetail, type SummaryItem, type SummaryPart, type TemplateLang } from '../../../api/monthly-reports';
import { t } from '../../../lib/i18n';
import { emptySummary, partWord, preparedWithAi, sourceKey, sourceWord, type SourceOption } from '../../../lib/management-reports';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { fieldClass } from '../../ui/Field';

/** The summary editor's limits (summary-ai.ts: ITEMS_MAX × 2 items a part, EDITED_ITEM_MAX characters an item). */
export const EDIT_ITEMS_MAX = 16;
export const EDIT_ITEM_MAX = 1000;

/** Every source an item may point to: the whole report, its projects and departments, and the ones still missing. */
export function sourceOptions(d: ManagementReportDetail): SourceOption[] {
  const c = d.content;
  const out: SourceOption[] = [{ kind: 'scope', id: c.cover.scopeKey, name: c.cover.scopeName }];
  for (const r of [...c.projects, ...c.departments]) out.push({ kind: r.kind === 'PROJECT' ? 'project' : 'department', id: r.id, name: r.name });
  for (const m of c.missing) out.push({ kind: m.target.kind === 'PROJECT' ? 'project' : 'department', id: m.target.id, name: m.target.name });
  const seen = new Set<string>();
  return out.filter((o) => (seen.has(sourceKey(o)) ? false : (seen.add(sourceKey(o)), true)));
}

const langWord = (l: TemplateLang) => (l === 'ar' ? t('Written in Arabic') : t('Written in English'));

function SummaryView({ d }: { d: ManagementReportDetail }) {
  const s = d.summary;
  if (!s || d.summarySource === 'none') return <p className="text-sm text-ink-2">{t('There is no summary yet.')}</p>;
  return (
    <div className="grid gap-4 md:grid-cols-2" lang={d.summaryLang} data-summary-view>
      {SUMMARY_PARTS.map((p) => (
        <section key={p} aria-labelledby={`ms-part-${p}`} data-summary-part={p}>
          <h3 id={`ms-part-${p}`} className="mb-1.5 text-sm font-semibold text-ink">{partWord(p)}</h3>
          {(s[p] ?? []).length ? (
            <ul className="flex flex-col gap-1.5">
              {s[p].map((i, n) => (
                <li key={n} className="text-sm text-ink">
                  <span dir="auto">{i.text}</span>{' '}
                  <span className="whitespace-nowrap rounded-md bg-ground px-1.5 py-0.5 text-[11px] font-medium text-ink-2">
                    <span className="sr-only">{t('From:')} </span>
                    <bdi>{sourceWord(i.source)}</bdi>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-2">{t('Nothing to note.')}</p>
          )}
        </section>
      ))}
    </div>
  );
}

function SummaryEditor({ d, busy, error, onSave, onCancel }: { d: ManagementReportDetail; busy: boolean; error: string | null; onSave: (s: Record<SummaryPart, SummaryItem[]>) => void; onCancel: () => void }) {
  const uid = useId();
  const options = useMemo(() => sourceOptions(d), [d]);
  const scope = options[0]!;
  const [draft, setDraft] = useState<Record<SummaryPart, SummaryItem[]>>(() => {
    const base = emptySummary();
    for (const p of SUMMARY_PARTS) base[p] = (d.summary?.[p] ?? []).map((i) => ({ text: i.text, source: { ...i.source } }));
    return base;
  });
  const change = (p: SummaryPart, n: number, item: SummaryItem | null) =>
    setDraft((x) => ({ ...x, [p]: item ? x[p].map((i, k) => (k === n ? item : i)) : x[p].filter((_, k) => k !== n) }));
  const blank = SUMMARY_PARTS.some((p) => draft[p].some((i) => !i.text.trim()));
  const add = (p: SummaryPart) => setDraft((x) => ({ ...x, [p]: [...x[p], { text: '', source: { ...scope } }] }));

  return (
    <form
      className="flex flex-col gap-4"
      lang={d.summaryLang}
      data-summary-editor
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      {SUMMARY_PARTS.map((p) => (
        <fieldset key={p} className="rounded-xl border border-line p-3" data-edit-part={p}>
          <legend className="px-1 text-sm font-semibold text-ink">{partWord(p)}</legend>
          <ol className="flex flex-col gap-3">
            {draft[p].map((i, n) => {
              const textId = `${uid}-${p}-${n}-text`;
              const srcId = `${uid}-${p}-${n}-src`;
              return (
                <li key={n} className="flex flex-col gap-1.5 sm:flex-row sm:items-start">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor={textId} className="sr-only">{t('{part}: item {n}', { part: partWord(p), n: n + 1 })}</label>
                    <textarea id={textId} dir="auto" rows={2} maxLength={EDIT_ITEM_MAX} value={i.text} onChange={(e) => change(p, n, { ...i, text: e.target.value })} className={fieldClass(false, 'w-full')} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:w-64 sm:flex-none">
                    <label htmlFor={srcId} className="text-xs text-ink-2">{t('From')}</label>
                    <select
                      id={srcId}
                      value={sourceKey(i.source)}
                      onChange={(e) => {
                        const o = options.find((x) => sourceKey(x) === e.target.value);
                        if (o) change(p, n, { ...i, source: { ...o } });
                      }}
                      className={fieldClass(false, 'min-w-0 flex-1')}
                    >
                      {options.map((o) => (
                        <option key={sourceKey(o)} value={sourceKey(o)}>
                          {o.kind === 'scope' ? sourceWord(o) : o.name}
                        </option>
                      ))}
                    </select>
                    <Button type="button" variant="ghost" size="sm" onClick={() => change(p, n, null)} aria-label={t('Remove item {n} of {part}', { n: n + 1, part: partWord(p) })}>
                      {t('Remove')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
          <Button type="button" variant="secondary" size="sm" className="mt-2" disabled={draft[p].length >= EDIT_ITEMS_MAX} onClick={() => add(p)}>
            {t('Add to {part}', { part: partWord(p) })}
          </Button>
        </fieldset>
      ))}
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      {blank ? <p id={`${uid}-blank`} className="text-sm text-ink-2">{t('Every item needs some words. Write them, or remove the item.')}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>{t('Cancel')}</Button>
        <Button type="submit" loading={busy} disabled={blank} aria-describedby={blank ? `${uid}-blank` : undefined}>{t('Save summary')}</Button>
      </div>
    </form>
  );
}

export interface SummarySectionProps {
  d: ManagementReportDetail;
  /** Save an administrator's edit (throws with the server's words). */
  onSave: (s: Record<SummaryPart, SummaryItem[]>) => Promise<void>;
  /** Write it again in a language (throws with the server's words). */
  onRegenerate: (lang: TemplateLang) => Promise<void>;
  /** What is under way: a save, or writing it again in English or Arabic. */
  busy: 'save' | TemplateLang | null;
  error: string | null;
  /** What the last regeneration did, in words. */
  note: string | null;
  /** The editor opens (the page clears an earlier problem). */
  onEditStart?: () => void;
}

/**
 * The consolidated report's summary (design "AI summary"): highlights, challenges, risks, delays and recommendations,
 * each pointing to the project or department it came from. "Prepared with AI" when the AI wrote it (or an
 * administrator edited the AI's words). Administrators edit it, or have it written again in English or Arabic.
 */
export function SummarySection({ d, onSave, onRegenerate, busy, error, note, onEditStart }: SummarySectionProps) {
  const [editing, setEditing] = useState(false);
  const canEdit = d.can.edit;
  const plain = d.summarySource === 'plain' || d.summarySource === 'none';
  return (
    <section className="card card-pad" aria-labelledby="ms-summary" data-summary>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id="ms-summary" className="font-display text-base font-semibold text-ink">{t('Summary')}</h2>
        {preparedWithAi(d) ? <Badge tone="brand" dot>{t('Prepared with AI')}</Badge> : null}
        {d.summarySource === 'edited' ? <Badge tone="info">{t('Edited')}</Badge> : null}
        {d.summarySource !== 'none' ? <Badge tone="neutral">{langWord(d.summaryLang)}</Badge> : null}
        {canEdit && !editing ? (
          <span className="ms-auto flex flex-wrap gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => { onEditStart?.(); setEditing(true); }} disabled={!!busy}>{t('Edit summary')}</Button>
            {plain ? (
              // A plain summary (an automatic build with the AI switch off, or AI was off): ask the AI now, in its language,
              // counted against this administrator's AI limits.
              <Button variant="ghost" size="sm" loading={busy === d.summaryLang} disabled={!!busy} onClick={() => void onRegenerate(d.summaryLang).catch(() => undefined)} data-write-ai>{t('Write AI summary')}</Button>
            ) : null}
            {!plain || d.summaryLang !== 'en' ? <Button variant="ghost" size="sm" loading={busy === 'en'} disabled={!!busy} onClick={() => void onRegenerate('en').catch(() => undefined)}>{t('Write again in English')}</Button> : null}
            {!plain || d.summaryLang !== 'ar' ? <Button variant="ghost" size="sm" loading={busy === 'ar'} disabled={!!busy} onClick={() => void onRegenerate('ar').catch(() => undefined)}>{t('Write again in Arabic')}</Button> : null}
          </span>
        ) : null}
      </div>
      {note ? <p role="status" className="mb-3 rounded-lg bg-info-soft px-3 py-2 text-sm text-ink">{note}</p> : null}
      {editing && canEdit ? (
        <SummaryEditor
          d={d}
          busy={busy === 'save'}
          error={error}
          onCancel={() => setEditing(false)}
          onSave={(s) =>
            void onSave(s).then(
              () => setEditing(false),
              () => undefined,
            )
          }
        />
      ) : (
        <>
          {error ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          <SummaryView d={d} />
        </>
      )}
    </section>
  );
}
