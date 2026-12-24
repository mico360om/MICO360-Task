/**
 * What a search engine and a link preview read before any script runs (25 Dec 2026, SEO audit). The website is one
 * page (index.html) whose words are drawn by its script, so every address used to be sent with the same title and
 * description. The public pages now carry their own; every other page is private: it gets the general preview only
 * (never a project's or a client's name) and stays "noindex" (web-app.ts `robotsTagFor`).
 *
 * The titles are the ones the website sets itself (frontend lib/page-meta.ts); public-pages.test.ts compares them.
 */
export interface PublicPage {
  title: string;
  description: string;
  /** The words shown when scripts are off. */
  text: string;
}

export const SITE_NAME = 'MICO360 Tasks';
const SITE_DESCRIPTION = 'MICO360 Tasks brings a team’s projects, tasks, Kanban boards, meetings, minutes and reports together in one place, in English and Arabic.';

/** The pages a search engine may list, by their one address ("/" shows the sign-in page, so it is /login). */
export const PUBLIC_PAGES: Record<string, PublicPage> = {
  '/login': {
    title: 'Sign in · MICO360 Tasks – project & task management',
    description: 'Sign in to MICO360 Tasks: projects, tasks, Kanban boards, meetings, minutes and reports for your whole team in one place, in English and Arabic.',
    text: SITE_DESCRIPTION,
  },
  '/privacy': {
    title: 'Privacy policy · MICO360 Tasks',
    description: 'What information MICO360 Tasks keeps about the people who use it, why it is kept, who can see it, and how to ask for a copy or a correction.',
    text: 'This page explains what information MICO360 Tasks keeps, why, and who can see it.',
  },
  '/terms': {
    title: 'Terms of use · MICO360 Tasks',
    description: 'The terms for using MICO360 Tasks: who may use it, how accounts and company information are looked after, and what is expected of everyone.',
    text: 'This page explains the terms for using MICO360 Tasks.',
  },
};

/** The public page an address shows ("/" and "/login/" are the sign-in page), or null for a private one. */
export function publicPathOf(url: string): string | null {
  const path = url.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/login';
  return Object.hasOwn(PUBLIC_PAGES, path) ? path : null;
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The facts about the site for search engines (schema.org): only what is true on the page, no ratings or prices. */
function structuredData(site: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': `${site}/#organization`, name: 'MICO360', logo: `${site}/icons/icon-512.png`, address: { '@type': 'PostalAddress', addressLocality: 'Muscat', addressCountry: 'OM' } },
      { '@type': 'WebSite', '@id': `${site}/#website`, url: `${site}/login`, name: SITE_NAME, inLanguage: ['en', 'ar'], publisher: { '@id': `${site}/#organization` } },
      { '@type': 'WebApplication', name: SITE_NAME, url: `${site}/login`, description: SITE_DESCRIPTION, applicationCategory: 'BusinessApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript', publisher: { '@id': `${site}/#organization` } },
    ],
  };
  // "<" is written as an escape so nothing in the data can close the script element.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** index.html with the title, description, canonical address, link preview and structured data of the page asked for. */
export function pageHtml(html: string, url: string, site: string): string {
  const path = publicPathOf(url);
  const page = path ? PUBLIC_PAGES[path]! : null;
  const title = page?.title ?? SITE_NAME;
  const description = page?.description ?? SITE_DESCRIPTION;
  const image = `${site}/brand/share.png`;
  const head = [
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:title" content="${attr(title)}" />`,
    `<meta property="og:description" content="${attr(description)}" />`,
    `<meta property="og:image" content="${attr(image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="MICO360" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    ...(path
      ? [
          `<link rel="canonical" href="${attr(site + path)}" />`,
          `<meta property="og:url" content="${attr(site + path)}" />`,
          `<script type="application/ld+json">${structuredData(site)}</script>`,
        ]
      : []),
  ].join('\n    ');
  const links = Object.entries(PUBLIC_PAGES)
    .map(([p, x]) => `<a href="${p}">${attr(x.title.split(' · ')[0]!)}</a>`)
    .join(' · ');
  const plain = page
    ? `<noscript><main style="max-width:40rem;margin:3rem auto;padding:0 1rem;font-family:sans-serif;position:relative;z-index:1"><h1>${attr(title.split(' · ')[0]!)} – ${SITE_NAME}</h1><p>${attr(page.text)}</p><p>Please turn on JavaScript to use this website.</p><nav>${links}</nav></main></noscript>`
    : '';
  // Functions, not strings: a "$&" in the text must never be read as a pattern.
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${attr(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, (_m, a: string, b: string) => `${a}${attr(description)}${b}`)
    .replace('</head>', () => `  ${head}\n  </head>`)
    .replace('</body>', () => `${plain}</body>`);
}

/** /sitemap.xml: the public pages only. */
export function sitemapXml(site: string): string {
  const urls = Object.keys(PUBLIC_PAGES).map((p) => `  <url><loc>${attr(site + p)}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
