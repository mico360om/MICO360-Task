import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { SUMMARY_PARTS, type ManagementReportDetail, type SummaryItem, type SummaryPart, type TemplateLang } from '../../../api/monthly-reports';
import { t } from '../../../lib/i18n';
import { emptySummary, partWord, preparedWithAi, sourceKey, sourceWord, summaryHas, type SourceOption } from '../../../lib/management-reports';
import { monthLabel } from '../../../lib/monthly-reports';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { fieldClass } from '../../ui/Field';
import { ChangedMeanwhile } from './ChangedMeanwhile';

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

/** What the Executive summary shows: recurring problems and next month's priorities stand in their own sections. */
const EXECUTIVE: readonly SummaryPart[] = ['highlights', 'attention', 'kpiChanges', 'challenges', 'risks', 'delays', 'recommendations'];
/** A report built before the 12 sections: the five parts it had. */
const BEFORE: readonly SummaryPart[] = ['highlights', 'challenges', 'risks', 'delays', 'recommendations'];
/** An administrator edits every part but the KPI changes: those are the system's own figures. */
const EDITABLE = SUMMARY_PARTS.filter((p) => p !== 'kpiChanges');
const tag = 'whitespace-nowrap rounded-md bg-ground px-1.5 py-0.5 text-[11px] font-medium text-ink-2';

/** Summary items, each with where it came from (a recurring problem: every place, with its month when it isn't this one). */
export function SummaryItems({ items, month }: { items: SummaryItem[]; month: string }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((i, n) => (
        <li key={n} className="text-sm text-ink">
          <span dir="auto">{i.text}</span>{' '}
          <span className="sr-only">{t('From:')} </span>
          {i.places?.length ? (
            <span className="inline-flex flex-wrap gap-1" data-places>
              {i.places.map((p, k) => (
                <span key={k} className={tag}><bdi>{sourceWord(p)}</bdi>{p.month !== month ? ` · ${monthLabel(p.month)}` : ''}</span>
              ))}
            </span>
          ) : (
            <span className={tag}><bdi>{sourceWord(i.source)}</bdi></span>
          )}
        </li>
      ))}
    </ul>
  );
}

function SummaryView({ d }: { d: ManagementReportDetail }) {
  const s = d.summary;
  if (!s || d.summarySource === 'none') return <p className="text-sm text-ink-2">{t('There is no summary yet.')}</p>;
  // The 12-section report shows only the parts with something in them.
  const parts = d.content.sections ? EXECUTIVE.filter((p) => p === 'highlights' || summaryHas(s, p)) : BEFORE;
  return (
    <div className="grid gap-x-8 gap-y-4 md:grid-cols-2" lang={d.summaryLang} data-summary-view>
      {parts.map((p) => (
        <section key={p} aria-labelledby={`ms-part-${p}`} data-summary-part={p}>
          <h3 id={`ms-part-${p}`} className="mb-1.5 text-sm font-semibold text-ink">{partWord(p)}</h3>
          {(s[p] ?? []).length ? (
            <SummaryItems items={s[p]} month={d.month} />
          ) : (
            <p className="text-sm text-ink-2">{t('Nothing to note.')}</p>
          )}
        </section>
      ))}
    </div>
  );
}

