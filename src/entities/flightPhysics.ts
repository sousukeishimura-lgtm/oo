import { ARENA_CONFIG, CAMERA_CONFIG, FLIGHT_CONFIG } from '../config/constants';
import { clamp } from '../engine/MathUtils';
import type { FlightBoundaryResult } from '../types/game';

/**
 * Pure, deterministic flight physics math functions (decoupled for fast node:test verification).
 */

export function clampPitch(pitchRad: number): number {
  return clamp(pitchRad, -FLIGHT_CONFIG.MAX_PITCH_RAD, FLIGHT_CONFIG.MAX_PITCH_RAD);
}

export function computeTargetFov(speed: number): number {
  const ratio = clamp(speed / FLIGHT_CONFIG.BOOST_SPEED, 0, 1);
  return CAMERA_CONFIG.FOV_MIN + (CAMERA_CONFIG.FOV_MAX - CAMERA_CONFIG.FOV_MIN) * ratio;
}

export function computeSpeedLineIntensity(speed: number): number {
  if (speed <= FLIGHT_CONFIG.SPEED_LINE_THRESHOLD) {
    return 0;
  }
  const span = FLIGHT_CONFIG.BOOST_SPEED - FLIGHT_CONFIG.SPEED_LINE_THRESHOLD;
  return clamp((speed - FLIGHT_CONFIG.SPEED_LINE_THRESHOLD) / span, 0, 1);
}

export function computeTargetBankAngle(mouseTurnRate: number, strafeInput: number): number {
  // Banking tilts toward the turn / strafe direction
  const combined = clamp(-mouseTurnRate * 0.65 - strafeInput * 0.72, -1, 1);
  return combined * FLIGHT_CONFIG.MAX_BANK_RAD;
}

export interface BarrelRollComponents {
  forwardSpeed: number;
  lateralSpeed: number;
}

/**
 * Zero-GC writer for preserved forward speed and instantaneous lateral dodge speed during a barrel roll.
 * Ensures Q/E barrel roll never brakes forward flight momentum.
 */
export function computeBarrelRollComponentsInto(
  preservedForwardSpeed: number,
  rollDirection: number,
  rollRatio: number,
  out: BarrelRollComponents,
): BarrelRollComponents {
  const clampedRatio = clamp(rollRatio, 0, 1);
  out.forwardSpeed = Math.max(0, preservedForwardSpeed);
  out.lateralSpeed = rollDirection * FLIGHT_CONFIG.ROLL_SPEED * (0.55 + 0.45 * clampedRatio);
  return out;
}

/**
 * Pure wrapper around computeBarrelRollComponentsInto for deterministic unit tests.
 */
export function computeBarrelRollComponents(
  preservedForwardSpeed: number,
  rollDirection: number,
  rollRatio: number,
): BarrelRollComponents {
  return computeBarrelRollComponentsInto(preservedForwardSpeed, rollDirection, rollRatio, {
    forwardSpeed: 0,
    lateralSpeed: 0,
  });
}

