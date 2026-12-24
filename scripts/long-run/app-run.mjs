// Gate 8 long run in the packaged or installed Scribe app: the app itself records, transcribes live and
// finishes the transcript, on a throwaway profile and library under the OS temp folder. Samples every
// Scribe process, then hands the recording to overnight.mjs --report for the lost-audio and drift checks.
//
// Usage: node app-run.mjs --app <Scribe.app or Scribe.exe> --work <fresh empty dir outside the repo>
//          [--quality fast|balanced|accurate] [--seconds N] (default 300) [--sample-seconds N] [--sound <file>] [--port N] [--final-hours N]
//          [--direct] (macOS: start the executable from this shell, so the shell's permissions apply)
// --sound is played for the whole run (macOS, afplay) and must be longer than it. The caller mutes the
// speakers and keeps the computer awake. Stop early and safely: create a file named STOP in the work dir.
import { execFile, spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { assertEvidenceDir, chooseSeconds } from './guards.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const TRACKS = ['microphone', 'meeting'];
const APP_BUDGET_MB = 6144;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The app's sealed per-track manifests in the shape overnight.mjs reads. */
export function sealedFromManifests(manifests) {
  const present = TRACKS.filter((track) => manifests[track]);
  const stopped =
    present.length === TRACKS.length && present.every((t) => manifests[t].endedBy === 'stop');
  // Pauses are stored on both tracks; the checker filters gaps by track, so each keeps its own copy.
  const gaps = present.flatMap((track) =>
    (manifests[track].gaps ?? []).map((g) => ({ ...g, track })),
  );
  return {
    outcome: stopped ? 'ready' : 'recovered',
    endNs: Math.max(0, ...present.map((track) => manifests[track].endNs)),
    tracks: Object.fromEntries(present.map((track) => [track, manifests[track]])),
    gaps,
  };
}

/** The process whose command line holds marker, and everything it started. */
export function processTree(rows, marker) {
  const root = rows.find((row) => row.command.includes(marker) && !row.command.includes('--type='));
  if (!root) return [];
  const tree = [root];
  for (let i = 0; i < tree.length; i += 1)
    tree.push(...rows.filter((row) => row.ppid === tree[i].pid && !tree.includes(row)));
  return tree;
}

/** ps prints cputime as [[days-]hours:]minutes:seconds. */
export function cpuSeconds(text) {
  const [days, clock] = text.includes('-') ? text.split('-') : ['0', text];
  return Number(days) * 86400 + clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

const run = (file, args) =>
  new Promise((done) =>
    execFile(
      file,
      args,
      { encoding: 'utf8', maxBuffer: 1 << 26, windowsHide: true },
      (error, stdout) => done(error ? '' : stdout),
    ),
  );

async function listProcesses() {
  if (process.platform === 'win32') {
    const text = await run('powershell.exe', [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize,KernelModeTime,UserModeTime,CommandLine,Name | ConvertTo-Json -Compress',
    ]);
    if (!text) return [];
    return JSON.parse(text).map((p) => ({
      pid: p.ProcessId,
      ppid: p.ParentProcessId,
      rssBytes: Number(p.WorkingSetSize),
      cpuSeconds: (Number(p.KernelModeTime) + Number(p.UserModeTime)) / 1e7,
      command: p.CommandLine ?? p.Name ?? '',
    }));
  }
  const text = await run('ps', ['-axww', '-o', 'pid=,ppid=,rss=,cputime=,command=']);
  return text.split('\n').flatMap((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!found) return [];
    const [, pid, ppid, rss, cpu, command] = found;
    return [
      { pid: +pid, ppid: +ppid, rssBytes: +rss * 1024, cpuSeconds: cpuSeconds(cpu), command },
    ];
  });
}

const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : fallback;
};

/** What a failed or interrupted run must undo: the recording, the sound and the test copy of the app. */
const cleanup = { call: null, recording: false, player: null, profile: null };

async function stopEverything() {
  cleanup.player?.kill();
  if (cleanup.recording) {
    cleanup.recording = false;
    await Promise.race([cleanup.call('stopRecording').catch(() => null), sleep(60_000)]);
  }
  if (!cleanup.profile) return;
  // Only the test copy this script started, found by its own profile folder.
  const [root] = processTree(await listProcesses(), cleanup.profile);
  if (root) process.kill(root.pid);
}

