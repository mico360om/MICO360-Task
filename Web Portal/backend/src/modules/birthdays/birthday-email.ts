/**
 * The birthday greeting's email (improvements, 21 Dec 2026): the greeting in the company's brand and, when the company
 * switched it on, a picture-style birthday card (drawn with plain tables and colours, so it shows even when a mail
 * program blocks pictures). The words come in finished — a company's own or a built-in one already in the reader's
 * language — and are escaped here: they are plain text, whatever was typed.
 */
import { translator } from '../../lib/server-i18n';
import type { Lang } from '../../lib/i18n-core';
import { resolveBrand } from '../email/brand';
import { escapeHtml, renderEmail, safeHref, type Block } from '../email/email-layout';
import type { EmailContent, TemplateOptions } from '../email/email-templates';

export interface GreetingWords {
  title: string;
  body: string;
}

/** The card: a warm panel with a cake, the message and the company's name (its logo too when it has one). */
function cardBlock(words: GreetingWords, company: string, opts: TemplateOptions | undefined): Block {
  const brand = resolveBrand(opts?.brand);
  const c = brand.colors;
  const logo = brand.logoUrl && brand.logoBox;
  const mark = logo
    ? `<img src="${safeHref(brand.logoUrl!)}" alt="${escapeHtml(logo.alt)}" width="${logo.width}" height="${logo.height}" style="display:inline-block;border:0;width:${logo.width}px;height:${logo.height}px"/>`
    : `<span style="font-size:14px;font-weight:700;color:${c.brand}">${escapeHtml(company)}</span>`;
  const dots = ['#F2B84B', c.brand2, '#3E8E7E', '#F2B84B', c.brand2, '#3E8E7E', '#F2B84B'].map((colour) => `<span style="display:inline-block;width:8px;height:8px;border-radius:8px;background:${colour};margin:0 7px">&#8203;</span>`).join('');
  return {
    kind: 'markup',
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px"><tr><td align="center" style="background:#FFF6E9;border:2px solid ${c.brand};border-radius:18px;padding:26px 22px">
      <div style="line-height:8px;font-size:8px">${dots}</div>
      <div aria-hidden="true" style="font-size:54px;line-height:1.2;padding:14px 0 6px">&#127874;</div>
      <div dir="auto" style="font-family:Georgia,'Times New Roman',serif;font-size:19px;line-height:1.5;color:#211B1A;padding:4px 0 18px">${escapeHtml(words.body)}</div>
      <div style="background:#FFFFFF;border-radius:10px;display:inline-block;padding:8px 14px">${mark}</div>
      <div style="line-height:8px;font-size:8px;padding-top:20px">${dots}</div>
    </td></tr></table>`,
    text: `${words.body}\n— ${company}`,
  };
}

export function birthdayGreetingEmail(p: { words: GreetingWords; company: string; card: boolean; lang: Lang; link: string }, opts?: TemplateOptions): EmailContent {
  const tr = translator(p.lang);
  const blocks: Block[] = [p.card ? cardBlock(p.words, p.company, opts) : { kind: 'text', text: p.words.body }, { kind: 'button', label: tr.t('Open', undefined, 'button'), href: p.link }];
  const { html, text } = renderEmail({ preheader: p.words.body, heading: p.words.title, blocks, brand: opts?.brand, locale: p.lang });
  return { subject: p.words.title, html, text };
}
