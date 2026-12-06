import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  RECORDS_STORAGE_KEY,
  createEmptyRecord,
  evaluateAndMergeRecord,
  loadSavedRecords,
  recordRunResult,
  sanitizeGameRecords,
} from '../config/recordsStorage';
import type { StorageLike } from '../config/settingsStorage';
import {
  buildResultSummary,
  computeRank,
  computeSplashDamage,
  evaluateIncomingHit,
  evaluateWardenDefense,
  selectSoftLockTarget,
} from './combatRules';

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

describe('combatRules - evaluateIncomingHit', () => {
  it('returns EVADED with 0 damage during invulnerability frames (barrel roll)', () => {
    const res = evaluateIncomingHit(25, true, false, 0, -1);
    assert.equal(res.outcome, 'EVADED');
    assert.equal(res.finalDamage, 0);
  });

  it('triggers JUST_GUARD with 0 damage when front barrier elapsed <= 0.22s', () => {
    const res = evaluateIncomingHit(30, false, true, 0.18, 0.75);
    assert.equal(res.outcome, 'JUST_GUARD');
    assert.equal(res.finalDamage, 0);
  });

  it('reduces damage by 80% when front barrier elapsed > 0.22s', () => {
    const res = evaluateIncomingHit(25, false, true, 0.5, 0.4);
    assert.equal(res.outcome, 'GUARDED');
    assert.equal(res.finalDamage, 5);
  });

  it('deals full damage when struck from behind even while barrier is active', () => {
    const res = evaluateIncomingHit(20, false, true, 0.05, -0.2);
    assert.equal(res.outcome, 'HIT');
    assert.equal(res.finalDamage, 20);
  });

  it('deals full damage when barrier is inactive', () => {
    const res = evaluateIncomingHit(18, false, false, 0, 1);
    assert.equal(res.outcome, 'HIT');
    assert.equal(res.finalDamage, 18);
  });
});

describe('combatRules - computeRank & buildResultSummary', () => {
  it('assigns S/A/B/C grades according to score thresholds', () => {
    assert.equal(computeRank(12500), 'S');
    assert.equal(computeRank(12000), 'S');
    assert.equal(computeRank(9500), 'A');
    assert.equal(computeRank(6000), 'B');
    assert.equal(computeRank(4500), 'C');
  });

  it('computes victory bonuses and total score accurately', () => {
    const summary = buildResultSummary({
      victory: true,
      difficulty: 'HARD',
      combatScore: 8000,
      justGuardCount: 4, // 4 * 400 = 1600
      remainingHp: 85, // 85 * 20 = 1700
      clearTimeSec: 140, // (240 - 140) * 18 = 1800
      enemiesDefeated: 14,
      wavesCleared: 4,
    });
    assert.equal(summary.difficulty, 'HARD');
    assert.equal(summary.justGuardBonus, 1600);
    assert.equal(summary.hpBonus, 1700);
    assert.equal(summary.timeBonus, 1800);
    assert.equal(summary.totalScore, 13100);
    assert.equal(summary.rank, 'S');
  });

  it('zeroes HP and time bonuses on defeat while preserving combat & just guard score', () => {
    const summary = buildResultSummary({
      victory: false,
      combatScore: 2200,
      justGuardCount: 2, // 2 * 400 = 800
      remainingHp: 0,
      clearTimeSec: 95,
      enemiesDefeated: 5,
      wavesCleared: 1,
    });
    assert.equal(summary.justGuardBonus, 800);
    assert.equal(summary.hpBonus, 0);
    assert.equal(summary.timeBonus, 0);
    assert.equal(summary.totalScore, 3000);
    assert.equal(summary.rank, 'C');
  });
});

