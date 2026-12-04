import type SharpType from 'sharp';

/**
 * MICO360 AI and WebP pictures (its guide §5 and §11, Connect 2.6.31). From 2.6.31 the platform takes a
 * WebP wherever it takes PDF/PNG/JPEG/BMP/TIFF/GIF and turns it into a PNG itself; older servers (live ran
 * 2.6.28 on 4 Dec 2026) refuse it. So Tasks sends MICO360 AI a PNG instead — made the way 2.6.31 makes it
 * (upright from its EXIF, the first frame of an animated one, transparency kept) — and that works on both.
 * Within the platform's limits for a WebP: at most 50 million pixels, and the PNG at most 64 MB. Anything
 * it can't do (a damaged file, too large, a server where the picture library won't load) leaves the
 * picture as it came, as before. Other providers are not touched (callers only use this for MICO360 AI).
 */

type Sharp = typeof SharpType;

/** The platform's limit for one picture or page (guide §5, §11). */
export const MICO_PICTURE_MAX_PIXELS = 50_000_000;
/** The platform's limit for a document, which a converted WebP must also fit as a PNG (guide §11). */
export const MICO_PNG_MAX_BYTES = 64 * 1024 * 1024;
/** A conversion taking longer than this is given up (a crafted file can't keep the server busy). */
const CONVERT_SECONDS = 20;

export interface WebpConverterOptions {
  /** Where the picture library comes from (tests stand in for it). */
  load?: () => Promise<Sharp>;
  warn?: (message: string, meta?: Record<string, unknown>) => void;
  maxPixels?: number;
  maxBytes?: number;
}

export interface WebpConverter {
  /** The WebP as a PNG; null when it can't be converted (the caller sends it as it came). */
  toPng(data: Buffer): Promise<Buffer | null>;
  /** A WebP picture as a PNG one (its file name too, when it has one); anything else exactly as it came. */
  readable<T extends { data: Buffer; mimeType: string; filename?: string }>(picture: T): Promise<T>;
}

export const isWebp = (mimeType: string): boolean => mimeType.trim().toLowerCase() === 'image/webp';

async function loadSharp(): Promise<Sharp> {
  const { default: sharp } = await import('sharp');
  sharp.concurrency(1);
  sharp.cache(false);
  return sharp;
}

export function createWebpConverter({ load = loadSharp, warn = () => {}, maxPixels = MICO_PICTURE_MAX_PIXELS, maxBytes = MICO_PNG_MAX_BYTES }: WebpConverterOptions = {}): WebpConverter {
  let loading: Promise<Sharp | null> | null = null;
  const library = () =>
    (loading ??= load().catch((err: unknown) => {
      warn('MICO360 AI: WebP pictures are sent as they are: the picture library could not load', { err });
      return null;
    }));

  async function toPng(data: Buffer): Promise<Buffer | null> {
    const sharp = await library();
    if (!sharp) return null;
    try {
      // The first frame only (sharp's default), turned upright from its EXIF; a PNG keeps the transparency.
      const png = await sharp(data, { limitInputPixels: maxPixels, pages: 1 })
        .rotate()
        .png({ compressionLevel: 6 })
        .timeout({ seconds: CONVERT_SECONDS })
        .toBuffer();
      if (png.length > maxBytes) {
        warn('MICO360 AI: a WebP picture is sent as it is: as a PNG it is over the platform’s size limit', { bytes: png.length });
        return null;
      }
      return png;
    } catch (err) {
      warn('MICO360 AI: a WebP picture is sent as it is: it could not be converted to PNG', { err, bytes: data.length });
      return null;
    }
  }

  async function readable<T extends { data: Buffer; mimeType: string; filename?: string }>(picture: T): Promise<T> {
    if (!isWebp(picture.mimeType)) return picture;
    const png = await toPng(picture.data);
    if (!png) return picture;
    const out = { ...picture, data: png, mimeType: 'image/png' };
    if (typeof picture.filename === 'string') out.filename = /\.webp$/i.test(picture.filename) ? picture.filename.replace(/\.webp$/i, '.png') : `${picture.filename}.png`;
    return out;
  }

  return { toPng, readable };
}

const shared = createWebpConverter();

/** The shared converter's `readable` (one picture library for the server). */
export const micoReadable: WebpConverter['readable'] = (picture) => shared.readable(picture);
