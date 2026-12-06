import type { InputDeviceKind, PlayerInputFrame } from '../types/game';
import {
  DEFAULT_GAMEPAD_DEADZONE,
  DEFAULT_GAMEPAD_EXPONENT,
  type StickVector,
  applyRadialDeadzoneInto,
  isTriggerPressed,
} from './gamepadMath';
import { clamp } from './MathUtils';

const MAX_MOUSE_DELTA = 140;
const MAX_GAMEPAD_BUTTONS = 24;

// W3C Standard Gamepad button indices
const GP_BTN_A = 0; // South: Ascend / Menu Confirm
const GP_BTN_B = 1; // East: Descend
const GP_BTN_X = 2; // West: Homing Missiles
const GP_BTN_Y = 3; // North: Starlight Lance
const GP_BTN_LB = 4; // Left Shoulder: Barrel Roll Left
const GP_BTN_RB = 5; // Right Shoulder: Barrel Roll Right
const GP_BTN_LT = 6; // Left Trigger: Aegis Barrier
const GP_BTN_RT = 7; // Right Trigger: Magic Bolt
const GP_BTN_START = 9; // Start / Options / +: Pause / Start / Retry
const GP_BTN_L3 = 10; // Left Stick Press: Boost (hold or toggle)
const GP_BTN_R3 = 11; // Right Stick Press: Hard Lock-On Toggle
const GP_BTN_DPAD_UP = 12; // D-Pad Up: Boost (hold)

interface DualRumbleActuator {
  playEffect?: (
    type: string,
    params: {
      startDelay: number;
      duration: number;
      weakMagnitude: number;
      strongMagnitude: number;
    },
  ) => Promise<string> | void;
}

type GamepadWithHaptics = Gamepad & {
  vibrationActuator?: DualRumbleActuator;
};

export interface InputManagerOptions {
  onPointerLockChange?: (locked: boolean) => void;
  onPauseShortcut?: () => void;
  onGamepadDisconnected?: () => void;
  onGamepadStartPressed?: () => void;
  onGamepadConfirmPressed?: () => void;
  onInputDeviceChange?: (device: InputDeviceKind, connected: boolean) => void;
  initialGamepadDeadzone?: number;
  initialGamepadVibration?: boolean;
}

export class InputManager {
  private readonly targetElement: HTMLElement;
  private readonly keysHeld = new Set<string>();
  private readonly keysJustPressed = new Set<string>();
  private readonly mouseButtonsHeld = new Set<number>();
  private readonly mouseButtonsJustPressed = new Set<number>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private isPointerLocked = false;
  private consumeNextUnlockedLeftClick = true;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private isMiddleDrag = false;

  // Zero-GC Gamepad state & pre-allocated button edge buffers
  private readonly prevGpButtons = new Uint8Array(MAX_GAMEPAD_BUTTONS);
  private readonly currGpButtons = new Uint8Array(MAX_GAMEPAD_BUTTONS);
  private readonly leftStickScratch: StickVector = { x: 0, y: 0 };
  private readonly rightStickScratch: StickVector = { x: 0, y: 0 };
  private activeInputDevice: InputDeviceKind = 'KEYBOARD_MOUSE';
  private gamepadConnected = false;
  private activeGamepadIndex: number | null = null;
  private gamepadDeadzone: number;
  private gamepadVibrationEnabled: boolean;
  private l3BoostToggle = false;

  private readonly onPointerLockChange?: (locked: boolean) => void;
  private readonly onPauseShortcut?: () => void;
  private readonly onGamepadDisconnected?: () => void;
  private readonly onGamepadStartPressed?: () => void;
  private readonly onGamepadConfirmPressed?: () => void;
  private readonly onInputDeviceChange?: (
    device: InputDeviceKind,
    connected: boolean,
  ) => void;

