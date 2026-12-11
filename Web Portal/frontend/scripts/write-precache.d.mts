// Types for scripts/write-precache.mjs (its test imports it).
export interface ViteManifestChunk {
  file: string;
  src?: string;
  name?: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
  assets?: string[];
}
export type ViteManifest = Record<string, ViteManifestChunk>;

export interface PrecacheList {
  build: string;
  files: string[];
  index: string[];
  bytes: number;
  skipped: { file: string; reason: string }[];
  dropped: string[];
}

export const BUDGET_BYTES: number;
export const MEDIA_MAX_BYTES: number;
export const OPTIONAL: RegExp[];
export function assetsIn(html: string): string[];
export function precacheList(opts: { manifest: ViteManifest; indexHtml: string; sizeOf: (file: string) => number; budget?: number }): PrecacheList;
export function writePrecache(dist: string, opts?: { budget?: number }): PrecacheList;
