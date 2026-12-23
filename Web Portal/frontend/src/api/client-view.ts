import { ApiError } from '../lib/api-client';
import { fileNameFromDisposition } from '../lib/download';
import { currentLang } from '../lib/i18n';
import type { FinalMinutesContent } from './meetings';
import type { ClientInspection, ClientInspectionSummary } from './inspections';

export type { ClientInspection, ClientInspectionSummary };

/**
 * The client page's own API: a client following one shared project, with no MICO360 account. It
 * sends the private link in a header and the device's session as its (httpOnly) cookie, and never
 * a staff token — the staff app's API client isn't used here at all.
 */

const DEFAULT_BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1';

export interface ClientViewItem {
  /** 1.22.3: the task's number (MICO-142); an older server sends none. */
  key?: string | null;
  title: string;
  /** 'Not started' | 'In progress' | 'In review' | 'On hold' | 'Done'. */
  status: string;
  /** 'YYYY-MM-DD'. */
  dueDate: string | null;
  /** Past its due day and not done (never one waiting for approval); an older server sends none. */
  late?: boolean;
}

export interface ClientViewMinutes {
  id: string;
  title: string;
  date: string;
  approvedOn: string | null;
  content: FinalMinutesContent;
}

export interface ClientView {
  viewer: { name: string; email: string };
  project: {
    name: string;
    code: string;
    number: string | null;
    clientName: string | null;
    status: string;
    statusLabel: string;
    color: string;
    icon: string | null;
    imageUrl: string | null;
  };
  progress: { percentDone: number };
  timeline: { startDate: string | null; targetDate: string | null; today: string; elapsedPercent: number | null };
  milestones: ClientViewItem[];
  tasks: ClientViewItem[];
  minutes: ClientViewMinutes[];
  /** Finished inspection reports someone who runs the project marked "Show to client" (an older server sends none). */
  inspections?: ClientInspectionSummary[];
  /** When the server read this (the page's "Updated …"). */
  generatedAt: string;
  /** The company time zone, which "Updated …" is written in (an older server sends none). */
  timeZone?: string;
  /**
   * companies: the project's main company — its name and logo (null: the built-in logo) — while the
   * site has two or more active companies; null (or missing, an older server) with one: the page is unchanged.
   */
  company?: { name: string; logoUrl: string | null } | null;
}

async function errorOf(res: Response): Promise<ApiError> {
  let code = 'ERROR';
  let message = `Request failed (${res.status})`;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    code = body.error?.code ?? code;
    message = body.error?.message ?? message;
  } catch {
    /* not JSON */
  }
  return new ApiError(res.status, code, message);
}

/** The answer to "email me a code". */
export type CodeRequestAnswer = { sent: true } | { sent: false; retryAfterSeconds: number };

export function clientViewApi(link: string, opts: { baseUrl?: string; fetch?: typeof fetch } = {}) {
  const base = (opts.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '');
  const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  async function send(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
    const hasBody = init.body !== undefined;
    const res = await doFetch(`${base}/client${path}`, {
      method: init.method ?? 'GET',
      credentials: 'include',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { 'X-Client-Link': link, ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
      ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
    });
    if (!res.ok) throw await errorOf(res);
    return res;
  }

  return {
    view: async (): Promise<ClientView> => ((await (await send('/view')).json()) as { data: ClientView }).data,
    /** The "How to use this page" video's address; null while there is none. */
    helpVideo: async (): Promise<string | null> => ((await (await send('/help')).json()) as { data?: { videoUrl?: string | null } }).data?.videoUrl ?? null,
    /** `sent: false` (with the seconds to wait) when the same address asked less than a minute ago. */
    requestCode: async (email: string): Promise<CodeRequestAnswer> => {
      const res = await send('/code', { method: 'POST', body: { email } });
      const data = ((await res.json().catch(() => null)) as { data?: { sent?: unknown; retryAfterSeconds?: unknown } } | null)?.data;
      return data?.sent === false && typeof data.retryAfterSeconds === 'number' ? { sent: false, retryAfterSeconds: data.retryAfterSeconds } : { sent: true };
    },
    verify: async (email: string, code: string): Promise<void> => {
      await send('/verify', { method: 'POST', body: { email, code } });
    },
    signOut: async (): Promise<void> => {
      await send('/sign-out', { method: 'POST' });
    },
    minutesPdf: async (meetingId: string): Promise<{ blob: Blob; fileName: string }> => {
      const res = await send(`/minutes/${encodeURIComponent(meetingId)}/pdf${pdfLang()}`);
      return { blob: await res.blob(), fileName: fileNameFromDisposition(res.headers.get('Content-Disposition')) ?? 'minutes.pdf' };
    },
    /** One shown report in full (its items and signatures), read when it is opened. */
    inspection: async (inspectionId: string): Promise<ClientInspection> => ((await (await send(`/inspections/${encodeURIComponent(inspectionId)}`)).json()) as { data: ClientInspection }).data,
    inspectionPdf: async (inspectionId: string): Promise<{ blob: Blob; fileName: string }> => {
      const res = await send(`/inspections/${encodeURIComponent(inspectionId)}/pdf${pdfLang()}`);
      return { blob: await res.blob(), fileName: fileNameFromDisposition(res.headers.get('Content-Disposition')) ?? 'inspection-report.pdf' };
    },
  };
}

/** Arabic version: a shared-link client has no account, so its PDFs ask for the page's language. */
const pdfLang = (): string => (currentLang() === 'ar' ? '?lang=ar' : '');

export type ClientViewApi = ReturnType<typeof clientViewApi>;
