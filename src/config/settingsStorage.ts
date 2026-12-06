import { DEFAULT_LOADOUT, DEFAULT_SETTINGS } from './constants';
import type {
  DifficultyLevel,
  GameSettings,
  HeavySpellId,
  MobilitySkillId,
  PlayerLoadout,
  PrimarySpellId,
  QualityPreset,
  SkyTheme,
} from '../types/game';

export const SETTINGS_STORAGE_KEY = 'aether_broom_settings_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function parseQuality(value: unknown): QualityPreset {
  return value === 'LOW' || value === 'HIGH' ? value : DEFAULT_SETTINGS.quality;
}

function parseDifficulty(value: unknown): DifficultyLevel {
  return value === 'HARD' || value === 'NORMAL' ? value : DEFAULT_SETTINGS.difficulty;
}

function parseSkyTheme(value: unknown): SkyTheme {
  if (value === 'AZURE_DAY' || value === 'CRIMSON_DUSK' || value === 'STARLIT_NIGHT') {
    return value;
  }
  return DEFAULT_SETTINGS.skyTheme;
}

function parsePrimary(value: unknown): PrimarySpellId {
  return value === 'BOLT' || value === 'SPREAD' ? value : DEFAULT_LOADOUT.primary;
}

function parseHeavy(value: unknown): HeavySpellId {
  return value === 'LANCE' || value === 'METEOR' ? value : DEFAULT_LOADOUT.heavy;
}

function parseMobility(value: unknown): MobilitySkillId {
  return value === 'ROLL' || value === 'BLINK' ? value : DEFAULT_LOADOUT.mobility;
}

function parseLoadout(raw: unknown): PlayerLoadout {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LOADOUT };
  }
  const obj = raw as Record<string, unknown>;
  return {
    primary: parsePrimary(obj.primary),
    heavy: parseHeavy(obj.heavy),
    mobility: parseMobility(obj.mobility),
  };
}

function cloneDefaultSettings(): GameSettings {
  return {
    ...DEFAULT_SETTINGS,
    loadout: { ...DEFAULT_LOADOUT },
  };
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Safely validates and sanitizes a partial/unknown settings payload against defaults.
 */
export function sanitizeSettings(raw: unknown): GameSettings {
  if (!raw || typeof raw !== 'object') {
    return cloneDefaultSettings();
  }
  const obj = raw as Record<string, unknown>;
  return {
    mouseSensitivity: clampNumber(
      obj.mouseSensitivity,
      0.3,
      2.5,
      DEFAULT_SETTINGS.mouseSensitivity,
    ),
    invertY:
      typeof obj.invertY === 'boolean' ? obj.invertY : DEFAULT_SETTINGS.invertY,
    masterVolume: clampNumber(
      obj.masterVolume,
      0,
      1,
      DEFAULT_SETTINGS.masterVolume,
    ),
    bgmVolume: clampNumber(
      obj.bgmVolume,
      0,
      1,
      DEFAULT_SETTINGS.bgmVolume,
    ),
    quality: parseQuality(obj.quality),
    difficulty: parseDifficulty(obj.difficulty),
    skyTheme: parseSkyTheme(obj.skyTheme),
    loadout: parseLoadout(obj.loadout),
    gamepadSensitivity: clampNumber(
      obj.gamepadSensitivity,
      0.4,
      2.5,
      DEFAULT_SETTINGS.gamepadSensitivity,
    ),
    gamepadDeadzone: clampNumber(
      obj.gamepadDeadzone,
      0.05,
      0.35,
      DEFAULT_SETTINGS.gamepadDeadzone,
    ),
    gamepadVibration:
      typeof obj.gamepadVibration === 'boolean'
        ? obj.gamepadVibration
        : DEFAULT_SETTINGS.gamepadVibration,
  };
}

/**
 * Restores persisted GameSettings from localStorage with graceful fallback on errors or corrupted JSON.
 */
export function loadSavedSettings(storage?: StorageLike | null): GameSettings {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return cloneDefaultSettings();
  try {
    const raw = target.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return cloneDefaultSettings();
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSettings(parsed);
  } catch {
    return cloneDefaultSettings();
  }
}

/**
 * Persists GameSettings into localStorage safely (swallows QuotaExceeded / SecurityError).
 */
export function saveSettings(
  settings: GameSettings,
  storage?: StorageLike | null,
): boolean {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitizeSettings(settings)));
    return true;
  } catch {
    return false;
  }
}