describe('combatRules - selectSoftLockTarget', () => {
  it('selects closest valid enemy within 120px radius and 280m range', () => {
    const targetId = selectSoftLockTarget([
      { id: 1, inFront: false, pixelDistFromCenter: 5, worldDistance: 40 },
      { id: 2, inFront: true, pixelDistFromCenter: 135, worldDistance: 60 },
      { id: 3, inFront: true, pixelDistFromCenter: 35, worldDistance: 310 },
      { id: 4, inFront: true, pixelDistFromCenter: 60, worldDistance: 90 },
      { id: 5, inFront: true, pixelDistFromCenter: 22, worldDistance: 120 },
    ]);
    assert.equal(targetId, 5);
  });

  it('returns null when no candidates satisfy constraints', () => {
    const targetId = selectSoftLockTarget([
      { id: 1, inFront: false, pixelDistFromCenter: 0, worldDistance: 50 },
      { id: 2, inFront: true, pixelDistFromCenter: 150, worldDistance: 80 },
    ]);
    assert.equal(targetId, null);
  });

  it('respects explicit count parameter for pre-allocated Zero-GC candidate pools', () => {
    const pool = [
      { id: 10, inFront: true, pixelDistFromCenter: 80, worldDistance: 120 },
      { id: 99, inFront: true, pixelDistFromCenter: 5, worldDistance: 40 },
    ];
    assert.equal(selectSoftLockTarget(pool, 120, 280, 1), 10);
  });
});

describe('recordsStorage - evaluateAndMergeRecord & difficulty isolation', () => {
  it('never updates bestTimeSec, clearCount, or isNewBestTime on defeat', () => {
    const empty = createEmptyRecord();
    const defeatMerge = evaluateAndMergeRecord(empty, {
      victory: false,
      totalScore: 4200,
      rank: 'C',
      clearTimeSec: 18.5,
    });
    assert.equal(defeatMerge.record.bestScore, 4200);
    assert.equal(defeatMerge.record.bestRank, 'C');
    assert.equal(defeatMerge.record.bestTimeSec, null);
    assert.equal(defeatMerge.record.clearCount, 0);
    assert.equal(defeatMerge.isNewBestScore, true);
    assert.equal(defeatMerge.isNewBestTime, false);
  });

  it('records first victory time safely from null and enforces faster-only updates + S>A>B>C rank order', () => {
    const firstWin = evaluateAndMergeRecord(createEmptyRecord(), {
      victory: true,
      totalScore: 9800,
      rank: 'A',
      clearTimeSec: 142.4,
    });
    assert.equal(firstWin.record.bestTimeSec, 142.4);
    assert.equal(firstWin.record.clearCount, 1);
    assert.equal(firstWin.isNewBestTime, true);
    assert.equal(firstWin.record.bestRank, 'A');

    // Slower win with lower rank must NOT downgrade bestRank or bestTimeSec
    const slowerWin = evaluateAndMergeRecord(firstWin.record, {
      victory: true,
      totalScore: 7200,
      rank: 'B',
      clearTimeSec: 165.0,
    });
    assert.equal(slowerWin.record.bestScore, 9800);
    assert.equal(slowerWin.record.bestRank, 'A');
    assert.equal(slowerWin.record.bestTimeSec, 142.4);
    assert.equal(slowerWin.record.clearCount, 2);
    assert.equal(slowerWin.isNewBestScore, false);
    assert.equal(slowerWin.isNewBestTime, false);

    // Faster S-rank win upgrades everything cleanly
    const fastestWin = evaluateAndMergeRecord(slowerWin.record, {
      victory: true,
      totalScore: 13200,
      rank: 'S',
      clearTimeSec: 118.2,
    });
    assert.equal(fastestWin.record.bestScore, 13200);
    assert.equal(fastestWin.record.bestRank, 'S');
    assert.equal(fastestWin.record.bestTimeSec, 118.2);
    assert.equal(fastestWin.record.clearCount, 3);
    assert.equal(fastestWin.isNewBestScore, true);
    assert.equal(fastestWin.isNewBestTime, true);
  });

  it('isolates NORMAL and HARD records and recovers from malformed JSON / invalid fields', () => {
    const storage = createMemoryStorage();
    recordRunResult(
      'NORMAL',
      { victory: true, totalScore: 10500, rank: 'A', clearTimeSec: 130 },
      storage,
    );
    const hardRes = recordRunResult(
      'HARD',
      { victory: true, totalScore: 14100, rank: 'S', clearTimeSec: 155 },
      storage,
    );
    assert.equal(hardRes.records.NORMAL.bestScore, 10500);
    assert.equal(hardRes.records.NORMAL.bestRank, 'A');
    assert.equal(hardRes.records.HARD.bestScore, 14100);
    assert.equal(hardRes.records.HARD.bestRank, 'S');

    storage.setItem(RECORDS_STORAGE_KEY, '{corrupt');
    const recovered = loadSavedRecords(storage);
    assert.equal(recovered.NORMAL.bestScore, 0);
    assert.equal(recovered.HARD.bestTimeSec, null);

    const sanitized = sanitizeGameRecords({
      NORMAL: { bestScore: -50, bestRank: 'SSS', bestTimeSec: -5, clearCount: 'two' },
      HARD: { bestScore: 8800, bestRank: 'B', bestTimeSec: 0, clearCount: 2.9 },
    });
    assert.deepEqual(sanitized.NORMAL, createEmptyRecord());
    assert.deepEqual(sanitized.HARD, {
      bestScore: 8800,
      bestRank: 'B',
      bestTimeSec: null,
      clearCount: 2,
    });
  });
});