  // Pre-allocated frame snapshot (Zero-GC per frame)
  private readonly frame: PlayerInputFrame = {
    forward: 0,
    strafe: 0,
    vertical: 0,
    boost: false,
    rollLeftPressed: false,
    rollRightPressed: false,
    primaryFireHeld: false,
    primaryFirePressed: false,
    homingPressed: false,
    lancePressed: false,
    barrierHeld: false,
    barrierPressed: false,
    hardLockPressed: false,
    mouseDeltaX: 0,
    mouseDeltaY: 0,
    lookRateX: 0,
    lookRateY: 0,
    pausePressed: false,
  };

  public constructor(targetElement: HTMLElement, options?: InputManagerOptions) {
    this.targetElement = targetElement;
    this.onPointerLockChange = options?.onPointerLockChange;
    this.onPauseShortcut = options?.onPauseShortcut;
    this.onGamepadDisconnected = options?.onGamepadDisconnected;
    this.onGamepadStartPressed = options?.onGamepadStartPressed;
    this.onGamepadConfirmPressed = options?.onGamepadConfirmPressed;
    this.onInputDeviceChange = options?.onInputDeviceChange;
    this.gamepadDeadzone = clamp(
      options?.initialGamepadDeadzone ?? DEFAULT_GAMEPAD_DEADZONE,
      0.05,
      0.35,
    );
    this.gamepadVibrationEnabled = options?.initialGamepadVibration ?? true;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.targetElement.addEventListener('mousedown', this.handleMouseDown);

    // Detect any controller already plugged in prior to page load
    this.detectConnectedGamepad();
  }

  public setGamepadConfig(deadzone: number, vibrationEnabled: boolean): void {
    this.gamepadDeadzone = clamp(deadzone, 0.05, 0.35);
    this.gamepadVibrationEnabled = vibrationEnabled;
  }

  public getActiveInputDevice(): InputDeviceKind {
    return this.activeInputDevice;
  }

  public isGamepadConnected(): boolean {
    return this.gamepadConnected;
  }

