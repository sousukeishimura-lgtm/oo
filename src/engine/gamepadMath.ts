import { clamp } from './MathUtils';

export interface StickVector {
  x: number;
  y: number;
}

export interface TriggerButtonLike {
  value?: number;
  pressed?: boolean;
}

export const DEFAULT_GAMEPAD_DEADZONE = 0.15;
export const DEFAULT_GAMEPAD_EXPONENT = 1.6;
export const TRIGGER_PRESS_THRESHOLD = 0.25;

/**
 * Zero-GC radial deadzone and exponential response curve writer.
 * - Vectors with magnitude <= deadzone map to (0, 0).
 * - Vectors with magnitude > 1.0 (e.g. square-gate diagonals) are clamped to length <= 1.0.
 * - Re-normalizes [deadzone, 1] -> [0, 1] and applies `pow(norm, exponent)` for fine aiming + fast turns.
 */
export function applyRadialDeadzoneInto(
  rawX: number,
  rawY: number,
  deadzone: number = DEFAULT_GAMEPAD_DEADZONE,
  exponent: number = DEFAULT_GAMEPAD_EXPONENT,
  out: StickVector,
): StickVector {
  const rx = Number.isFinite(rawX) ? rawX : 0;
  const ry = Number.isFinite(rawY) ? rawY : 0;
  const dz = clamp(Number.isFinite(deadzone) ? deadzone : DEFAULT_GAMEPAD_DEADZONE, 0, 0.95);
  const exp = clamp(Number.isFinite(exponent) ? exponent : DEFAULT_GAMEPAD_EXPONENT, 0.5, 4.0);

  const mag = Math.hypot(rx, ry);
  if (mag <= dz || mag <= 1e-6) {
    out.x = 0;
    out.y = 0;
    return out;
  }

  const clampedMag = Math.min(1, mag);
  const normalized = (clampedMag - dz) / (1 - dz);
  const curved = Math.pow(normalized, exp);
  const scale = curved / mag;

  out.x = rx * scale;
  out.y = ry * scale;
  return out;
}

/**
 * Pure wrapper around applyRadialDeadzoneInto for deterministic unit testing.
 */
export function applyRadialDeadzone(
  rawX: number,
  rawY: number,
  deadzone: number = DEFAULT_GAMEPAD_DEADZONE,
  exponent: number = DEFAULT_GAMEPAD_EXPONENT,
): StickVector {
  return applyRadialDeadzoneInto(rawX, rawY, deadzone, exponent, { x: 0, y: 0 });
}

/**
 * Normalizes an analog Gamepad trigger button to [0, 1].
 */
export function normalizeTrigger(button: TriggerButtonLike | null | undefined): number {
  if (!button) return 0;
  if (typeof button.value === 'number' && Number.isFinite(button.value)) {
    return clamp(button.value, 0, 1);
  }
  return button.pressed ? 1 : 0;
}

/**
 * Evaluates whether an analog trigger meets or exceeds the press threshold (default 0.25).
 */
export function isTriggerPressed(
  button: TriggerButtonLike | null | undefined,
  threshold: number = TRIGGER_PRESS_THRESHOLD,
): boolean {
  return normalizeTrigger(button) >= threshold;
}
