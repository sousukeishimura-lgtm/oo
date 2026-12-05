import { MAGIC_CONFIG, SCORE_CONFIG } from '../config/constants';
import type { RankGrade, ResultSummary } from '../types/game';

export type BarrierHitOutcome = 'EVADED' | 'JUST_GUARD' | 'GUARDED' | 'HIT';

export interface BarrierEvaluation {
  outcome: BarrierHitOutcome;
  finalDamage: number;
}

/**
 * Evaluates incoming projectile/beam hit against player's Aegis Barrier and i-frames.
 * - `frontDot` = dot(playerForward, dirFromPlayerToAttacker). >= 0 means within front 180°.
 */
export function evaluateIncomingHit(
  rawDamage: number,
  isInvulnerable: boolean,
  barrierActive: boolean,
  barrierElapsedSec: number,
  frontDot: number,
): BarrierEvaluation {
  if (isInvulnerable) {
    return { outcome: 'EVADED', finalDamage: 0 };
  }

  const isFrontArc = frontDot >= 0;
  if (barrierActive && isFrontArc) {
    if (barrierElapsedSec <= MAGIC_CONFIG.BARRIER_JUST_GUARD_WINDOW) {
      return { outcome: 'JUST_GUARD', finalDamage: 0 };
    }
    return {
      outcome: 'GUARDED',
      finalDamage: Math.round(rawDamage * (1 - MAGIC_CONFIG.BARRIER_DAMAGE_REDUCTION)),
    };
  }

  return { outcome: 'HIT', finalDamage: rawDamage };
}

/**
 * Computes score rank grade (S / A / B / C) per Section 7.2.
 */
export function computeRank(totalScore: number): RankGrade {
  if (totalScore >= SCORE_CONFIG.RANK_S) return 'S';
  if (totalScore >= SCORE_CONFIG.RANK_A) return 'A';
  if (totalScore >= SCORE_CONFIG.RANK_B) return 'B';
  return 'C';
}

export function buildResultSummary(params: {
  victory: boolean;
  difficulty?: 'NORMAL' | 'HARD';
  combatScore: number;
  justGuardCount: number;
  remainingHp: number;
  clearTimeSec: number;
  enemiesDefeated: number;
  wavesCleared: number;
  isNewBestScore?: boolean;
  isNewBestTime?: boolean;
}): ResultSummary {
  const justGuardBonus = params.justGuardCount * SCORE_CONFIG.JUST_GUARD_BONUS;
  const hpBonus = params.victory
    ? Math.max(0, Math.round(params.remainingHp) * SCORE_CONFIG.REMAINING_HP_MULT)
    : 0;
  const timeBonus = params.victory
    ? Math.max(
        0,
        Math.round(
          (SCORE_CONFIG.TIME_PAR_SEC - params.clearTimeSec) *
            SCORE_CONFIG.TIME_BONUS_PER_SEC,
        ),
      )
    : 0;
  const totalScore = params.combatScore + justGuardBonus + hpBonus + timeBonus;

  return {
    victory: params.victory,
    difficulty: params.difficulty ?? 'NORMAL',
    rank: computeRank(totalScore),
    totalScore,
    combatScore: params.combatScore,
    justGuardBonus,
    hpBonus,
    timeBonus,
    justGuardCount: params.justGuardCount,
    enemiesDefeated: params.enemiesDefeated,
    clearTimeSec: params.clearTimeSec,
    wavesCleared: params.wavesCleared,
    remainingHp: Math.max(0, Math.round(params.remainingHp)),
    isNewBestScore: params.isNewBestScore ?? false,
    isNewBestTime: params.isNewBestTime ?? false,
  };
}

export interface LockCandidate {
  id: number;
  inFront: boolean;
  pixelDistFromCenter: number;
  worldDistance: number;
}

/**
 * Selects the closest enemy to viewport center within soft-lock radius (120px) and range (280m).
 */
export function selectSoftLockTarget(
  candidates: readonly LockCandidate[],
  maxPixelRadius: number = MAGIC_CONFIG.SOFT_LOCK_RADIUS_PX,
  maxWorldDist: number = MAGIC_CONFIG.SOFT_LOCK_MAX_DIST,
  count: number = candidates.length,
): number | null {
  let bestId: number | null = null;
  let bestScore = Infinity;
  const limit = Math.min(count, candidates.length);

  for (let i = 0; i < limit; i++) {
    const c = candidates[i];
    if (!c.inFront) continue;
    if (c.pixelDistFromCenter > maxPixelRadius) continue;
    if (c.worldDistance > maxWorldDist) continue;

    // Prefer targets nearest to center crosshair, tie-break slightly by distance
    const score = c.pixelDistFromCenter + c.worldDistance * 0.08;
    if (score < bestScore) {
      bestScore = score;
      bestId = c.id;
    }
  }

  return bestId;
}
