import { DEFAULT_SETTINGS } from './constants';
import type { DifficultyLevel, GameSettings, QualityPreset } from '../types/game';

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
    return { ...DEFAULT_SETTINGS };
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
  };
}

/**
 * Restores persisted GameSettings from localStorage with graceful fallback on errors or corrupted JSON.
 */
export function loadSavedSettings(storage?: StorageLike | null): GameSettings {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return { ...DEFAULT_SETTINGS };
  try {
    const raw = target.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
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
