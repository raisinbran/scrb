// Real Windows helper test for microphone, meeting-app, Teams-style followApp, and pause switches.
// Uses only generated tones. Its work directory must be new; evidence is never removed.
// Usage: node switch_case.mjs <new work dir> [second mic device id]
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '..', '..');
const helper = join(root, 'build', 'bin', 'scrb-capture.exe');
const verify = join(root, 'build', 'bin', 'ChunkVerify.exe');
const mute = join(repo, 'native', 'windows-capture', 'tools', 'windows-mute', 'Mute.exe');
const sourceTone =
  process.env.SCRB_TONE ??
  join(repo, 'native', 'windows-capture', 'tools', 'windows-tone-player', 'TonePlayer.exe');
const work = process.argv[2] && resolve(process.argv[2]);
const requestedSecondMic = process.argv[3];
if (!work || existsSync(work)) throw new Error('Pass a new, unused evidence directory.');
for (const file of [helper, verify, mute, sourceTone]) {
  if (!existsSync(file)) throw new Error(`Required test tool is missing: ${file}`);
}
mkdirSync(work, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const child = spawn(helper, ['--test-hooks'], { stdio: ['pipe', 'pipe', 'inherit'] });
const events = [];
const pending = new Map();
let nextId = 0;
createInterface({ input: child.stdout }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.type === 'ack') pending.get(message.id)?.(message);
  else events.push({ atMs: Date.now(), ...message });
});
async function send(name, fields = {}) {
  const id = String(++nextId);
  const result = new Promise((resolveAck, rejectAck) => {
    const timeout = setTimeout(() => rejectAck(new Error(`No ${name} acknowledgement`)), 10000);
    pending.set(id, (message) => {
      clearTimeout(timeout);
      resolveAck(message);
    });
  });
  child.stdin.write(`${JSON.stringify({ id, name, ...fields })}\n`);
  return result;
}
const players = [];
const switches = [];
const wasMuted = /muted=1/.test(execFileSync(mute, ['status'], { encoding: 'utf8' }));
const requireAck = (ack, label) => {
  if (!ack.ok) throw new Error(`${label} rejected: ${ack.error ?? 'no error text'}`);
  return ack;
};
try {
  execFileSync(mute, ['on']);
  const tonePaths = ['tone-a.exe', 'tone-b.exe', 'ms-teams.exe'].map((name) => join(work, name));
  tonePaths.forEach((path) => copyFileSync(sourceTone, path));
  const launch = (path, hz) => {
    const player = spawn(path, [String(hz), '80', '0'], { stdio: 'ignore', windowsHide: true });
    players.push(player);
    return player;
  };
  const appA = launch(tonePaths[0], 660);
  const appB = launch(tonePaths[1], 880);
  const teams = launch(tonePaths[2], 1100);
  await sleep(700);

  const micList = await send('listMics');
  if (!micList.ok) throw new Error('Could not list microphone inputs.');
  const mics = micList.mics ?? [];
  const secondMic = requestedSecondMic ?? mics.find((mic) => mic.id !== 'default')?.id;
  const hasSecondMic = Boolean(secondMic && mics.some((mic) => mic.id === secondMic));
  const output = join(work, 'recording');
  requireAck(
    await send('open', {
      sessionId: 'switch-case',
      outputDir: output,
      source: [appA.pid],
      mic: 'default',
    }),
    'open',
  );
  requireAck(await send('start'), 'start');
  await sleep(600);
  const mark = async (label, ackPromise, ok = true, track = 'meeting', measuredGap = true) => {
    const began = Date.now();
    const ack = await ackPromise;
    switches.push({
      label,
      track,
      ok: ack.ok,
      expectedOk: ok,
      measuredGap,
      error: ack.error ?? null,
      ackMs: Date.now() - began,
    });
    if (ack.ok !== ok) throw new Error(`${label}: expected ok=${ok}, got ${JSON.stringify(ack)}`);
  };
  await mark('app A to B', send('selectSource', { source: [appB.pid] }));
  await sleep(350);
  await mark('app B to A', send('selectSource', { source: [appA.pid] }));
  await sleep(350);
  await mark(
    'Teams-style followApp',
    send('selectSource', { source: [teams.pid], followApp: basename(tonePaths[2]) }),
  );
  await sleep(350);
  await mark('away from followApp', send('selectSource', { source: [appA.pid] }));
  await sleep(350);
  for (let i = 0; i < 10; i += 1) {
    const app = i % 2 === 0 ? appB : appA;
    await mark(`meeting app ${i + 1}`, send('selectSource', { source: [app.pid] }));
    await sleep(200);
  }

  if (hasSecondMic) {
    for (let i = 0; i < 10; i += 1) {
      const mic = i % 2 === 0 ? secondMic : 'default';
      await mark(
        `mic ${mic === 'default' ? 'default' : 'second'} ${i + 1}`,
        send('selectMic', { mic }),
        true,
        'microphone',
      );
      await sleep(200);
    }
  }
  const badMic = await send('selectMic', { mic: 'scrb-no-such-microphone' });
  switches.push({
    label: 'nonexistent microphone rollback',
    track: 'microphone',
    ok: badMic.ok,
    expectedOk: false,
    measuredGap: true,
    error: badMic.error ?? null,
  });
  if (badMic.ok || !String(badMic.error).includes('kept the previous microphone')) {
    throw new Error(`Missing-microphone rollback was not reported: ${JSON.stringify(badMic)}`);
  }
  await sleep(500);

  requireAck(await send('pause'), 'pause');
  await mark(
    'meeting switch while paused',
    send('selectSource', { source: [appB.pid] }),
    true,
    'meeting',
    false,
  );
  if (hasSecondMic)
    await mark(
      'microphone switch while paused',
      send('selectMic', { mic: secondMic }),
      true,
      'microphone',
      false,
    );
  await sleep(500);
  requireAck(await send('resume'), 'resume');
  await sleep(800);
  const badTracks = await send('selectMic', { mic: 'default' });
  // Returning to default can be a no-op when the tested machine had one input.
  requireAck(badTracks, 'restore default microphone');
  await sleep(250);
  const meetingLog = join(output, 'audio', 'meeting', 'chunks.log');
  const chunksBeforeSame = readFileSync(meetingLog, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean).length;
  const same = await send('selectSource', { source: [appB.pid] });
  requireAck(same, 'same-source request');
  await sleep(250);
  const chunksAfterSame = readFileSync(meetingLog, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean).length;
  await mark('final app restore', send('selectSource', { source: [appA.pid] }), true, 'meeting');
  await sleep(500);
  requireAck(await send('stop'), 'stop');
  child.stdin.end();
  await new Promise((done) => child.once('exit', done));

  const report = {
    work,
    microphoneInputs: mics.map(({ id, name }) => ({ id, name })),
    secondMicrophoneTested: hasSecondMic,
    secondMicrophoneId: hasSecondMic ? secondMic : null,
    untested: hasSecondMic
      ? []
      : ['switch to a second physical microphone; no microphone test hook exists'],
    switches,
    sameValueNoOp: same.ok && chunksBeforeSame === chunksAfterSame,
    sameValueChunkCount: { before: chunksBeforeSame, after: chunksAfterSame },
    activeTracksAfterFailedMic: badMic.activeTracks,
    micFallbackEvents: events.filter((event) => event.event === 'micFallback').length,
    tracks: {},
  };
  for (const track of ['microphone', 'meeting']) {
    const folder = join(output, 'audio', track);
    const chunks = readFileSync(join(folder, 'chunks.log'), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(JSON.parse);
    const rows = [];
    for (const [index, chunk] of chunks.entries()) {
      const decoded = execFileSync(
        verify,
        ['--levels', join(folder, chunk.file), '660', '880', '1100'],
        { encoding: 'utf8' },
      )
        .trim()
        .split(/\s+/)
        .map(Number);
      const frames = decoded[0];
      rows.push({
        seq: chunk.seq,
        startMs: +(chunk.startNs / 1e6).toFixed(2),
        endMs: +(chunk.endNs / 1e6).toFixed(2),
        gapBeforeMs: index ? +((chunk.startNs - chunks[index - 1].endNs) / 1e6).toFixed(2) : null,
        openReason: chunk.openReason,
        closeReason: chunk.closeReason,
        decodedFrames: frames,
        expectedFrames: chunk.frames,
        decodes: frames === chunk.frames,
      });
    }
    report.tracks[track] = {
      chunks: rows,
      noSequenceHole: rows.every((row, index) => row.seq === index),
      noOverlapOver2ms: rows.every((row) => row.gapBeforeMs === null || row.gapBeforeMs >= -2),
      everyChunkDecodes: rows.every((row) => row.decodes),
      sourceReasonConsistent:
        track !== 'meeting' ||
        (rows.some((row) => row.openReason === 'sourceChanged') &&
          rows.every((row) => row.openReason !== 'source' && row.closeReason !== 'source')),
      hasResumeChunk: rows.some((row) => row.openReason === 'resume'),
      partFiles: readdirSync(folder).filter((name) => name.endsWith('.part')).length,
    };
    const reason = track === 'meeting' ? 'sourceChanged' : 'deviceChanged';
    const measured = switches.filter((item) => item.track === track && item.measuredGap);
    const boundaries = rows.filter((row) => row.openReason === reason);
    measured.forEach((item, index) => {
      item.measuredGapMs = boundaries[index]?.gapBeforeMs ?? null;
    });
  }
  report.verdict = {
    successfulSwitchesAcked: switches.filter((item) => item.expectedOk).every((item) => item.ok),
    failedMicSwitchRolledBack:
      !badMic.ok && String(badMic.error).includes('kept the previous microphone'),
    microphoneRemainedActiveAfterFailedSwitch:
      Array.isArray(badMic.activeTracks) && badMic.activeTracks.includes('microphone'),
    noMicFallback: report.micFallbackEvents === 0,
    bothTracksHaveValidChunks: ['microphone', 'meeting'].every(
      (track) =>
        report.tracks[track].chunks.length > 0 &&
        report.tracks[track].noSequenceHole &&
        report.tracks[track].noOverlapOver2ms &&
        report.tracks[track].everyChunkDecodes &&
        report.tracks[track].sourceReasonConsistent &&
        report.tracks[track].partFiles === 0,
    ),
    sameValueDidNotSplitAChunk: chunksBeforeSame === chunksAfterSame,
    pausedSwitchResumes:
      report.tracks.microphone.hasResumeChunk && report.tracks.meeting.hasResumeChunk,
  };
  report.verdict.pass = Object.values(report.verdict).every(Boolean);
  const reportPath = join(work, 'switch-report.json');
  await import('node:fs/promises').then(({ writeFile }) =>
    writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`),
  );
  console.log(JSON.stringify({ reportPath, ...report }, null, 2));
  process.exitCode = report.verdict.pass ? 0 : 1;
} finally {
  for (const player of players) if (player.exitCode === null) player.kill();
  if (child.exitCode === null) child.kill();
  if (!wasMuted) execFileSync(mute, ['off']);
}
