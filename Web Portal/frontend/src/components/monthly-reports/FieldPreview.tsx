import type { TemplateField, TemplateLang, TemplateSection } from '../../api/monthly-reports';
import { t } from '../../lib/i18n';
import { autoBlockLabel } from '../../lib/monthly-reports';
import { RequiredMark, fieldClass } from '../ui/Field';

const BOX = fieldClass(false, 'w-full');

/** One field as the person writing the report will see it (nothing can be typed here). */
export function FieldPreview({ field }: { field: TemplateField }) {
  const label = field.label.trim() || t('Untitled field');
  const control = (() => {
    switch (field.type) {
      case 'SHORT_TEXT':
        return <input disabled className={BOX} aria-label={label} />;
      case 'LONG_TEXT':
        return <textarea disabled rows={3} className={BOX} aria-label={label} />;
      case 'NUMBER':
      case 'MONEY':
      case 'PERCENT':
        return (
          <span className="flex items-center gap-2">
            <input disabled inputMode="decimal" dir="ltr" className={fieldClass(false, 'w-40')} aria-label={label} />
            {field.type === 'MONEY' && field.currency ? <span className="text-sm text-ink-2" dir="ltr">{field.currency}</span> : null}
            {field.type === 'PERCENT' ? <span className="text-sm text-ink-2">%</span> : null}
            {field.target !== undefined ? <span className="text-xs text-ink-2">{t('Target: {target}', { target: field.target })}</span> : null}
          </span>
        );
      case 'DATE':
        return <input type="date" disabled dir="ltr" className={fieldClass(false, 'w-44')} aria-label={label} />;
      case 'YES_NO':
        return (
          <span className="flex gap-4 text-sm text-ink-2">
            <label className="inline-flex items-center gap-1.5"><input type="radio" disabled /> {t('Yes')}</label>
            <label className="inline-flex items-center gap-1.5"><input type="radio" disabled /> {t('No')}</label>
          </span>
        );
      case 'CHOICE':
      case 'MULTI_CHOICE':
        return (
          <ul className="flex flex-col gap-1 text-sm text-ink-2">
            {(field.options ?? []).map((o, i) => (
              <li key={i}>
                <label className="inline-flex items-center gap-1.5">
                  <input type={field.type === 'CHOICE' ? 'radio' : 'checkbox'} disabled /> <bdi>{o || t('Option {n}', { n: i + 1 })}</bdi>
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
        return <span className="inline-flex rounded-lg border border-dashed border-line px-3 py-2 text-sm text-ink-3">{t('Attach files')}</span>;
      case 'TABLE':
        return (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-ground">
                  {(field.columns ?? []).map((c) => (
                    <th key={c.id} scope="col" className="px-2 py-1.5 text-start text-xs font-medium text-ink-2"><bdi>{c.label || t('Column')}</bdi></th>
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
      case 'AUTO':
        return <p className="rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">{t('Filled in by the system: {block}', { block: field.block ? autoBlockLabel(field.block) : '' })}</p>;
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

/** The whole template as a report (in the template's own language and direction). */
export function TemplatePreview({ sections, lang }: { sections: TemplateSection[]; lang: TemplateLang }) {
  return (
    <div lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col gap-4" data-template-preview>
      {sections.map((s) => (
        <section key={s.id} className="flex flex-col gap-3">
          <h3 className="border-b border-line pb-1 text-sm font-semibold text-ink"><bdi>{s.title.trim() || t('Untitled section')}</bdi></h3>
          {s.fields.length ? s.fields.map((f) => <FieldPreview key={f.id} field={f} />) : <p className="text-xs text-ink-3">{t('No fields yet.')}</p>}
        </section>
      ))}
    </div>
  );
}