  public requestPointerLock(): void {
    try {
      if (document.pointerLockElement !== this.targetElement) {
        const result = this.targetElement.requestPointerLock?.() as unknown;
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch(() => {
            // Headless or browser-blocked pointer lock falls back gracefully
          });
        }
      }
    } catch {
      // Ignore if environment disallows pointer lock
    }
  }

  public exitPointerLock(): void {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore exit errors
    }
  }

  public getPointerLocked(): boolean {
    return this.isPointerLocked;
  }

  public clearState(): void {
    this.keysHeld.clear();
    this.keysJustPressed.clear();
    this.mouseButtonsHeld.clear();
    this.mouseButtonsJustPressed.clear();
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    this.isMiddleDrag = false;
    this.consumeNextUnlockedLeftClick = true;
    this.l3BoostToggle = false;
  }

  /**
   * Triggers dual-rumble haptic feedback safely on supported Gamepad actuators.
   * Silently skips when vibration is disabled, KB/M is active, or browser lacks support.
   */
  public triggerRumble(
    durationMs: number,
    weakMagnitude: number,
    strongMagnitude: number,
  ): void {
    if (!this.gamepadVibrationEnabled || this.activeInputDevice !== 'GAMEPAD') {
      return;
    }
    const gp = this.getActiveGamepad();
    if (!gp) return;
    const actuator = (gp as GamepadWithHaptics).vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== 'function') return;

    try {
      const res = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: Math.max(0, durationMs),
        weakMagnitude: clamp(weakMagnitude, 0, 1),
        strongMagnitude: clamp(strongMagnitude, 0, 1),
      });
      if (res && typeof (res as Promise<string>).catch === 'function') {
        (res as Promise<string>).catch(() => {
          // Ignore browser haptics rejection
        });
      }
    } catch {
      // Silently skip unsupported environments
    }
  }

  /**
   * Captures current frame input (KB+M + Standard Gamepad) into a pre-allocated struct
   * with zero per-frame heap allocations, and clears edge triggers/deltas.
   */
  public poll(): PlayerInputFrame {
    // 1. Keyboard + Mouse baseline
    const kbForward =
      (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0) -
      (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0);

    const kbStrafe =
      (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0) -
      (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0);

    const kbVertical =
      (this.keysHeld.has('Space') ? 1 : 0) -
      (this.keysHeld.has('KeyC') ||
      this.keysHeld.has('ControlLeft') ||
      this.keysHeld.has('ControlRight')
        ? 1
        : 0);

    const kbBoost =
      this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight');

    // 2. Standard Gamepad polling (Zero-GC)
    let gpForward = 0;
    let gpStrafe = 0;
    let gpVertical = 0;
    let gpLookRateX = 0;
    let gpLookRateY = 0;
    let gpBoost = false;
    let gpRollLeftEdge = false;
    let gpRollRightEdge = false;
    let gpPrimaryHeld = false;
    let gpPrimaryEdge = false;
    let gpHomingEdge = false;
    let gpLanceEdge = false;
    let gpBarrierHeld = false;
    let gpBarrierEdge = false;
    let gpHardLockEdge = false;
    let gpStartEdge = false;
    let gpConfirmEdge = false;

    const gp = this.getActiveGamepad();
    if (gp) {
      if (!this.gamepadConnected) {
        this.gamepadConnected = true;
        this.onInputDeviceChange?.(this.activeInputDevice, true);
      }

      const axes = gp.axes;
      const rawLX = axes.length > 0 ? axes[0] : 0;
      const rawLY = axes.length > 1 ? axes[1] : 0;
      const rawRX = axes.length > 2 ? axes[2] : 0;
      const rawRY = axes.length > 3 ? axes[3] : 0;

      applyRadialDeadzoneInto(
        rawLX,
        rawLY,
        this.gamepadDeadzone,
        DEFAULT_GAMEPAD_EXPONENT,
        this.leftStickScratch,
      );
      applyRadialDeadzoneInto(
        rawRX,
        rawRY,
        this.gamepadDeadzone,
        DEFAULT_GAMEPAD_EXPONENT,
        this.rightStickScratch,
      );

      gpStrafe = this.leftStickScratch.x;
      gpForward = -this.leftStickScratch.y;
      gpLookRateX = this.rightStickScratch.x;
      gpLookRateY = this.rightStickScratch.y;

      const buttons = gp.buttons;
      const btnCount = Math.min(buttons.length, MAX_GAMEPAD_BUTTONS);
      let anyGamepadActivity =
        gpStrafe !== 0 ||
        gpForward !== 0 ||
        gpLookRateX !== 0 ||
        gpLookRateY !== 0;

      for (let i = 0; i < MAX_GAMEPAD_BUTTONS; i++) {
        if (i < btnCount) {
          const btn = buttons[i];
          const pressed =
            i === GP_BTN_LT || i === GP_BTN_RT
              ? isTriggerPressed(btn)
              : Boolean(btn && btn.pressed);
          this.currGpButtons[i] = pressed ? 1 : 0;
          if (pressed) anyGamepadActivity = true;
        } else {
          this.currGpButtons[i] = 0;
        }
      }

      if (anyGamepadActivity) {
        this.setActiveInputDevice('GAMEPAD');
      }

      const isDown = (idx: number): boolean => this.currGpButtons[idx] === 1;
      const isRising = (idx: number): boolean =>
        this.currGpButtons[idx] === 1 && this.prevGpButtons[idx] === 0;

      // Ascend (A) / Descend (B)
      gpVertical = (isDown(GP_BTN_A) ? 1 : 0) - (isDown(GP_BTN_B) ? 1 : 0);

      // Spells & Maneuvers
      gpPrimaryHeld = isDown(GP_BTN_RT);
      gpPrimaryEdge = isRising(GP_BTN_RT);
      gpBarrierHeld = isDown(GP_BTN_LT);
      gpBarrierEdge = isRising(GP_BTN_LT);
      gpRollLeftEdge = isRising(GP_BTN_LB);
      gpRollRightEdge = isRising(GP_BTN_RB);
      gpHomingEdge = isRising(GP_BTN_X);
      gpLanceEdge = isRising(GP_BTN_Y);
      gpHardLockEdge = isRising(GP_BTN_R3);
      gpStartEdge = isRising(GP_BTN_START);
      gpConfirmEdge = isRising(GP_BTN_A);

      // L3 supports both intuitive click-toggle while moving and direct hold; D-pad Up holds boost
      if (isRising(GP_BTN_L3)) {
        this.l3BoostToggle = !this.l3BoostToggle;
      }
      const hasGpMove =
        Math.abs(gpForward) > 0.05 || Math.abs(gpStrafe) > 0.05 || gpVertical !== 0;
      if (!hasGpMove && !isDown(GP_BTN_L3)) {
        this.l3BoostToggle = false;
      }
      gpBoost = isDown(GP_BTN_L3) || isDown(GP_BTN_DPAD_UP) || this.l3BoostToggle;

      // Save button snapshot for next frame edge detection (Zero-GC)
      for (let i = 0; i < MAX_GAMEPAD_BUTTONS; i++) {
        this.prevGpButtons[i] = this.currGpButtons[i];
      }
    } else if (this.gamepadConnected) {
      // Handle silent disconnect where browser didn't emit gamepaddisconnected
      this.handleControllerLost();
    }

    // 3. Merge KB+M and Gamepad seamlessly into pre-allocated frame
    this.frame.forward = clamp(kbForward + gpForward, -1, 1);
    this.frame.strafe = clamp(kbStrafe + gpStrafe, -1, 1);
    this.frame.vertical = clamp(kbVertical + gpVertical, -1, 1);
    this.frame.boost = kbBoost || gpBoost;
    this.frame.rollLeftPressed = this.keysJustPressed.has('KeyQ') || gpRollLeftEdge;
    this.frame.rollRightPressed = this.keysJustPressed.has('KeyE') || gpRollRightEdge;
    this.frame.primaryFireHeld = this.mouseButtonsHeld.has(0) || gpPrimaryHeld;
    this.frame.primaryFirePressed =
      this.mouseButtonsJustPressed.has(0) || gpPrimaryEdge;
    this.frame.homingPressed =
      this.keysJustPressed.has('KeyF') ||
      this.keysJustPressed.has('Digit1') ||
      gpHomingEdge;
    this.frame.lancePressed =
      this.keysJustPressed.has('KeyR') ||
      this.keysJustPressed.has('Digit2') ||
      gpLanceEdge;
    this.frame.barrierHeld = this.mouseButtonsHeld.has(2) || gpBarrierHeld;
    this.frame.barrierPressed = this.mouseButtonsJustPressed.has(2) || gpBarrierEdge;
    this.frame.hardLockPressed =
      this.keysJustPressed.has('Tab') ||
      this.mouseButtonsJustPressed.has(1) ||
      gpHardLockEdge;
    this.frame.pausePressed =
      this.keysJustPressed.has('KeyP') ||
      this.keysJustPressed.has('Escape') ||
      gpStartEdge;
    this.frame.mouseDeltaX = this.mouseDeltaX;
    this.frame.mouseDeltaY = this.mouseDeltaY;
    this.frame.lookRateX = gpLookRateX;
    this.frame.lookRateY = gpLookRateY;

    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    this.keysJustPressed.clear();
    this.mouseButtonsJustPressed.clear();

    // Dispatch menu/pause gamepad edge callbacks after state snapshot is clean
    if (gpStartEdge) {
      this.onGamepadStartPressed?.();
    } else if (gpConfirmEdge) {
      this.onGamepadConfirmPressed?.();
    }

    return this.frame;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.targetElement.removeEventListener('mousedown', this.handleMouseDown);
    this.clearState();
  }

  private setActiveInputDevice(next: InputDeviceKind): void {
    if (this.activeInputDevice === next) return;
    this.activeInputDevice = next;
    this.onInputDeviceChange?.(next, this.gamepadConnected);
  }

  private detectConnectedGamepad(): void {
    const gp = this.getActiveGamepad();
    if (gp) {
      this.gamepadConnected = true;
      this.activeGamepadIndex = gp.index;
    }
  }

  private getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    let pads: (Gamepad | null)[];
    try {
      pads = navigator.getGamepads();
    } catch {
      return null;
    }
    if (!pads) return null;

    if (this.activeGamepadIndex !== null) {
      const current = pads[this.activeGamepadIndex];
      if (current && current.connected) {
        return current;
      }
    }

    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad && pad.connected) {
        this.activeGamepadIndex = pad.index;
        return pad;
      }
    }
    return null;
  }

  private handleControllerLost(): void {
    this.gamepadConnected = false;
    this.activeGamepadIndex = null;
    this.l3BoostToggle = false;
    this.prevGpButtons.fill(0);
    this.currGpButtons.fill(0);
    this.onInputDeviceChange?.(this.activeInputDevice, false);
    this.onGamepadDisconnected?.();
  }

  private readonly handleGamepadConnected = (e: GamepadEvent): void => {
    const gp = e.gamepad ?? this.getActiveGamepad();
    if (!gp) return;
    if (this.activeGamepadIndex === null) {
      this.activeGamepadIndex = gp.index;
    }
    this.gamepadConnected = true;
    this.onInputDeviceChange?.(this.activeInputDevice, true);
  };

  private readonly handleGamepadDisconnected = (e: GamepadEvent): void => {
    if (e.gamepad && this.activeGamepadIndex === e.gamepad.index) {
      this.activeGamepadIndex = null;
    }
    const remaining = this.getActiveGamepad();
    if (remaining) {
      this.activeGamepadIndex = remaining.index;
      this.gamepadConnected = true;
      this.onInputDeviceChange?.(this.activeInputDevice, true);
    } else {
      this.handleControllerLost();
    }
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    this.setActiveInputDevice('KEYBOARD_MOUSE');
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Tab'
    ) {
      const activeTag = document.activeElement?.tagName;
      if (
        this.isPointerLocked ||
        (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'BUTTON')
      ) {
        e.preventDefault();
      }
    }

    if (!this.keysHeld.has(code)) {
      this.keysJustPressed.add(code);
      if (code === 'KeyP' || code === 'Escape') {
        this.onPauseShortcut?.();
      }
    }
    this.keysHeld.add(code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keysHeld.delete(e.code);
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    if (this.isPointerLocked || e.target === this.targetElement) {
      e.preventDefault();
    }
  };

  private readonly handleMouseDown = (e: MouseEvent): void => {
    this.setActiveInputDevice('KEYBOARD_MOUSE');
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
    }
    // Consume ONLY the first unlocked left-click that requests Pointer Lock (no accidental misfire);
    // if the browser/iframe rejects Pointer Lock, subsequent clicks fire normally without deadlocking.
    if (e.button === 0 && !this.isPointerLocked) {
      if (this.consumeNextUnlockedLeftClick) {
        this.consumeNextUnlockedLeftClick = false;
        return;
      }
    }
    if (!this.mouseButtonsHeld.has(e.button)) {
      this.mouseButtonsJustPressed.add(e.button);
    }
    this.mouseButtonsHeld.add(e.button);

    if (e.button === 1 && !this.isPointerLocked) {
      this.isMiddleDrag = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private readonly handleMouseUp = (e: MouseEvent): void => {
    this.mouseButtonsHeld.delete(e.button);
    if (e.button === 1) {
      this.isMiddleDrag = false;
    }
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (this.isPointerLocked) {
      const dx = clamp(e.movementX, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      const dy = clamp(e.movementY, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      if (Math.abs(dx) + Math.abs(dy) >= 2) {
        this.setActiveInputDevice('KEYBOARD_MOUSE');
      }
      this.mouseDeltaX += dx;
      this.mouseDeltaY += dy;
    } else if (this.isMiddleDrag) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (Math.abs(dx) + Math.abs(dy) >= 2) {
        this.setActiveInputDevice('KEYBOARD_MOUSE');
      }
      this.mouseDeltaX += clamp(dx, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      this.mouseDeltaY += clamp(dy, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
    }
  };

  private readonly handlePointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.targetElement;
    this.isPointerLocked = locked;
    this.consumeNextUnlockedLeftClick = true;
    if (!locked) {
      this.mouseButtonsHeld.clear();
      this.isMiddleDrag = false;
    }
    this.onPointerLockChange?.(locked);
  };

  private readonly handleBlur = (): void => {
    this.clearState();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.clearState();
    }
  };
}
