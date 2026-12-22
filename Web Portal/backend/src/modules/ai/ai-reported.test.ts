import { describe, it, expect } from 'vitest';
import { markAiErrorReported, aiErrorReported } from './ai-reported';
import { AiTimeoutError } from './ai-network';
import { createAiDailyService, type AiDailyDeps } from '../ai-daily/ai-daily-service';

// 1.51.1: a MICO360 AI failure was written to the Error log twice — once by the AI connection and once by the
// feature that asked ("MICO360 AI: morning brief failed" and "AI morning brief failed", same counts).
describe('an AI failure is written to the Error log once', () => {
  it('remembers the failures already written', () => {
    const a = new AiTimeoutError('slow');
    const b = new AiTimeoutError('slow');
    markAiErrorReported(a);
    expect(aiErrorReported(a)).toBe(true);
    expect(aiErrorReported(b)).toBe(false);
    expect(aiErrorReported('text')).toBe(false);
    expect(() => markAiErrorReported(null)).not.toThrow();
  });

  it('the morning brief does not write a failure the AI connection already wrote, and writes one it did not', () => {
    const lines: string[] = [];
    const svc = createAiDailyService({ logger: { error: (m: string) => void lines.push(m) } } as unknown as AiDailyDeps);
    const written = new AiTimeoutError('slow');
    markAiErrorReported(written);
    svc.briefJobHandler.describe(written);
    expect(lines).toEqual([]);
    svc.briefJobHandler.describe(new AiTimeoutError('slow'));
    expect(lines).toEqual(['AI morning brief failed']);
  });
});
