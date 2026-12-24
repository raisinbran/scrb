import { defaultLibraryRoot } from './default-library-root';
import { app, dialog, powerMonitor, shell, systemPreferences, type BrowserWindow } from 'electron';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import {
  createConfiguredImportRunner,
  createFinalPassRunner,
  echoRemovalWanted,
  gainControlWanted,
  startProfileMatching,
  LargeModelGate,
  createSettingsHandlers,
  recommendQuality,
  resolvePerformance,
  type CheckChoice,
  FinalPassQueue,
  resumeFinalPasses,
  needsPrivacyBanner,
  privacyJurisdictions,
} from '@scrb/app-core';
import { createSharedLibraryNotice } from './library-notice.ts';
import { makeAudioExportHandlers } from './export-audio-electron.ts';
import { ensureSyntheticDevelopmentLocation } from './synthetic-location.ts';
import { Library, readLibraryLocation, StorageError, writeLibraryLocation } from '@scrb/storage';
import { LlamaServerWorker, extractItems, generateTitle, writeSummary } from '@scrb/summary';
import { AutoTitleController } from './auto-title.ts';
import type { RecordingState, SettingsPatch } from '@scrb/contracts';
import { DOCUMENT_EXTENSIONS } from '@scrb/documents/extensions';
import type { BackendEvents, EventName, ModelRole } from '@scrb/contracts';
import type { CallHandlers } from './dispatch.ts';
import { createChatNotesHandlers } from './chat-notes.ts';
import { createMeetingHandlers, publishEdit, readSummaryState } from './meetings.ts';
import { PlaybackMedia } from './playback-media.ts';
import { RecordingController, recoverInterrupted } from './recording.ts';
import { PerformanceCheckService } from './performance-check.ts';
import { checkIsStale, loadCheckChoice } from './performance-profile.ts';
import { startPerformanceRecheck } from './performance-recheck.ts';
import { applyLivePerformance, readLiveSetup, readWhisperOverride } from './live-feed.ts';
import { ImportCoordinator } from './imports.ts';
import { createExportHandlers, ExportRefused, type SaveDialogDeps } from './export.ts';
import { SummaryController, type SummaryEngine } from './summary.ts';
import { createDocxRenderer, createNotesDocxRenderer } from './export-worker.ts';
import { createDocumentReader, createPickDocumentHandler } from './pick-document.ts';
import { printHtmlToPdf } from './export-print.ts';
import { createSetupStatusHandler, readVerifiedConfiguredModels } from './setup-status.ts';
import { createAppInfoHandler } from './app-info.ts';
import { createLicensesHandler } from './licenses.ts';
import {
  DIGESTS,
  MODELS,
  missingMessage,
  modelsDirFor,
  listModelRows,
  verified,
  resolvePackagedSetup,
  summaryPathsReader,
  listSummaryRow,
  SUMMARY_MODEL,
  type PackagedSetup,
} from './packaged-setup.ts';
import { ContractError } from '@scrb/contracts';
import {
  cancelModelDownloadersOnClose,
  createModelDownloader,
  createSummaryModelDownloader,
  extractWithTar,
  sourcesFor,
} from './model-download.ts';
import { isIdle, relaunchWhenIdle, withReadyMessage } from './models-ready.ts';
import { createStartupActivity, type QuitActivity } from './quit.ts';
import os from 'node:os';
import { openBackendLibrary, resolveBackendLibraryRoot } from './isolated-test-profile.ts';
import {
  createStorageLocationHandler,
  isOwnedByCurrentUser,
  recoverStorageMoveJournal,
  createLibraryRecoveryHandlers,
  StorageMoveDestinationError,
} from './storage-move.ts';
import {
  createStorageMoveGate,
  idleWithoutStorageMove,
  withStorageMove,
} from './storage-move-gate.ts';

const FORMAT_NAMES = { docx: 'Word document', pdf: 'PDF', vtt: 'WebVTT captions' } as const;

