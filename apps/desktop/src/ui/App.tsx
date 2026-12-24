import { useEffect, useState } from 'react';
import { FirstLaunchLocation } from './components/FirstLaunchLocation.tsx';
import { LibraryRecoveryDialog } from './components/LibraryRecoveryDialog.tsx';
import { QuitDialog } from './components/QuitDialog.tsx';
import { SpeakerSuggestionsProvider } from './components/speakers/SpeakerSuggestions.tsx';
import { useBackend } from './lib/backend-context.tsx';
import { fetchSources } from './lib/sources-cache.ts';
import { PlaybackProvider } from './lib/playback-context.tsx';
import { AppShell } from './shell/AppShell.tsx';
import { SCREENS, type ScreenId } from './screens/index.ts';
import { FOCUS_MODELS_EVENT, FOCUS_MODELS_KEY, OpenModelsProvider } from './lib/models-missing.tsx';
import { GoToProvider } from './lib/navigation.tsx';
import { readStored, writeStored } from './lib/stored-value.ts';
import { OPEN_MEETING_KEY } from './screens/RecordingsScreen.tsx';

const SCREEN_KEY = 'scrb.screen';

function restoreScreen(): ScreenId {
  const stored = readStored<ScreenId>(SCREEN_KEY);
  return SCREENS.some((screen) => screen.id === stored) ? (stored as ScreenId) : 'live';
}

export function App() {
  const [screenId, setScreenId] = useState<ScreenId>(restoreScreen);
  const [setupRound, setSetupRound] = useState(0);
  const [backRound, setBackRound] = useState(0);
  const backend = useBackend();

  // The device and app lists are slow to fetch; asking at launch lets Settings and Live draw at once.
  useEffect(() => {
    fetchSources(backend).catch(() => undefined);
  }, [backend]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F1') {
        event.preventDefault();
        setScreenId('help');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const selectScreen = (id: ScreenId) => {
    // Pressing the tab of the screen you are on leaves a meeting and shows the list again.
    // Recordings is the only screen with a page of its own; the others use dialogs.
    if (id === screenId && id === 'recordings' && readStored<string>(OPEN_MEETING_KEY)) {
      writeStored(OPEN_MEETING_KEY, null);
      setBackRound((round) => round + 1);
    }
    setScreenId(id);
    writeStored(SCREEN_KEY, id);
  };

  // The "models needed" notice and the Live screen send the owner to the download.
  const openModels = () => {
    writeStored(FOCUS_MODELS_KEY, true);
    selectScreen('settings');
    window.dispatchEvent(new Event(FOCUS_MODELS_EVENT));
  };

  const Screen = SCREENS.find((screen) => screen.id === screenId)?.component;
  return (
    <SpeakerSuggestionsProvider>
      <PlaybackProvider>
        <div className="app-root">
          <GoToProvider value={selectScreen}>
            <OpenModelsProvider value={openModels}>
              <AppShell screenId={screenId} onSelectScreen={selectScreen}>
                {Screen && <Screen key={`${setupRound}-${backRound}`} />}
              </AppShell>
            </OpenModelsProvider>
          </GoToProvider>
        </div>
        <LibraryRecoveryDialog />
        <QuitDialog />
        <FirstLaunchLocation onAnswered={() => setSetupRound((round) => round + 1)} />
      </PlaybackProvider>
    </SpeakerSuggestionsProvider>
  );
}
