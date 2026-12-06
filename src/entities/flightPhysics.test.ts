import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_CONFIG, CAMERA_CONFIG, FLIGHT_CONFIG } from '../config/constants';
import {
  applyArenaBoundary,
  applyArenaBoundaryInto,
  clampPitch,
  computeBarrelRollComponents,
  computeBarrelRollComponentsInto,
  computeSpeedLineIntensity,
  computeTargetBankAngle,
  computeTargetFov,
  resolveTowerCollision,
  resolveTowerCollisionInto,
} from './flightPhysics';

test('clampPitch strictly enforces +-75 degrees to prevent gimbal lock', () => {
  const maxRad = FLIGHT_CONFIG.MAX_PITCH_RAD;
  assert.equal(clampPitch(Math.PI / 2), maxRad);
  assert.equal(clampPitch(-Math.PI / 2), -maxRad);
  assert.equal(clampPitch(0.5), 0.5);
});

test('computeTargetFov interpolates smoothly from 65 deg idle to 84 deg boost', () => {
  assert.equal(computeTargetFov(0), CAMERA_CONFIG.FOV_MIN);
  assert.equal(computeTargetFov(FLIGHT_CONFIG.BOOST_SPEED), CAMERA_CONFIG.FOV_MAX);
  const mid = computeTargetFov(FLIGHT_CONFIG.BOOST_SPEED / 2);
  assert.ok(mid > CAMERA_CONFIG.FOV_MIN && mid < CAMERA_CONFIG.FOV_MAX);
});

test('computeSpeedLineIntensity activates only above 55 m/s', () => {
  assert.equal(computeSpeedLineIntensity(38), 0);
  assert.equal(computeSpeedLineIntensity(55), 0);
  assert.ok(computeSpeedLineIntensity(66) > 0.4);
  assert.equal(computeSpeedLineIntensity(85), 1);
});

test('computeTargetBankAngle stays within +-38 degrees', () => {
  const bankRight = computeTargetBankAngle(5, 1);
  const bankLeft = computeTargetBankAngle(-5, -1);
  assert.ok(Math.abs(bankRight) <= FLIGHT_CONFIG.MAX_BANK_RAD + 1e-6);
  assert.ok(Math.abs(bankLeft) <= FLIGHT_CONFIG.MAX_BANK_RAD + 1e-6);
  assert.ok(bankRight < 0 && bankLeft > 0);
});

test('computeBarrelRollComponents preserves forward speed while applying lateral roll dodge', () => {
  const start = computeBarrelRollComponents(68, 1, 1);
  assert.equal(start.forwardSpeed, 68);
  assert.equal(start.lateralSpeed, FLIGHT_CONFIG.ROLL_SPEED);

  const end = computeBarrelRollComponents(68, -1, 0);
  assert.equal(end.forwardSpeed, 68);
  assert.ok(end.lateralSpeed < -FLIGHT_CONFIG.ROLL_SPEED * 0.5);
});

test('applyArenaBoundary warns within 30m and smoothly pushes player back inside bounds', () => {
  // Safe interior
  const safe = applyArenaBoundary(0, 180, 100, 0, 0, -30, 0.016);
  assert.equal(safe.warning, false);
  assert.equal(safe.proximity, 0);

  // Within 30m warning zone (435m out of 450m)
  const warn = applyArenaBoundary(435, 180, 0, 20, 0, 0, 0.016);
  assert.equal(warn.warning, true);
  assert.ok(warn.proximity > 0.45 && warn.proximity < 0.55);

  // Beyond horizontal radius -> clamped to 450m and outward velocity reversed inward
  const beyond = applyArenaBoundary(465, 180, 0, 40, 0, 0, 0.05);
  assert.ok(Math.abs(beyond.x - ARENA_CONFIG.HORIZONTAL_RADIUS) < 1e-4);
  assert.ok(beyond.vx < 0);

  // Below floor (y < 25) and above ceiling (y > 360)
  const low = applyArenaBoundary(0, 18, 0, 0, -25, 0, 0.05);
  assert.equal(low.y, ARENA_CONFIG.MIN_Y);
  assert.ok(low.vy > 0);

  const high = applyArenaBoundary(0, 370, 0, 0, 25, 0, 0.05);
  assert.equal(high.y, ARENA_CONFIG.MAX_Y);
  assert.ok(high.vy < 0);
});

test('resolveTowerCollision deflects player outside central spire cylinder', () => {
  const res = resolveTowerCollision(8, 180, 0, -30, 0, 0);
  const dist = Math.hypot(res.x, res.z);
  assert.ok(dist >= ARENA_CONFIG.TOWER_COLLISION_RADIUS + FLIGHT_CONFIG.PLAYER_COLLISION_RADIUS - 1e-4);
  assert.ok(res.vx > 0);
});

test('Zero-GC *Into physics variants reuse caller-owned output objects identically', () => {
  const boundaryOut = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, warning: false, proximity: 0 };
  const retB = applyArenaBoundaryInto(465, 180, 0, 40, 0, 0, 0.05, boundaryOut);
  assert.equal(retB, boundaryOut);
  assert.deepEqual(boundaryOut, applyArenaBoundary(465, 180, 0, 40, 0, 0, 0.05));

  const towerOut = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const retT = resolveTowerCollisionInto(8, 180, 0, -30, 0, 0, towerOut);
  assert.equal(retT, towerOut);
  assert.deepEqual(towerOut, resolveTowerCollision(8, 180, 0, -30, 0, 0));

  const rollOut = { forwardSpeed: 0, lateralSpeed: 0 };
  const retR = computeBarrelRollComponentsInto(68, 1, 0.75, rollOut);
  assert.equal(retR, rollOut);
  assert.deepEqual(rollOut, computeBarrelRollComponents(68, 1, 0.75));
});
