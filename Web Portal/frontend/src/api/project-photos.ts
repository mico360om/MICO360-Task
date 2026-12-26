import type { ApiClient } from '../lib/api-client';
import { assetUrl } from './client';

/** A picture on one of a project's tasks, or on a note of one of its meetings. */
export interface ProjectPhoto {
  id: string;
  /** The full picture's link, signed for the person who asked. */
  url: string;
  filename: string;
  createdAt: string;
  /** Its day in the company's time zone (YYYY-MM-DD). */
  day: string;
  by: string;
  kind: 'task' | 'meeting';
  /** The task (with its key) or the meeting (key null). */
  on: { id: string; key: string | null; title: string };
  /** "Show to client" (task files only). */
  clientVisible: boolean;
}
export interface ProjectPhotosPage {
  photos: ProjectPhoto[];
  nextCursor: string | null;
  /** Runs the project: may make the PDF for the client. */
  canMakePdf: boolean;
  /** With the first page, for whoever may make the PDF: the pictures marked "Show to client" (the newest 60). */
  shownToClient?: { total: number; ids: string[] };
}
export type PhotosShow = 'all' | 'tasks' | 'meetings';
export interface PhotosFilter {
  from: string;
  to: string;
  show: PhotosShow;
}

/** The most pictures one PDF holds (the server's own limit). */
export const MAX_PDF_PHOTOS = 60;

export const projectPhotosKey = (projectId: string) => ['project-photos', projectId] as const;

/** The small copy for the grid: the same signed link, asked for small. */
export const smallPhotoUrl = (p: Pick<ProjectPhoto, 'url'>) => assetUrl(`${p.url}${p.url.includes('?') ? '&' : '?'}small=1`);

export function projectPhotosApi(client: ApiClient) {
  return {
    page: (projectId: string, f: PhotosFilter, cursor?: string) => {
      const qs = new URLSearchParams();
      if (f.from) qs.set('from', f.from);
      if (f.to) qs.set('to', f.to);
      if (f.show !== 'all') qs.set('show', f.show);
      if (cursor) qs.set('cursor', cursor);
      const s = qs.toString();
      return client.get<{ data: ProjectPhotosPage }>(`/projects/${encodeURIComponent(projectId)}/photos${s ? `?${s}` : ''}`).then((r) => r.data);
    },
    pdf: (projectId: string, ask: { ids: string[]; title: string; showNames: boolean }, signal?: AbortSignal) => client.postBlob(`/projects/${encodeURIComponent(projectId)}/photos.pdf`, ask, { signal }),
  };
}
