import { describe, it, expect, vi } from 'vitest';
import sharp from 'sharp';
import { createWebpConverter, micoReadable, MICO_PICTURE_MAX_PIXELS } from './mico360-webp';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isPng = (b: Buffer) => b.subarray(0, 8).equals(PNG_MAGIC);
const solid = (r: number, g: number, b: number, alpha = 1, width = 4, height = 4) => sharp({ create: { width, height, channels: 4, background: { r, g, b, alpha } } });

describe('MICO360 AI: WebP pictures are sent as PNG (Connect 2.6.28 refuses WebP; 2.6.31 converts it itself)', () => {
  it('a WebP becomes a PNG with the same picture', async () => {
    const webp = await solid(0, 128, 255).webp({ lossless: true }).toBuffer();
    const png = await createWebpConverter().toPng(webp);
    expect(png).not.toBeNull();
    expect(isPng(png!)).toBe(true);
    const { data, info } = await sharp(png!).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([4, 4]);
    expect([...data.subarray(0, 3)]).toEqual([0, 128, 255]);
  });

  it('keeps transparency', async () => {
    const webp = await solid(255, 0, 0, 0.5).webp({ lossless: true }).toBuffer();
    const png = await createWebpConverter().toPng(webp);
    const meta = await sharp(png!).metadata();
    expect(meta.hasAlpha).toBe(true);
    const { data } = await sharp(png!).raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBeGreaterThan(100);
    expect(data[3]).toBeLessThan(160);
  });

  it('a WebP whose EXIF says it is turned is made upright', async () => {
    const webp = await solid(10, 20, 30, 1, 20, 10).webp({ lossless: true }).withMetadata({ orientation: 6 }).toBuffer();
    expect((await sharp(webp).metadata()).orientation).toBe(6);
    const png = await createWebpConverter().toPng(webp);
    const meta = await sharp(png!).metadata();
    expect([meta.width, meta.height]).toEqual([10, 20]);
    expect(meta.orientation ?? 1).toBe(1);
  });

  it('an animated WebP is read as its first frame', async () => {
    const red = await solid(255, 0, 0).png().toBuffer();
    const blue = await solid(0, 0, 255).png().toBuffer();
    const webp = await sharp([red, blue], { join: { animated: true } }).webp({ lossless: true }).toBuffer();
    expect((await sharp(webp).metadata()).pages).toBe(2);
    const png = await createWebpConverter().toPng(webp);
    const { data, info } = await sharp(png!).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([4, 4]);
    expect([...data.subarray(0, 3)]).toEqual([255, 0, 0]);
  });

  it('a damaged WebP, one over the pixel limit, or a PNG over the size limit is not converted (null, a note)', async () => {
    const warn = vi.fn();
    expect(await createWebpConverter({ warn }).toPng(Buffer.from('RIFF....WEBPVP8 broken'))).toBeNull();
    const webp = await solid(1, 2, 3, 1, 50, 50).webp({ lossless: true }).toBuffer();
    expect(await createWebpConverter({ warn, maxPixels: 100 }).toPng(webp)).toBeNull();
    expect(await createWebpConverter({ warn, maxBytes: 10 }).toPng(webp)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(3);
    expect(MICO_PICTURE_MAX_PIXELS).toBe(50_000_000);
  });

  it('a server where the picture library will not load sends the WebP as it is', async () => {
    const warn = vi.fn();
    const c = createWebpConverter({ load: () => Promise.reject(new Error('no sharp')), warn });
    const webp = { data: Buffer.from('RIFF....WEBP'), mimeType: 'image/webp' };
    expect(await c.readable(webp)).toBe(webp);
    expect(await c.readable(webp)).toBe(webp);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('readable(): a WebP becomes image/png (other fields kept); other pictures are left exactly as they are', async () => {
    const webp = await solid(0, 255, 0).webp({ lossless: true }).toBuffer();
    const out = await micoReadable({ data: webp, mimeType: 'image/webp', filename: 'site photo.webp' });
    expect(out.mimeType).toBe('image/png');
    expect(out.filename).toBe('site photo.png');
    expect(isPng(out.data)).toBe(true);
    const jpeg = { data: Buffer.from('jpeg bytes'), mimeType: 'image/jpeg' };
    expect(await micoReadable(jpeg)).toBe(jpeg);
    const upper = await micoReadable({ data: webp, mimeType: 'IMAGE/WEBP' });
    expect(upper.mimeType).toBe('image/png');
  });
});
