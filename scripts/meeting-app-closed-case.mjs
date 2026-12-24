// Real-computer check of what Scribe's recorder does when the recorded app closes, Windows and Mac.
// Uses the real capture helper and the real RecordingSession, and plays only a quiet generated tone.
// The microphone track records the room, so run it with nobody talking. Evidence is never removed.
// Usage: node --experimental-transform-types scripts/meeting-app-closed-case.mjs <helper> <new work dir>
import { Buffer } from 'node:buffer';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { ProcessAdapter } from '../packages/capture/src/process-adapter.ts';
import { readApps } from '../packages/capture/src/source-lists.ts';
import { RecordingSession } from '../packages/app-core/src/recording.ts';
import { lateStartNsFor, sealAudio } from '../packages/app-core/src/recovery.ts';

const windows = process.platform === 'win32';
const [helper, work] = process.argv.slice(2).map((path) => resolve(path));
if (!helper || !existsSync(helper)) throw new Error('Pass the built capture helper first.');
if (!work || existsSync(work)) throw new Error('Pass a new, unused evidence folder second.');
mkdirSync(work, { recursive: true });

const APPS = windows
  ? ['ms-teams.exe', 'Zoom.exe', 'chrome.exe', 'msedge.exe', 'firefox.exe', 'slack.exe']
  : [
      ...['com.microsoft.teams2', 'us.zoom.xos', 'com.google.Chrome', 'com.apple.Safari'],
      ...['org.mozilla.firefox', 'com.tinyspeck.slackmacgap'],
    ];

/** Ten minutes of a quiet 440 Hz tone. */
function writeTone(path) {
  const rate = 16_000;
  const samples = Int16Array.from({ length: rate * 600 }, (_, i) =>
    Math.round(700 * Math.sin((2 * Math.PI * 440 * i) / rate)),
  );
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + samples.byteLength, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(samples.byteLength, 40);
  writeFileSync(path, Buffer.concat([head, Buffer.from(samples.buffer)]));
}

const tone = join(work, 'tone.wav');
writeTone(tone);
const players = [];
/** A program playing the tone. Its process stands in for the meeting app. */
async function play() {
  const player = windows
    ? spawn(
        'powershell.exe',
        ['-NoProfile', '-Command', `(New-Object Media.SoundPlayer '${tone}').PlaySync()`],
        { stdio: 'ignore', windowsHide: true },
      )
    : spawn('/usr/bin/afplay', [tone], { stdio: 'ignore' });
  players.push(player);
  await delay(2500);
  if (player.exitCode !== null) throw new Error('The tone player stopped at once.');
  return player;
}
async function close(player) {
  const exited = new Promise((done) => player.once('exit', done));
  player.kill('SIGKILL');
  await exited;
}

async function record(name, player) {
  const run = { name, events: [], ended: [], dir: join(work, name) };
  run.session = new RecordingSession({
    launch: () => {
      const adapter = new ProcessAdapter(helper);
      adapter.onEvent((event) => {
        if (!['meter', 'health', 'trackHealth'].includes(event.type))
          run.events.push({ atMs: performance.now(), ...event });
      });
      return adapter;
    },
    onStateChanged: () => undefined,
    onTrackMissing: (track) => run.events.push({ type: 'trackMissing', track }),
    onEnded: (end) => run.ended.push(end),
    newCommandId: randomUUID,
  });
  await run.session.start({
    name: 'open',
    sessionId: name,
    outputDir: run.dir,
    source: [player.pid],
    mic: 'default',
  });
  await delay(3000);
  return run;
}
async function finish(run) {
  await run.session.stop();
  const lateStart = lateStartNsFor(process.platform);
  const sealed = await sealAudio(join(run.dir, 'audio'), async () => false, lateStart);
  const seconds = (ns) => +(ns / 1e9).toFixed(2);
  return {
    outcome: sealed.outcome,
    gaps: sealed.gaps.map((gap) => ({
      kind: gap.kind,
      track: gap.track,
      from: seconds(gap.startNs),
      to: seconds(gap.endNs),
    })),
    meetingChunks: (sealed.tracks.meeting?.chunks ?? []).map((chunk) => ({
      from: seconds(chunk.startNs),
      to: seconds(chunk.endNs),
      open: chunk.openReason,
      close: chunk.closeReason,
    })),
  };
}

const checks = [];
/** `pass: null` is something to read, not a pass or a fail. */
const check = (name, pass, detail) => checks.push({ name, pass, detail });

