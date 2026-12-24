import type { FeedbackReason } from '../../api/ai-insights';
import { msg } from '../../lib/i18n';

export const FEEDBACK_REASONS: ReadonlyArray<{ id: FeedbackReason; label: string }> = [
  { id: 'WRONG', label: msg('It’s wrong') },
  { id: 'MISSING', label: msg('Something is missing') },
  { id: 'UNCLEAR', label: msg('It’s hard to understand') },
  { id: 'LANGUAGE', label: msg('Wrong language') },
  { id: 'OTHER', label: msg('Something else') },
];
