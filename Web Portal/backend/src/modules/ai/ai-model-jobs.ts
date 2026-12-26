import { NotFoundError, ValidationError } from '../../lib/http-errors';
import { effectiveModel, usableModels, type AiConfig, type AiModel } from './ai-config';

/**
 * A model for each job (owner, 24 Dec 2026): a fast, cheap one for short replies, a stronger one for minutes and
 * reports, and one for MICO AI. A job with no model of its own — or whose model was switched off, removed or is not
 * available now — uses the Chat model, as every feature did before.
 */
export const MODEL_JOBS = ['quick', 'writing', 'assistant'] as const;
export type ModelJob = (typeof MODEL_JOBS)[number];
export type ModelJobs = Partial<Record<ModelJob, string | null>>;

/** Every AI feature, by the name its calls carry (also what "Usage by feature" counts). Null: the Chat model. */
export const FEATURE_JOBS: Record<string, ModelJob | null> = {
  'MICO AI': 'assistant',
  'suggest priority': 'quick',
  'task checklist': 'quick',
  'describe a task': 'quick',
  'describe a meeting': 'quick',
  'smart reply': 'quick',
  'catch me up': 'quick',
  'inbox to tasks': 'quick',
  'find a room': 'quick',
  'AI search': 'quick',
  'course helper': 'quick',
  'schedule a meeting': 'quick',
  Translate: 'quick',
  'warm-up': 'quick',
  'Final MOM': 'writing',
  'Monthly reports': 'writing',
  'Team update': 'writing',
  'plan from a sentence': 'writing',
  'draft agenda': 'writing',
  'meeting description': 'writing',
  'meeting action items': 'writing',
  'prep brief': 'writing',
  'project summary': 'writing',
  'room insights': 'writing',
  'morning brief': 'writing',
  'Read files': null,
};

export const jobOf = (feature: string): ModelJob | null => FEATURE_JOBS[feature] ?? null;

/** The model a feature's calls go to now. */
export function modelForFeature(config: AiConfig, feature: string): AiModel | null {
  const job = jobOf(feature);
  const id = job ? config.jobs?.[job] : null;
  return (id ? usableModels(config, 'chat').find((m) => m.id === id) : undefined) ?? effectiveModel(config, 'chat');
}

export function setJobModel(config: AiConfig, job: ModelJob, modelId: string | null): AiConfig {
  if (modelId !== null) {
    const model = config.models.find((m) => m.id === modelId);
    if (!model) throw new NotFoundError('AI model not found.');
    if (!model.capabilities.includes('chat')) throw new ValidationError('That model does not support chat.');
    if (!model.enabled) throw new ValidationError('Switch that model on first.');
  }
  return { ...config, jobs: { ...config.jobs, [job]: modelId } };
}
