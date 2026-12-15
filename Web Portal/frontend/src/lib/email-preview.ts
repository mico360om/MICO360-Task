/**
 * 15 Dec 2026 (live Error log: "The security policy blocked frame-src: https://mico360.com" on /settings) — an email
 * shown as a preview (the daily email, the minutes email). It is shown in a frame with no scripts and no reach into
 * the site, but a link clicked in it opened inside that frame (the footer's "Visit our website" → mico360.com), which
 * the site's security policy refuses. Every link opens in a new tab instead, as it would from the email itself.
 */

/** The frame may open a new tab (left outside the frame's limits); it still runs no scripts and is never the site's own. */
export const EMAIL_PREVIEW_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';

const BASE = '<base target="_blank">';

/** The email's HTML with every link opening in a new tab (a <base target> first thing in its head). */
export function emailPreviewDoc(html: string): string {
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (!head) return `${BASE}${html}`;
  const at = head.index + head[0].length;
  return `${html.slice(0, at)}${BASE}${html.slice(at)}`;
}
