import { useSyncExternalStore } from 'react';
import { readStored, writeStored } from './stored-value.ts';

export type TranscriptDensity = 'default' | 'compact';

const KEY = 'scribe.transcriptDensity';
const listeners = new Set<() => void>();
let current: TranscriptDensity | null = null;

function load(): TranscriptDensity {
  current ??= readStored<string>(KEY) === 'compact' ? 'compact' : 'default';
  return current;
}

/**
 * How tightly transcripts are laid out. One choice for every transcript card (Live and
 * Recordings), kept in this browser profile as a viewing convenience, not a backend setting.
 */
export function useTranscriptDensity(): [TranscriptDensity, () => void] {
  const density = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load,
    (): TranscriptDensity => 'default',
  );
  const toggle = () => {
    current = load() === 'compact' ? 'default' : 'compact';
    writeStored(KEY, current);
    listeners.forEach((listener) => listener());
  };
  return [density, toggle];
}

/** For tests: forgets the remembered choice. */
export function resetTranscriptDensity(): void {
  current = null;
  listeners.forEach((listener) => listener());
}

export const DENSITY_LABEL = 'Transcript density';

export function densityTip(density: TranscriptDensity): string {
  return density === 'compact'
    ? 'Density: Compact. Click for Default.'
    : 'Density: Default. Click for Compact.';
}
