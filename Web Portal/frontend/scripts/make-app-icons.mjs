// One-off: the installable website's PNG icons — the MICO360 logo on white (owner's choice, 11 Dec 2026).
// Drawn from the large logo the server uses (backend/assets/logo.png, 2330×1095). Run again only when
// the logo changes:
//   node scripts/make-app-icons.mjs
// It uses sharp, which the monorepo already has (the server shrinks pictures with it); the website
// itself gains no dependency. The PNGs are committed under public/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, '..', 'public');
const LOGO = join(HERE, '..', '..', 'backend', 'assets', 'logo.png');
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };

/** The logo trimmed to its own edges, `width` pixels wide. */
async function logo(width) {
  const trimmed = await sharp(LOGO).trim().toBuffer();
  return sharp(trimmed).resize({ width, kernel: 'lanczos3' }).png().toBuffer();
}

/**
 * The logo centred on white. `share` is the logo's width as a part of the icon's:
 * - "any" icons: a white rounded tile (clear corners), the logo large;
 * - maskable: white to every edge, the logo inside the middle 80% circle a phone may cut it to
 *   (the logo is about 2.1 times as wide as it is tall, so 0.72 keeps its corners in that circle);
 * - Apple: white to every edge (iOS rounds the corners itself).
 */
async function png(size, file, { share, rounded }) {
  const mark = await logo(Math.round(size * share));
  const meta = await sharp(mark).metadata();
  let img = sharp({ create: { width: size, height: size, channels: 4, background: WHITE } }).composite([
    { input: mark, left: Math.round((size - meta.width) / 2), top: Math.round((size - meta.height) / 2) },
  ]);
  if (rounded) {
    const r = Math.round(size * (13 / 48));
    const inset = Math.round(size * (3 / 48));
    const box = size - 2 * inset;
    const mask = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect x="${inset}" y="${inset}" width="${box}" height="${box}" rx="${r}" fill="#fff"/></svg>`,
    );
    img = sharp(await img.png().toBuffer()).composite([{ input: mask, blend: 'dest-in' }]);
  } else {
    img = sharp(await img.png().toBuffer()).flatten({ background: '#ffffff' });
  }
  const out = join(PUBLIC, file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, await img.png({ compressionLevel: 9 }).toBuffer());
  console.log(`${file} ${size}x${size}`);
}

await png(192, 'icons/icon-192.png', { share: 0.8, rounded: true });
await png(512, 'icons/icon-512.png', { share: 0.8, rounded: true });
await png(512, 'icons/icon-maskable-512.png', { share: 0.72, rounded: false });
await png(180, 'apple-touch-icon.png', { share: 0.84, rounded: false });
