import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LiveGuard, PassCounter, passOf, seedRecording } from '../eval/cache-control.js';
import { parseTranscript } from '../eval/fixture.js';
import { RecordingLlm, ReplayLlm, type Recording } from '../eval/record.js';
import { extractItems } from '../src/index.js';
import type { LlmClient, LlmRequest } from '../src/llm.js';
import {
  COVERAGE_FOCI,
  coverageSystem,
  primarySystem,
  SETTLED_CANDIDATE_LIMIT,
} from '../src/prompts.js';
import { respond } from './helpers.js';

const transcript = parseTranscript(
  readFileSync(new URL('./fixtures/ES2016b.transcript.txt', import.meta.url), 'utf8'),
);
const recording = JSON.parse(
  readFileSync(new URL('./fixtures/ES2016b.recording.json', import.meta.url), 'utf8'),
) as Recording;
const [nextSteps, settled] = COVERAGE_FOCI as [
  (typeof COVERAGE_FOCI)[0],
  (typeof COVERAGE_FOCI)[0],
];
const speakers = ['A', 'B'];
const request = (system: string): LlmRequest => ({
  messages: [
    { role: 'system', content: system },
    { role: 'user', content: 'x' },
  ],
  schema: {},
  maxTokens: 10,
});

describe('settled wording', () => {
  it('leaves the default prompts exactly as recorded', () => {
    for (const focus of COVERAGE_FOCI) {
      const text = coverageSystem(focus, speakers);
      expect(text).toContain('Only the most important few; an empty list is a good answer.');
      expect(text).toBe(coverageSystem(focus, speakers, 'current'));
    }
  });

  it('changes only the settled read, and only its limit sentence', () => {
    expect(coverageSystem(nextSteps, speakers, 'candidate')).toBe(
      coverageSystem(nextSteps, speakers),
    );
    const before = coverageSystem(settled, speakers);
    const after = coverageSystem(settled, speakers, 'candidate');
    expect(after).toBe(
      before.replace(
        'Only the most important few; an empty list is a good answer.',
        SETTLED_CANDIDATE_LIMIT,
      ),
    );
  });
});

describe('passOf', () => {
  it('tells each pass apart, whatever the settled wording', () => {
    expect(passOf(request(primarySystem(speakers)))).toBe('primary');
    expect(passOf(request(coverageSystem(nextSteps, speakers)))).toBe('coverage-next-steps');
    expect(passOf(request(coverageSystem(settled, speakers, 'candidate')))).toBe(
      'coverage-settled',
    );
    expect(passOf(request('You write the summary of a meeting'))).toBe('other');
  });
});

describe('seeded A/B on the recorded ES2016b run', () => {
  it('keeps the unchanged passes and drops every settled answer', async () => {
    const { seed, kept, excluded } = await seedRecording(transcript, recording, [
      'coverage-settled',
    ]);
    expect(kept.primary).toBeGreaterThan(0);
    expect(kept['coverage-next-steps']).toBeGreaterThan(0);
    expect(excluded['coverage-settled']).toBe(kept['coverage-next-steps']);
    expect(Object.keys(seed)).toHaveLength(
      (kept.primary ?? 0) + (kept['coverage-next-steps'] ?? 0),
    );
  });

  for (const settledWording of ['current', 'candidate'] as const) {
    it(`sends only settled reads live for the ${settledWording} arm`, async () => {
      const { seed, excluded } = await seedRecording(transcript, recording, ['coverage-settled']);
      const model: LlmClient = {
        modelName: 'stub',
        complete: async () => respond({ decisions: [] }),
      };
      const guard = new LiveGuard(model, ['coverage-settled']);
      const cache = new RecordingLlm(
        guard,
        join(mkdtempSync(join(tmpdir(), 'scrb-seed-')), 'r.json'),
      );
      Object.assign(cache.recording, seed);
      const counter = new PassCounter(cache);
      await extractItems(transcript, counter, { settledWording });
      expect(guard.live).toEqual({ 'coverage-settled': excluded['coverage-settled'] });
      expect(counter.requests.primary).toBeGreaterThan(0);
    });
  }

  it('refuses a live request from an unchanged pass', async () => {
    const guard = new LiveGuard(new ReplayLlm({}), ['coverage-settled']);
    await expect(guard.complete(request(primarySystem(speakers)))).rejects.toThrow(
      /primary refused/,
    );
    expect(guard.live).toEqual({});
  });

  it('fails cleanly on a recording from another transcript or setting', async () => {
    await expect(
      seedRecording(transcript, recording, ['coverage-settled'], { coverageChars: 4000 }),
    ).rejects.toThrow(/no recorded response/);
  });
});
