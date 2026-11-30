/**
 * Cache control for the Gate 6 settled-wording A/B test (PR #519): keep the
 * saved answers of the passes that do not change, and refuse any live request
 * outside the pass under test, so both arms differ only in that pass.
 */
import type { LlmClient, LlmRequest, LlmResponse } from '../src/llm.js';
import { extractItems, type ExtractOptions } from '../src/extract.js';
import { COVERAGE_FOCI } from '../src/prompts.js';
import type { Transcript } from '../src/types.js';
import { requestKey, type Recording } from './record.js';

export type PassName = 'primary' | 'other' | (typeof COVERAGE_FOCI)[number]['name'];

const PRIMARY_OPENING = 'You extract structured notes';

/** Which pass sent a request, read from its system message. */
export function passOf(request: LlmRequest): PassName {
  const system = request.messages.find((message) => message.role === 'system')?.content ?? '';
  if (system.startsWith(PRIMARY_OPENING)) return 'primary';
  const focus = COVERAGE_FOCI.find((candidate) => system.includes(candidate.instruction));
  return focus ? focus.name : 'other';
}

export type PassCounts = Record<string, number>;

function bump(counts: PassCounts, pass: string): void {
  counts[pass] = (counts[pass] ?? 0) + 1;
}

export interface SeedResult {
  seed: Recording;
  kept: PassCounts;
  excluded: PassCounts;
}

/**
 * Replays a saved extraction offline (no model) and keeps only the answers of
 * passes not in `exclude`. The replay uses the current wording, so it fails
 * cleanly if the recording does not belong to this transcript and these options.
 */
export async function seedRecording(
  transcript: Transcript,
  recording: Recording,
  exclude: string[],
  options: ExtractOptions = {},
): Promise<SeedResult> {
  const result: SeedResult = { seed: {}, kept: {}, excluded: {} };
  const seen = new Set<string>();
  const replay: LlmClient = {
    modelName: 'replay',
    async complete(request) {
      const key = requestKey(request);
      const response = recording[key];
      if (!response) throw new Error(`no recorded response for ${key} (${passOf(request)})`);
      if (!seen.has(key)) {
        seen.add(key);
        const pass = passOf(request);
        if (exclude.includes(pass)) bump(result.excluded, pass);
        else {
          bump(result.kept, pass);
          result.seed[key] = response;
        }
      }
      return response;
    },
  };
  await extractItems(transcript, replay, { ...options, settledWording: 'current' });
  return result;
}

/** Sits between the cache and the model: only `allowed` passes may reach the model. */
export class LiveGuard implements LlmClient {
  readonly modelName: string;
  readonly live: PassCounts = {};

  constructor(
    private readonly inner: LlmClient,
    private readonly allowed: string[],
  ) {
    this.modelName = inner.modelName;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const pass = passOf(request);
    if (!this.allowed.includes(pass))
      throw new Error(
        `live request from ${pass} refused: only ${this.allowed.join(', ')} may run live`,
      );
    bump(this.live, pass);
    return this.inner.complete(request);
  }
}

/** Sits in front of the cache and counts every request by pass. */
export class PassCounter implements LlmClient {
  readonly modelName: string;
  readonly requests: PassCounts = {};

  constructor(private readonly inner: LlmClient) {
    this.modelName = inner.modelName;
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    bump(this.requests, passOf(request));
    return this.inner.complete(request);
  }
}
