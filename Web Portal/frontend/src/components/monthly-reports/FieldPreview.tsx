import type { AutoBlock, MatrixKind, TemplateField, TemplateLang, TemplateSection } from '../../api/monthly-reports';
import { currentLang, t } from '../../lib/i18n';
import { autoBlockLabel } from '../../lib/monthly-reports';
import { wholeRow } from '../../lib/report-layout';
import { ColourChip } from './MatrixField';
import { RequiredMark, fieldClass } from '../ui/Field';

const BOX = fieldClass(false, 'w-full');

/**
 * The preview's own words (Yes, No, Attach files…) in the TEMPLATE's language, as its writers will see them — not
 * the screen's: an Arabic template previewed on an English screen says نعم / لا. The other language's catalog may
 * not be loaded, so its words are kept here (the same as locales/ar/monthly-reports.json).
 */
const AR_WORDS: Record<string, string> = {
  Yes: 'نعم',
  No: 'لا',
  'Attach files': 'إرفاق ملفات',
  Green: 'أخضر',
  Amber: 'كهرماني',
  Red: 'أحمر',
  Row: 'الصف',
  'Untitled field': 'حقل بلا عنوان',
  'Untitled section': 'قسم بلا عنوان',
  'No fields yet.': 'لا توجد حقول بعد.',
  'Option {n}': 'الخيار {n}',
  Column: 'العمود',
  'Target: {target}': 'المستهدف: {target}',
  'Filled in by the system: {block}': 'يملؤه النظام: {block}',
  Tasks: 'المهام',
  Milestones: 'المراحل الرئيسية',
  Health: 'الحالة الصحية',
  Risks: 'المخاطر',
  Meetings: 'الاجتماعات',
  Inspections: 'الفحوصات',
  'Key figures': 'الأرقام الرئيسية',
  'Project KPIs': 'مؤشرات أداء المشاريع',
  'Training (departments)': 'التدريب (للأقسام)',
  'Workload (departments)': 'عبء العمل (للأقسام)',
};
const BLOCK_EN: Record<AutoBlock, string> = {
  tasks: 'Tasks',
  milestones: 'Milestones',
  health: 'Health',
  risks: 'Risks',
  meetings: 'Meetings',
  inspections: 'Inspections',
  kpis: 'Key figures',
  projectKpis: 'Project KPIs',
  training: 'Training (departments)',
  workload: 'Workload (departments)',
};
const fill = (text: string, vars?: Record<string, string | number>) => (vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text);

/** `english` (already passed through t() for the screen) in the template's language. */
export function previewWord(lang: TemplateLang, english: string, screen: string, vars?: Record<string, string | number>): string {
  if (lang === currentLang()) return screen;
  return fill(lang === 'ar' ? (AR_WORDS[english] ?? english) : english, vars);
}
const blockWord = (lang: TemplateLang, block: AutoBlock) => previewWord(lang, BLOCK_EN[block], autoBlockLabel(block));

