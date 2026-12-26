/**
 * The project's photos as a PDF for the client (27 Dec 2026): the project's name and picture, a title, the days, and
 * the ticked pictures by day, two to a row. Names of tasks, meetings and people — whoever made the file included — are
 * in it only when asked for.
 */
import { PDF_STANDARD, PdfDocument, contentWidthOf, hexToRgb, type RGB } from '../../lib/pdf-document';
import { isolate, withLayoutCache } from '../../lib/pdf-text';
import { words, type Lang } from '../../lib/export-i18n';
import { zonedDayKey } from '../../lib/due-date';
import { BRAND, formatDay, printedLine } from '../../lib/export-format';
import { projectIconPaths, projectInitials } from '../projects/project-icons';
import { titleSize } from '../tasks/task-export';

const COLUMNS = 2;
const GAP = 8;
const WIDTH = (contentWidthOf() - GAP * (COLUMNS - 1)) / COLUMNS;
const HEIGHT = Math.round(WIDTH * 0.68);
/** The box (points) each picture is printed in: pictures are made this size (at most 200 dpi). */
export const PHOTO_BOX = { width: WIDTH - 4, height: HEIGHT - 4 };

export interface PhotoPdfData {
  project: { name: string; color: string | null; icon: string | null; image?: Buffer | null };
  title: string;
  /** In the file's order; a picture that couldn't be read is null. `names`: only when they are to be shown. */
  photos: Array<{ at: Date; picture: Buffer | null; names?: { on: string; by: string } }>;
}
export interface PhotoPdfContext {
  generatedAt: Date;
  timeZone: string;
  /** Who made it: null unless names are shown. */
  generatedBy: string | null;
  companyName: string;
  logo?: Buffer | null;
  lang?: Lang;
}

export function photoPdf(d: PhotoPdfData, ctx: PhotoPdfContext): Buffer {
  return withLayoutCache(() => {
    const W = words(ctx.lang ?? 'en');
    const L = (s: string, vars?: Record<string, string | number>) => W.t(s, vars);
    const rtl = W.lang === 'ar' ? { direction: 'rtl' as const } : {};
    const brand = hexToRgb(BRAND);
    const muted: RGB = [0.42, 0.4, 0.38];
    const doc = new PdfDocument({
      title: d.title,
      runningTitle: d.project.name,
      footer: { company: ctx.companyName, printed: printedLine(ctx.generatedAt, ctx.timeZone, ctx.generatedBy, isolate, W.lang) },
      palette: { brand: BRAND },
      ...(ctx.logo ? { logo: ctx.logo } : {}),
      ...(W.lang === 'ar' ? { lang: W.lang } : {}),
    });

    const pictures = d.photos.flatMap((p) => {
      const image = p.picture ? doc.prepareImage(p.picture) : null;
      return image ? [{ ...p, image, day: zonedDayKey(p.at, ctx.timeZone) }] : [];
    });
    const left = d.photos.length - pictures.length;
    const days = [...new Set(pictures.map((p) => p.day))];
    const day = (key: string) => formatDay(key, {}, W.lang);
    const count = (n: number) => W.plural(n, { one: '{count} picture', other: '{count} pictures' });

    doc.identityHeader({
      image: d.project.image ?? null,
      icon: projectIconPaths(d.project.icon),
      initials: projectInitials(d.project.name),
      color: d.project.color ? hexToRgb(d.project.color, brand) : undefined,
      eyebrow: L('Project'),
      title: d.project.name,
    });
    doc.documentTitle(d.title, { size: titleSize(d.title, doc.pageWidth - doc.margin * 2), ...rtl });
    const sorted = [...days].sort();
    const range = sorted.length > 1 ? L('{from} – {to}', { from: day(sorted[0]!), to: day(sorted.at(-1)!) }) : sorted.length ? day(sorted[0]!) : '';
    doc.text([range, count(pictures.length)].filter(Boolean).join('  ·  '), { size: PDF_STANDARD.type.body, color: muted, gap: 4, ...rtl });
    if (left) doc.text(W.plural(left, { one: '{count} picture couldn’t be printed.', other: '{count} pictures couldn’t be printed.' }), { size: PDF_STANDARD.type.small, color: muted, gap: 4, ...rtl });

    let n = 0;
    for (const key of days) {
      const items = pictures
        .filter((p) => p.day === key)
        .map((p) => ({ image: p.image, caption: [L('Photo {n}', { n: ++n }), ...(p.names ? [isolate(p.names.on), isolate(p.names.by)] : [])].join('  ·  ') }));
      const grid = { columns: COLUMNS, height: HEIGHT };
      doc.heading(day(key), { topGap: 10, keepWith: doc.imageGridFirstRowHeight(items, grid) + GAP, aside: count(items.length) });
      doc.imageGrid(items, grid);
    }
    return doc.build();
  });
}
