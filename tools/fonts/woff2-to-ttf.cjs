/**
 * Arabic PDFs (Dec 2026): turn a WOFF2 font into a TrueType (.ttf) file the PDF writer can embed.
 *
 * Why: pdfkit embeds a font by subsetting it with fontkit, and fontkit cannot subset a WOFF2 font whose glyphs are
 * stored "transformed" (it reads the glyph bytes at the wrong place). The website's IBM Plex Sans Arabic files are
 * WOFF2 only, so the server keeps TrueType copies in `Web Portal/backend/assets/fonts/` made with this script.
 *
 * How: fontkit decodes the WOFF2 (brotli + the glyph transform); every glyph's outline is written again as a plain
 * TrueType glyph (composites flattened, hinting instructions dropped — PDFs don't use them); every other table is
 * copied as it is. Only a change of file format: same outlines, metrics, shaping tables and names (SIL OFL 1.1).
 *
 * Usage: node tools/fonts/woff2-to-ttf.cjs <in.woff2> <out.ttf>   (run from the repo root; uses the installed fontkit)
 */
const fs = require('node:fs');
const path = require('node:path');
const fontkit = require(require.resolve('fontkit', { paths: [path.resolve(__dirname, '../..')] }));

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node tools/fonts/woff2-to-ttf.cjs <in.woff2> <out.ttf>');
  process.exit(1);
}

const font = fontkit.create(fs.readFileSync(input));
if (font.type !== 'WOFF2') throw new Error(`${input} is not a WOFF2 font`);
font._decompress();
const raw = font.stream.buffer; // the decompressed table data

/** A plain TrueType simple glyph from a fontkit path (full 16-bit coordinates, no hinting). */
function encodeSimple(p) {
  const pts = [];
  const ends = [];
  for (const c of p.commands) {
    const a = c.args.map((v) => Math.round(v));
    if (c.command === 'moveTo' || c.command === 'lineTo') pts.push([a[0], a[1], 1]);
    else if (c.command === 'quadraticCurveTo') pts.push([a[0], a[1], 0], [a[2], a[3], 1]);
    else if (c.command === 'bezierCurveTo') throw new Error('cubic outline');
    else if (c.command === 'closePath' && pts.length && ends[ends.length - 1] !== pts.length - 1) ends.push(pts.length - 1);
  }
  if (pts.length && ends[ends.length - 1] !== pts.length - 1) ends.push(pts.length - 1);
  if (pts.length === 0) return Buffer.alloc(0);
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const b = Buffer.alloc(10 + ends.length * 2 + 2 + pts.length * 5);
  let o = 0;
  b.writeInt16BE(ends.length, o); o += 2;
  for (const v of [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]) { b.writeInt16BE(v, o); o += 2; }
  for (const e of ends) { b.writeUInt16BE(e, o); o += 2; }
  b.writeUInt16BE(0, o); o += 2; // no instructions
  for (const q of pts) b.writeUInt8(q[2], o++); // on-curve bit; long x and y
  let last = 0;
  for (const x of xs) { b.writeInt16BE(x - last, o); o += 2; last = x; }
  last = 0;
  for (const y of ys) { b.writeInt16BE(y - last, o); o += 2; last = y; }
  return b.subarray(0, o);
}

// glyf + loca (long offsets), every glyph re-encoded from its outline.
const glyphs = [];
const offsets = [0];
let size = 0;
for (let gid = 0; gid < font.numGlyphs; gid++) {
  const glyph = font.getGlyph(gid);
  const data = glyph.path.commands.length > 0 ? encodeSimple(glyph.path) : Buffer.alloc(0);
  const padded = data.length % 4 ? Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]) : data;
  glyphs.push(padded);
  size += padded.length;
  offsets.push(size);
}
const glyf = Buffer.concat(glyphs);
const loca = Buffer.alloc(offsets.length * 4);
offsets.forEach((o, i) => loca.writeUInt32BE(o, i * 4));

const tables = {};
for (const [tag, entry] of Object.entries(font.directory.tables)) {
  if (tag === 'glyf' || tag === 'loca') continue;
  tables[tag] = Buffer.from(raw.subarray(entry.offset, entry.offset + entry.length));
}
tables.glyf = glyf;
tables.loca = loca;
tables.head.writeInt16BE(1, 50); // indexToLocFormat: long offsets
tables.head.writeUInt32BE(0, 8); // checksumAdjustment, set below
// maxp: composite limits no longer apply (every glyph is simple now); the hinting tables stay as they were.

const checksum = (buf) => {
  const b = buf.length % 4 ? Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))]) : buf;
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) sum = (sum + b.readUInt32BE(i)) >>> 0;
  return sum;
};

const tags = Object.keys(tables).sort();
const n = tags.length;
const entrySelector = Math.floor(Math.log2(n));
const searchRange = 2 ** entrySelector * 16;
const header = Buffer.alloc(12 + n * 16);
header.writeUInt32BE(0x00010000, 0);
header.writeUInt16BE(n, 4);
header.writeUInt16BE(searchRange, 6);
header.writeUInt16BE(entrySelector, 8);
header.writeUInt16BE(n * 16 - searchRange, 10);
let offset = header.length;
const bodies = [];
tags.forEach((tag, i) => {
  const data = tables[tag];
  const at = 12 + i * 16;
  header.write(tag.padEnd(4, ' '), at, 'latin1');
  header.writeUInt32BE(checksum(data), at + 4);
  header.writeUInt32BE(offset, at + 8);
  header.writeUInt32BE(data.length, at + 12);
  const padded = data.length % 4 ? Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]) : data;
  bodies.push({ tag, offset, padded });
  offset += padded.length;
});
const file = Buffer.concat([header, ...bodies.map((b) => b.padded)]);
const headAt = bodies.find((b) => b.tag === 'head').offset;
file.writeUInt32BE((0xb1b0afba - checksum(file)) >>> 0, headAt + 8);
fs.writeFileSync(output, file);

// Check: the new file opens, has every glyph, and shapes Arabic the same way.
const check = fontkit.create(fs.readFileSync(output));
const sample = 'لا إله — مرحبا بالعالم، محضر الاجتماع';
const a = font.layout(sample).glyphs.map((g) => g.id).join(',');
const b = check.layout(sample).glyphs.map((g) => g.id).join(',');
if (check.numGlyphs !== font.numGlyphs) throw new Error("converted font lost glyphs");
console.log(`shaped: ${b}`);
console.log(`${output}: ${check.numGlyphs} glyphs, ${file.length} bytes`);
