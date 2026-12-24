import { parentPort } from 'node:worker_threads';
import { readDocument } from '@scrb/documents';

// Runs in a worker thread, so a damaged or hostile file can only end this thread.
parentPort?.on('message', ({ name, bytes }: { name: string; bytes: Uint8Array }) => {
  readDocument(name, bytes).then(
    (value) => parentPort?.postMessage({ ok: true, value }),
    (error: unknown) =>
      parentPort?.postMessage({ ok: false, message: String((error as Error)?.name ?? 'Error') }),
  );
});
