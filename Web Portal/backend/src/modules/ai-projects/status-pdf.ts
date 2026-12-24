/**
 * AI for projects · Team update as a PDF: the PDF standard's header (the project's company logo), the project's name
 * and code, "For the team — not for clients", then the five parts — in the language of the person who made it.
 */
import { PdfDocument } from '../../lib/pdf-document';
import { BRAND, formatDay, printedLine } from '../../lib/export-format';
import { resolveBrand } from '../email/brand';
import { isolate } from '../../lib/pdf-text';
import { MUTED, hexRgb, type PdfMeta } from '../page-pdfs/page-pdf-kit';
import { word, type Lang } from './lang';
import type { StatusFacts, StatusReport } from './status-report';

export function buildStatusPdf(r: StatusReport, f: StatusFacts, meta: PdfMeta, opts: { lang: Lang; ai: boolean }): Buffer {
  const { lang } = opts;
  const dir = lang === 'ar' ? 'rtl' : undefined;
  const title = `${word('teamUpdate', lang)} — ${f.project.name}`;
  const doc = new PdfDocument({
    orientation: 'portrait',
    title,
    runningTitle: title,
    footer: { company: meta.company?.companyName ?? resolveBrand().companyName, printed: lang === 'ar' ? printedLine(meta.generatedAt, meta.timeZone, meta.generatedBy, isolate, lang) : printedLine(meta.generatedAt, meta.timeZone, meta.generatedBy) },
    palette: { brand: BRAND },
    ...(meta.company?.logo ? { logo: meta.company.logo } : {}),
    ...(lang === 'ar' ? { lang } : {}),
  });
  doc.reportHeader({ title, subtitle:
      lang === 'ar'
        ? [isolate(f.project.code), f.project.number ? isolate(f.project.number) : null, formatDay(f.today, {}, lang) || f.today].filter(Boolean).join(' · ')
        : `${f.project.code}${f.project.number ? ` · ${f.project.number}` : ''} · ${formatDay(f.today) || f.today}`, details: [word('forTeam', lang)] });
  doc.text(r.headline, { bold: true, size: 13, gap: 8, ...(dir ? { direction: dir } : {}) });
  doc.heading(word('progress', lang));
  doc.text(r.progress, { gap: 6, ...(dir ? { direction: dir } : {}) });
  const list = (key: 'risks' | 'late' | 'nextSteps', items: string[], empty: string | null) => {
    if (!items.length && !empty) return;
    doc.heading(word(key, lang));
    if (!items.length) doc.text(empty!, { ...(dir ? { direction: dir } : {}) });
    for (const i of items) doc.bullet(i, { ...(dir ? { direction: dir } : {}) });
  };
  list('risks', r.risks, null);
  list('late', r.late, word('nothingLate', lang));
  list('nextSteps', r.nextSteps, null);
  doc.spacer(10);
  doc.text(word(opts.ai ? 'aiNote' : 'plainNote', lang), { size: 8, color: hexRgb(MUTED), ...(dir ? { direction: dir } : {}) });
  return doc.build();
}
