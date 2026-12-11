import type { ApiClient } from '../lib/api-client';
import { noteMergedWrite } from '../lib/merged-write';

export interface ApiAttachment {
  id: string;
  taskId: string;
  uploadedById: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  createdAt: string;
  /** 1.23.7: uploaded by a client in the Client portal (shown "From client"; an older server sends none). */
  fromClient?: boolean;
  /** 1.23.7: "Show to client" — clients of the project who may view tasks see it in the portal. */
  clientVisible?: boolean;
  /** Offline app: attached without a connection and not uploaded yet — "Waiting to upload" (never from the server). */
  offlinePending?: boolean;
  /** Offline app: the saved file on this device (its preview until it is uploaded). */
  localBlobId?: string;
}

/** A Word / Excel / PowerPoint file as plain text (the server unpacks it). */
export type OfficePreview =
  | { kind: 'document'; paragraphs: string[]; truncated: boolean }
  | { kind: 'sheet'; sheets: Array<{ name: string; rows: string[][]; truncated: boolean }> }
  | { kind: 'slides'; slides: Array<{ number: number; lines: string[] }>; truncated: boolean };

export function attachmentsApi(client: ApiClient) {
  return {
    list: (taskId: string) =>
      client.get<{ data: ApiAttachment[] }>(`/tasks/${taskId}/attachments`).then((r) => r.data),
    /**
     * Upload one file; `onProgress` hears how much has been sent (0–1). `ids` (offline app, installed): the file's
     * X-Client-Id and Idempotency-Key, the same the kept copy is sent with later — a try whose answer was lost and
     * the kept copy make one attachment.
     */
    upload: (taskId: string, file: File, onProgress?: (fraction: number) => void, ids?: { clientId?: string; idempotencyKey?: string }) => {
      const form = new FormData();
      form.append('file', file, file.name);
      const headers: Record<string, string> = {};
      if (ids?.clientId) headers['X-Client-Id'] = ids.clientId;
      if (ids?.idempotencyKey) headers['Idempotency-Key'] = ids.idempotencyKey;
      const opts = { ...(onProgress ? { onProgress } : {}), ...(Object.keys(headers).length ? { headers } : {}) };
      return client.upload<{ data: ApiAttachment }>(`/tasks/${taskId}/attachments`, form, Object.keys(opts).length ? opts : undefined).then((r) => (noteMergedWrite(r), r.data));
    },
    remove: (attachmentId: string) => client.del<void>(`/attachments/${attachmentId}`),
    /** 1.23.7 "Show to client" on a task's file (who runs the project, or an administrator). */
    setClientVisible: (taskId: string, attachmentId: string, visible: boolean) =>
      client.put<{ data: ApiAttachment }>(`/tasks/${taskId}/attachments/${attachmentId}/client-visible`, { visible }).then((r) => r.data),
    /** The text of a .docx / .xlsx / .pptx attachment, for previewing it in the app. */
    preview: (attachmentId: string) => client.get<{ data: OfficePreview }>(`/attachments/${attachmentId}/preview`).then((r) => r.data),
  };
}
