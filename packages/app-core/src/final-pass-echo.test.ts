import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinalTranscript } from '@scrb/transcription';
import { createFinalPassRunner, echoRemovalWanted } from './final-pass.ts';

const { runFinalPassMock } = vi.hoisted(() => ({ runFinalPassMock: vi.fn() }));

vi.mock('@scrb/transcription', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@scrb/transcription')>();
  return { ...actual, runFinalPass: runFinalPassMock };
});

const TRANSCRIPT: FinalTranscript = {
  version: 1,
  durationMs: 0,
  words: [],
  turns: [],
  speakers: [],
  spans: [],
  models: { speech: 'speech', segmentation: 'segmentation', embedding: 'embedding' },
  timing: { transcribeMs: 0, diarizeMs: 0 },
};

describe('echoRemovalWanted', () => {
  const on = { echoCancellation: true, bypassSystemInputProcessing: false };
  const optIn = { SCRB_ECHO_REMOVAL: '1' };

  it('is off unless SCRB_ECHO_REMOVAL=1, whatever the setting says', () => {
    expect(echoRemovalWanted(on, {}, 'win32')).toBe(false);
    expect(echoRemovalWanted(on, { SCRB_ECHO_REMOVAL: '' }, 'win32')).toBe(false);
    expect(echoRemovalWanted(on, { SCRB_ECHO_REMOVAL: '0' }, 'win32')).toBe(false);
    expect(echoRemovalWanted(on, optIn, 'win32')).toBe(true);
  });

  it('then follows the Echo cancellation setting', () => {
    expect(echoRemovalWanted({ ...on, echoCancellation: false }, optIn, 'win32')).toBe(false);
  });

  it('is off while system input processing is bypassed (Studio)', () => {
    expect(echoRemovalWanted({ ...on, bypassSystemInputProcessing: true }, optIn, 'win32')).toBe(
      false,
    );
  });

  it('is Windows only', () => {
    expect(echoRemovalWanted(on, optIn, 'darwin')).toBe(false);
    expect(echoRemovalWanted(on, optIn, 'linux')).toBe(false);
  });
});

describe('final-pass runner echo removal', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'scrb-final-pass-echo-'));
    runFinalPassMock.mockReset().mockResolvedValue(TRANSCRIPT);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const writeConfig = (withHelper: boolean): string => {
    const tool = (name: string): string => {
      const path = join(root, name);
      writeFileSync(path, '#!/bin/sh\nexit 0\n');
      chmodSync(path, 0o755);
      return path;
    };
    const model = join(root, 'model');
    writeFileSync(model, 'model fixture');
    const configPath = join(root, 'config.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        tools: {
          ffmpeg: tool('ffmpeg'),
          ffprobe: tool('ffprobe'),
          whisperCli: tool('whisper-cli'),
          sherpaSidecar: tool('scrb-sherpa'),
          ...(withHelper ? { apmFilter: tool('scrb-apm-filter') } : {}),
        },
        models: {
          speechFinal: model,
          speechLive: model,
          embedding: model,
          vad: model,
          segmentation: model,
        },
      }),
    );
    return configPath;
  };

  const input = () => ({
    tracks: [],
    workDir: join(root, 'scratch'),
    signal: new AbortController().signal,
  });
  const options = () => runFinalPassMock.mock.calls.at(-1)?.[0] as Record<string, unknown>;

  it('passes the helper when the setting is on and the config has one', async () => {
    const onResult = vi.fn();
    await createFinalPassRunner(
      writeConfig(true),
      undefined,
      () => true,
      undefined,
      onResult,
    )(input());
    expect(options()['echoRemoval']).toMatchObject({ helperPath: expect.stringContaining('apm') });
    const hook = (options()['echoRemoval'] as { onResult: (r: unknown) => void }).onResult;
    hook({ applied: true });
    expect(onResult).toHaveBeenCalledWith({ applied: true });
  });

  it('leaves echo removal out when the setting is off', async () => {
    await createFinalPassRunner(writeConfig(true), undefined, () => false)(input());
    expect(options()).not.toHaveProperty('echoRemoval');
  });

  it('reports a missing helper instead of silently doing nothing', async () => {
    const onResult = vi.fn();
    await createFinalPassRunner(
      writeConfig(false),
      undefined,
      () => true,
      undefined,
      onResult,
    )(input());
    expect(options()).not.toHaveProperty('echoRemoval');
    expect(onResult).toHaveBeenCalledWith({ applied: false, bypassReason: 'helper-missing' });
  });
});
