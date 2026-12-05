import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  checkRingPlaneCrossing,
  computeLeadPosition,
  expDamp,
  safeNormalize,
  segmentIntersectsSphere,
  yawToHeadingDeg,
} from './MathUtils';

test('segmentIntersectsSphere detects fast-moving bullet tunneling through sphere (CCD)', () => {
  const a = new THREE.Vector3(0, 0, 100);
  const b = new THREE.Vector3(0, 0, -100);
  const center = new THREE.Vector3(1.5, 0, 0);
  const hit = segmentIntersectsSphere(a, b, center, 2.5);
  const miss = segmentIntersectsSphere(a, b, center, 1.0);
  assert.equal(hit, true);
  assert.equal(miss, false);
});

test('computeLeadPosition predicts first-order target intercept point', () => {
  const shooter = new THREE.Vector3(0, 0, 0);
  const target = new THREE.Vector3(0, 0, -175);
  const targetVel = new THREE.Vector3(30, 0, 0);
  const out = new THREE.Vector3();
  computeLeadPosition(shooter, target, targetVel, 175, out);
  assert.ok(Math.abs(out.x - 30) < 1e-4);
  assert.ok(Math.abs(out.z - -175) < 1e-4);
});

test('safeNormalize avoids NaN on zero-length vectors', () => {
  const zero = new THREE.Vector3(0, 0, 0);
  safeNormalize(zero);
  assert.equal(Number.isNaN(zero.x), false);
  assert.equal(zero.z, -1);
});

test('checkRingPlaneCrossing detects flying through ring interior and ignores misses', () => {
  const ringCenter = new THREE.Vector3(0, 184, 122);
  const ringNormal = new THREE.Vector3(0, 0, 1);

  // Direct center fly-through
  assert.equal(
    checkRingPlaneCrossing(
      new THREE.Vector3(0, 184, 126),
      new THREE.Vector3(0, 184, 118),
      ringCenter,
      ringNormal,
      16.5,
    ),
    true,
  );

  // Flying past outside ring radius
  assert.equal(
    checkRingPlaneCrossing(
      new THREE.Vector3(24, 184, 126),
      new THREE.Vector3(24, 184, 118),
      ringCenter,
      ringNormal,
      16.5,
    ),
    false,
  );

  // Moving parallel without crossing ring plane
  assert.equal(
    checkRingPlaneCrossing(
      new THREE.Vector3(0, 184, 130),
      new THREE.Vector3(0, 184, 125),
      ringCenter,
      ringNormal,
      16.5,
    ),
    false,
  );
});

test('expDamp moves monotonically toward target and yawToHeadingDeg normalizes into [0, 360)', () => {
  const next = expDamp(0, 100, 10, 0.1);
  assert.ok(next > 60 && next < 65);
  assert.equal(Math.round(yawToHeadingDeg(0)), 0);
  assert.equal(Math.round(yawToHeadingDeg(-Math.PI / 2)), 90);
  assert.equal(Math.round(yawToHeadingDeg(Math.PI / 2)), 270);
});
