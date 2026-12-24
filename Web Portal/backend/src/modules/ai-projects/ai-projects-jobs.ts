/**
 * AI for projects: the AI's part of the Team update and of a plan runs as a background job (ai-jobs), so a provider
 * that takes two minutes or more never holds a page — the page shows the plain version at once and swaps in the AI's
 * when the job is done. The result is kept in the job itself (outcome OFFERED); nothing is saved anywhere else.
 */
import type { AiJobHandler } from '../ai-jobs/ai-job-runner';
import type { AiJobError, AiJobRecord } from '../ai-jobs/ai-job-store';
import type { ChatCall } from '../ai/ai-feature-service';
import { parseJsonObject } from '../ai/ai-feature-service';
import { PLAN_SCHEMA, STATUS_SCHEMA } from '../ai/ai-schemas';
import { HttpError } from '../../lib/http-errors';
import type { WorkCalendar } from '../../lib/working-days';
import { acceptStatus, statusFactsText, statusSystem, type StatusFacts } from './status-report';
import { acceptPlan, planPrompt, planSystem, type PlanFrame } from './plan';
import type { Lang } from './lang';

export interface StatusJobInput {
  facts: StatusFacts;
  lang: Lang;
}
export interface PlanJobInput {
  text: string;
  frame: PlanFrame;
  calendar: WorkCalendar;
  lang: Lang;
}

export interface AiProjectsJobDeps {
  /** One model call for this person (counts against their daily AI limit). */
  chat(call: ChatCall, requester: { userId: string }): Promise<string>;
}

export class UnusableAnswerError extends HttpError {
  constructor() {
    super('The AI’s answer couldn’t be used. The plain version is shown.', 'AI_ANSWER_UNUSABLE', 422);
  }
}

function describe(err: unknown): AiJobError {
  if (err instanceof HttpError) return { message: err.message, code: err.code, status: err.status };
  return { message: 'The AI couldn’t write it this time. The plain version is shown.', code: null, status: 500 };
}

const kept = async () => ({ outcome: 'OFFERED' });

export function createAiProjectsJobs(deps: AiProjectsJobDeps): { status: AiJobHandler; plan: AiJobHandler } {
  const status: AiJobHandler = {
    async run(job: AiJobRecord, signal) {
      const input = job.input as unknown as StatusJobInput;
      const text = await deps.chat(
        { system: statusSystem(input.lang), prompt: statusFactsText(input.facts), maxTokens: 1200, json: true, schema: STATUS_SCHEMA, signal, idempotencyKey: `tasks-status-${job.id}`, feature: 'Team update' },
        { userId: job.requestedById },
      );
      const { report, aiParts } = acceptStatus(parseJsonObject(text), input.facts, input.lang);
      if (aiParts === 0) throw new UnusableAnswerError();
      return { report, aiParts };
    },
    save: kept,
    describe,
  };
  const plan: AiJobHandler = {
    async run(job: AiJobRecord, signal) {
      const input = job.input as unknown as PlanJobInput;
      const text = await deps.chat(
        { system: planSystem(input.lang), prompt: planPrompt(input.text, input.frame), maxTokens: 3000, json: true, schema: PLAN_SCHEMA, signal, idempotencyKey: `tasks-plan-${job.id}`, feature: 'plan from a sentence' },
        { userId: job.requestedById },
      );
      const draft = acceptPlan(parseJsonObject(text), input.text, input.frame, input.calendar, input.lang);
      if (!draft) throw new UnusableAnswerError();
      return { draft };
    },
    save: kept,
    describe,
  };
  return { status, plan };
}
