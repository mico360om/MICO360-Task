import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { micoAiApi, type MicoAiAbout } from '../../api/mico-ai';
import { MICO_AI_STATUS_KEY } from './status-key';
import { NeedsInternet } from '../offline/NeedsInternet';
import { t } from '../../lib/i18n';

/** "Ask MICO AI" on a task, project or meeting (24 Dec 2026): a new chat that already knows which one. Only when MICO AI is set up. */
export function AskMicoAi({ about, className, words = '' }: { about: MicoAiAbout; className: string; words?: string }) {
  const q = useQuery({ queryKey: MICO_AI_STATUS_KEY, queryFn: () => micoAiApi(apiClient).status(), staleTime: 60_000, retry: false });
  if (!q.data?.ready) return null;
  return (
    <NeedsInternet>
      <Link to="/mico-ai" state={{ about }} data-ask-mico-ai={about.type} title={t('Ask MICO AI about “{name}”', { name: about.label })} className={className}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none">
          <path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.6A7.5 7.5 0 1 1 20 11.5z" />
          <path d="M12.5 8l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z" />
        </svg>
        <span className={words}>{t('Ask MICO AI')}</span>
      </Link>
    </NeedsInternet>
  );
}
