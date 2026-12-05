import type {
  DifficultyLevel,
  DifficultyRecord,
  GameRecords,
  RankGrade,
  ResultSummary,
} from '../types/game';
import type { StorageLike } from './settingsStorage';

export const RECORDS_STORAGE_KEY = 'aether_broom_records_v1';

const RANK_WEIGHT: Record<RankGrade, number> = {
  C: 1,
  B: 2,
  A: 3,
  S: 4,
};

export function createEmptyRecord(): DifficultyRecord {
  return {
    bestScore: 0,
    bestRank: null,
    bestTimeSec: null,
    clearCount: 0,
  };
}

export function createEmptyGameRecords(): GameRecords {
  return {
    NORMAL: createEmptyRecord(),
    HARD: createEmptyRecord(),
  };
}

function parseRank(value: unknown): RankGrade | null {
  if (value === 'S' || value === 'A' || value === 'B' || value === 'C') {
    return value;
  }
  return null;
}

function sanitizeRecord(raw: unknown): DifficultyRecord {
  if (!raw || typeof raw !== 'object') {
    return createEmptyRecord();
  }
  const obj = raw as Record<string, unknown>;
  const bestScore =
    typeof obj.bestScore === 'number' && Number.isFinite(obj.bestScore) && obj.bestScore >= 0
      ? Math.round(obj.bestScore)
      : 0;
  const bestRank = parseRank(obj.bestRank);
  const bestTimeSec =
    typeof obj.bestTimeSec === 'number' &&
    Number.isFinite(obj.bestTimeSec) &&
    obj.bestTimeSec > 0
      ? obj.bestTimeSec
      : null;
  const clearCount =
    typeof obj.clearCount === 'number' &&
    Number.isFinite(obj.clearCount) &&
    obj.clearCount >= 0
      ? Math.floor(obj.clearCount)
      : 0;

  return {
    bestScore,
    bestRank,
    bestTimeSec,
    clearCount,
  };
}

export function sanitizeGameRecords(raw: unknown): GameRecords {
  if (!raw || typeof raw !== 'object') {
    return createEmptyGameRecords();
  }
  const obj = raw as Record<string, unknown>;
  return {
    NORMAL: sanitizeRecord(obj.NORMAL),
    HARD: sanitizeRecord(obj.HARD),
  };
}

export interface RecordMergeResult {
  record: DifficultyRecord;
  isNewBestScore: boolean;
  isNewBestTime: boolean;
}

/**
 * Pure deterministic record merger:
 * - Compares ranks strictly S > A > B > C > null.
 * - Updates bestScore & bestRank on any run with a higher score/rank.
 * - Updates bestTimeSec, clearCount, and isNewBestTime ONLY on victory (never on defeat!).
 * - Handles initial `prev.bestTimeSec === null` safely without `Math.min(null, ...)` coercion.
 */
export function evaluateAndMergeRecord(
  prev: DifficultyRecord,
  summary: Pick<ResultSummary, 'victory' | 'totalScore' | 'rank' | 'clearTimeSec'>,
): RecordMergeResult {
  const safeScore =
    Number.isFinite(summary.totalScore) && summary.totalScore > 0
      ? Math.round(summary.totalScore)
      : 0;
  const isNewBestScore = safeScore > prev.bestScore;
  const nextBestScore = isNewBestScore ? safeScore : prev.bestScore;

  const prevRankWeight = prev.bestRank ? RANK_WEIGHT[prev.bestRank] : 0;
  const runRankWeight = RANK_WEIGHT[summary.rank];
  const nextBestRank: RankGrade | null =
    runRankWeight > prevRankWeight ? summary.rank : prev.bestRank;

  let nextBestTimeSec = prev.bestTimeSec;
  let nextClearCount = prev.clearCount;
  let isNewBestTime = false;

  if (summary.victory && Number.isFinite(summary.clearTimeSec) && summary.clearTimeSec > 0) {
    nextClearCount = prev.clearCount + 1;
    if (prev.bestTimeSec === null || summary.clearTimeSec < prev.bestTimeSec) {
      nextBestTimeSec = summary.clearTimeSec;
      isNewBestTime = true;
    }
  }

  return {
    record: {
      bestScore: nextBestScore,
      bestRank: nextBestRank,
      bestTimeSec: nextBestTimeSec,
      clearCount: nextClearCount,
    },
    isNewBestScore,
    isNewBestTime,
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

export function loadSavedRecords(storage?: StorageLike | null): GameRecords {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return createEmptyGameRecords();
  try {
    const raw = target.getItem(RECORDS_STORAGE_KEY);
    if (!raw) return createEmptyGameRecords();
    const parsed: unknown = JSON.parse(raw);
    return sanitizeGameRecords(parsed);
  } catch {
    return createEmptyGameRecords();
  }
}

export function saveRecords(
  records: GameRecords,
  storage?: StorageLike | null,
): boolean {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(RECORDS_STORAGE_KEY, JSON.stringify(sanitizeGameRecords(records)));
    return true;
  } catch {
    return false;
  }
}

export function recordRunResult(
  difficulty: DifficultyLevel,
  summary: Pick<ResultSummary, 'victory' | 'totalScore' | 'rank' | 'clearTimeSec'>,
  storage?: StorageLike | null,
): { records: GameRecords; isNewBestScore: boolean; isNewBestTime: boolean } {
  const current = loadSavedRecords(storage);
  const merged = evaluateAndMergeRecord(current[difficulty], summary);
  const updated: GameRecords = {
    ...current,
    [difficulty]: merged.record,
  };
  saveRecords(updated, storage);
  return {
    records: updated,
    isNewBestScore: merged.isNewBestScore,
    isNewBestTime: merged.isNewBestTime,
  };
}
