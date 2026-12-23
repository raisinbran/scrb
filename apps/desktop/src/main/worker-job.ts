import { Worker, type ResourceLimits } from 'node:worker_threads';

export type WorkerReply<Result> = { ok: true; value: Result } | { ok: false; message: string };

/** Runs one job in a fresh worker thread. The timeout terminates a stuck worker. */
export function runInWorker<Job, Result>(
  entry: string,
  job: Job,
  {
    timeoutMs = 60_000,
    resourceLimits = {},
  }: { timeoutMs?: number; resourceLimits?: ResourceLimits } = {},
): Promise<Result> {
  return new Promise<Result>((resolve, reject) => {
    const worker = new Worker(entry, { resourceLimits });
    const done = (settle: () => void) => {
      clearTimeout(timer);
      void worker.terminate();
      settle();
    };
    const timer = setTimeout(() => done(() => reject(new Error('worker timed out'))), timeoutMs);
    worker.once('message', (reply: WorkerReply<Result>) =>
      done(() =>
        reply.ok ? resolve(reply.value) : reject(new Error(`worker failed: ${reply.message}`)),
      ),
    );
    worker.once('error', (error) => done(() => reject(error)));
    worker.once('exit', (code) => done(() => reject(new Error(`worker exited with code ${code}`))));
    worker.postMessage(job);
  });
}