function guardStorageMoveHandlers(
  handlers: CallHandlers,
  locked: () => boolean,
  changeActiveCalls: (delta: number) => void,
): CallHandlers {
  const guarded: CallHandlers = {};
  for (const [name, handler] of Object.entries(handlers)) {
    if (!handler) continue;
    if (name === 'pickStorageLocation') {
      guarded[name as keyof CallHandlers] = handler;
      continue;
    }
    guarded[name as keyof CallHandlers] = async (request) => {
      if (locked()) {
        throw new ContractError({
          code: 'conflict',
          message: 'Scribe is moving the library. Try again after it restarts.',
        });
      }
      changeActiveCalls(1);
      try {
        return await handler(request);
      } finally {
        changeActiveCalls(-1);
      }
    };
  }
  return guarded;
}

/** Resolves a not-yet-created library path through its nearest existing ancestor. */
function resolveForIsolation(target: string): string {
  let candidate = path.resolve(target);
  const suffix: string[] = [];
  while (true) {
    try {
      lstatSync(candidate);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const parent = path.dirname(candidate);
    if (parent === candidate) throw new Error('Unable to resolve isolated library path.');
    suffix.unshift(path.basename(candidate));
    candidate = parent;
  }
  return path.resolve(realpathSync(candidate), ...suffix);
}

export interface BackendRecovery {
  kind: 'blocked' | 'retainedCopy';
  folder: string;
  /** Set when a storage move left an earlier library that can be switched back to. */
  earlierLibrary?: string;
}

export interface OpenedBackend {
  handlers: CallHandlers;
  /** Null when no library opened, so there is no audio to serve. */
  playback: PlaybackMedia | null;
  recovery: BackendRecovery | null;
  /** Shown once the window is up: a message box with no window blocks launch on macOS. */
  warning: string | null;
  close(): Promise<void>;
}

/** Opens the library. On failure the app still runs and the UI keeps settings for this run only. */
export async function openBackend(
  emit: <K extends EventName>(name: K, payload: BackendEvents[K]) => void,
  parentWindow: () => BrowserWindow | null = () => null,
  isolatedLibraryRoot?: string,
  onCriticalActivity?: (read: () => QuitActivity) => void,
  requestSafeRelaunch: () => void = () => app.relaunch(),
): Promise<OpenedBackend> {
  let recording: RecordingController | null = null;
  let finalPasses: FinalPassQueue | null = null;
  let imports: ImportCoordinator | null = null;
  let recovering = false;
  let storageMoveLocked = false;
  const storageMoveGate = createStorageMoveGate();
  let activeBackendCalls = 0;
  const startupActivity = createStartupActivity(() =>
    withStorageMove(
      {
        recording: recording?.isBusy() ?? false,
        finalPass: finalPasses?.hasWork() ?? false,
        importing: (imports?.list().length ?? 0) > 0,
        recovering,
      },
      storageMoveGate,
    ),
  );
  // Register the busy snapshot before Library.open begins index reconciliation.
  onCriticalActivity?.(startupActivity.read);
  const fallback = defaultLibraryRoot(app.getPath('documents'));
  try {
    const userData = app.getPath('userData');
    const startupRoot = await readLibraryLocation(userData, fallback);
    await recoverStorageMoveJournal(userData, startupRoot);
    const { root, library } = await openBackendLibrary(
      isolatedLibraryRoot,
      userData,
      fallback,
      readLibraryLocation,
      (root) => Library.open({ root }),
    );
    const libraryLocationFile = path.join(userData, 'library-location.json');
    let isolatedTemporaryPaths: { userData: string; libraryRoot: string; tempRoot: string } | null =
      null;
    if (
      process.env['SCRB_DEV_AUTO_LOCATION'] === '1' &&
      !app.isPackaged &&
      app.commandLine.hasSwitch('user-data-dir') &&
      existsSync(libraryLocationFile)
    ) {
      try {
        const profilePath = realpathSync(userData);
        const libraryPath = resolveForIsolation(root);
        const tempPath = realpathSync(app.getPath('temp'));
        const withinTemp = (target: string) => {
          const relative = path.relative(tempPath, target);
          return (
            relative !== '' &&
            relative !== '..' &&
            !relative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relative)
          );
        };
        if (withinTemp(profilePath) && withinTemp(libraryPath) && profilePath !== libraryPath) {
          isolatedTemporaryPaths = {
            userData: profilePath,
            libraryRoot: libraryPath,
            tempRoot: tempPath,
          };
        }
      } catch {
        // A missing or unresolved explicit test path fails closed; normal startup still proceeds.
      }
    }
    const playback = new PlaybackMedia(library, emit);
    const hardware = { cores: os.availableParallelism(), memoryBytes: os.totalmem() };
    const settings = createSettingsHandlers(library.settings, root, recommendQuality(hardware));
    const hiddenWords = () => {
      const saved = settings.getSettings();
      return { fillers: saved.hideFillerWords, repeats: saved.hideRepeatedWords };
    };
    const syntheticLocation = ensureSyntheticDevelopmentLocation(settings, {
      enabled: isolatedTemporaryPaths !== null,
      packaged: app.isPackaged,
      explicitUserData: app.commandLine.hasSwitch('user-data-dir'),
      explicitLibrary: existsSync(libraryLocationFile),
      userData: isolatedTemporaryPaths?.userData ?? userData,
      libraryRoot: isolatedTemporaryPaths?.libraryRoot ?? root,
      tempRoot: isolatedTemporaryPaths?.tempRoot ?? app.getPath('temp'),
      appData: app.getPath('appData'),
      appName: app.getName(),
      platform: process.platform,
    });
    if (syntheticLocation)
      console.info(
        `[development] Saved synthetic location US/${syntheticLocation} to test library.`,
      );
    // Set once the final-pass config path is known; a stale or missing result stays null.
    let checkChoice: CheckChoice | null = null;
    const plan = () =>
      resolvePerformance(settings.getSettings().transcriptionQuality, hardware, checkChoice);
    const performanceCheck = new PerformanceCheckService({
      userData,
      configPath: () => finalPassConfig,
      busy: () => !isIdle({ recording, finalPasses, imports }),
      applied: (choice) => {
        checkChoice = choice;
      },
    });
    const modelGate = new LargeModelGate();
    // Recording always wins: a recording that starts stops any running summary.
    const engine: SummaryEngine = {
      server: (paths, options) => new LlamaServerWorker({ ...paths, ...options }),
      extractItems,
      writeSummary,
    };
    // Chosen by the packaged state, not by SCRB_FINAL_PASS_CONFIG; the config variable below is read lazily.
    const summaryPaths = summaryPathsReader({
      packaged: app.isPackaged,
      get finalPassConfig() {
        return finalPassConfig;
      },
      resourcesPath: process.resourcesPath,
      modelsDir: modelsDirFor(os.homedir()),
      cacheFile: path.join(app.getPath('userData'), 'config', 'model-verified.json'),
    });
    const summaries = new SummaryController({
      library,
      emit,
      gate: modelGate,
      engine,
      recordingActive: () => recording?.isBusy() ?? false,
      readPaths: summaryPaths,
      pidFile: path.join(app.getPath('userData'), 'summary-server.pid'),
    });
    await summaries.stopStaleServer();
    const titles = new AutoTitleController({
      library,
      gate: modelGate,
      engine,
      recordingActive: () => recording?.isBusy() ?? false,
      readPaths: summaryPaths,
      pidFile: path.join(app.getPath('userData'), 'summary-server.pid'),
      generate: generateTitle,
    });
    const emitObserved: typeof emit = (name, payload) => {
      emit(name, payload);
      if (name === 'recordingStateChanged' && (payload as RecordingState).status !== 'idle') {
        summaries.recordingStarted();
        titles.recordingStarted();
      }
    };
    library.setMeetingChangedListener((meeting) => {
      void readSummaryState(library, meeting.id, (id) => summaries.isRunning(id)).then(
        (summaryState) => {
          const progress = finalPasses?.currentProgress?.(meeting.id);
          emit('meetingChanged', {
            id: meeting.id,
            title: meeting.title,
            startedAt: meeting.date,
            durationMs: meeting.durationMs,
            origin: meeting.source,
            status: meeting.status,
            summaryState,
            speakerCount: 0,
            ...(meeting.status === 'finalPassRunning' && progress
              ? { finalPassProgress: progress }
              : {}),
          });
        },
      );
    });
    // Unpackaged: real mode is opt-in through the environment, otherwise the mock answers.
    // Packaged: paths come only from the bundle and the models folder, never the environment.
    const packaged: PackagedSetup | null = app.isPackaged
      ? await resolvePackagedSetup({
          resourcesPath: process.resourcesPath,
          userDataPath: app.getPath('userData'),
          modelsDir: modelsDirFor(os.homedir()),
        })
      : null;
    const modelsDir = modelsDirFor(os.homedir());
    const verifiedCache = path.join(app.getPath('userData'), 'config', 'model-verified.json');
    const idleNow = () =>
      idleWithoutStorageMove(storageMoveGate, () => isIdle({ recording, finalPasses, imports }));
    // Only a missing model is fixed by a restart: with a tool missing too, the restart would not help.
    const restartFixesIt = packaged?.missing.every((item) => item.startsWith('model ')) ?? false;
    const modelDownloader = packaged
      ? createModelDownloader(
          {
            dir: modelsDir,
            sources: sourcesFor(MODELS, DIGESTS),
            extract: extractWithTar,
            isInstalled: (source) =>
              verified(path.join(modelsDir, source.file), source.file, verifiedCache, DIGESTS),
            // A restart is only promised when it will happen: idle, and nothing but models missing.
            onProgress: (progress) =>
              emit(
                'modelDownloadProgress',
                withReadyMessage(progress, restartFixesIt && idleNow()),
              ),
          },
          () => {
            // Verify again from disk: the restart must not happen on a hunch.
            void listModelRows(modelsDir, verifiedCache).then((rows) => {
              if (!restartFixesIt || !rows.every((row) => row.installed)) return;
              relaunchWhenIdle(app, idleNow);
            });
          },
        )
      : null;
    const summaryModelDownloader = packaged
      ? createSummaryModelDownloader({
          dir: modelsDir,
          sources: sourcesFor([SUMMARY_MODEL], DIGESTS),
          extract: extractWithTar,
          isInstalled: (source) =>
            verified(path.join(modelsDir, source.file), source.file, verifiedCache, DIGESTS),
          onProgress: (progress) => emit('modelDownloadProgress', progress),
        })
      : null;
    if (packaged && packaged.missing.length > 0)
      library.logger.log('error', 'packaged-setup-incomplete', { count: packaged.missing.length });
    const helper = packaged ? (packaged.helper ?? undefined) : process.env['SCRB_CAPTURE_HELPER'];
    const finalPassConfig = packaged
      ? (packaged.finalPassConfig ?? undefined)
      : process.env['SCRB_FINAL_PASS_CONFIG'];
    checkChoice = await loadCheckChoice(userData, finalPassConfig).catch(() => null);
    const stopRecheck = finalPassConfig
      ? startPerformanceRecheck({
          stale: () => checkIsStale(userData, finalPassConfig),
          idleSeconds: () => powerMonitor.getSystemIdleTime(),
          onBattery: () => powerMonitor.isOnBatteryPower(),
          busy: () => !isIdle({ recording, finalPasses, imports }),
          run: () => performanceCheck.run(),
          cancel: () => performanceCheck.cancel(),
          log: (outcome) => library.logger.log('info', 'performance-recheck', { outcome }),
        })
      : () => undefined;
    finalPasses =
      helper && finalPassConfig
        ? new FinalPassQueue(
            library,
            createFinalPassRunner(
              finalPassConfig,
              () => plan().finalThreads,
              () => echoRemovalWanted(settings.getSettings().audio),
              () => {
                const { finalGpu, sherpaThreads } = plan();
                return {
                  ...(finalGpu === undefined ? {} : { useGpu: finalGpu }),
                  ...(sherpaThreads === undefined ? {} : { sherpaThreads }),
                };
              },
              (r) => library.logger.log('info', 'echo-removal', r),
              () => gainControlWanted(settings.getSettings().audio),
              (r) => library.logger.log('info', 'gain-control', r),
            ),
            modelGate,
            (store) =>
              startProfileMatching(store, undefined, (suggestion) =>
                emit('speakerSuggestion', suggestion),
              ),
            (before, after) => publishEdit(before, after, emit),
            (report) => emit('finalPassProgress', report),
            (meetingId) => titles.enqueue(meetingId),
          )
        : null;
    const liveConfig = packaged
      ? (packaged.liveConfig ?? undefined)
      : process.env['SCRB_LIVE_CONFIG'];
    const livePlatform = process.platform === 'darwin' || process.platform === 'win32';
    const baseLiveSetup =
      livePlatform && helper && liveConfig
        ? await readLiveSetup(liveConfig, path.join(__dirname, 'liveWorkerEntry.mjs'))
        : null;
    const whisperOverride = liveConfig ? await readWhisperOverride(liveConfig) : false;
    const liveSetup = () => {
      const resolved = plan();
      const setup = applyLivePerformance(baseLiveSetup, resolved, whisperOverride);
      library.logger.log('info', 'performance-plan', { ...resolved, whisperOverride });
      return setup;
    };
    if (liveConfig && !baseLiveSetup && livePlatform)
      library.logger.log('error', 'live-config-unavailable', {});
    if (helper) {
      recovering = true;
      try {
        await recoverInterrupted(library, helper, finalPasses);
      } finally {
        recovering = false;
      }
    }
    recovering = true;
    try {
      await resumeFinalPasses(library, finalPasses);
    } finally {
      recovering = false;
    }
    recording = helper
      ? new RecordingController(
          library,
          helper,
          emitObserved,
          {
            read: () => settings.getSettings().audio,
            save: (selection) => settings.updateSettings({ audio: selection }),
          },
          finalPasses,
          async () => {
            const rules = await privacyJurisdictions(library.paths.root);
            const region = app.getLocaleCountryCode() || null;
            return needsPrivacyBanner(settings.getSettings().location, rules, region);
          },
          liveSetup,
          async () => {
            summaries.recordingStarted();
            titles.recordingStarted();
            await imports?.stopForRecording();
          },
          // Spike: opt-in until output ducking and meeting-track health are measured (docs/plans/mic-echo-handling.md).
          () => {
            const audio = settings.getSettings().audio;
            return (
              process.env.SCRB_VOICE_AEC === '1' &&
              audio.echoCancellation &&
              !audio.bypassSystemInputProcessing
            );
          },
          () => settings.getSettings().voiceProfiles,
          { micSilenceWarning: () => settings.getSettings().audio.noAudioWarning },
        )
      : null;
    imports = finalPassConfig
      ? new ImportCoordinator({
          library,
          chooseFile: async () => {
            const picked = await dialog.showOpenDialog({
              properties: ['openFile'],
              filters: [
                {
                  name: 'Audio files',
                  extensions: ['wav', 'mp3', 'm4a', 'flac', 'opus', 'ogg'],
                },
              ],
            });
            return picked.canceled ? null : (picked.filePaths[0] ?? null);
          },
          run: createConfiguredImportRunner(finalPassConfig),
          startMatching: (store) => {
            const match = startProfileMatching(store, undefined, (suggestion) =>
              emit('speakerSuggestion', suggestion),
            );
            return async (...args) => {
              const edit = await match(...args);
              if (edit) {
                try {
                  publishEdit(edit.before, edit.after, emit);
                } catch {
                  store.logger.log('warn', 'profile-matching-notification-failed', {});
                }
              }
              return edit;
            };
          },
          beforeDelete: (meetingId) => playback.revokeMeeting(meetingId),
          recordingBusy: () => recording?.isBusy() ?? false,
          privacyBanner: async () => {
            const rules = await privacyJurisdictions(library.paths.root);
            return needsPrivacyBanner(
              settings.getSettings().location,
              rules,
              app.getLocaleCountryCode() || null,
            );
          },
          emit,
          modelGate,
        })
      : null;
    if (imports) {
      recovering = true;
      try {
        await imports.recoverInterrupted();
      } finally {
        recovering = false;
      }
    }
    // A running summary is stopped, and its server has exited, before the meeting is deleted.
    const beforeAutoDelete = async (meetingId: string): Promise<void> => {
      await summaries.stopAndWait(meetingId, 'deleted');
      playback.revokeMeeting(meetingId);
    };
    const startRetention = (runImmediately = true) =>
      library.startAutoDeleteSchedule(undefined, beforeAutoDelete, runImmediately);
    let stopRetention = startRetention();
    const pauseAutoDelete = (): (() => void) => {
      stopRetention();
      let resumed = false;
      return () => {
        if (resumed) return;
        resumed = true;
        stopRetention = startRetention(false);
      };
    };
    const exportWorker = path.join(__dirname, 'exportWorkerEntry.mjs');
    const saveDialog: SaveDialogDeps = {
      library,
      locationFile: path.join(app.getPath('userData'), 'export-location.json'),
      chooseSavePath: async ({ defaultPath, format }) => {
        const parent = parentWindow();
        if (!parent) throw new ExportRefused('The window was closed.');
        const picked = await dialog.showSaveDialog(parent, {
          defaultPath,
          filters: [{ name: FORMAT_NAMES[format], extensions: [format] }],
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        });
        return picked.canceled ? null : (picked.filePath ?? null);
      },
    };
    const exportHandlers = createExportHandlers({
      ...saveDialog,
      emit,
      hideWords: hiddenWords,
      print: printHtmlToPdf,
      renderDocx: createDocxRenderer(exportWorker),
      revealPath: (file) => shell.showItemInFolder(file),
    });
    const storageLocationHandler = createStorageLocationHandler({
      sourceRoot: root,
      userData,
      currentSettings: settings.getSettings,
      busyReason: () => {
        if (storageMoveLocked) return 'another storage move is already running';
        if (activeBackendCalls > 0) return 'another app request is still finishing';
        if (recording?.isBusy()) return 'a recording is in progress';
        if ((imports?.list().length ?? 0) > 0) return 'an import is in progress';
        if (finalPasses?.hasWork()) return 'final processing is in progress';
        if (exportHandlers.isBusy()) return 'an export is in progress';
        if (library.isAutoDeleteBusy()) return 'automatic deletion is in progress';
        if (summaries.isBusy()) return 'summary processing is in progress';
        if (titles.isBusy()) return 'meeting-title processing is in progress';
        if (recovering) return 'recovery is in progress';
        return null;
      },
      chooseFolder: async () => {
        const parent = parentWindow();
        const options = {
          properties: ['openDirectory', 'createDirectory'] as (
            'openDirectory' | 'createDirectory'
          )[],
        };
        const picked = parent
          ? await dialog.showOpenDialog(parent, options)
          : await dialog.showOpenDialog(options);
        return picked.canceled ? null : (picked.filePaths[0] ?? null);
      },
      confirm: async ({ sourceRoot, destinationRoot, existingLibrary, cloudWarning }) => {
        const parent = parentWindow();
        const button = existingLibrary ? 'Use this existing library' : 'Move library';
        const detail = [
          `Current library: ${sourceRoot}`,
          `New library: ${destinationRoot}`,
          'The old library will stay where it is as a fallback.',
          'Models will not be copied; Scribe can download them again.',
          ...(cloudWarning
            ? [
                'This folder appears to sync to cloud storage. The database and audio will be uploaded by that provider. Do not open Scribe on two computers at once.',
              ]
            : []),
        ].join('\n\n');
        const options = {
          type: 'warning' as const,
          title: existingLibrary ? 'Use this Scribe library?' : 'Move your library?',
          message: existingLibrary
            ? 'Scribe found an existing library in the selected folder.'
            : 'Copy this library to the selected folder?',
          detail,
          buttons: [button, 'Cancel'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        };
        const result = parent
          ? await dialog.showMessageBox(parent, options)
          : await dialog.showMessageBox(options);
        return result.response === 0;
      },
      showCopyStarted: async () => {
        const parent = parentWindow();
        const options = {
          type: 'info' as const,
          title: 'Copying your library',
          message: 'Copying your library. Scribe will restart when done.',
          buttons: ['OK'],
          defaultId: 0,
          noLink: true,
        };
        if (parent) await dialog.showMessageBox(parent, options);
        else await dialog.showMessageBox(options);
      },
      isOwnedByCurrentUser,
      backupIndex: (destination) => library.backupIndexTo(destination),
      writeLibraryLocation: (destination) => writeLibraryLocation(userData, destination),
      readLibraryLocation: () => readLibraryLocation(userData, root),
      pauseAutoDelete,
      requestRelaunch: requestSafeRelaunch,
      setLocked: (locked) => {
        storageMoveLocked = locked;
      },
      setActive: (active) => storageMoveGate.setActive(active),
      log: (level, event) => library.logger.log(level, event, {}),
    });
    const baseWarning = library.retainedIndexSnapshot
      ? 'The index was upgraded and verified, but the old recovery copy could not be removed. It may retain older deleted data.'
      : library.replacedCorruptIndex !== null
        ? 'The index needs review; all original files were preserved.'
        : packaged && packaged.missing.length > 0
          ? missingMessage(packaged.missing)
          : null;
    const sharedNotice = createSharedLibraryNotice(library.settings, library.rootMayBeShared);
    return {
      playback,
      recovery: library.retainedIndexSnapshot ? { kind: 'retainedCopy', folder: root } : null,
      handlers: guardStorageMoveHandlers(
        {
          getAppInfo: createAppInfoHandler({
            getName: () => app.getName(),
            getVersion: () => app.getVersion(),
            readVerifiedModels: async () =>
              packaged
                ? [
                    ...(await listModelRows(modelsDir, verifiedCache)),
                    await listSummaryRow(modelsDir, verifiedCache),
                  ]
                : readVerifiedConfiguredModels({
                    finalPassConfig,
                    liveConfig,
                    cacheFile: verifiedCache,
                  }),
          }),
          getLicenses: createLicensesHandler(path.join(__dirname, 'licenses.json')),
          listImports: async () => imports?.list() ?? [],
          ...imports?.handlers,
          getPrivacyJurisdictions: async () => privacyJurisdictions(library.paths.root),
          getSharedLibraryNotice: async () => sharedNotice.get(),
          dismissSharedLibraryNotice: async () => sharedNotice.dismiss(),
          getSettings: async () => settings.getSettings(),
          updateSettings: async (request) => settings.updateSettings(request as SettingsPatch),
          pickStorageLocation: storageLocationHandler,
          getLibraryRecovery: async () => null,
          getSetupStatus: createSetupStatusHandler({
            readSettings: settings.getSettings,
            helper,
            finalPassConfig,
            liveConfig,
            readModels: packaged
              ? async () => [
                  ...(await listModelRows(modelsDir, verifiedCache)),
                  await listSummaryRow(modelsDir, verifiedCache),
                ]
              : undefined,
            downloading: () => modelDownloader?.isRunning() ?? false,
            microphoneStatus:
              process.platform === 'darwin' || process.platform === 'win32'
                ? () => systemPreferences.getMediaAccessStatus('microphone')
                : undefined,
          }),
          ...deleteAfterSummaryStops(
            playback.wrap(
              createMeetingHandlers(
                library,
                emit,
                (folder) => shell.openPath(folder),
                finalPasses,
                (id) => summaries.isRunning(id),
                hiddenWords,
              ),
            ),
            summaries,
          ),
          ...summaries.handlers,
          ...createChatNotesHandlers({
            library,
            revealPath: (file) => shell.showItemInFolder(file),
            save: saveDialog,
            renderNotes: createNotesDocxRenderer(exportWorker),
          }),
          ...createPickDocumentHandler({
            chooseFile: async () => {
              const parent = parentWindow();
              if (!parent) return null;
              const picked = await dialog.showOpenDialog(parent, {
                properties: ['openFile'],
                filters: [{ name: 'Documents', extensions: [...DOCUMENT_EXTENSIONS] }],
              });
              return picked.canceled ? null : (picked.filePaths[0] ?? null);
            },
            read: createDocumentReader(path.join(__dirname, 'documentWorkerEntry.mjs')),
          }),
          ...exportHandlers,
          ...makeAudioExportHandlers({
            library,
            configPath: () => finalPassConfig,
            parentWindow,
            emitProgress: (event) => emit('audioExportProgress', event),
          }),
          ...recording?.handlers,
          ...performanceCheck.handlers,
          // A recording that starts ends a running computer check first.
          ...(recording?.handlers['startRecording']
            ? {
                startRecording: async (request: unknown) => {
                  performanceCheck.cancel();
                  return recording?.handlers['startRecording']?.(request);
                },
              }
            : {}),
          ...(packaged && packaged.models.some((m) => !m.installed) && modelDownloader
            ? {
                startModelDownload: async () => modelDownloader.start(),
              }
            : {}),
          ...(packaged && (modelDownloader || summaryModelDownloader)
            ? {
                cancelModelDownload: async () => {
                  modelDownloader?.cancel();
                  summaryModelDownloader?.cancel();
                },
              }
            : {}),
          ...(summaryModelDownloader
            ? {
                installModelUpdate: async (request: unknown) => {
                  const { role } = request as { role: ModelRole };
                  if (role !== 'summary')
                    throw new ContractError({
                      code: 'notImplemented',
                      message: 'This model update is not available.',
                    });
                  summaryModelDownloader.start();
                },
              }
            : {}),
          // A packaged app without its tools or models must say so, not fall back to the mock.
          ...(packaged && packaged.missing.length > 0
            ? {
                startRecording: async () => {
                  throw new ContractError({
                    code: 'conflict',
                    message: missingMessage(packaged.missing),
                  });
                },
                // The UI reads this refusal to show the setup-incomplete state instead of the mock.
                getRecordingSnapshot: async () => {
                  throw new ContractError({
                    code: 'conflict',
                    message: missingMessage(packaged.missing),
                  });
                },
              }
            : {}),
        },
        () => storageMoveLocked,
        (delta) => {
          activeBackendCalls += delta;
        },
      ),
      get warning() {
        return baseWarning;
      },
      close: async () => {
        cancelModelDownloadersOnClose(modelDownloader, summaryModelDownloader);
        // Never close the index under a copy in flight; the quit cap in quit.ts bounds this wait.
        await storageMoveGate.whenIdle();
        playback.stop();
        stopRetention();
        stopRecheck();
        await summaries.shutdown();
        await titles.shutdown();
        await imports?.shutdown();
        // The workers stop first, so a helper that never acks cannot leave one running.
        const passes = finalPasses?.shutdown();
        await recording?.shutdown();
        await passes;
        await library.close();
      },
    };
  } catch (error) {
    const code = error instanceof StorageError ? error.code : null;
    return {
      recovery: {
        kind: 'blocked',
        folder: await resolveBackendLibraryRoot(
          isolatedLibraryRoot,
          app.getPath('userData'),
          fallback,
          readLibraryLocation,
        ),
        ...(error instanceof StorageMoveDestinationError
          ? { earlierLibrary: error.sourceRoot }
          : {}),
      },
      handlers:
        error instanceof StorageMoveDestinationError
          ? createLibraryRecoveryHandlers({
              userData: app.getPath('userData'),
              sourceRoot: error.sourceRoot,
              destinationRoot: error.destinationRoot,
              restart: () => {
                requestSafeRelaunch();
                app.quit();
              },
              openFolder: (folder) => shell.openPath(folder),
            })
          : {},
      playback: null,
      warning:
        code === 'INDEX_SPACE'
          ? 'There is not enough disk space to upgrade the library. Its files were kept. Free some space and reopen the app.'
          : error instanceof StorageMoveDestinationError
            ? 'Your library is not available in its new folder. Nothing was deleted.'
            : code === 'INDEX_RECOVERY_REQUIRED'
              ? 'An unfinished index upgrade needs review. The index and recovery snapshot are preserved; library features are unavailable until it is resolved.'
              : 'The library could not be opened. Its files were kept; library features are unavailable until it is repaired.',
      close: async () => undefined,
    };
  } finally {
    // Never expose a false idle gap between library open, recovery phases, or a blocked fallback.
    startupActivity.finish();
  }
}

/** A run is stopped, and its server has exited, before the meeting's files are deleted. */
function deleteAfterSummaryStops(
  handlers: CallHandlers,
  summaries: SummaryController,
): CallHandlers {
  const deleteMeeting = handlers.deleteMeeting;
  if (!deleteMeeting) return handlers;
  return {
    ...handlers,
    deleteMeeting: async (request) => {
      await summaries.stopAndWait((request as { meetingId: string }).meetingId, 'deleted');
      return deleteMeeting(request);
    },
  };
}
