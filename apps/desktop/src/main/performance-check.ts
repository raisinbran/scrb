import { readFile, mkdir, rm, access } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { ContractError, type PerformanceCheckSummary } from '@scrb/contracts';
import type { CallHandlers } from './dispatch.ts';
import {
  createTimers,
  readCheckResult,
  runAndSaveCheck,
  type CheckChoice,
  type CheckResult,
  type TimerSetup,
} from '@scrb/app-core';
import { checkResultFile, currentFingerprint } from './performance-profile.ts';

/** What the Settings and first-launch screens show. Derived, so the file stays the one truth. */
export function summarize(result: CheckResult): PerformanceCheckSummary {
  const c = result.choice;
  const slow = c.slow === true;
  const liveText = !slow && c.live !== false;
  return {
    checkedAt: result.checkedAt,
    outcome: slow ? 'slow' : 'ready',
    // Best quality is never the recommendation (performance-settings plan, decision 5).
    recommendedQuality: slow || !liveText ? 'fast' : 'balanced',
    liveText,
    gpu: c.finalGpu ?? null,
    finalThreads: c.finalThreads ?? null,
  };
}

/** Tools, models and the clip named by the final-pass config's `benchmark` section. */
export async function readTimerSetup(
  configPath: string,
  workDir: string,
): Promise<TimerSetup | null> {
  try {
    const raw = JSON.parse(await readFile(configPath, 'utf8')) as {
      tools?: Record<string, unknown>;
      models?: Record<string, unknown>;
      benchmark?: { clip?: unknown; seconds?: unknown };
    };
    const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
    const whisperCli = str(raw.tools?.['whisperCli']);
    const sherpaSidecar = str(raw.tools?.['sherpaSidecar']);
    const speechFinal = str(raw.models?.['speechFinal']);
    const speechLive = str(raw.models?.['speechLive']) ?? speechFinal;
    const vad = str(raw.models?.['vad']);
    const segmentation = str(raw.models?.['segmentation']);
    const embedding = str(raw.models?.['embedding']);
    const clip = str(raw.benchmark?.clip);
    const seconds = raw.benchmark?.seconds;
    if (
      !whisperCli ||
      !sherpaSidecar ||
      !speechFinal ||
      !speechLive ||
      !vad ||
      !segmentation ||
      !embedding ||
      !clip ||
      typeof seconds !== 'number' ||
      !(seconds > 0)
    )
      return null;
    for (const file of [
      whisperCli,
      sherpaSidecar,
      speechFinal,
      speechLive,
      vad,
      segmentation,
      embedding,
      clip,
    ])
      await access(file);
    const accurate = str(raw.models?.['speechLiveAccurate']);
    return {
      tools: { whisperCli, sherpaSidecar },
      models: {
        speechFinal,
        speechLive,
        vad,
        segmentation,
        embedding,
        ...(accurate ? { speechLiveAccurate: accurate } : {}),
      },
      clipWav: clip,
      clipSeconds: seconds,
      workDir,
    };
  } catch {
    return null;
  }
}

export interface PerformanceCheckDeps {
  userData: string;
  /** The final-pass config path, or undefined when this build has none. */
  configPath: () => string | undefined;
  /** True while recording, processing or importing. */
  busy: () => boolean;
  /** Called with the new choice after a successful run, so the next recording uses it. */
  applied: (choice: CheckChoice) => void;
  /** Injected in tests; the real one starts the tools. */
  timers?: typeof createTimers;
  cores?: number;
}

export class PerformanceCheckService {
  private running: AbortController | null = null;

  constructor(private readonly deps: PerformanceCheckDeps) {}

  /** A recording that starts ends the check first, so it never competes with capture. */
  cancel(): void {
    this.running?.abort();
  }

  get handlers(): CallHandlers {
    return {
      getPerformanceCheck: async () => {
        const config = this.deps.configPath();
        const result = await readCheckResult(
          checkResultFile(this.deps.userData),
          await currentFingerprint(config),
        );
        return result ? summarize(result) : null;
      },
      runPerformanceCheck: async () => this.run(),
      cancelPerformanceCheck: async () => this.cancel(),
    };
  }

  private async run(): Promise<PerformanceCheckSummary> {
    // The guard is taken before the first await, so two quick calls cannot both start and a
    // cancel during setup still lands.
    if (this.running)
      throw new ContractError({
        code: 'conflict',
        message: 'The computer check is already running.',
      });
    if (this.deps.busy())
      throw new ContractError({
        code: 'conflict',
        message: 'Finish recording, processing and importing first, then check the computer.',
      });
    const controller = new AbortController();
    this.running = controller;
    const workDir = path.join(
      os.tmpdir(),
      `scrb-performance-check-${process.pid}-${randomBytes(4).toString('hex')}`,
    );
    const stopped = () =>
      new ContractError({ code: 'conflict', message: 'The computer check was stopped.' });
    try {
      const config = this.deps.configPath();
      const setup = config ? await readTimerSetup(config, workDir) : null;
      if (!config || !setup)
        throw new ContractError({
          code: 'notFound',
          message: 'This build has no speech tools or check clip to time yet.',
        });
      if (controller.signal.aborted) throw stopped();
      await mkdir(workDir, { recursive: true });
      const timers = (this.deps.timers ?? createTimers)(setup);
      const result = await runAndSaveCheck(
        {
          whisper: timers.whisper,
          sherpa: timers.sherpa,
          now: Date.now,
          cores: this.deps.cores ?? os.availableParallelism(),
          accurateAvailable: setup.models.speechLiveAccurate !== undefined,
          signal: controller.signal,
        },
        await currentFingerprint(config),
        checkResultFile(this.deps.userData),
      );
      if (!result) {
        if (controller.signal.aborted) throw stopped();
        throw new ContractError({
          code: 'internal',
          message: 'The computer check could not save its result.',
        });
      }
      this.deps.applied(result.choice);
      return summarize(result);
    } finally {
      this.running = null;
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
