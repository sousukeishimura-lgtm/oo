import * as THREE from 'three';

/**
 * Module-scoped pre-allocated scratch objects to enforce Zero-GC inside requestAnimationFrame.
 */
export const _tmpVec1 = new THREE.Vector3();
export const _tmpVec2 = new THREE.Vector3();
export const _tmpVec3 = new THREE.Vector3();
export const _tmpVec4 = new THREE.Vector3();
export const _tmpVec5 = new THREE.Vector3();
export const _tmpVec6 = new THREE.Vector3();

export const _tmpQuat1 = new THREE.Quaternion();
export const _tmpQuat2 = new THREE.Quaternion();
export const _tmpQuat3 = new THREE.Quaternion();

export const _tmpEuler1 = new THREE.Euler(0, 0, 0, 'YXZ');
export const _tmpMat1 = new THREE.Matrix4();
export const _tmpMat2 = new THREE.Matrix4();
export const _tmpColor1 = new THREE.Color();

export const WORLD_UP = new THREE.Vector3(0, 1, 0);
export const DEFAULT_FORWARD = new THREE.Vector3(0, 0, -1);

export const EPSILON = 1e-6;

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Frame-rate independent exponential smoothing factor: 1 - exp(-lambda * dt).
 */
export function expDampFactor(lambda: number, dt: number): number {
  return 1 - Math.exp(-lambda * Math.max(0, dt));
}

export function expDamp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * expDampFactor(lambda, dt);
}

/**
 * Safely normalizes `vec` in place. If its length is below EPSILON, writes `fallback` instead.
 */
export function safeNormalize(
  vec: THREE.Vector3,
  fallback: THREE.Vector3 = DEFAULT_FORWARD,
): THREE.Vector3 {
  const lenSq = vec.lengthSq();
  if (lenSq < EPSILON * EPSILON) {
    return vec.copy(fallback);
  }
  return vec.divideScalar(Math.sqrt(lenSq));
}

/**
 * Continuous Collision Detection (CCD):
 * Computes whether segment AB intersects sphere (center C, radius R).
 * Writes the closest point on AB into optional `outClosest` without allocating.
 */
export function segmentIntersectsSphere(
  a: THREE.Vector3,
  b: THREE.Vector3,
  center: THREE.Vector3,
  radius: number,
  outClosest?: THREE.Vector3,
): boolean {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const abZ = b.z - a.z;
  const abLenSq = abX * abX + abY * abY + abZ * abZ;

  let t = 0;
  if (abLenSq > EPSILON * EPSILON) {
    const acX = center.x - a.x;
    const acY = center.y - a.y;
    const acZ = center.z - a.z;
    t = clamp((acX * abX + acY * abY + acZ * abZ) / abLenSq, 0, 1);
  }

  const closestX = a.x + abX * t;
  const closestY = a.y + abY * t;
  const closestZ = a.z + abZ * t;

  if (outClosest) {
    outClosest.set(closestX, closestY, closestZ);
  }

  const dx = center.x - closestX;
  const dy = center.y - closestY;
  const dz = center.z - closestZ;
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}

/**
 * First-order lead target prediction for ballistic aiming HUD:
 * P_lead = P_target + V_target * (||P_target - P_shooter|| / projectileSpeed)
 */
export function computeLeadPosition(
  shooterPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  targetVel: THREE.Vector3,
  projectileSpeed: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  if (projectileSpeed <= EPSILON) {
    return out.copy(targetPos);
  }
  const dist = shooterPos.distanceTo(targetPos);
  const travelTime = dist / projectileSpeed;
  return out.set(
    targetPos.x + targetVel.x * travelTime,
    targetPos.y + targetVel.y * travelTime,
    targetPos.z + targetVel.z * travelTime,
  );
}

/**
 * Checks whether a flying entity crossed through a circular ring gate between prevPos and currPos.
 */
export function checkRingPlaneCrossing(
  prevPos: THREE.Vector3,
  currPos: THREE.Vector3,
  ringCenter: THREE.Vector3,
  ringNormal: THREE.Vector3,
  ringRadius: number,
): boolean {
  const prevDot =
    (prevPos.x - ringCenter.x) * ringNormal.x +
    (prevPos.y - ringCenter.y) * ringNormal.y +
    (prevPos.z - ringCenter.z) * ringNormal.z;
  const currDot =
    (currPos.x - ringCenter.x) * ringNormal.x +
    (currPos.y - ringCenter.y) * ringNormal.y +
    (currPos.z - ringCenter.z) * ringNormal.z;

  // Must cross from one side of the ring plane to the other (or land directly on plane)
  if ((prevDot > 0 && currDot > 0) || (prevDot < 0 && currDot < 0)) {
    return false;
  }

  const denom = prevDot - currDot;
  const t = Math.abs(denom) > EPSILON ? clamp(prevDot / denom, 0, 1) : 0.5;

  const hitX = prevPos.x + (currPos.x - prevPos.x) * t;
  const hitY = prevPos.y + (currPos.y - prevPos.y) * t;
  const hitZ = prevPos.z + (currPos.z - prevPos.z) * t;

  const dx = hitX - ringCenter.x;
  const dy = hitY - ringCenter.y;
  const dz = hitZ - ringCenter.z;
  return dx * dx + dy * dy + dz * dz <= ringRadius * ringRadius;
}

/**
 * Converts yaw (radians, 0 = -Z) to compass heading degrees in [0, 360).
 */
export function yawToHeadingDeg(yawRad: number): number {
  const rawDeg = ((-yawRad * 180) / Math.PI) % 360;
  const normalized = rawDeg < 0 ? rawDeg + 360 : rawDeg;
  return normalized === 0 ? 0 : normalized;
}
