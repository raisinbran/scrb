// Builds the real Mac capture helper and asks it for the app list. No audio is opened. The encoder
// is a stand-in, because this check needs no recording and libopus is not in the repository.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const src = join(import.meta.dirname, '../native/macos-capture/src');
const SWIFT = 'main Capture Chunks Resample LiveFeed Permission Devices MicProbe VoiceMic'.split(
  ' ',
);
const OPUS_H = `typedef struct OpusEncoder OpusEncoder;
#define OPUS_OK 0
#define OPUS_APPLICATION_VOIP 2048
#define OPUS_SET_BITRATE(x) 4002, (int)(x)
#define OPUS_GET_LOOKAHEAD(x) 4027, (int *)(x)
OpusEncoder *opus_encoder_create(int rate, int channels, int application, int *error);
int opus_encoder_ctl(OpusEncoder *encoder, int request, ...);
int opus_encode(OpusEncoder *encoder, const short *pcm, int frames, unsigned char *out, int size);
void opus_encoder_destroy(OpusEncoder *encoder);
`;
const OPUS_C = `#include "opus.h"
OpusEncoder *opus_encoder_create(int r, int c, int a, int *error) { *error = -1; return 0; }
int opus_encoder_ctl(OpusEncoder *e, int request, ...) { return -1; }
int opus_encode(OpusEncoder *e, const short *p, int f, unsigned char *o, int s) { return -1; }
void opus_encoder_destroy(OpusEncoder *e) {}
`;
const ID = 'test.scrb.quiet-app';

describe.skipIf(process.platform !== 'darwin')('the Mac app list', () => {
  let work;
  let helper;
  const running = [];
  const clang = (...args) => execFileSync('clang', args, { stdio: 'pipe' });

  beforeAll(() => {
    work = realpathSync(mkdtempSync(join(tmpdir(), 'scrb-app-list-')));
    helper = join(work, 'scrb-capture');
    writeFileSync(join(work, 'opus.h'), OPUS_H);
    writeFileSync(join(work, 'opus.c'), OPUS_C);
    const objects = [join(work, 'opus.c'), join(src, 'rt.c'), join(src, 'LiveRing.c')].map(
      (file, i) => {
        const object = join(work, `${i}.o`);
        clang('-c', file, `-I${work}`, '-o', object);
        return object;
      },
    );
    const frameworks = ['CoreAudio', 'AudioToolbox', 'AVFoundation', 'IOKit'];
    execFileSync(
      'swiftc',
      [
        ...['-Onone', '-import-objc-header', join(src, 'rt.h'), '-Xcc', `-I${work}`],
        ...SWIFT.map((name) => join(src, `${name}.swift`)),
        ...objects,
        ...frameworks.flatMap((name) => ['-framework', name]),
        ...['-o', helper],
      ],
      { stdio: 'pipe' },
    );
    writeFileSync(join(work, 'wait.c'), '#include <unistd.h>\nint main() { sleep(300); }\n');
  }, 300_000);

  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
    if (work) rmSync(work, { recursive: true, force: true });
  });

  /** Puts a waiting program into an invented app and starts it. */
  const launch = async (bundle, program) => {
    const app = join(work, bundle, 'Quiet.app');
    const path = join(app, program);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      join(app, 'Contents/Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${ID}</string>
<key>CFBundleExecutable</key><string>Quiet</string></dict></plist>`,
    );
    clang(join(work, 'wait.c'), '-o', path);
    const child = spawn(path, { stdio: 'ignore' });
    running.push(child);
    await new Promise((ready, failed) => child.once('spawn', ready).once('error', failed));
    return child;
  };

  const lookUp = (id) => {
    const input = JSON.stringify({ id: '1', name: 'listApps', include: [id] }) + '\n';
    const { stdout } = spawnSync(helper, { input, encoding: 'utf8', timeout: 20_000 });
    const ack = JSON.parse(stdout.split('\n')[0]);
    expect(ack.ok).toBe(true);
    return ack.apps.find(({ bundleId }) => bundleId === id);
  };

  it('says an app with no sound is open, and closed once it quits', async () => {
    const child = await launch('one', 'Contents/MacOS/Quiet');
    expect(lookUp(ID)).toEqual({ bundleId: ID, name: 'Quiet', running: true, pids: [] });
    const gone = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await gone;
    expect(lookUp(ID)?.running ?? false).toBe(false);
  });

  it('does not take a helper that outlives its app for the app', async () => {
    await launch('two', 'Contents/Library/LoginItems/Helper.app/Contents/MacOS/Helper');
    expect(lookUp(ID)?.running ?? false).toBe(false);
  });
});