describe('combatRules - computeSplashDamage', () => {
  it('returns maxDamage at center, minDamage at exact edge, linear falloff inside, and 0 outside radius', () => {
    assert.equal(computeSplashDamage(0, 22, 68, 34), 68);
    assert.equal(computeSplashDamage(11, 22, 68, 34), 51);
    assert.equal(computeSplashDamage(22, 22, 68, 34), 34);
    assert.equal(computeSplashDamage(22.1, 22, 68, 34), 0);
    assert.equal(computeSplashDamage(-5, 22, 68, 34), 68);
  });
});

describe('combatRules - evaluateWardenDefense', () => {
  it('reduces frontal normal shot HP damage by 75% and drains shieldHp', () => {
    const res = evaluateWardenDefense({
      rawDamage: 20,
      shieldHp: 60,
      frontDot: 0.9,
      isPiercing: false,
    });
    assert.equal(res.hpDamage, 5);
    assert.equal(res.shieldDamage, 20);
    assert.equal(res.shieldBlocked, true);
    assert.equal(res.shieldBroken, false);
    assert.equal(res.stunSec, 0);
  });

  it('breaks shield and stuns for 1.8s when frontal normal shot depletes remaining shieldHp', () => {
    const res = evaluateWardenDefense({
      rawDamage: 20,
      shieldHp: 15,
      frontDot: 0.5,
      isPiercing: false,
    });
    assert.equal(res.shieldBroken, true);
    assert.equal(res.shieldDamage, 15);
    assert.equal(res.stunSec, 1.8);
  });

  it('shatters shield immediately with full HP damage and 1.8s stun on piercing Lance/Reflect/Meteor', () => {
    const res = evaluateWardenDefense({
      rawDamage: 55,
      shieldHp: 60,
      frontDot: 0.95,
      isPiercing: true,
    });
    assert.equal(res.hpDamage, 55);
    assert.equal(res.shieldDamage, 60);
    assert.equal(res.shieldBroken, true);
    assert.equal(res.stunSec, 1.8);
  });

  it('deals full unmitigated HP damage when flanking from behind outside front 140-degree cone', () => {
    const res = evaluateWardenDefense({
      rawDamage: 16,
      shieldHp: 60,
      frontDot: 0.1, // cos(70 deg) ~= 0.342
      isPiercing: false,
    });
    assert.equal(res.hpDamage, 16);
    assert.equal(res.shieldDamage, 0);
    assert.equal(res.shieldBlocked, false);
    assert.equal(res.shieldBroken, false);
  });

  it('deals full damage with no shield interaction once shieldHp is already 0', () => {
    const res = evaluateWardenDefense({
      rawDamage: 12,
      shieldHp: 0,
      frontDot: 1.0,
      isPiercing: false,
    });
    assert.equal(res.hpDamage, 12);
    assert.equal(res.shieldBroken, false);
  });
});

