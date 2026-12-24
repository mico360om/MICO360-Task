import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUBLIC_PAGES, pageHtml, publicPathOf, sitemapXml } from './public-pages.js';

const SITE = 'https://task.example';
const FRONTEND = join(__dirname, '..', '..', '..', 'frontend');
const INDEX = readFileSync(join(FRONTEND, 'index.html'), 'utf8');
const canonical = (html: string) => html.match(/<link rel="canonical" href="([^"]*)"/)?.[1] ?? null;

describe('what a search engine reads before any script runs', () => {
  it('each public page has its own title, description and one address', () => {
    for (const [path, page] of Object.entries(PUBLIC_PAGES)) {
      const html = pageHtml(INDEX, path, SITE);
      expect(html).toContain(`<title>${page.title.replace('&', '&amp;')}</title>`);
      expect(html.match(/<title>/g)).toHaveLength(1);
      expect(html.match(/<meta name="description"/g)).toHaveLength(1);
      expect(html).toContain(`<meta name="description" content="${page.description}"`);
      expect(canonical(html)).toBe(SITE + path);
      expect(html).toContain('<noscript><main');
      // Search results cut longer ones off.
      expect(page.title.length, path).toBeLessThanOrEqual(60);
      expect(page.description.length, path).toBeGreaterThan(70);
      expect(page.description.length, path).toBeLessThanOrEqual(160);
    }
  });

  it('the site root and a trailing slash or question mark lead to the same address', () => {
    for (const url of ['/', '/login', '/login/', '/login?next=%2Fprojects', '/?x=1']) expect(canonical(pageHtml(INDEX, url, SITE)), url).toBe(`${SITE}/login`);
  });

  it('a private page says nothing about itself: the general preview only', () => {
    for (const url of ['/projects/p1', '/client/secret-token', '/reset?token=abc', '/constructor', '/__proto__']) {
      const html = pageHtml(INDEX, url, SITE);
      expect(publicPathOf(url), url).toBeNull();
      expect(html).toContain('<title>MICO360 Tasks</title>');
      expect(html).toContain(`content="${SITE}/brand/share.png"`);
      expect(html).not.toMatch(/canonical|og:url|ld\+json|<noscript>|secret-token|token=abc/);
    }
  });

  it('the structured data is valid and an odd site address cannot break out of it', () => {
    const read = (html: string) => JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]!) as { '@graph': { '@type': string }[] };
    expect(read(pageHtml(INDEX, '/login', SITE))['@graph'].map((x) => x['@type'])).toEqual(['Organization', 'WebSite', 'WebApplication']);
    const odd = pageHtml(INDEX, '/login', 'https://x"></script><b>$&');
    expect(odd).not.toContain('</script><b>');
    expect(odd).not.toContain('"><b>');
  });

  it('the sitemap lists the public pages and nothing else', () => {
    expect([...sitemapXml(SITE).matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])).toEqual([`${SITE}/login`, `${SITE}/privacy`, `${SITE}/terms`]);
  });

  it('the website sets the same titles itself', () => {
    const meta = readFileSync(join(FRONTEND, 'src', 'lib', 'page-meta.ts'), 'utf8');
    expect(meta).toContain(`SIGN_IN_TITLE = '${PUBLIC_PAGES['/login']!.title}'`);
    for (const path of ['/privacy', '/terms']) expect(meta).toContain(`'${PUBLIC_PAGES[path]!.title.split(' · ')[0]}', true]`);
  });
});
