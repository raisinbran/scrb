import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  fingerprintOf,
  readCheckResult,
  type CheckChoice,
  type FingerprintInput,
} from '@scrb/app-core';
import { gpuBuildOf } from '@scrb/transcription';

/** Where the benchmark result lives, next to the other per-profile config. */
export const checkResultFile = (userData: string): string =>
  path.join(userData, 'config', 'performance-check.json');

async function identityOf(files: string[]): Promise<string> {
  const parts: string[] = [];
  for (const file of files.sort()) {
    try {
      const s = await stat(file);
      parts.push(`${path.basename(file)}:${s.size}:${Math.trunc(s.mtimeMs)}`);
    } catch {
      parts.push(`${path.basename(file)}:missing`);
    }
  }
  return createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
}

/** The tool and model files named by the final-pass config, as one identity each. */
export async function toolAndModelIdentity(
  configPath: string | undefined,
): Promise<{ toolVersions: string; modelVersions: string }> {
  let tools: string[] = [];
  let models: string[] = [];
  if (configPath) {
    try {
      const parsed = JSON.parse(await readFile(configPath, 'utf8')) as {
        tools?: Record<string, unknown>;
        models?: Record<string, unknown>;
      };
      const strings = (o: Record<string, unknown> | undefined) =>
        Object.values(o ?? {}).filter((v): v is string => typeof v === 'string');
      tools = strings(parsed.tools);
      models = strings(parsed.models);
    } catch {
      // An unreadable config means no identity, so no saved result matches.
    }
  }
  // Graphics-card builds are not named by the config, but a changed one needs a new check.
  tools.push(...tools.map(gpuBuildOf).filter((file) => file !== undefined));
  return { toolVersions: await identityOf(tools), modelVersions: await identityOf(models) };
}

/**
 * GPU name and driver are not probed yet (the runner slice adds the probe), so they are fixed
 * strings here; a result written after that slice carries real values and will not match until
 * the probe exists on both sides.
 */
export async function currentFingerprint(configPath: string | undefined): Promise<string> {
  const identity = await toolAndModelIdentity(configPath);
  const input: FingerprintInput = {
    ...identity,
    cpuModel: os.cpus()[0]?.model ?? 'unknown',
    cores: os.availableParallelism(),
    memoryBytes: os.totalmem(),
    gpuName: 'unprobed',
    gpuDriver: 'unprobed',
  };
  return fingerprintOf(input);
}

/** True when a check was saved before but no longer fits: other tools, models or hardware. */
export async function checkIsStale(
  userData: string,
  configPath: string | undefined,
): Promise<boolean> {
  const file = checkResultFile(userData);
  if (!existsSync(file)) return false;
  return (await readCheckResult(file, await currentFingerprint(configPath))) === null;
}

/** The saved benchmark choice for this PC, or null when there is none or it is stale. */
export async function loadCheckChoice(
  userData: string,
  configPath: string | undefined,
): Promise<CheckChoice | null> {
  const result = await readCheckResult(
    checkResultFile(userData),
    await currentFingerprint(configPath),
  );
  return result?.choice ?? null;
}
