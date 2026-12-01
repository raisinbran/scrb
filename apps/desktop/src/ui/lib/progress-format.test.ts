import { describe, expect, it } from 'vitest';
import { estimateRemainingMs, formatEta, formatPercent } from './progress-format.ts';

const START = '2026-12-01T10:00:00.000Z';
const at = (seconds: number) => Date.parse(START) + seconds * 1000;

describe('formatPercent', () => {
  it('shows one decimal place', () => {
    expect(formatPercent(0)).toBe('0.0%');
    expect(formatPercent(0.4234)).toBe('42.3%');
    expect(formatPercent(1)).toBe('100.0%');
  });
  it('never rounds up to a higher tenth', () => {
    expect(formatPercent(0.9999)).toBe('99.9%');
  });
  it('keeps odd values inside 0 to 100', () => {
    expect(formatPercent(-1)).toBe('0.0%');
    expect(formatPercent(7)).toBe('100.0%');
    expect(formatPercent(Number.NaN)).toBe('0.0%');
  });
});

describe('estimateRemainingMs', () => {
  const running = (fraction: number) => ({
    stage: 'transcribing' as const,
    fraction,
    startedAt: START,
  });
  it('is unknown while waiting, too early or too little is done', () => {
    expect(estimateRemainingMs(null, at(600))).toBeNull();
    expect(
      estimateRemainingMs({ stage: 'queued', fraction: 0, startedAt: START }, at(600)),
    ).toBeNull();
    expect(estimateRemainingMs(running(0.5), at(10))).toBeNull();
    expect(estimateRemainingMs(running(0.01), at(600))).toBeNull();
  });
  it('extends the measured speed to the rest of the pass', () => {
    // 25% in 10 minutes leaves 30 more minutes.
    expect(estimateRemainingMs(running(0.25), at(600))).toBeCloseTo(30 * 60_000);
  });
  it('reaches zero at the end', () => {
    expect(estimateRemainingMs(running(1), at(600))).toBe(0);
  });
});

describe('formatEta', () => {
  it('reads as an approximation', () => {
    expect(formatEta(20_000)).toBe('less than a minute left');
    expect(formatEta(5 * 60_000)).toBe('about 5 min left');
    expect(formatEta(72 * 60_000)).toBe('about 1 h 12 min left');
    expect(formatEta(120 * 60_000)).toBe('about 2 h left');
  });
});
