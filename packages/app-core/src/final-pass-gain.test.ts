import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinalTranscript } from '@scrb/transcription';
import { createFinalPassRunner, GAIN_CONTROL_ONLY, gainControlWanted } from './final-pass.ts';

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

describe('gainControlWanted', () => {
  it('follows the Automatic gain control setting on Windows', () => {
    expect(gainControlWanted({ automaticGainControl: true }, 'win32')).toBe(true);
    expect(gainControlWanted({ automaticGainControl: false }, 'win32')).toBe(false);
  });

  it('is Windows only, the one platform that packages the helper', () => {
    expect(gainControlWanted({ automaticGainControl: true }, 'darwin')).toBe(false);
    expect(gainControlWanted({ automaticGainControl: true }, 'linux')).toBe(false);
  });
});

describe('final-pass runner gain control', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'scrb-final-pass-gain-'));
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

  it('filters the mic copy with gain control only when the setting is on', async () => {
    const onResult = vi.fn();
    await createFinalPassRunner(
      writeConfig(true),
      undefined,
      undefined,
      undefined,
      undefined,
      () => true,
      onResult,
    )(input());
    const filter = options()['noiseFilter'] as {
      helperPath: string;
      settings: unknown;
      onResult: (r: unknown) => void;
    };
    expect(filter.helperPath).toContain('apm');
    expect(filter.settings).toEqual({
      noiseSuppression: 'off',
      echoCancellation: false,
      autoGain: true,
    });
    expect(GAIN_CONTROL_ONLY.noiseSuppression).toBe('off');
    filter.onResult({ filtered: true });
    expect(onResult).toHaveBeenCalledWith({ filtered: true });
    expect(options()).not.toHaveProperty('echoRemoval');
  });

  it('leaves the filter out when the setting is off', async () => {
    await createFinalPassRunner(
      writeConfig(true),
      undefined,
      undefined,
      undefined,
      undefined,
      () => false,
    )(input());
    expect(options()).not.toHaveProperty('noiseFilter');
  });

  it('reports a missing helper instead of silently doing nothing', async () => {
    const onResult = vi.fn();
    await createFinalPassRunner(
      writeConfig(false),
      undefined,
      undefined,
      undefined,
      undefined,
      () => true,
      onResult,
    )(input());
    expect(options()).not.toHaveProperty('noiseFilter');
    expect(onResult).toHaveBeenCalledWith({ filtered: false, bypassReason: 'helper-missing' });
  });

  it('runs alongside echo removal without changing it', async () => {
    await createFinalPassRunner(
      writeConfig(true),
      undefined,
      () => true,
      undefined,
      undefined,
      () => true,
    )(input());
    expect(options()).toHaveProperty('echoRemoval');
    expect(options()).toHaveProperty('noiseFilter');
  });
});
