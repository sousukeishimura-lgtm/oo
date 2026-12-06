import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LOADOUT, DEFAULT_SETTINGS } from './constants';
import {
  SETTINGS_STORAGE_KEY,
  type StorageLike,
  loadSavedSettings,
  saveSettings,
} from './settingsStorage';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
  };
}

describe('settingsStorage', () => {
  it('saves and restores all GameSettings fields including skyTheme, loadout, and gamepad settings', () => {
    const storage = createMemoryStorage();
    const saved = saveSettings(
      {
        mouseSensitivity: 1.65,
        invertY: true,
        masterVolume: 0.45,
        bgmVolume: 0.72,
        quality: 'LOW',
        difficulty: 'HARD',
        skyTheme: 'STARLIT_NIGHT',
        loadout: { primary: 'SPREAD', heavy: 'METEOR', mobility: 'BLINK' },
        gamepadSensitivity: 1.8,
        gamepadDeadzone: 0.22,
        gamepadVibration: false,
      },
      storage,
    );
    assert.equal(saved, true);
    assert.equal(storage.store.has(SETTINGS_STORAGE_KEY), true);

    const loaded = loadSavedSettings(storage);
    assert.deepEqual(loaded, {
      mouseSensitivity: 1.65,
      invertY: true,
      masterVolume: 0.45,
      bgmVolume: 0.72,
      quality: 'LOW',
      difficulty: 'HARD',
      skyTheme: 'STARLIT_NIGHT',
      loadout: { primary: 'SPREAD', heavy: 'METEOR', mobility: 'BLINK' },
      gamepadSensitivity: 1.8,
      gamepadDeadzone: 0.22,
      gamepadVibration: false,
    });
  });

  it('migrates legacy saved settings missing skyTheme, loadout, bgmVolume, and gamepad fields cleanly', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        mouseSensitivity: 1.25,
        invertY: false,
        masterVolume: 0.9,
        quality: 'HIGH',
        difficulty: 'HARD',
      }),
    );
    const loaded = loadSavedSettings(storage);
    assert.deepEqual(loaded, {
      mouseSensitivity: 1.25,
      invertY: false,
      masterVolume: 0.9,
      bgmVolume: DEFAULT_SETTINGS.bgmVolume,
      quality: 'HIGH',
      difficulty: 'HARD',
      skyTheme: DEFAULT_SETTINGS.skyTheme,
      loadout: DEFAULT_LOADOUT,
      gamepadSensitivity: DEFAULT_SETTINGS.gamepadSensitivity,
      gamepadDeadzone: DEFAULT_SETTINGS.gamepadDeadzone,
      gamepadVibration: DEFAULT_SETTINGS.gamepadVibration,
    });
  });

  it('clamps out-of-range values and falls back on NaN or invalid enums including skyTheme and loadout', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        mouseSensitivity: 9.5,
        invertY: 'yes',
        masterVolume: -2,
        bgmVolume: 4.5,
        quality: 'ULTRA',
        difficulty: 'NIGHTMARE',
        skyTheme: 'BLOOD_MOON',
        loadout: { primary: 'LASER', heavy: 'METEOR', mobility: 123 },
        gamepadSensitivity: 0.05,
        gamepadDeadzone: 0.9,
        gamepadVibration: 'on',
      }),
    );
    const loaded = loadSavedSettings(storage);
    assert.deepEqual(loaded, {
      mouseSensitivity: 2.5,
      invertY: DEFAULT_SETTINGS.invertY,
      masterVolume: 0,
      bgmVolume: 1,
      quality: DEFAULT_SETTINGS.quality,
      difficulty: DEFAULT_SETTINGS.difficulty,
      skyTheme: DEFAULT_SETTINGS.skyTheme,
      loadout: { primary: 'BOLT', heavy: 'METEOR', mobility: 'ROLL' },
      gamepadSensitivity: 0.4,
      gamepadDeadzone: 0.35,
      gamepadVibration: DEFAULT_SETTINGS.gamepadVibration,
    });
  });

  it('recovers gracefully from malformed JSON and storage exceptions', () => {
    const brokenJsonStorage = createMemoryStorage();
    brokenJsonStorage.setItem(SETTINGS_STORAGE_KEY, '{broken');
    assert.deepEqual(loadSavedSettings(brokenJsonStorage), DEFAULT_SETTINGS);

    const throwingStorage: StorageLike = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    assert.deepEqual(loadSavedSettings(throwingStorage), DEFAULT_SETTINGS);
    assert.equal(saveSettings(DEFAULT_SETTINGS, throwingStorage), false);
  });
});
