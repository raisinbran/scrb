import { afterEach } from 'vitest';
import { clearPlaybackPositions } from './lib/playback-position-memory.ts';
import { forgetAllTabMemory } from './lib/tab-memory.ts';

// Tabs remember where the user left off; one test must not start where another ended.
afterEach(forgetAllTabMemory);
// The same holds for where each meeting's playback was left.
afterEach(clearPlaybackPositions);
