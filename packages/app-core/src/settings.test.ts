import { describe, expect, it } from 'vitest';
import { isValidRequest } from '@scrb/contracts';
import type { AutoDeleteSettings } from '@scrb/storage';
import { createSettingsHandlers, type SettingsBackingStore } from './settings.ts';

function memoryStore(initial: Record<string, unknown> = {}): SettingsBackingStore {
  const values = new Map(Object.entries(initial));
  let autoDelete: AutoDeleteSettings = { period: 'never', scope: 'audio' };
  return {
    get: <T>(key: string, fallback: T) => (values.has(key) ? (values.get(key) as T) : fallback),
    set: (key, value) => values.set(key, value),
    getAutoDelete: () => autoDelete,
    setAutoDelete: (next) => {
      autoDelete = next;
    },
  };
}

describe('settings handlers', () => {
  it('starts from defaults, with the location unset until first launch', () => {
    const settings = createSettingsHandlers(memoryStore(), '/lib').getSettings();
    expect(settings.theme).toBe('system');
    expect(settings.location).toEqual({ country: null, usState: null });
    expect(settings.storageLocation).toBe('/lib');
    expect(settings.autoDelete).toEqual({ period: 'never', scope: 'audioOnly' });
  });

  it('starts a new install on the recommended preset, and a saved choice wins', () => {
    const store = memoryStore();
    expect(createSettingsHandlers(store, '/lib', 'fast').getSettings().transcriptionQuality).toBe(
      'fast',
    );
    createSettingsHandlers(store, '/lib', 'fast').updateSettings({
      transcriptionQuality: 'accurate',
    });
    expect(createSettingsHandlers(store, '/lib', 'fast').getSettings().transcriptionQuality).toBe(
      'accurate',
    );
  });

  it('keeps a change across new handlers on the same store', () => {
    const store = memoryStore();
    createSettingsHandlers(store, '/lib').updateSettings({ theme: 'dark', transcriptFontPx: 18 });
    const reopened = createSettingsHandlers(store, '/lib').getSettings();
    expect(reopened.theme).toBe('dark');
    expect(reopened.transcriptFontPx).toBe(18);
  });

  it('turns voice profiles on by default and keeps an off choice', () => {
    const store = memoryStore();
    expect(createSettingsHandlers(store, '/lib').getSettings().voiceProfiles).toBe(true);
    createSettingsHandlers(store, '/lib').updateSettings({ voiceProfiles: false });
    expect(createSettingsHandlers(store, '/lib').getSettings().voiceProfiles).toBe(false);
  });

  it('reads voice profiles as on from a saved settings blob without that key', () => {
    const settings = createSettingsHandlers(
      memoryStore({ 'app.settings': { theme: 'dark' } }),
      '/lib',
    ).getSettings();
    expect(settings.voiceProfiles).toBe(true);
  });

  it('defaults both hiding switches to off and rejects non-boolean values', () => {
    const settings = createSettingsHandlers(memoryStore(), '/lib').getSettings();
    expect(settings.hideFillerWords).toBe(false);
    expect(settings.hideRepeatedWords).toBe(false);
    expect(isValidRequest('updateSettings', { hideFillerWords: true })).toBe(true);
    expect(isValidRequest('updateSettings', { hideRepeatedWords: 'yes' })).toBe(false);
  });

  it('rejects a non-boolean voiceProfiles patch', () => {
    expect(isValidRequest('updateSettings', { voiceProfiles: 'on' })).toBe(false);
  });

  it('merges nested groups without losing their other values', () => {
    const { updateSettings } = createSettingsHandlers(memoryStore(), '/lib');
    updateSettings({ audio: { echoCancellation: false } });
    updateSettings({ location: { country: 'US' } });
    const settings = updateSettings({ audio: { preset: 'studio' }, location: { usState: 'IL' } });
    expect(settings.audio.echoCancellation).toBe(false);
    expect(settings.audio.preset).toBe('studio');
    expect(settings.location).toEqual({ country: 'US', usState: 'IL' });
  });

  it('translates auto-delete scope and keeps the other half of a change', () => {
    const store = memoryStore();
    const { updateSettings } = createSettingsHandlers(store, '/lib');
    updateSettings({ autoDelete: { period: '90d' } });
    const settings = updateSettings({ autoDelete: { scope: 'wholeMeeting' } });
    expect(settings.autoDelete).toEqual({ period: '90d', scope: 'wholeMeeting' });
    expect(store.getAutoDelete()).toEqual({ period: '90d', scope: 'meeting' });
  });

  it.each([
    ['never', 'audioOnly', 'audio'],
    ['never', 'wholeMeeting', 'meeting'],
    ['15d', 'audioOnly', 'audio'],
    ['15d', 'wholeMeeting', 'meeting'],
    ['30d', 'audioOnly', 'audio'],
    ['30d', 'wholeMeeting', 'meeting'],
    ['60d', 'audioOnly', 'audio'],
    ['60d', 'wholeMeeting', 'meeting'],
    ['90d', 'audioOnly', 'audio'],
    ['90d', 'wholeMeeting', 'meeting'],
    ['180d', 'audioOnly', 'audio'],
    ['180d', 'wholeMeeting', 'meeting'],
    ['1y', 'audioOnly', 'audio'],
    ['1y', 'wholeMeeting', 'meeting'],
  ] as const)(
    'round-trips auto-delete %s / %s through the backend setting (%s)',
    (period, scope, storedScope) => {
      const store = memoryStore();
      const handlers = createSettingsHandlers(store, '/lib');
      const updated = handlers.updateSettings({ autoDelete: { period, scope } });

      expect(updated.autoDelete).toEqual({ period, scope });
      expect(store.getAutoDelete()).toEqual({ period, scope: storedScope });
      expect(createSettingsHandlers(store, '/lib').getSettings().autoDelete).toEqual({
        period,
        scope,
      });
    },
  );

  it('never moves the library through a settings change', () => {
    const { updateSettings } = createSettingsHandlers(memoryStore(), '/lib');
    expect(updateSettings({ storageLocation: '/elsewhere' }).storageLocation).toBe('/lib');
  });

  it('fills a key missing from older saved settings', () => {
    const store = memoryStore({ 'app.settings': { theme: 'light' } });
    const settings = createSettingsHandlers(store, '/lib').getSettings();
    expect(settings.theme).toBe('light');
    expect(settings.summaryDefaultLength).toBe('brief');
  });

  it.each([['not an object'], [{ theme: 'neon' }], [null]])(
    'falls back to defaults for damaged settings: %j',
    (damaged) => {
      const store = memoryStore({ 'app.settings': damaged });
      expect(createSettingsHandlers(store, '/lib').getSettings().theme).toBe('system');
    },
  );
});