function SummaryEditor({ d, busy, error, changed, onSave, onReload, onCancel }: { d: ManagementReportDetail; busy: boolean; error: string | null; changed: boolean; onSave: (s: Record<SummaryPart, SummaryItem[]>) => void; onReload: () => Promise<void>; onCancel: () => void }) {
  const uid = useId();
  const options = useMemo(() => sourceOptions(d), [d]);
  const scope = options[0]!;
  const [draft, setDraft] = useState<Record<SummaryPart, SummaryItem[]>>(() => {
    const base = emptySummary();
    for (const p of SUMMARY_PARTS) base[p] = (d.summary?.[p] ?? []).map((i) => ({ ...i, source: { ...i.source } }));
    return base;
  });
  const change = (p: SummaryPart, n: number, item: SummaryItem | null) =>
    setDraft((x) => ({ ...x, [p]: item ? x[p].map((i, k) => (k === n ? item : i)) : x[p].filter((_, k) => k !== n) }));
  const blank = EDITABLE.some((p) => draft[p].some((i) => !i.text.trim()));
  const add = (p: SummaryPart) => setDraft((x) => ({ ...x, [p]: [...x[p], { text: '', source: { ...scope } }] }));

  return (
    <form
      className="flex flex-col gap-4"
      lang={d.summaryLang}
      data-summary-editor
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) onSave(draft);
      }}
    >
      <p className="text-sm text-ink-2">{t('The figures, the KPI changes and what the projects and departments wrote can’t be edited here.')}</p>
      <div className="grid items-start gap-4 2xl:grid-cols-2">
      {EDITABLE.map((p) => (
        <fieldset key={p} className="min-w-0 rounded-xl border border-line p-3" data-edit-part={p}>
          <legend className="px-1 text-sm font-semibold text-ink">{partWord(p)}</legend>
          <ol className="flex flex-col gap-3">
            {draft[p].map((i, n) => {
              const textId = `${uid}-${p}-${n}-text`;
              const srcId = `${uid}-${p}-${n}-src`;
              return (
                <li key={n} className="flex flex-col gap-1.5 sm:flex-row sm:items-start">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor={textId} className="sr-only">{t('{part}: item {n}', { part: partWord(p), n: n + 1 })}</label>
                    {i.places?.length ? <span className="text-xs text-ink-2">{i.places.map((x) => `${sourceWord(x)} (${monthLabel(x.month)})`).join(' · ')}</span> : null}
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
      </div>
      {changed ? <ChangedMeanwhile onLoad={onReload} /> : error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      {blank ? <p id={`${uid}-blank`} className="text-sm text-ink-2">{t('Every item needs some words. Write them, or remove the item.')}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>{t('Cancel')}</Button>
        {changed ? null : <Button type="submit" loading={busy} disabled={blank} aria-describedby={blank ? `${uid}-blank` : undefined}>{t('Save summary')}</Button>}
      </div>
    </form>
  );
}

export interface SummarySectionProps {
  d: ManagementReportDetail;
  /** Save an administrator's edit of the copy `rev`, the one the editor opened on (throws with the server's words). */
  onSave: (s: Record<SummaryPart, SummaryItem[]>, rev: number) => Promise<void>;
  /** The last save was refused: somebody changed the report since the editor opened. */
  changed: boolean;
  /** Reads the report again: the newest copy (null: it couldn't be read). */
  onNewest: () => Promise<ManagementReportDetail | null>;
  /** Write it again in a language (throws with the server's words). */
  onRegenerate: (lang: TemplateLang) => Promise<void>;
  /** What is under way: a save, or writing it again in English or Arabic. */
  busy: 'save' | TemplateLang | null;
  error: string | null;
  /** What the last regeneration did, in words. */
  note: string | null;
  /** The editor opens, or starts again on the newest copy (the page clears an earlier problem). */
  onEditStart: () => void;
  /** The editor closes. */
  onEditEnd: () => void;
  /** Its heading ("1. Executive summary"); "Summary" in a report built before the 12 sections. */
  title?: ReactNode;
  /** Shown above the summary's parts: the management note and the figures. */
  children?: ReactNode;
}

/**
 * The consolidated report's summary (design "AI summary"): highlights, challenges, risks, delays and recommendations,
 * each pointing to the project or department it came from. "Prepared with AI" when the AI wrote it (or an
 * administrator edited the AI's words). Administrators edit it, or have it written again in English or Arabic.
 */
export function SummarySection({ d, onSave, onRegenerate, busy, error, note, changed, onNewest, onEditStart, onEditEnd, title, children }: SummarySectionProps) {
  // The copy the editor opened on: what is typed belongs to it, whatever the page reads meanwhile.
  const [editing, setEditing] = useState<ManagementReportDetail | null>(null);
  const section = useRef<HTMLElement>(null);
  const edit = (copy: ManagementReportDetail) => {
    onEditStart();
    setEditing(copy);
  };
  const close = () => {
    setEditing(null);
    onEditEnd();
  };
  const canEdit = d.can.edit;
  const plain = d.summarySource === 'plain' || d.summarySource === 'none';
  return (
    <section ref={section} className="card card-pad scroll-mt-20" id="mr-section-summary" aria-labelledby="ms-summary" data-summary tabIndex={-1}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 id="ms-summary" className="font-display text-base font-semibold text-ink">{title ?? t('Summary')}</h2>
        {preparedWithAi(d) ? <Badge tone="brand" dot>{t('Prepared with AI')}</Badge> : null}
        {d.summarySource === 'edited' ? <Badge tone="info">{t('Edited')}</Badge> : null}
        {d.summarySource !== 'none' ? <Badge tone="neutral">{langWord(d.summaryLang)}</Badge> : null}
        {canEdit && !editing ? (
          <span className="ms-auto flex flex-wrap gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => edit(d)} disabled={!!busy}>{t('Edit summary')}</Button>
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
          key={editing.rev}
          d={editing}
          busy={busy === 'save'}
          error={error}
          changed={changed}
          onCancel={close}
          onReload={async () => {
            const newest = await onNewest();
            if (!newest) return;
            edit(newest);
            // The button that was pressed goes: the text it brought is next.
            requestAnimationFrame(() => section.current?.querySelector<HTMLElement>('[data-summary-editor] textarea')?.focus());
          }}
          onSave={(s) => void onSave(s, editing.rev).then(close, () => undefined)}
        />
      ) : (
        <>
          {error ? <p role="alert" className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          {children}
          <SummaryView d={d} />
        </>
      )}
    </section>
  );
}