function openCount(id) {
  if (windows) {
    const rows = execFileSync('tasklist', ['/NH', '/FI', `IMAGENAME eq ${id}`], {
      encoding: 'utf8',
    });
    return rows.toLowerCase().split(id.toLowerCase()).length - 1;
  }
  const script = `ObjC.import('AppKit'); $.NSRunningApplication.runningApplicationsWithBundleIdentifier('${id}').count`;
  return Number(
    execFileSync('osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8' }),
  );
}

async function appList() {
  const rows = await readApps(helper, APPS);
  for (const id of APPS) {
    const row = rows.find(({ bundleId }) => bundleId === id);
    const open = openCount(id) > 0;
    check(`${id}: the app list agrees with the system`, (row?.running ?? false) === open, {
      open,
      soundProcesses: row?.pids.length ?? 0,
    });
  }
}

async function appCloses() {
  const player = await play();
  const run = await record('closes', player);
  const closedAt = performance.now();
  await close(player);
  await delay(6000);
  await run.session.pause('meetingAppExited');
  await delay(2000);
  const result = await finish(run);
  const log = readFileSync(join(run.dir, 'audio', 'session.log'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const cause = log.find(({ event }) => event === 'pause')?.cause;
  check('the pause is logged with its real reason', cause === 'meetingAppExited', cause);
  const pause = result.gaps.find(({ kind }) => kind === 'paused');
  const micGaps = result.gaps.filter(({ track, to }) => track === 'microphone' && to > 2);
  check('the microphone kept recording until the pause', micGaps.length === 0, micGaps);
  if (!windows) {
    check('what the Mac meeting track held after the app closed', null, result);
    return;
  }
  const notice = run.events.find(({ type, alive }) => type === 'sourceChanged' && alive === false);
  const noticeMs = notice ? Math.round(notice.atMs - closedAt) : null;
  check('the helper noticed within 3 s', noticeMs !== null && noticeMs < 3000, { noticeMs });
  const lost = result.gaps.filter(
    ({ kind, track }) => kind === 'audioMissing' && track === 'meeting',
  );
  const last = lost.at(-1);
  check(
    'the last stretch is marked as missing meeting audio, up to the pause',
    Boolean(last && pause) && last.to === pause.from && last.to - last.from > 4,
    result,
  );
}

async function appReturns() {
  const player = await play();
  const run = await record('returns', player);
  await close(player);
  await delay(2500);
  const stale = await run.session.switchSource({ source: [player.pid] });
  check(
    'asking again for the closed app is never answered "ok" without a meeting stream',
    !stale.ok || stale.activeTracks.includes('meeting'),
    { ok: stale.ok, activeTracks: stale.activeTracks, error: stale.error },
  );
  const again = await play();
  const back = await run.session.switchSource({ source: [again.pid] });
  check('the reopened app is attached', back.ok && back.activeTracks.includes('meeting'), {
    ok: back.ok,
    activeTracks: back.activeTracks,
    error: back.error,
  });
  await delay(4000);
  const result = await finish(run);
  await close(again);
  const last = result.meetingChunks.at(-1);
  check('sound is saved again after that', Boolean(last) && last.to - last.from > 3, result);
}

async function pauseWhileSwitching() {
  const [one, two] = [await play(), await play()];
  const run = await record('pause-while-switching', one);
  const waits = [];
  for (let i = 0; i < 20 && run.ended.length === 0; i += 1) {
    const to = i % 2 === 0 ? two : one;
    const switched = run.session.switchSource({ source: [to.pid] }).catch((error) => error);
    await delay((i % 10) * 15);
    const began = performance.now();
    await run.session.pause();
    waits.push(Math.round(performance.now() - began));
    await switched;
    if (run.session.state.status !== 'paused') break;
    await run.session.resume();
    await delay(400);
  }
  check(
    '20 pauses during a switch never ended the recording',
    waits.length === 20 && run.ended.length === 0,
    {
      ended: [...run.ended],
      pauseMs: waits,
      longestMs: Math.max(...waits),
    },
  );
  if (run.ended.length === 0) await finish(run);
  await close(one);
  await close(two);
}

for (const part of [appList, appCloses, appReturns, pauseWhileSwitching]) {
  console.log(`Running: ${part.name}`);
  try {
    await part();
  } catch (error) {
    check(`${part.name} ran to its end`, false, String(error));
  }
  for (const player of players) if (player.exitCode === null) player.kill('SIGKILL');
}
const report = {
  platform: process.platform,
  pass: checks.every(({ pass }) => pass !== false),
  checks,
};
writeFileSync(join(work, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
process.exit(report.pass ? 0 : 1);
