import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TRIGGER_PRESS_THRESHOLD,
  applyRadialDeadzone,
  applyRadialDeadzoneInto,
  isTriggerPressed,
  normalizeTrigger,
} from './gamepadMath';

describe('gamepadMath - applyRadialDeadzone', () => {
  it('outputs exact zero inside and right on the radial deadzone boundary', () => {
    assert.deepEqual(applyRadialDeadzone(0, 0, 0.15, 1.6), { x: 0, y: 0 });
    assert.deepEqual(applyRadialDeadzone(0.1, -0.08, 0.15, 1.6), { x: 0, y: 0 });
    assert.deepEqual(applyRadialDeadzone(0.15, 0, 0.15, 1.6), { x: 0, y: 0 });
    assert.deepEqual(applyRadialDeadzone(NaN, Infinity, 0.15, 1.6), { x: 0, y: 0 });
  });

  it('clamps diagonal square-gate input (1, 1) to unit circle length <= 1.0', () => {
    const diag = applyRadialDeadzone(1, 1, 0.15, 1.6);
    const mag = Math.hypot(diag.x, diag.y);
    assert.ok(mag <= 1.0 + 1e-9);
    assert.ok(Math.abs(mag - 1.0) < 1e-6);
    assert.ok(Math.abs(diag.x - diag.y) < 1e-6);
  });

  it('increases monotonically with the 1.6 response curve and reaches 1.0 at full deflection', () => {
    const low = applyRadialDeadzone(0.3, 0, 0.15, 1.6);
    const mid = applyRadialDeadzone(0.6, 0, 0.15, 1.6);
    const high = applyRadialDeadzone(0.9, 0, 0.15, 1.6);
    const max = applyRadialDeadzone(1.0, 0, 0.15, 1.6);

    assert.ok(low.x > 0 && low.x < 0.15);
    assert.ok(mid.x > low.x);
    assert.ok(high.x > mid.x);
    assert.ok(Math.abs(max.x - 1.0) < 1e-6);
    assert.equal(max.y, 0);
  });

  it('reuses caller-owned StickVector via Zero-GC applyRadialDeadzoneInto', () => {
    const scratch = { x: 99, y: -99 };
    const ret = applyRadialDeadzoneInto(-0.5, 0.4, 0.15, 1.6, scratch);
    assert.equal(ret, scratch);
    assert.deepEqual(scratch, applyRadialDeadzone(-0.5, 0.4, 0.15, 1.6));
  });
});

describe('gamepadMath - normalizeTrigger & isTriggerPressed', () => {
  it('normalizes analog values into [0, 1] and applies 0.25 press threshold', () => {
    assert.equal(normalizeTrigger(null), 0);
    assert.equal(normalizeTrigger(undefined), 0);
    assert.equal(normalizeTrigger({ value: -0.4, pressed: false }), 0);
    assert.equal(normalizeTrigger({ value: 0.24, pressed: false }), 0.24);
    assert.equal(normalizeTrigger({ value: 1.5, pressed: true }), 1);
    assert.equal(normalizeTrigger({ pressed: true }), 1);

    assert.equal(isTriggerPressed({ value: 0.24 }), false);
    assert.equal(isTriggerPressed({ value: TRIGGER_PRESS_THRESHOLD }), true);
    assert.equal(isTriggerPressed({ value: 0.85 }), true);
  });
});