/** One field as the person writing the report will see it (nothing can be typed here). */
export function FieldPreview({ field, lang = currentLang() }: { field: TemplateField; lang?: TemplateLang }) {
  const w = (english: string, screen: string, vars?: Record<string, string | number>) => previewWord(lang, english, screen, vars);
  const label = field.label.trim() || w('Untitled field', t('Untitled field'));
  const control = (() => {
    switch (field.type) {
      case 'SHORT_TEXT':
        return <input disabled className={BOX} aria-label={label} />;
      case 'LONG_TEXT':
        return <textarea disabled rows={3} className={`${BOX} resize-none`} aria-label={label} />;
      case 'NUMBER':
      case 'MONEY':
      case 'PERCENT':
        return (
          <span className="flex items-center gap-2">
            <input disabled inputMode="decimal" dir="ltr" className={fieldClass(false, 'w-40')} aria-label={label} />
            {field.type === 'MONEY' && field.currency ? <span className="text-sm text-ink-2" dir="ltr">{field.currency}</span> : null}
            {field.type === 'PERCENT' ? <span className="text-sm text-ink-2">%</span> : null}
            {field.target !== undefined ? <span className="text-xs text-ink-2">{w('Target: {target}', t('Target: {target}', { target: field.target }), { target: field.target })}</span> : null}
          </span>
        );
      case 'DATE':
        return <input type="date" disabled dir="ltr" className={fieldClass(false, 'w-44')} aria-label={label} />;
      case 'YES_NO':
        return (
          <span className="flex gap-4 text-sm text-ink-2">
            <label className="inline-flex items-center gap-1.5"><input type="radio" disabled /> {w('Yes', t('Yes'))}</label>
            <label className="inline-flex items-center gap-1.5"><input type="radio" disabled /> {w('No', t('No'))}</label>
          </span>
        );
      case 'CHOICE':
      case 'MULTI_CHOICE':
        return (
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-ink-2">
            {(field.options ?? []).map((o, i) => (
              <li key={i}>
                <label className="inline-flex items-center gap-1.5">
                  <input type={field.type === 'CHOICE' ? 'radio' : 'checkbox'} disabled /> <bdi>{o || w('Option {n}', t('Option {n}', { n: i + 1 }), { n: i + 1 })}</bdi>
                </label>
              </li>
            ))}
          </ul>
        );
      case 'RATING':
        return (
          <span className="flex gap-1" aria-hidden="true">
            {[1, 2, 3, 4, 5].map((n) => (
              <span key={n} className="grid h-8 w-8 place-items-center rounded-md border border-line text-sm text-ink-3">{n}</span>
            ))}
          </span>
        );
      case 'FILE':
        return <span className="inline-flex rounded-lg border border-dashed border-line px-3 py-2 text-sm text-ink-3">{w('Attach files', t('Attach files'))}</span>;
      case 'TABLE':
        return (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-ground">
                  {(field.columns ?? []).map((c) => (
                    <th key={c.id} scope="col" className="px-2 py-1.5 text-start text-xs font-medium text-ink-2"><bdi>{c.label || w('Column', t('Column'))}</bdi></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {(field.columns ?? []).map((c) => (
                    <td key={c.id} className="h-8 border-t border-line px-2" />
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        );
      case 'MATRIX': {
        const cell = (kind: MatrixKind) =>
          kind === 'rating' ? (
            <span className="inline-flex flex-wrap gap-1">
              <ColourChip colour="GREEN" word={w('Green', t('Green'))} />
              <ColourChip colour="AMBER" word={w('Amber', t('Amber'))} />
              <ColourChip colour="RED" word={w('Red', t('Red'))} />
            </span>
          ) : kind === 'yesno' ? (
            <span className="text-xs text-ink-2">{w('Yes', t('Yes'))} / {w('No', t('No'))}</span>
          ) : (
            <span aria-hidden="true" className={`block h-7 rounded-md border border-dashed border-line ${kind === 'number' ? 'w-16' : 'w-full min-w-24'}`} />
          );
        return (
          <div className="overflow-x-auto rounded-lg border border-line" tabIndex={0} role="region" aria-label={label}>
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-ground">
                  <td className="px-2 py-1.5" />
                  {(field.columns ?? []).map((c) => (
                    <th key={c.id} scope="col" className="px-2 py-1.5 text-start text-xs font-medium text-ink-2"><bdi>{c.label || w('Column', t('Column'))}</bdi></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(field.rows ?? []).map((r) => (
                  <tr key={r.id} className="border-t border-line">
                    <th scope="row" className="px-2 py-1.5 text-start text-xs font-medium text-ink"><bdi>{r.label || w('Row', t('Row'))}</bdi></th>
                    {(field.columns ?? []).map((c) => (
                      <td key={c.id} className="px-2 py-1.5 align-middle">{cell(c.type)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case 'AUTO':
        return <p className="rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">{w('Filled in by the system: {block}', t('Filled in by the system: {block}', { block: field.block ? autoBlockLabel(field.block) : '' }), { block: field.block ? blockWord(lang, field.block) : '' })}</p>;
    }
  })();
  return (
    <div className="flex flex-col gap-1.5" data-field-preview={field.id}>
      <span className="text-sm font-medium text-ink">
        <bdi>{label}</bdi>
        {field.required && field.type !== 'AUTO' ? <RequiredMark /> : null}
      </span>
      {field.help ? <span className="text-xs text-ink-2" dir="auto">{field.help}</span> : null}
      {control}
    </div>
  );
}

/**
 * The whole template as a report (in the template's own language and direction). `wide`: in a big window, laid out as
 * the report page is — a card for each section, two columns from 768px. Otherwise one narrow column (beside the builder).
 */
export function TemplatePreview({ sections, lang, wide = false }: { sections: TemplateSection[]; lang: TemplateLang; wide?: boolean }) {
  if (wide)
    return (
      <div lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col gap-3" data-template-preview>
        {sections.map((s) => {
          const whole = wholeRow(s.fields);
          return (
            <section key={s.id} className="grid gap-4 rounded-xl border border-line bg-surface p-4 md:grid-cols-2 md:gap-x-6 lg:p-5">
              <h3 className="font-display text-base font-semibold text-ink md:col-span-2"><bdi>{s.title.trim() || previewWord(lang, 'Untitled section', t('Untitled section'))}</bdi></h3>
              {s.fields.length ? s.fields.map((f, i) => (
                <div key={f.id} className={`min-w-0 ${whole[i] ? 'md:col-span-2' : ''}`}><FieldPreview field={f} lang={lang} /></div>
              )) : <p className="text-xs text-ink-2">{previewWord(lang, 'No fields yet.', t('No fields yet.'))}</p>}
            </section>
          );
        })}
      </div>
    );
  return (
    <div lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col gap-4" data-template-preview>
      {sections.map((s) => (
        <section key={s.id} className="flex flex-col gap-3">
          <h3 className="border-b border-line pb-1 text-sm font-semibold text-ink"><bdi>{s.title.trim() || previewWord(lang, 'Untitled section', t('Untitled section'))}</bdi></h3>
          {s.fields.length ? s.fields.map((f) => <FieldPreview key={f.id} field={f} lang={lang} />) : <p className="text-xs text-ink-3">{previewWord(lang, 'No fields yet.', t('No fields yet.'))}</p>}
        </section>
      ))}
    </div>
  );
}
