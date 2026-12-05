import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildResultSummary,
  computeRank,
  evaluateIncomingHit,
  selectSoftLockTarget,
} from './combatRules';

describe('combatRules - evaluateIncomingHit', () => {
  it('negates damage during invulnerability frames (barrel roll)', () => {
    const res = evaluateIncomingHit(25, true, false, 0, -1);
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
      combatScore: 8000,
      justGuardCount: 4, // 4 * 400 = 1600
      remainingHp: 85, // 85 * 20 = 1700
      clearTimeSec: 140, // (240 - 140) * 18 = 1800
      enemiesDefeated: 14,
      wavesCleared: 4,
    });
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
});
