/**
 * The birthday greeting's email (21 Dec 2026; a warmer look 1 Jan 2027): the greeting in the company's brand, centred,
 * under a large picture of its own (the emoji its title ends with, else a cake). When the company switched the card on,
 * it is a whole birthday card: a band in the company's colours with the greeting, the message under it and the
 * company's logo. Drawn with plain tables and colours, so it shows even when a mail program blocks pictures. The words
 * come in finished — a company's own or a built-in one already in the reader's language — and are escaped here: they
 * are plain text, whatever was typed.
 */
import { translator } from '../../lib/server-i18n';
import type { Lang } from '../../lib/i18n-core';
import { resolveBrand, type Brand } from '../email/brand';
import { escapeHtml, renderEmail, safeHref, type Block } from '../email/email-layout';
import type { EmailContent, TemplateOptions } from '../email/email-templates';

export interface GreetingWords {
  title: string;
  body: string;
}

const LAST_EMOJI = /\s*(\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*)\s*$/u;

/** "Happy birthday, Sara! 🎁" → the large picture (🎁) and the heading without it; no emoji at the end: a cake. */
export function greetingPicture(title: string): { picture: string; heading: string } {
  const m = LAST_EMOJI.exec(title);
  const heading = m ? title.slice(0, m.index).trim() : title.trim();
  return m && heading ? { picture: m[1]!, heading } : { picture: '🎂', heading: title.trim() };
}

const CONFETTI = ['#F2B84B', '#3E8E7E', '#E58F7B', '#F7D98B', '#6FA8C9', '#F2B84B', '#3E8E7E', '#E58F7B', '#6FA8C9'];
/** A line of confetti: small dots and dashes in soft colours. */
const confetti = (from: number) =>
  `<div aria-hidden="true" style="line-height:10px;font-size:8px;white-space:nowrap">${CONFETTI.map((_, i) => {
    const colour = CONFETTI[(i + from) % CONFETTI.length]!;
    return `<span style="display:inline-block;width:${(i + from) % 3 === 1 ? 16 : 7}px;height:7px;border-radius:7px;background:${colour};margin:0 6px">&#8203;</span>`;
  }).join('')}</div>`;

const picture = (emoji: string, background: string) =>
  `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto"><tr><td aria-hidden="true" width="92" height="92" align="center" valign="middle" bgcolor="${background}" style="width:92px;height:92px;border-radius:46px;background:${background};font-size:48px;line-height:92px;text-align:center">${emoji}</td></tr></table>`;

/** The company's logo on its white plate, else its name. */
function companyMark(company: string, brand: Brand): string {
  const box = brand.logoUrl ? brand.logoBox : undefined;
  return box
    ? `<img src="${safeHref(brand.logoUrl!)}" alt="${escapeHtml(box.alt)}" width="${box.width}" height="${box.height}" style="display:inline-block;border:0;width:${box.width}px;height:${box.height}px"/>`
    : `<span dir="auto" style="font-size:14px;font-weight:700;color:${brand.colors.brand}">${escapeHtml(company)}</span>`;
}

/** Without the card: the picture, the greeting and the message, centred on the email's own background. */
function plainBlock(words: GreetingWords, brand: Brand): Block {
  const c = brand.colors;
  const p = greetingPicture(words.title);
  return {
    kind: 'markup',
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 12px"><tr><td align="center" style="padding:10px 0 0;text-align:center">
      ${picture(p.picture, '#FFF1DC')}
      <h1 class="email-heading" dir="auto" style="margin:18px 0 14px;font-size:28px;line-height:1.25;font-weight:800;color:${c.ink};text-align:center">${escapeHtml(p.heading)}</h1>
      ${confetti(0)}
      <p class="email-text" dir="auto" style="margin:16px auto 8px;max-width:500px;font-size:17px;line-height:1.65;color:${c.ink};text-align:center">${escapeHtml(words.body)}</p>
    </td></tr></table>`,
    text: words.body,
  };
}

/** The card: the greeting on a band in the company's colours, the message on warm paper, signed with its logo. */
function cardBlock(words: GreetingWords, company: string, brand: Brand): Block {
  const c = brand.colors;
  const p = greetingPicture(words.title);
  return {
    kind: 'markup',
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;border-radius:20px;overflow:hidden;border:1px solid #EAD9BF;border-collapse:separate">
      <tr><td align="center" bgcolor="${c.brand}" style="background:${c.brand};background:linear-gradient(135deg,${c.brand2} 0%,${c.brand} 100%);padding:26px 22px 28px;text-align:center">
        ${confetti(0)}
        <div style="height:20px;line-height:20px;font-size:0">&#8203;</div>
        ${picture(p.picture, '#FFFFFF')}
        <h1 dir="auto" style="margin:20px 0 18px;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.3;font-weight:700;color:${c.onBrand};text-align:center">${escapeHtml(p.heading)}</h1>
        ${confetti(4)}
      </td></tr>
      <tr><td align="center" bgcolor="#FFF9EF" style="background:#FFF9EF;padding:30px 26px 28px;text-align:center">
        <div dir="auto" style="max-width:500px;margin:0 auto;font-family:Georgia,'Times New Roman',serif;font-size:19px;line-height:1.65;color:#2B2220;text-align:center">${escapeHtml(words.body)}</div>
        <div style="height:22px;line-height:22px;font-size:0">&#8203;</div>
        <div style="background:#FFFFFF;border:1px solid #EAD9BF;border-radius:12px;display:inline-block;padding:10px 18px">${companyMark(company, brand)}</div>
      </td></tr>
    </table>`,
    text: `${words.body}\n— ${company}`,
  };
}

export function birthdayGreetingEmail(p: { words: GreetingWords; company: string; card: boolean; lang: Lang; link: string }, opts?: TemplateOptions): EmailContent {
  const tr = translator(p.lang);
  const brand = resolveBrand(opts?.brand);
  const blocks: Block[] = [p.card ? cardBlock(p.words, p.company, brand) : plainBlock(p.words, brand), { kind: 'button', label: tr.t('Open the dashboard'), href: p.link, center: true }];
  const { html, text } = renderEmail({ preheader: p.words.body, heading: p.words.title, ownHeading: true, blocks, brand: opts?.brand, locale: p.lang });
  return { subject: p.words.title, html, text };
}
