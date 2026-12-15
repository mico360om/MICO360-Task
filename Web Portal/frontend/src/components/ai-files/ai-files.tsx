import { createContext, lazy, Suspense, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { aiFilesApi } from '../../api/ai-files';

/**
 * AI lane D (16 Dec 2026): "Translate" (people whose language is Arabic — owner) and "Read this file", both only when
 * pressed. The signed-in shell asks once which of them this person has (switch on, a chat model set up); the buttons
 * and their panels are a chunk of their own, loaded only where a button shows. Without the provider (tests, the
 * Client portal) nothing shows.
 */
export interface AiFilesStatus {
  translate: boolean;
  readFiles: boolean;
}

export const AI_FILES_STATUS_KEY = ['ai-files-status'] as const;
const AiFilesContext = createContext<AiFilesStatus | null>(null);

export function AiFilesProvider({ children }: { children: ReactNode }) {
  const q = useQuery({
    queryKey: AI_FILES_STATUS_KEY,
    queryFn: () => aiFilesApi(apiClient).status(),
    staleTime: 60_000,
    retry: false,
  });
  return <AiFilesContext.Provider value={q.data ?? null}>{children}</AiFilesContext.Provider>;
}

/** Which AI buttons this person has (null: none, or not known yet). */
export const useAiFiles = (): AiFilesStatus | null => useContext(AiFilesContext);

const TranslateButton = lazy(() => import('./TranslateButton'));
const FileFactsButton = lazy(() => import('./FileFactsButton'));

/** "Translate" under a comment, a task's description or a meeting note — for Arabic users. */
export function AiTranslate(props: { kind: 'comment' | 'task' | 'note'; id: string; className?: string }) {
  if (!useAiFiles()?.translate) return null;
  return (
    <Suspense fallback={null}>
      <TranslateButton {...props} />
    </Suspense>
  );
}

const READABLE = /^(application\/pdf|image\/(jpeg|png|webp|gif))$/i;

/** "Read this file" on a task's PDF or photo. */
export function AiReadFile(props: { fileId: string; filename: string; mimeType: string }) {
  if (!useAiFiles()?.readFiles || !READABLE.test(props.mimeType ?? '')) return null;
  return (
    <Suspense fallback={null}>
      <FileFactsButton {...props} />
    </Suspense>
  );
}
