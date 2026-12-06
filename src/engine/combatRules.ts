import {
  MAGIC_CONFIG,
  SCORE_CONFIG,
  WARDEN_DEFENSE_CONFIG,
} from '../config/constants';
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
 * Computes linear distance-falloff explosion damage (used by Meteor Flare).
 * Returns 0 outside maxRadius, maxDamage at dist <= 0, linear falloff to minDamage at maxRadius.
 */
export function computeSplashDamage(
  dist: number,
  maxRadius: number,
  maxDamage: number,
  minDamage: number,
): number {
  if (!Number.isFinite(dist) || !Number.isFinite(maxRadius) || maxRadius <= 0) {
    return 0;
  }
  if (dist > maxRadius) return 0;
  const clampedDist = Math.max(0, dist);
  const t = clampedDist / maxRadius;
  return Math.round(maxDamage - t * (maxDamage - minDamage));
}

export interface WardenDefenseInput {
  rawDamage: number;
  shieldHp: number;
  /** dot(wardenForward, dirFromWardenToHitSource). >= cos(70deg) means front 140deg shield arc. */
  frontDot: number;
  /** True for Starlight Lance, Just Guard reflection, and Meteor Flare. */
  isPiercing: boolean;
}

export interface WardenDefenseResult {
  hpDamage: number;
  shieldDamage: number;
  shieldBlocked: boolean;
  shieldBroken: boolean;
  stunSec: number;
}

const WARDEN_FRONT_COS_THRESHOLD = Math.cos(
  (WARDEN_DEFENSE_CONFIG.FRONT_HALF_ANGLE_DEG * Math.PI) / 180,
);

/**
 * Evaluates Aegis Warden frontal 140-degree magic shield defense.
 * - Normal shots from front arc while shieldHp > 0 take 75% HP reduction and chip shieldHp.
 * - Piercing attacks (Starlight Lance, Just Guard Reflection, Meteor) shatter the shield immediately & stun.
 * - Flanking from outside the front 140-degree cone deals full unmitigated HP damage.
 */
export function evaluateWardenDefense(
  input: WardenDefenseInput,
): WardenDefenseResult {
  const { rawDamage, shieldHp, frontDot, isPiercing } = input;
  if (shieldHp <= 0) {
    return {
      hpDamage: rawDamage,
      shieldDamage: 0,
      shieldBlocked: false,
      shieldBroken: false,
      stunSec: 0,
    };
  }

  const isFrontArc = frontDot >= WARDEN_FRONT_COS_THRESHOLD;

  if (isPiercing) {
    return {
      hpDamage: rawDamage,
      shieldDamage: shieldHp,
      shieldBlocked: false,
      shieldBroken: true,
      stunSec: WARDEN_DEFENSE_CONFIG.SHIELD_BREAK_STUN_SEC,
    };
  }

  if (!isFrontArc) {
    // Flanked from side/behind: bypasses frontal shield for full damage
    return {
      hpDamage: rawDamage,
      shieldDamage: 0,
      shieldBlocked: false,
      shieldBroken: false,
      stunSec: 0,
    };
  }

  const hpDamage = Math.max(
    1,
    Math.round(rawDamage * (1 - WARDEN_DEFENSE_CONFIG.FRONT_DAMAGE_REDUCTION)),
  );
  const shieldDamage = Math.min(shieldHp, rawDamage);
  const broken = shieldHp - rawDamage <= 0;

  return {
    hpDamage,
    shieldDamage,
    shieldBlocked: !broken,
    shieldBroken: broken,
    stunSec: broken ? WARDEN_DEFENSE_CONFIG.SHIELD_BREAK_STUN_SEC : 0,
  };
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
