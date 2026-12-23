import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBridgeBackend, type ScribeBridge } from '@scrb/contracts';
import { App } from './App.tsx';
import { OPEN_MEETING_KEY } from './screens/RecordingsScreen.tsx';
import { readStored, writeStored } from './lib/stored-value.ts';
import { BackendProvider } from './lib/backend-context.tsx';
import { MockModeProvider, detectMockMode, detectSetupBlocked } from './lib/mock-mode.tsx';
import { startFinalPassProgress } from './lib/final-pass-progress.ts';
import { createHybridBackend } from './lib/hybrid-backend.ts';
import { MiniRecording } from './shell/MiniRecording.tsx';
import { DevMenu, MockBackend } from './mocks/index.ts';
import { ThemeProvider } from './theme/ThemeProvider.tsx';
import { startScrollBars } from './lib/scroll-bars.ts';
import './theme/tokens.css';

startScrollBars();

declare global {
  interface Window {
    scribeBridge?: ScribeBridge;
  }
}

// In Electron, settings are real and everything else stays on the mock until its phase connects
// it. In a plain browser there is no bridge, so everything is the mock.
const bridge = window.scribeBridge;
const mock = new MockBackend();
const realBackend = bridge ? createBridgeBackend(bridge) : null;

// The recording mini window loads this same page with #mini and shows status only.
const isMini = window.location.hash === '#mini';

document.documentElement.dataset['platform'] = bridge?.platform ?? 'browser';

async function start() {
  const blocked = realBackend ? await detectSetupBlocked(realBackend) : null;
  // The main process asks for sample meetings in development builds only.
  const sampleMeetings =
    blocked === null && new URLSearchParams(window.location.search).has('samples');
  const backend = realBackend
    ? createHybridBackend(realBackend, mock, { setupBlocked: blocked !== null, sampleMeetings })
    : mock;
  // Forget a remembered recording that no longer opens, such as a sample from an older build.
  const openId = readStored<string>(OPEN_MEETING_KEY);
  if (openId && realBackend && blocked === null && !sampleMeetings) {
    await realBackend
      .call('getMeeting', { meetingId: openId })
      .catch(() => writeStored(OPEN_MEETING_KEY, null));
  }
  startFinalPassProgress(backend);
  const mockRecording = realBackend ? await detectMockMode(realBackend) : true;
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <BackendProvider backend={backend} processingBackend={realBackend ?? backend}>
        <ThemeProvider>
          <MockModeProvider mock={mockRecording} blocked={blocked}>
            {isMini ? (
              <MiniRecording />
            ) : (
              <>
                <App />
                <DevMenu backend={mock} />
              </>
            )}
          </MockModeProvider>
        </ThemeProvider>
      </BackendProvider>
    </StrictMode>,
  );
}

void start();
