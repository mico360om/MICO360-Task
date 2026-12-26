import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { readPdfText } from '../../lib/pdf-read-text';
import { photoPdf, type PhotoPdfContext, type PhotoPdfData } from './photo-pdf';
import { createPhotoPdfRunner } from './photo-pdf-run';

const picture = () => sharp({ create: { width: 300, height: 200, channels: 3, background: '#336699' } }).jpeg().toBuffer();
const ctx = (over: Partial<PhotoPdfContext> = {}): PhotoPdfContext => ({ generatedAt: new Date('2026-12-27T08:00:00.000Z'), timeZone: 'Asia/Muscat', generatedBy: null, companyName: 'Fabrikam', ...over });
const names = { on: 'CNT-1 Pour the slab', by: 'Sara Ali' };
async function data(over: Partial<PhotoPdfData> = {}): Promise<PhotoPdfData> {
  const p = await picture();
  return {
    project: { name: 'Contoso plant', color: '#1E5A8B', icon: null },
    title: 'Slab works',
    photos: [
      { at: new Date('2026-12-20T21:30:00.000Z'), picture: p }, // the 21st in Muscat
      { at: new Date('2026-12-20T08:00:00.000Z'), picture: p },
      { at: new Date('2026-12-20T07:00:00.000Z'), picture: p },
    ],
    ...over,
  };
}

describe('the photos’ PDF', () => {
  it('has the project, the title, the days and the pictures by day', async () => {
    const { text } = readPdfText(photoPdf(await data(), ctx()));
    for (const s of ['Contoso plant', 'Slab works', '20 Dec 2026', '21 Dec 2026', '3 pictures', 'Photo 1', 'Photo 3', 'Fabrikam']) expect(text).toContain(s);
    expect(text.indexOf('Photo 1')).toBeLessThan(text.indexOf('Photo 2'));
  });

  it('names only when they are given; pictures that couldn’t be printed are counted', async () => {
    const d = await data();
    const without = readPdfText(photoPdf({ ...d, photos: [...d.photos, { at: d.photos[2]!.at, picture: null }] }, ctx())).text;
    expect(without).not.toContain('Sara');
    expect(without).not.toMatch(/ by /);
    expect(without).toContain('1 picture couldn’t be printed.');
    const withNames = readPdfText(photoPdf({ ...d, photos: d.photos.map((p) => ({ ...p, names })) }, ctx({ generatedBy: 'Omar Said' }))).text;
    expect(withNames).toContain('CNT-1 Pour the slab');
    expect(withNames).toContain('Sara Ali');
    expect(withNames).toContain('by Omar Said');
  });

  it('is laid out in Arabic, and the same file off the main thread', async () => {
    const d = await data({ title: 'صور الموقع' });
    const c = ctx({ lang: 'ar' });
    const direct = readPdfText(photoPdf(d, c)).text;
    expect(direct).not.toContain('Photo 1');
    expect(readPdfText(await createPhotoPdfRunner()(async () => ({ data: d, ctx: c }))).text).toBe(direct);
  }, 60_000);

  it('sixty pictures fit in a few pages', async () => {
    const p = await picture();
    const pdf = photoPdf(await data({ photos: Array.from({ length: 60 }, (_, i) => ({ at: new Date(Date.UTC(2026, 11, 20, 8, 0, i)), picture: p })) }), ctx());
    expect(readPdfText(pdf).text).toContain('Photo 60');
    expect(pdf.length).toBeLessThan(5_000_000);
  });
});
