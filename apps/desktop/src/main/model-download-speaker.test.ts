// @vitest-environment node
import { deepEqual, equal, rejects } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { downloadModels, sourcesFor } from './model-download.ts';

const file = '3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx';
const pinnedUrl = `https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/8be2a75c9ed7a590538b268e46fbb65e1aa9d208/${file}`;
const oldUrl = `https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/${file}`;
const cdn = 'https://cdn-lfs.hf.co/synthetic-model';
const body = 'invented speaker model';
const bytes = Buffer.byteLength(body);
const sha256 = createHash('sha256').update(body).digest('hex');

async function withDownload(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'scrb-speaker-download-'));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const speaker = () =>
  sourcesFor([{ file, role: 'speaker', label: 'Speaker embedding model' }], {
    [file]: { bytes, sha256 },
  })[0]!;

const download = (dir: string, fetchFn: typeof fetch, url = speaker().url) =>
  downloadModels({
    dir,
    sources: [{ ...speaker(), url }],
    fetchFn,
    freeBytes: async () => 1e9,
    retries: 0,
  });

it('installs verified bytes from the pinned speaker source after a redirect', async () => {
  await withDownload(async (dir) => {
    const urls: string[] = [];
    await download(dir, async (url, init) => {
      equal(init?.redirect, 'manual');
      urls.push(String(url));
      if (String(url) === pinnedUrl)
        return new Response(null, { status: 302, headers: { location: cdn } });
      equal(String(url), cdn);
      return new Response(body, { headers: { 'content-length': String(bytes) } });
    });
    deepEqual(urls, [pinnedUrl, cdn]);
    equal(await readFile(join(dir, file), 'utf8'), body);
    deepEqual(await readdir(dir), [file]);
  });
});

it('rejects a changed release asset that exceeds the original pin by one byte', async () => {
  await withDownload(async (dir) => {
    const response = new Response(`${body}!`, {
      headers: { 'content-length': String(bytes + 1) },
    });
    await rejects(
      download(dir, async () => response, oldUrl),
      {
        code: 'size',
        message: 'Speaker embedding model exceeds its allowed download size.',
      },
    );
    deepEqual(await readdir(dir), []);
  });
});

it('still rejects oversized streamed bytes without a content-length header', async () => {
  await withDownload(async (dir) => {
    await rejects(
      download(dir, async () => new Response(`${body}!`)),
      { code: 'size' },
    );
    deepEqual(await readdir(dir), []);
  });
});

it('still rejects different bytes of the exact pinned size', async () => {
  await withDownload(async (dir) => {
    await rejects(
      download(dir, async () => new Response(`!${body.slice(1)}`)),
      {
        code: 'checksum',
      },
    );
    deepEqual(await readdir(dir), []);
  });
});