export interface TowerCollisionResult {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/**
 * Zero-GC arena boundary containment writing directly into a caller-owned `out` struct.
 * Enforces cylindrical horizontal bounds (center 0,180,0, radius 450m)
 * and vertical altitude bounds (y in [25, 360]), smoothly pushing back when crossing limits.
 */
export function applyArenaBoundaryInto(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  dt: number,
  out: FlightBoundaryResult,
): FlightBoundaryResult {
  const dx = x - ARENA_CONFIG.CENTER_X;
  const dz = z - ARENA_CONFIG.CENTER_Z;
  const horizDist = Math.sqrt(dx * dx + dz * dz);

  const horizMarginDist = ARENA_CONFIG.HORIZONTAL_RADIUS - horizDist;
  const minYMarginDist = y - ARENA_CONFIG.MIN_Y;
  const maxYMarginDist = ARENA_CONFIG.MAX_Y - y;
  const minMargin = Math.min(horizMarginDist, minYMarginDist, maxYMarginDist);

  const warning = minMargin <= ARENA_CONFIG.WARNING_MARGIN;
  const proximity = warning
    ? clamp(1 - minMargin / ARENA_CONFIG.WARNING_MARGIN, 0, 1)
    : 0;

  let nextX = x;
  let nextY = y;
  let nextZ = z;
  let nextVx = vx;
  let nextVy = vy;
  let nextVz = vz;

  // Smooth horizontal pushback at boundary
  if (horizDist > ARENA_CONFIG.HORIZONTAL_RADIUS && horizDist > 1e-6) {
    const nx = dx / horizDist;
    const nz = dz / horizDist;
    const overshoot = horizDist - ARENA_CONFIG.HORIZONTAL_RADIUS;

    nextX = ARENA_CONFIG.CENTER_X + nx * ARENA_CONFIG.HORIZONTAL_RADIUS;
    nextZ = ARENA_CONFIG.CENTER_Z + nz * ARENA_CONFIG.HORIZONTAL_RADIUS;

    // Remove outward velocity component and apply inward pushback impulse
    const outwardVel = nextVx * nx + nextVz * nz;
    if (outwardVel > 0) {
      nextVx -= nx * outwardVel;
      nextVz -= nz * outwardVel;
    }
    const push = (ARENA_CONFIG.PUSHBACK_STRENGTH + overshoot * 2.5) * dt;
    nextVx -= nx * push;
    nextVz -= nz * push;
  }

  // Smooth vertical pushback at floor/ceiling
  if (nextY < ARENA_CONFIG.MIN_Y) {
    const overshoot = ARENA_CONFIG.MIN_Y - nextY;
    nextY = ARENA_CONFIG.MIN_Y;
    if (nextVy < 0) nextVy = 0;
    nextVy += (ARENA_CONFIG.PUSHBACK_STRENGTH + overshoot * 2.5) * dt;
  } else if (nextY > ARENA_CONFIG.MAX_Y) {
    const overshoot = nextY - ARENA_CONFIG.MAX_Y;
    nextY = ARENA_CONFIG.MAX_Y;
    if (nextVy > 0) nextVy = 0;
    nextVy -= (ARENA_CONFIG.PUSHBACK_STRENGTH + overshoot * 2.5) * dt;
  }

  out.x = nextX;
  out.y = nextY;
  out.z = nextZ;
  out.vx = nextVx;
  out.vy = nextVy;
  out.vz = nextVz;
  out.warning = warning;
  out.proximity = proximity;
  return out;
}

/**
 * Pure wrapper around applyArenaBoundaryInto for deterministic unit tests.
 */
export function applyArenaBoundary(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  dt: number,
): FlightBoundaryResult {
  return applyArenaBoundaryInto(x, y, z, vx, vy, vz, dt, {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    warning: false,
    proximity: 0,
  });
}

/**
 * Zero-GC cylindrical obstacle deflection for the central arcane tower writing into `out`.
 */
export function resolveTowerCollisionInto(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  out: TowerCollisionResult,
): TowerCollisionResult {
  out.x = x;
  out.y = y;
  out.z = z;
  out.vx = vx;
  out.vy = vy;
  out.vz = vz;

  const towerBottom = ARENA_CONFIG.TOWER_BASE_Y - 14;
  const towerTop = ARENA_CONFIG.TOWER_BASE_Y + ARENA_CONFIG.TOWER_HEIGHT + 12;
  if (y < towerBottom || y > towerTop) {
    return out;
  }

  const minDist = ARENA_CONFIG.TOWER_COLLISION_RADIUS + FLIGHT_CONFIG.PLAYER_COLLISION_RADIUS;
  const distSq = x * x + z * z;
  if (distSq >= minDist * minDist || distSq < 1e-6) {
    return out;
  }

  const dist = Math.sqrt(distSq);
  const nx = x / dist;
  const nz = z / dist;
  out.x = nx * minDist;
  out.z = nz * minDist;

  const inwardDot = vx * nx + vz * nz;
  if (inwardDot < 0) {
    out.vx = vx - nx * inwardDot * 1.15;
    out.vz = vz - nz * inwardDot * 1.15;
  }

  return out;
}

/**
 * Pure wrapper around resolveTowerCollisionInto for deterministic unit tests.
 */
export function resolveTowerCollision(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
): TowerCollisionResult {
  return resolveTowerCollisionInto(x, y, z, vx, vy, vz, {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
  });
}
