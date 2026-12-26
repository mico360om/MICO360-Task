/**
 * Monthly reports: the notices' words (design §4, "Notifications"). Professional and short. Every title and body is a
 * key of locales/ar/e-notices.json with the same {holes}, so the bell, the phone and the email show it in each reader's
 * language (notice-text.ts). The month is written as two holes, {month} {year}, so its name is translated too.
 */
import type { Lang } from '../../lib/i18n-core';
import { MONTH_NAMES, MONTH_NAMES_AR } from '../birthdays/birthday-rules';

export const MONTHLY_REPORT_OPEN = 'MONTHLY_REPORT_OPEN';
export const MONTHLY_REPORT_DUE = 'MONTHLY_REPORT_DUE';
export const MONTHLY_REPORT_OVERDUE = 'MONTHLY_REPORT_OVERDUE';
export const MONTHLY_REPORT_SUBMITTED = 'MONTHLY_REPORT_SUBMITTED';
export const MONTHLY_REPORT_REVIEW_WAITING = 'MONTHLY_REPORT_REVIEW_WAITING';
export const MONTHLY_REPORT_RETURNED = 'MONTHLY_REPORT_RETURNED';
export const MONTHLY_REPORT_APPROVED = 'MONTHLY_REPORT_APPROVED';
export const MONTHLY_REPORT_REOPENED = 'MONTHLY_REPORT_REOPENED';
export const MANAGEMENT_REPORT_READY = 'MANAGEMENT_REPORT_READY';
/** To administrators: automatic sending is due but nobody has approved the report, or a company Manager asks for it. */
export const MANAGEMENT_REPORT_APPROVAL = 'MANAGEMENT_REPORT_APPROVAL';
/** To the company Manager who asked: their report is approved and can be sent. */
export const MANAGEMENT_REPORT_APPROVED = 'MANAGEMENT_REPORT_APPROVED';

export const REPORT_NOTICE_TYPES = [
  MONTHLY_REPORT_OPEN,
  MONTHLY_REPORT_DUE,
  MONTHLY_REPORT_OVERDUE,
  MONTHLY_REPORT_SUBMITTED,
  MONTHLY_REPORT_REVIEW_WAITING,
  MONTHLY_REPORT_RETURNED,
  MONTHLY_REPORT_APPROVED,
  MONTHLY_REPORT_REOPENED,
  MANAGEMENT_REPORT_READY,
  MANAGEMENT_REPORT_APPROVAL,
  MANAGEMENT_REPORT_APPROVED,
] as const;
export type ReportNoticeType = (typeof REPORT_NOTICE_TYPES)[number];

export interface ReportNoticeContext {
  /** The project or department (or the company, for a management report). */
  target: string;
  /** "March 2027" (see monthName). */
  month: string;
  /** The due day, as the caller writes it. */
  due?: string;
  /** Why a report was returned. */
  reason?: string;
  /** Who approved, reopened or submitted it, or asks for its approval. */
  by?: string;
}

/** "2027-03" as "March 2027" (English) or the Arabic month name and the year. */
export function monthName(month: string, lang: Lang = 'en'): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  const i = m ? Number(m[2]) - 1 : -1;
  if (!m || i < 0 || i > 11) return month;
  return `${(lang === 'ar' ? MONTH_NAMES_AR : MONTH_NAMES)[i]} ${m[1]}`;
}

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => v[k] ?? '');

/** The notice for a type: English title and body (each a catalog key with the holes filled in). */
export function reportNotice(type: ReportNoticeType, ctx: ReportNoticeContext): { title: string; body: string } {
  const sp = ctx.month.lastIndexOf(' ');
  const v: Record<string, string> = {
    target: ctx.target,
    month: sp > 0 ? ctx.month.slice(0, sp) : ctx.month,
    year: sp > 0 ? ctx.month.slice(sp + 1) : '',
    due: ctx.due ?? '',
    reason: ctx.reason ?? '',
    by: ctx.by ?? '',
  };
  const title = (word: string) => fill(`${word}: {target} — {month} {year}`, v);
  const pick = (has: unknown, withIt: string, without: string) => fill(has ? withIt : without, v);
  switch (type) {
    case MONTHLY_REPORT_OPEN:
      return { title: title('Monthly report open'), body: pick(ctx.due, 'Please fill in the {month} {year} report for {target}. It is due on {due}.', 'Please fill in the {month} {year} report for {target}.') };
    case MONTHLY_REPORT_DUE:
      return { title: title('Monthly report due'), body: pick(ctx.due, 'The {month} {year} report for {target} is due on {due}.', 'The {month} {year} report for {target} is due soon.') };
    case MONTHLY_REPORT_OVERDUE:
      return { title: title('Monthly report overdue'), body: pick(ctx.due, 'The {month} {year} report for {target} was due on {due} and has not been submitted yet.', 'The {month} {year} report for {target} is overdue and has not been submitted yet.') };
    case MONTHLY_REPORT_SUBMITTED:
      return { title: title('Monthly report submitted'), body: pick(ctx.by, 'The {month} {year} report for {target} was submitted by {by}.', 'The {month} {year} report for {target} was submitted.') };
    case MONTHLY_REPORT_REVIEW_WAITING:
      return { title: title('Monthly report waiting for review'), body: fill('The {month} {year} report for {target} has been waiting for your review for several days.', v) };
    case MONTHLY_REPORT_RETURNED:
      return { title: title('Monthly report returned'), body: pick(ctx.reason, 'The {month} {year} report for {target} was returned for changes. Reason: {reason}', 'The {month} {year} report for {target} was returned for changes.') };
    case MONTHLY_REPORT_APPROVED:
      return { title: title('Monthly report approved'), body: pick(ctx.by, 'The {month} {year} report for {target} was approved by {by}.', 'The {month} {year} report for {target} was approved.') };
    case MONTHLY_REPORT_REOPENED:
      return { title: title('Monthly report reopened'), body: pick(ctx.by, 'The {month} {year} report for {target} was reopened by {by} for changes.', 'The {month} {year} report for {target} was reopened for changes.') };
    case MANAGEMENT_REPORT_READY:
      return { title: title('Management report ready'), body: fill('The {target} management report for {month} {year} is ready to read.', v) };
    case MANAGEMENT_REPORT_APPROVAL:
      return { title: title('Management report waiting for approval'), body: pick(ctx.by, '{by} asks you to approve the {target} management report for {month} {year}. It can be sent once it is approved.', 'The {target} management report for {month} {year} is due to be sent, but it isn’t approved yet. It goes out by itself once an administrator approves it.') };
    case MANAGEMENT_REPORT_APPROVED:
      return { title: title('Management report approved'), body: pick(ctx.by, 'The {target} management report for {month} {year} was approved by {by}. You can send it now.', 'The {target} management report for {month} {year} was approved. You can send it now.') };
  }
}
