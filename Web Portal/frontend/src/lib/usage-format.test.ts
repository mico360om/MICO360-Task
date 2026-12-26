import { describe, expect, it } from 'vitest';
import { formatBytes, formatBytesChange, sharePercent } from './usage-format';

const MB = 1024 ** 2;
const GB = 1024 ** 3;
describe('sizes in words', () => {
  it('picks the unit a person would', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(3.44 * MB)).toBe('3.4 MB');
    expect(formatBytes(250 * MB)).toBe('250 MB');
    expect(formatBytes(1.256 * GB)).toBe('1.26 GB');
    expect(formatBytes(48.26 * GB)).toBe('48.3 GB');
    expect(formatBytes(3 * 1024 * GB)).toBe('3 TB');
    expect(formatBytes(-5)).toBe('0 B');
  });
  it('shows growth with its sign', () => {
    expect(formatBytesChange(1.5 * GB)).toBe('+1.5 GB');
    expect(formatBytesChange(-300 * MB)).toBe('−300 MB');
    expect(formatBytesChange(0)).toBe('0 B');
  });
  it('shows a share of the whole', () => {
    expect(sharePercent(25, 100)).toBe('25%');
    expect(sharePercent(0.2, 100)).toBe('<1%');
    expect(sharePercent(0, 100)).toBe('0%');
    expect(sharePercent(5, 0)).toBe('');
  });
});

describe('formatPlanSize', () => {
  it('shows a plan as it was typed, in GB', async () => {
    const { formatPlanSize } = await import('./usage-format');
    expect(formatPlanSize(Math.round(0.9 * 1024 ** 3))).toBe('0.9 GB');
    expect(formatPlanSize(50 * 1024 ** 3)).toBe('50 GB');
  });
});
