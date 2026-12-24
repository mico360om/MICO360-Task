// Draws the pictures search engines and link previews use, and the small copies of the logo (25 Dec 2026):
//   public/brand/share.png (1200 × 630), public/favicon.ico (32 and 48 px), src/assets/logo.webp and logo-w.webp
//   (the same pixels as public/brand/logo.png and logo-w.png, without loss). Run again only when the logo changes.
//   node scripts/make-share-images.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(ROOT, ...p);

for (const name of ['logo', 'logo-w']) await sharp(at('public', 'brand', `${name}.png`)).webp({ lossless: true, effort: 6 }).toFile(at('src', 'assets', `${name}.webp`));

const logo = await sharp(at('..', 'backend', 'assets', 'logo.png')).resize({ width: 640 }).toBuffer();
const words = Buffer.from(`<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
  <rect width="1200" height="630" fill="#f4f2f0"/><rect y="614" width="1200" height="16" fill="#8B1E1E"/>
  <text x="600" y="492" text-anchor="middle" font-family="Arial, sans-serif" font-size="46" font-weight="700" fill="#2b2422">Projects, tasks and meetings in one place</text>
</svg>`);
await sharp(words).composite([{ input: logo, left: 280, top: 96 }]).png({ palette: true, quality: 90, effort: 10 }).toFile(at('public', 'brand', 'share.png'));

// An .ico is a small table in front of ordinary PNG pictures.
const svg = fs.readFileSync(at('public', 'favicon.svg'));
const sizes = [32, 48];
const pngs = await Promise.all(sizes.map((s) => sharp(svg, { density: 300 }).resize(s, s).png().toBuffer()));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((s, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(s, e);
  head.writeUInt8(s, e + 1);
  head.writeUInt16LE(1, e + 4);
  head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(pngs[i].length, e + 8);
  head.writeUInt32LE(offset, e + 12);
  offset += pngs[i].length;
});
fs.writeFileSync(at('public', 'favicon.ico'), Buffer.concat([head, ...pngs]));
