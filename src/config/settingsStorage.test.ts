import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_SETTINGS } from './constants';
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
  it('saves and restores all GameSettings fields including bgmVolume accurately', () => {
    const storage = createMemoryStorage();
    const saved = saveSettings(
      {
        mouseSensitivity: 1.65,
        invertY: true,
        masterVolume: 0.45,
        bgmVolume: 0.72,
        quality: 'LOW',
        difficulty: 'HARD',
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
    });
  });

  it('migrates legacy saved settings missing bgmVolume cleanly to default 0.55', () => {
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
    });
  });

  it('clamps out-of-range values and falls back on NaN or invalid enums', () => {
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