async function main() {
  const work = assertEvidenceDir(arg('--work'), [resolve(here, '..', '..')]);
  const appPath = resolve(arg('--app'));
  const seconds = chooseSeconds(arg('--seconds'));
  const sampleSeconds = Number(arg('--sample-seconds', seconds <= 300 ? '15' : '60'));
  const finalHours = Number(arg('--final-hours', '12'));
  const port = Number(arg('--port', '9333'));
  const logs = join(work, 'logs');
  mkdirSync(logs, { recursive: true });
  const say = (line) => {
    const stamped = `${new Date().toISOString()} ${line}`;
    console.log(stamped);
    appendFileSync(join(work, 'run.log'), `${stamped}\n`);
  };

  const temp = mkdtempSync(join(realpathSync(tmpdir()), 'scrb-app-run-'));
  const profile = join(temp, 'profile');
  const library = join(temp, 'library');
  mkdirSync(profile);
  mkdirSync(library);
  writeFileSync(join(profile, 'library-location.json'), JSON.stringify({ root: library }));
  say(`test profile and library: ${temp}`);

  const flags = [
    '--scrb-isolated-test-profile',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
  ];
  cleanup.profile = profile;
  // `open` makes macOS hold the app itself responsible for its permissions, as when the owner starts it;
  // -g and -j keep it in the background and hidden.
  // --direct skips `open`: macOS then holds the program that started this script responsible instead.
  if (process.platform === 'darwin' && process.argv.includes('--direct'))
    spawn(join(appPath, 'Contents', 'MacOS', 'Scribe'), flags, {
      detached: true,
      stdio: 'ignore',
    }).unref();
  else if (process.platform === 'darwin')
    await run('open', ['-n', '-g', '-j', '-a', appPath, '--args', ...flags]);
  else spawn(appPath, flags, { detached: true, stdio: 'ignore' }).unref();

  let browser = null;
  for (let tries = 0; !browser && tries < 60; tries += 1) {
    await sleep(1000);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
  }
  if (!browser) throw new Error('the app did not answer on the debugging port');
  const findPage = () =>
    browser
      .contexts()
      .flatMap((context) => context.pages())
      .find((page) => page.url().startsWith('scribe://app/'));
  let page;
  for (let tries = 0; !(page = findPage()) && tries < 30; tries += 1) await sleep(1000);
  if (!page) throw new Error('the app window did not load');
  const call = async (name, request) => {
    const answer = await page.evaluate(
      ([n, r]) => globalThis.scribeBridge.invoke(n, r),
      [name, request],
    );
    if (!answer?.ok) throw new Error(`${name}: ${JSON.stringify(answer)}`);
    return answer.value;
  };
  cleanup.call = call;

  // Proof of live transcription: count the app's events; no transcript text leaves the page.
  await page.evaluate(() => {
    const live = (globalThis.scrbLive = { transcriptChanged: 0, lagEvents: 0, lag: null });
    globalThis.scribeBridge.subscribe('transcriptChanged', () => (live.transcriptChanged += 1));
    globalThis.scribeBridge.subscribe('transcriptionLag', ({ status, lagMs }) => {
      live.lagEvents += 1;
      live.lag = { status, lagMs };
    });
  });

  const settings = await call('getSettings');
  if (realpathSync(settings.storageLocation) !== library)
    throw new Error('the app is not on the test library; nothing was recorded');
  const quality = arg('--quality');
  await call('updateSettings', {
    location: { country: 'US', usState: 'NY' },
    ...(quality ? { transcriptionQuality: quality } : {}),
  });
  const info = await call('getAppInfo');
  const setup = await call('getSetupStatus');
  say(`app ${JSON.stringify(info)} setup ${JSON.stringify(setup)}`);
  await call('selectSources', { micDeviceId: null, meetingAppId: 'whole-computer' });

  const sound = arg('--sound');
  const player = sound ? spawn('afplay', [sound], { stdio: 'ignore' }) : null;
  cleanup.player = player;
  let playerExit = null;
  player?.on('exit', (code) => (playerExit = { code, at: new Date().toISOString() }));
  await sleep(2000);

  const startWall = new Date();
  const started = performance.now();
  cleanup.recording = true;
  const { meetingId } = await call('startRecording', {});
  const clock = () => performance.now() - started;
  say(`recording ${meetingId}; expected finish ${new Date(+startWall + seconds * 1000)}`);
  // The library is new, so its one meeting is this recording. Folder names are dates, not ids.
  const [folder, ...others] = readdirSync(join(library, 'meetings')).filter(
    (name) => !name.startsWith('.'),
  );
  if (!folder || others.length > 0) throw new Error('expected exactly one meeting folder');
  const audio = join(library, 'meetings', folder, 'audio');

  // Sealing removes the original chunk logs; a second name for the same file keeps them.
  const linked = new Set();
  const keepLogs = () => {
    for (const track of TRACKS) {
      const log = join(audio, track, 'chunks.log');
      if (linked.has(track) || !existsSync(log)) continue;
      linkSync(log, join(logs, `${track}.chunks.log`));
      linked.add(track);
    }
  };
  const count = (track) => {
    try {
      return readdirSync(join(audio, track)).filter((name) => name.endsWith('.opus')).length;
    } catch {
      return 0;
    }
  };

  const csv = join(logs, 'app-samples.csv');
  writeFileSync(
    csv,
    'phase,elapsed_s,processes,app_mb,app_cpu_pct_core,helper_mb,mic_chunks,meeting_chunks,disk_free_gb,status,lag_ms\n',
  );
  const samples = [];
  let previous = null;
  const sample = async (phase, status, lagMs) => {
    const atMs = clock();
    const tree = processTree(await listProcesses(), profile);
    const helper = tree.find((row) => /scrb-capture/.test(row.command));
    const totalCpu = tree.reduce((sum, row) => sum + row.cpuSeconds, 0);
    const chunks = TRACKS.map(count);
    const row = {
      phase,
      atMs,
      processes: tree.length,
      appMb: tree.reduce((sum, p) => sum + p.rssBytes, 0) / 1048576,
      // Short-lived tools leave the total when they end, so a negative step is reported as unknown.
      appCpu:
        previous && totalCpu >= previous.totalCpu
          ? (1e5 * (totalCpu - previous.totalCpu)) / (atMs - previous.atMs)
          : NaN,
      rssMb: helper ? helper.rssBytes / 1048576 : NaN,
      cpuSeconds: helper?.cpuSeconds ?? NaN,
      cpu:
        previous && helper
          ? (1e5 * (helper.cpuSeconds - previous.cpuSeconds)) / (atMs - previous.atMs)
          : 0,
      chunks,
      stalled:
        phase === 'recording' && previous
          ? TRACKS.filter((_, i) => chunks[i] === previous.chunks[i])
          : [],
      status,
      lagMs,
      totalCpu,
    };
    previous = row;
    samples.push(row);
    const fs = statfsSync(work);
    appendFileSync(
      csv,
      `${phase},${(atMs / 1000).toFixed(0)},${row.processes},${row.appMb.toFixed(0)},${row.appCpu.toFixed(1)},${row.rssMb.toFixed(1)},${chunks[0]},${chunks[1]},${((fs.bavail * fs.bsize) / 1e9).toFixed(1)},${status},${lagMs}\n`,
    );
  };

  const events = [];
  let stopReason = 'planned duration reached';
  let next = 0;
  let lastNote = '';
  while (clock() < seconds * 1000) {
    keepLogs();
    if (existsSync(join(work, 'STOP'))) {
      stopReason = 'stopped early by the owner';
      break;
    }
    if (clock() >= next) {
      next += sampleSeconds * 1000;
      const snapshot = await call('getRecordingSnapshot');
      await sample('recording', snapshot.state.status, snapshot.transcription?.lagMs ?? -1);
      const live = await page.evaluate(() => globalThis.scrbLive);
      say(`live ${Math.round(clock() / 1000)} s ${JSON.stringify(live)}`);
      const note = JSON.stringify({
        status: snapshot.state.status,
        health: snapshot.health?.level,
        warnings: snapshot.health?.warnings.map(({ kind, track }) => ({ kind, track })),
        live: snapshot.transcription?.status,
        playerExit,
      });
      if (note !== lastNote) {
        lastNote = note;
        events.push({ atMs: clock(), note: JSON.parse(note) });
        say(`${Math.round(clock() / 1000)} s ${note}`);
      }
      if (snapshot.state.status !== 'recording') {
        stopReason = 'RECORDING ENDED EARLY';
        break;
      }
    }
    await sleep(500);
  }
  say(`ending: ${stopReason}`);
  if (stopReason !== 'RECORDING ENDED EARLY') await call('stopRecording');
  cleanup.recording = false;
  const stopMs = clock();
  player?.kill();
  const manifest = (track) => join(audio, track, 'chunks.json');
  for (let tries = 0; !TRACKS.every((t) => existsSync(manifest(t))) && tries < 240; tries += 1)
    await sleep(500);

  const manifests = Object.fromEntries(
    TRACKS.filter((t) => existsSync(manifest(t))).map((t) => [
      t,
      JSON.parse(readFileSync(manifest(t), 'utf8')),
    ]),
  );
  writeFileSync(join(logs, 'sealed.json'), JSON.stringify(sealedFromManifests(manifests)));
  const facts = {
    seconds,
    smoke: seconds <= 300,
    sampleSeconds,
    stopReason,
    stopMs,
    startWall: startWall.toISOString(),
    platform: process.platform,
    app: info,
    appPath,
    events,
    eventCounts: {},
    workerExit: stopReason === 'RECORDING ENDED EARLY' ? { code: 1, signal: null } : null,
    samples,
  };
  for (const track of TRACKS) {
    const folder = join(audio, track);
    facts[`${track}Left`] = readdirSync(folder).filter((name) => /\.(part|tmp)$/.test(name));
    facts[`${track}Damaged`] = existsSync(join(folder, 'damaged'))
      ? readdirSync(join(folder, 'damaged'))
      : [];
  }
  const save = () => writeFileSync(join(logs, 'run.json'), JSON.stringify(facts, null, 2));
  save();
  cpSync(audio, join(work, 'audio'), { recursive: true });
  const report = () =>
    spawnSync(
      process.execPath,
      ['--experimental-transform-types', join(here, 'overnight.mjs'), '--report', work],
      {
        encoding: 'utf8',
      },
    );
  say(`\n${report().stdout}`);

  // The app goes on to the final transcript by itself: keep sampling, because that is where memory peaks.
  const finalStart = clock();
  let status = 'finalPassRunning';
  let finalDetail = null;
  while (clock() - finalStart < finalHours * 3.6e6) {
    finalDetail = await call('getMeeting', { meetingId }).catch(() => finalDetail);
    status = finalDetail?.status ?? status;
    await sample('final', status, -1);
    if (['ready', 'transcriptionFailed', 'recovered'].includes(status)) break;
    if (existsSync(join(work, 'STOP'))) break;
    await sleep(sampleSeconds * 1000);
  }
  facts.finalPass = {
    status,
    seconds: (clock() - finalStart) / 1000,
    failure: finalDetail?.transcriptionFailure ?? null,
  };
  facts.finalSamples = samples
    .filter((s) => s.phase === 'final')
    .map(({ atMs, appMb, appCpu }) => ({ atMs, appMb, appCpu }));
  save();

  const checked = report().stdout.trimEnd().split('\n');
  const recorderResult = checked.pop();
  const peak = (phase) =>
    Math.max(0, ...samples.filter((s) => s.phase === phase).map((s) => s.appMb));
  const appLines = [
    [
      `whole-app memory while recording under ${APP_BUDGET_MB} MB`,
      peak('recording') > 0 && peak('recording') < APP_BUDGET_MB,
      `peak ${peak('recording').toFixed(0)} MB over all Scribe processes (shared memory counted more than once)`,
    ],
    [
      'final transcript finished',
      status === 'ready',
      `status ${status} after ${(facts.finalPass.seconds / 60).toFixed(1)} min; peak ${peak('final').toFixed(0)} MB, ` +
        'reported only: the 6 GB budget is written for recording',
    ],
  ];
  const passed = recorderResult === 'RESULT: PASS' && appLines.every(([, ok]) => ok);
  const text = [
    `app: ${info.name} ${info.version}, whole app, live transcription on`,
    ...checked.filter((line) => !line.startsWith('final pass:')),
    ...appLines.map(([name, ok, detail]) => `${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`),
    `recording checks alone, ${recorderResult}`,
    `RESULT: ${passed ? 'PASS' : recorderResult === 'RESULT: INCONCLUSIVE' ? 'INCONCLUSIVE' : 'FAIL'}`,
  ];
  writeFileSync(join(work, 'REPORT.txt'), `${text.join('\n')}\n`);
  say(`\n${text.join('\n')}`);
  await browser.close();
  if (status !== 'finalPassRunning') await stopEverything();
  say(`evidence: ${work}; test library kept at ${temp}`);
  process.exit(passed ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const giveUp = async (reason) => {
    console.error(reason);
    await stopEverything();
    process.exit(1);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => giveUp(signal));
  await main().catch(giveUp);
}
