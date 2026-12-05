import type { PlayerInputFrame } from '../types/game';
import { clamp } from './MathUtils';

const MAX_MOUSE_DELTA = 140;

export class InputManager {
  private readonly targetElement: HTMLElement;
  private readonly keysHeld = new Set<string>();
  private readonly keysJustPressed = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private isPointerLocked = false;
  private isDraggingFallback = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private readonly onPointerLockChange?: (locked: boolean) => void;
  private readonly onPauseShortcut?: () => void;

  // Pre-allocated frame snapshot (Zero-GC per frame)
  private readonly frame: PlayerInputFrame = {
    forward: 0,
    strafe: 0,
    vertical: 0,
    boost: false,
    rollLeftPressed: false,
    rollRightPressed: false,
    mouseDeltaX: 0,
    mouseDeltaY: 0,
    pausePressed: false,
  };

  public constructor(
    targetElement: HTMLElement,
    options?: {
      onPointerLockChange?: (locked: boolean) => void;
      onPauseShortcut?: () => void;
    },
  ) {
    this.targetElement = targetElement;
    this.onPointerLockChange = options?.onPointerLockChange;
    this.onPauseShortcut = options?.onPauseShortcut;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.targetElement.addEventListener('mousedown', this.handleMouseDown);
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
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    this.isDraggingFallback = false;
  }

  /**
   * Captures current frame input into a pre-allocated struct and clears edge triggers/deltas.
   */
  public poll(): PlayerInputFrame {
    const forward =
      (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0) -
      (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0);

    const strafe =
      (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0) -
      (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0);

    const vertical =
      (this.keysHeld.has('Space') ? 1 : 0) -
      (this.keysHeld.has('KeyC') ||
      this.keysHeld.has('ControlLeft') ||
      this.keysHeld.has('ControlRight')
        ? 1
        : 0);

    this.frame.forward = forward;
    this.frame.strafe = strafe;
    this.frame.vertical = vertical;
    this.frame.boost =
      this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight');
    this.frame.rollLeftPressed = this.keysJustPressed.has('KeyQ');
    this.frame.rollRightPressed = this.keysJustPressed.has('KeyE');
    this.frame.pausePressed =
      this.keysJustPressed.has('KeyP') || this.keysJustPressed.has('Escape');
    this.frame.mouseDeltaX = this.mouseDeltaX;
    this.frame.mouseDeltaY = this.mouseDeltaY;

    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
    this.keysJustPressed.clear();

    return this.frame;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.targetElement.removeEventListener('mousedown', this.handleMouseDown);
    this.clearState();
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Tab'
    ) {
      // Prevent unwanted browser scrolling during flight
      if (document.activeElement === document.body || document.activeElement === this.targetElement) {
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

  private readonly handleMouseDown = (e: MouseEvent): void => {
    if (e.button === 0 && !this.isPointerLocked) {
      this.isDraggingFallback = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private readonly handleMouseUp = (): void => {
    this.isDraggingFallback = false;
  };

  private readonly handleMouseMove = (e: MouseEvent): void => {
    if (this.isPointerLocked) {
      this.mouseDeltaX += clamp(e.movementX, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      this.mouseDeltaY += clamp(e.movementY, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
    } else if (this.isDraggingFallback) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.mouseDeltaX += clamp(dx, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
      this.mouseDeltaY += clamp(dy, -MAX_MOUSE_DELTA, MAX_MOUSE_DELTA);
    }
  };

  private readonly handlePointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.targetElement;
    this.isPointerLocked = locked;
    if (!locked) {
      this.isDraggingFallback = false;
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
