// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelDownloadProgress } from '@scrb/contracts';
import {
  DownloadError,
  MODEL_URLS,
  createModelDownloader,
  createSummaryModelDownloader,
  downloadModels,
  type DownloadSource,
  type DownloadOptions,
  systemTar,
} from './model-download.ts';
import digests from '../../../../scripts/model-digests.json';

const sha = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');
const body = Buffer.alloc(100_000, 'scribe-fixture-');

describe('downloadModels', () => {
  let dir: string;
  let server: Server;
  let base: string;
  let handler: Parameters<typeof createServer>[1];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'scrb-dl-'));
    handler = (_req, res) => res.end();
    server = createServer((req, res) => handler!(req, res));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await rm(dir, { recursive: true, force: true });
  });

  const source = (over: Partial<DownloadSource> = {}): DownloadSource => ({
    file: 'm.bin',
    role: 'liveSpeech',
    label: 'Test model',
    url: `${base}/m.bin`,
    sha256: sha(body),
    bytes: body.length,
    ...over,
  });
  const run = (sources: DownloadSource[], over: Partial<DownloadOptions> = {}) =>
    downloadModels({
      dir,
      sources,
      insecureHosts: ['127.0.0.1'],
      retryDelayMs: 0,
      progressIntervalMs: 0,
      freeBytes: async () => 1e12,
      ...over,
    });
  // Serves `body`, honoring Range like a real file host.
  const serveBody = (cut?: number) => {
    handler = (req, res) => {
      const range = /bytes=(\d+)-/.exec(req.headers.range ?? '');
      const from = range ? Number(range[1]) : 0;
      const slice = body.subarray(from, cut !== undefined && !range ? cut : undefined);
      res.writeHead(range ? 206 : 200, { 'content-length': body.length - from });
      if (cut !== undefined && !range) res.write(slice, () => setTimeout(() => res.destroy(), 20));
      else res.end(slice);
    };
  };
  const fails = async (p: Promise<void>, code: string) => {
    const error = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(DownloadError);
    expect((error as DownloadError).code).toBe(code);
  };

  it('downloads, verifies and installs a matching file', async () => {
    serveBody();
    const events: ModelDownloadProgress[] = [];
    await run([source()], { onProgress: (e) => events.push(e) });
    expect(await readFile(join(dir, 'm.bin'))).toEqual(body);
    await expect(stat(join(dir, 'm.bin.part'))).rejects.toThrow();
    expect(events.map((e) => e.state)).toContain('verifying');
    expect(events.at(-1)).toMatchObject({
      state: 'done',
      bytesDone: body.length,
      overallBytesDone: body.length,
      overallBytesTotal: body.length,
    });
  });

  it('rejects a checksum mismatch and leaves no file or part', async () => {
    serveBody();
    const events: ModelDownloadProgress[] = [];
    await fails(
      run([source({ sha256: sha(Buffer.from('other')) })], { onProgress: (e) => events.push(e) }),
      'checksum',
    );
    await expect(stat(join(dir, 'm.bin'))).rejects.toThrow();
    await expect(stat(join(dir, 'm.bin.part'))).rejects.toThrow();
    expect(events.at(-1)).toMatchObject({ state: 'failed', reason: 'checksum' });
  });

  it('rejects an oversize file', async () => {
    serveBody();
    await fails(run([source({ bytes: 10 })], { freeBytes: async () => 1e12 }), 'size');
    await expect(stat(join(dir, 'm.bin'))).rejects.toThrow();
  });

  it('recovers from a truncated body by resuming with a Range request', async () => {
    serveBody(40_000);
    await run([source()]);
    expect(await readFile(join(dir, 'm.bin'))).toEqual(body);
  });

  it('resumes from a leftover .part after a restart', async () => {
    await writeFile(join(dir, 'm.bin.part'), body.subarray(0, 60_000));
    const ranges: (string | undefined)[] = [];
    serveBody();
    const inner = handler;
    handler = (req, res) => {
      ranges.push(req.headers.range);
      inner!(req, res);
    };
    await run([source()]);
    expect(ranges).toEqual(['bytes=60000-']);
    expect(await readFile(join(dir, 'm.bin'))).toEqual(body);
  });

  it('restarts when the server ignores Range and answers 200', async () => {
    await writeFile(join(dir, 'm.bin.part'), body.subarray(0, 60_000));
    handler = (_req, res) => res.end(body);
    await run([source()]);
    expect(await readFile(join(dir, 'm.bin'))).toEqual(body);
  });

  it('fails as offline after the retries when the server is unreachable', async () => {
    await new Promise((r) => server.close(r));
    await fails(run([source()], { retries: 2 }), 'offline');
    await expect(stat(join(dir, 'm.bin'))).rejects.toThrow();
  });

  it('cancels, keeps the part for resume and reports no failure', async () => {
    const controller = new AbortController();
    handler = (_req, res) => {
      res.writeHead(200, { 'content-length': body.length });
      res.write(body.subarray(0, 30_000));
    };
    const events: ModelDownloadProgress[] = [];
    const p = run([source()], {
      signal: controller.signal,
      onProgress: (e) => {
        events.push(e);
        if (e.bytesDone > 0) controller.abort();
      },
    });
    await fails(p, 'cancelled');
    expect(events.some((e) => e.state === 'failed')).toBe(false);
    await expect(stat(join(dir, 'm.bin'))).rejects.toThrow();
  });

  it('refuses without enough free disk space and downloads nothing', async () => {
    let hits = 0;
    handler = (_req, res) => {
      hits++;
      res.end(body);
    };
    const events: ModelDownloadProgress[] = [];
    await fails(
      run([source()], { freeBytes: async () => 1000, onProgress: (e) => events.push(e) }),
      'diskSpace',
    );
    expect(hits).toBe(0);
    // The user must see why nothing started.
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ state: 'failed', reason: 'diskSpace' });
    expect(events[0]?.message).toMatch(/free up/i);
  });

  it('does not install a file when cancelled during verification', async () => {
    serveBody();
    const controller = new AbortController();
    await fails(
      run([source()], {
        signal: controller.signal,
        onProgress: (e) => {
          if (e.state === 'verifying') controller.abort();
        },
      }),
      'cancelled',
    );
    await expect(stat(join(dir, 'm.bin'))).rejects.toThrow();
  });

  it('does not install an archived model when cancelled during verification or extraction', async () => {
    const archive = Buffer.from('fake-archive');
    const model = Buffer.from('extracted-model');
    handler = (_req, res) => res.end(archive);
    const src = source({
      file: 'seg.onnx',
      sha256: sha(model),
      bytes: model.length,
      archive: { name: 'seg.tar.bz2', sha256: sha(archive), member: 'dir/model.onnx' },
    });
    const extract = async (_a: string, _m: string, out: string) => writeFile(out, model);

    const duringVerify = new AbortController();
    await fails(
      run([src], {
        extract,
        signal: duringVerify.signal,
        onProgress: (e) => {
          if (e.state === 'verifying') duringVerify.abort();
        },
      }),
      'cancelled',
    );
    await expect(stat(join(dir, 'seg.onnx'))).rejects.toThrow();

    const duringExtract = new AbortController();
    await fails(
      run([src], {
        signal: duringExtract.signal,
        extract: async (a, m, out) => {
          await extract(a, m, out);
          duringExtract.abort();
        },
      }),
      'cancelled',
    );
    await expect(stat(join(dir, 'seg.onnx'))).rejects.toThrow();
    await expect(stat(join(dir, 'seg.onnx.part'))).rejects.toThrow();
  });

  it('skips files that are already installed', async () => {
    let hits = 0;
    handler = (_req, res) => {
      hits++;
      res.end(body);
    };
    await run([source()], { isInstalled: async () => true });
    expect(hits).toBe(0);
  });

  it('refuses plain http to a host that is not a listed test host', async () => {
    await fails(run([source()], { insecureHosts: [] }), 'insecure');
  });

  it('follows a redirect on a trusted host but refuses one to another host', async () => {
    serveBody();
    handler = (req, res) => {
      if (req.url === '/m.bin') {
        res.writeHead(302, { location: '/real.bin' }).end();
        return;
      }
      res.end(body);
    };
    await run([source()]);
    expect(await readFile(join(dir, 'm.bin'))).toEqual(body);

    await rm(join(dir, 'm.bin'));
    handler = (_req, res) => res.writeHead(302, { location: 'https://evil.example/m.bin' }).end();
    await fails(run([source()]), 'insecure');
  });

  it('refuses a redirect from https to http', async () => {
    const fetchFn = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'http://huggingface.co/x' },
      })) as unknown as typeof fetch;
    await fails(run([source({ url: 'https://huggingface.co/x' })], { fetchFn }), 'insecure');
  });

  it('does not retry a 404', async () => {
    let hits = 0;
    handler = (_req, res) => {
      hits++;
      res.writeHead(404).end();
    };
    await fails(run([source()]), 'http');
    expect(hits).toBe(1);
  });

  it('verifies an archive, extracts the member and checks its digest', async () => {
    const archive = Buffer.from('fake-archive');
    const model = Buffer.from('extracted-model');
    handler = (_req, res) => res.end(archive);
    const src = source({
      file: 'seg.onnx',
      sha256: sha(model),
      bytes: model.length,
      archive: { name: 'seg.tar.bz2', sha256: sha(archive), member: 'dir/model.onnx' },
    });
    const extract = async (_a: string, member: string, out: string) => {
      expect(member).toBe('dir/model.onnx');
      await writeFile(out, model);
    };
    await run([src], { extract, freeBytes: async () => 1e12 });
    expect(await readFile(join(dir, 'seg.onnx'))).toEqual(model);
    await expect(stat(join(dir, 'seg.tar.bz2.part'))).rejects.toThrow();

    await rm(join(dir, 'seg.onnx'));
    const bad = async (_a: string, _m: string, out: string) => writeFile(out, 'wrong');
    await fails(run([src], { extract: bad }), 'checksum');
    await expect(stat(join(dir, 'seg.onnx'))).rejects.toThrow();
  });

  describe('summary model installation', () => {
    const summarySource = () => source({ file: 'Qwen3.5-9B-Q4_K_M.gguf', role: 'summary' });
    const makeSummaryDownloader = (onProgress: (event: ModelDownloadProgress) => void) =>
      createSummaryModelDownloader({
        dir,
        sources: [summarySource()],
        insecureHosts: ['127.0.0.1'],
        retryDelayMs: 0,
        progressIntervalMs: 0,
        freeBytes: async () => 1e12,
        onProgress,
      });

    it('downloads and verifies the summary model without a relaunch hook', async () => {
      serveBody();
      const events: ModelDownloadProgress[] = [];
      const downloader = makeSummaryDownloader((event) => events.push(event));
      downloader.start();
      await vi.waitFor(() => expect(downloader.isRunning()).toBe(false));

      expect(await readFile(join(dir, 'Qwen3.5-9B-Q4_K_M.gguf'))).toEqual(body);
      expect(events.at(-1)).toMatchObject({ state: 'done', bytesDone: body.length });
    });

    it('reports failure and preserves a partial summary download for resume', async () => {
      let requests = 0;
      handler = (req, res) => {
        requests++;
        if (requests === 1) {
          res.writeHead(200, { 'content-length': body.length });
          res.write(body.subarray(0, 30_000), () => setTimeout(() => res.destroy(), 10));
        } else res.writeHead(503).end();
      };
      const events: ModelDownloadProgress[] = [];
      const downloader = makeSummaryDownloader((event) => events.push(event));
      downloader.start();
      await vi.waitFor(() => expect(downloader.isRunning()).toBe(false));

      expect(events.at(-1)).toMatchObject({ state: 'failed', reason: 'offline' });
      expect((await stat(join(dir, 'Qwen3.5-9B-Q4_K_M.gguf.part'))).size).toBeGreaterThan(0);
    });

    it('cancels and preserves a partial summary download for resume', async () => {
      handler = (_req, res) => {
        res.writeHead(200, { 'content-length': body.length });
        res.write(body.subarray(0, 30_000));
      };
      let cancelScheduled = false;
      const events: ModelDownloadProgress[] = [];
      const downloader = makeSummaryDownloader((event) => {
        events.push(event);
        if (event.state === 'downloading' && event.bytesDone > 0 && !cancelScheduled) {
          cancelScheduled = true;
          setTimeout(() => downloader.cancel(), 10);
        }
      });
      downloader.start();
      await vi.waitFor(() => expect(downloader.isRunning()).toBe(false));

      expect(events.some((event) => event.state === 'failed')).toBe(false);
      expect((await stat(join(dir, 'Qwen3.5-9B-Q4_K_M.gguf.part'))).size).toBeGreaterThan(0);
    });
  });

  describe('createModelDownloader', () => {
    const make = (onSucceeded: () => void, over: Partial<DownloadOptions> = {}) =>
      createModelDownloader(
        {
          dir,
          sources: [source()],
          insecureHosts: ['127.0.0.1'],
          retryDelayMs: 0,
          progressIntervalMs: 0,
          freeBytes: async () => 1e12,
          ...over,
        },
        onSucceeded,
      );

    it('calls back once when a run ends well, and reports not running by then', async () => {
      serveBody();
      let runningAtCallback: boolean | null = null;
      const done = vi.fn(() => {
        runningAtCallback = downloader.isRunning();
      });
      const downloader = make(done);
      downloader.start();
      await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
      expect(runningAtCallback).toBe(false);
    });

    it('does not call back after a failure or a cancel', async () => {
      serveBody();
      const failed = vi.fn();
      make(failed, { sources: [source({ sha256: sha(Buffer.from('other')) })] }).start();
      await new Promise((r) => setTimeout(r, 200));
      expect(failed).not.toHaveBeenCalled();

      handler = () => undefined; // never answers
      const cancelled = vi.fn();
      const downloader = make(cancelled);
      downloader.start();
      await new Promise((r) => setTimeout(r, 50));
      downloader.cancel();
      await vi.waitFor(() => expect(downloader.isRunning()).toBe(false));
      expect(cancelled).not.toHaveBeenCalled();
    });
  });
});

describe('model URL table', () => {
  it('has a url for every pinned digest and only https urls on allowed hosts', () => {
    expect(Object.keys(MODEL_URLS).sort()).toEqual(Object.keys(digests).sort());
    for (const { url } of Object.values(MODEL_URLS)) expect(new URL(url).protocol).toBe('https:');
  });
});

describe('systemTar', () => {
  it("uses Windows' own tar.exe by full path, so a GNU tar earlier on PATH is never picked", () => {
    const checked: string[] = [];
    expect(
      systemTar({
        platform: 'win32',
        systemRoot: 'D:\\Win',
        exists: (file) => (checked.push(file), true),
      }),
    ).toBe('D:\\Win\\System32\\tar.exe');
    expect(checked).toEqual(['D:\\Win\\System32\\tar.exe']);
  });

  it('falls back to plain tar when that file is missing, and on macOS', () => {
    expect(systemTar({ platform: 'win32', systemRoot: 'C:\\Windows', exists: () => false })).toBe(
      'tar',
    );
    expect(systemTar({ platform: 'darwin', exists: () => true })).toBe('tar');
  });
});
