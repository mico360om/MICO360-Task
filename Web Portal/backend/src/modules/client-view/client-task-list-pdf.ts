import { PdfDocument, hexToRgb, type TableColumn } from '../../lib/pdf-document';
import { MINUTES_TYPE, fmtDay, minutesFooter, printedAt, projectFacts, type MinutesBrand } from '../meetings/minutes';
import { PROJECT_ICON_PATHS, projectInitials, type ProjectIcon } from '../projects/project-icons';
import { words, type Lang } from '../../lib/export-i18n';

/**
 * 1.23 The Client portal's task list PDF: the project's progress, its milestones and its tasks marked
 * "Show to client" — each one's number, title, status, due day and whether the client accepted it.
 * Its data has no field for a person, a column name, a description or a comment, so it can't print one.
 */
export interface ClientTaskRow {
  key: string;
  title: string;
  status: string;
  /** 'YYYY-MM-DD' (company time) or null. */
  dueDate: string | null;
  late: boolean;
  acceptedOn: string | null;
}

export interface ClientTaskListPdfData {
  brand: Pick<MinutesBrand, 'productName' | 'companyName' | 'websiteUrl' | 'supportEmail' | 'companyAddress' | 'colors'>;
  logo?: Buffer | null;
  project: { name: string; code: string | null; number: string | null; clientName: string | null; color: string | null; icon: string | null; image: Buffer | null };
  percentDone: number;
  milestones: ClientTaskRow[];
  tasks: ClientTaskRow[];
  timeZone: string;
  generatedAt: string;
  /** Arabic version: the language of the client downloading it (default English). */
  lang?: Lang;
}

const day = (key: string | null, tz: string, lang: Lang) => (key ? fmtDay(`${key}T12:00:00Z`, tz, lang) : '—');

export function buildClientTaskListPdf(data: ClientTaskListPdfData): Buffer {
  const { brand, project, timeZone: tz } = data;
  const lang = data.lang ?? 'en';
  const { t } = words(lang);
  // 1.23.11 footer: the company, when it was printed (no one's name: a client's copy) and the page; the website and address under them.
  const doc = new PdfDocument({
    title: t('Task list: {project}', { project: project.name }),
    palette: { brand: brand.colors?.brand, ink: brand.colors?.ink, muted: brand.colors?.muted, line: brand.colors?.line },
    footer: minutesFooter(brand, printedAt(data.generatedAt, tz, null, lang), true, lang),
    ...(data.logo ? { logo: data.logo } : {}),
    lang,
  });
  doc.identityHeader({
    image: project.image ?? null,
    icon: project.icon && project.icon in PROJECT_ICON_PATHS ? PROJECT_ICON_PATHS[project.icon as ProjectIcon] : null,
    initials: projectInitials(project.name),
    color: project.color ? hexToRgb(project.color, hexToRgb(brand.colors?.brand ?? '#8B1E1E')) : undefined,
    eyebrow: t('Project progress'),
    title: project.name,
    badge: { text: t('{pct}% done', { pct: Math.max(0, Math.min(100, Math.round(data.percentDone))) }), tone: 'success' },
  });
  doc.keyValueColumns(
    projectFacts(project, lang),
    [
      [t('Printed'), fmtDay(data.generatedAt, tz, lang)],
      [t('Time zone'), tz],
    ],
    { size: MINUTES_TYPE.facts },
  );

  const columns: TableColumn[] = [
    { header: t('No.'), nowrap: true },
    { header: t('Task') },
    { header: t('Status'), nowrap: true },
    { header: t('Due'), nowrap: true },
    { header: t('Accepted'), nowrap: true },
  ];
  const rowsOf = (list: ClientTaskRow[]) =>
    list.map((r) => [r.key, r.title, r.late ? t('{status} (late)', { status: t(r.status) }) : t(r.status), day(r.dueDate, tz, lang), r.acceptedOn ? day(r.acceptedOn, tz, lang) : '—']);
  if (data.milestones.length) {
    doc.subheading(t('Milestones'));
    doc.table(columns, rowsOf(data.milestones), { wide: 1 });
  }
  doc.subheading(t('Tasks'));
  if (data.tasks.length) doc.table(columns, rowsOf(data.tasks), { wide: 1 });
  else doc.text(t('No tasks are shared with you yet.'), { size: MINUTES_TYPE.facts });
  return doc.build();
}
