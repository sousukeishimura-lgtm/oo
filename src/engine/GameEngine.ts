import * as THREE from 'three';
import {
  ARENA_CONFIG,
  CAMERA_CONFIG,
  DEFAULT_SETTINGS,
  LOOP_CONFIG,
} from '../config/constants';
import { PlayerController } from '../entities/PlayerController';
import type { GameSettings, GameState, HudSnapshot } from '../types/game';
import { WorldBuilder } from '../world/WorldBuilder';
import { InputManager } from './InputManager';

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') ?? probeCanvas.getContext('webgl');
    if (!gl) return true;
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererParam = debugExt ? debugExt.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpuName = String(gl.getParameter(rendererParam) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuName);
  } catch {
    return true;
  }
}

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: WorldBuilder;
  private readonly player: PlayerController;
  private readonly input: InputManager;
  private readonly onHudUpdate: (snapshot: HudSnapshot) => void;
  private readonly isSoftwareGl: boolean;

  private settings: GameSettings;
  private state: GameState = 'TITLE';
  private timeScale = 1.0;
  private hitStopTimer = 0;
  private countdownTimer = 0;
  private flyBannerTimer = 0;
  private titleOrbitAngle = 0.35;
  private hudEmitAccum = 0;
  private lastTimestamp = 0;
  private frameHandle = 0;
  private isDisposed = false;
  private hadPointerLockInPlay = false;
  private webglContextLost = false;

  public constructor(
    container: HTMLElement,
    onHudUpdate: (snapshot: HudSnapshot) => void,
    initialSettings: GameSettings = DEFAULT_SETTINGS,
    autostart = false,
  ) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.settings = { ...initialSettings };
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      CAMERA_CONFIG.FOV_MIN,
      width / height,
      CAMERA_CONFIG.NEAR,
      CAMERA_CONFIG.FAR,
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setSize(width, height);
    this.applyPixelRatio();
    this.renderer.shadowMap.enabled =
      !this.isSoftwareGl && this.settings.quality === 'HIGH';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = this.renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.tabIndex = 0;
    canvas.dataset.testid = 'game-canvas';
    this.container.appendChild(canvas);

    this.world = new WorldBuilder(
      this.scene,
      this.renderer,
      this.isSoftwareGl,
      this.settings.quality,
    );
    this.player = new PlayerController(this.scene);

    this.input = new InputManager(canvas, {
      onPointerLockChange: this.handlePointerLockChange,
      onPauseShortcut: this.handlePauseShortcut,
    });

    canvas.addEventListener('click', this.handleCanvasClick);
    canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    if (autostart) {
      this.startPlayingImmediate();
    } else {
      this.setState('TITLE');
      this.updateTitleCamera();
    }

    // Draw frame 0 immediately so initial paint never flashes a blank canvas
    this.renderer.render(this.scene, this.camera);

    this.lastTimestamp = performance.now();
    this.scheduleNextFrame();
  }

  public startFlight(): void {
    if (this.isDisposed) return;
    this.player.resetToSpawn();
    this.input.clearState();
    this.hadPointerLockInPlay = false;
    this.countdownTimer = LOOP_CONFIG.COUNTDOWN_DURATION;
    this.flyBannerTimer = 0;
    this.timeScale = 1.0;
    this.setState('COUNTDOWN');
    this.input.requestPointerLock();
    this.renderer.domElement.focus();
  }

  public startPlayingImmediate(): void {
    if (this.isDisposed) return;
    this.player.resetToSpawn();
    this.input.clearState();
    this.hadPointerLockInPlay = false;
    this.countdownTimer = 0;
    this.flyBannerTimer = 0;
    this.timeScale = 1.0;
    this.setState('PLAYING');
    this.player.snapCameraRig(this.camera);
    this.renderer.domElement.focus();
  }

  public pauseGame(): void {
    if (this.state !== 'PLAYING' && this.state !== 'COUNTDOWN') return;
    this.input.clearState();
    this.input.exitPointerLock();
    this.setState('PAUSED');
  }

  public resumeGame(): void {
    if (this.state !== 'PAUSED') return;
    this.input.clearState();
    this.hadPointerLockInPlay = false;
    this.setState(this.countdownTimer > 0 ? 'COUNTDOWN' : 'PLAYING');
    this.input.requestPointerLock();
    this.renderer.domElement.focus();
  }

  public returnToTitle(): void {
    this.input.clearState();
    this.input.exitPointerLock();
    this.player.resetToSpawn();
    this.countdownTimer = 0;
    this.flyBannerTimer = 0;
    this.hadPointerLockInPlay = false;
    this.setState('TITLE');
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial };
    if (partial.quality) {
      this.applyPixelRatio();
      this.renderer.shadowMap.enabled =
        !this.isSoftwareGl && this.settings.quality === 'HIGH';
      this.world.setQuality(this.settings.quality);
    }
  }

  public getSettings(): GameSettings {
    return { ...this.settings };
  }

  public requestPointerLock(): void {
    if (this.state === 'PLAYING' || this.state === 'COUNTDOWN') {
      this.input.requestPointerLock();
    }
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;

    cancelAnimationFrame(this.frameHandle);
    window.clearTimeout(this.frameHandle);

    const canvas = this.renderer.domElement;
    canvas.removeEventListener('click', this.handleCanvasClick);
    canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);

    this.input.exitPointerLock();
    this.input.dispose();
    this.player.dispose();
    this.world.dispose();
    this.renderer.dispose();

    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }

  private updateTitleCamera(): void {
    const camX = Math.sin(this.titleOrbitAngle) * CAMERA_CONFIG.TITLE_ORBIT_RADIUS;
    const camZ = Math.cos(this.titleOrbitAngle) * CAMERA_CONFIG.TITLE_ORBIT_RADIUS;
    const camY =
      CAMERA_CONFIG.TITLE_ORBIT_HEIGHT + Math.sin(this.titleOrbitAngle * 2.0) * 18;
    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(0, ARENA_CONFIG.CENTER_Y + 12, 0);
  }

  private applyPixelRatio(): void {
    if (this.isSoftwareGl || this.settings.quality === 'LOW') {
      this.renderer.setPixelRatio(1);
    } else {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    }
  }

  private setState(next: GameState): void {
    this.state = next;
    // Mirror to document.body.dataset.state for predictable state inspection
    if (next === 'TITLE') {
      document.body.dataset.state = 'title';
    } else if (next === 'PAUSED') {
      document.body.dataset.state = 'paused';
    } else if (next === 'VICTORY' || next === 'GAME_OVER') {
      document.body.dataset.state = 'gameover';
    } else {
      document.body.dataset.state = 'playing';
    }
    this.emitHudSnapshot();
  }

  private readonly handleCanvasClick = (): void => {
    if (this.state === 'PLAYING' || this.state === 'COUNTDOWN') {
      this.input.requestPointerLock();
      this.renderer.domElement.focus();
    }
  };

  private readonly handlePointerLockChange = (locked: boolean): void => {
    if (locked) {
      if (this.state === 'PLAYING' || this.state === 'COUNTDOWN') {
        this.hadPointerLockInPlay = true;
      }
    } else if (
      this.hadPointerLockInPlay &&
      (this.state === 'PLAYING' || this.state === 'COUNTDOWN')
    ) {
      this.hadPointerLockInPlay = false;
      this.pauseGame();
      return;
    }
    this.emitHudSnapshot();
  };

  private readonly handlePauseShortcut = (): void => {
    if (this.state === 'PLAYING' || this.state === 'COUNTDOWN') {
      this.pauseGame();
    } else if (this.state === 'PAUSED') {
      this.resumeGame();
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden && (this.state === 'PLAYING' || this.state === 'COUNTDOWN')) {
      this.pauseGame();
    }
  };

  private readonly handleResize = (): void => {
    if (this.isDisposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.applyPixelRatio();
    if (!this.webglContextLost) {
      this.renderer.render(this.scene, this.camera);
    }
  };

  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.webglContextLost = true;
    this.emitHudSnapshot();
  };

  private readonly handleContextRestored = (): void => {
    this.webglContextLost = false;
    this.emitHudSnapshot();
  };

  private scheduleNextFrame(): void {
    if (this.isDisposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameHandle = requestAnimationFrame(this.tick);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.frameHandle = window.setTimeout(cb, LOOP_CONFIG.SOFTWARE_GL_PAUSE_MS);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = (): void => {
      if (this.isDisposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        this.frameHandle = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameHandle = window.setTimeout(cb, LOOP_CONFIG.SOFTWARE_GL_PAUSE_MS);
      }
    };
    this.frameHandle = window.setTimeout(poll, 5);
  }

  private readonly tick = (): void => {
    if (this.isDisposed) return;

    const now = performance.now();
    const rawDt = Math.max(0, (now - this.lastTimestamp) / 1000);
    this.lastTimestamp = now;

    // 1. Clamped delta time (<= 0.05s)
    const clampedRawDt = Math.min(rawDt, LOOP_CONFIG.MAX_DT);
    const dt = clampedRawDt * this.timeScale;

    // 2. Hitstop handling
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - clampedRawDt);
    } else {
      this.stepSimulation(dt);
    }

    // 9. Render
    if (!this.webglContextLost) {
      this.renderer.render(this.scene, this.camera);
    }

    // 10. Throttled HUD snapshot push (~25Hz)
    this.hudEmitAccum += clampedRawDt;
    if (this.hudEmitAccum >= LOOP_CONFIG.HUD_EMIT_INTERVAL) {
      this.hudEmitAccum = 0;
      this.emitHudSnapshot();
    }

    this.scheduleNextFrame();
  };

  private stepSimulation(dt: number): void {
    // 3. Poll input
    const inputFrame = this.input.poll();

    if (this.state === 'TITLE') {
      // Live world orbital flyover camera tour around the central spire & floating islands
      this.titleOrbitAngle += CAMERA_CONFIG.TITLE_ORBIT_SPEED * dt;
      this.updateTitleCamera();
      this.player.updateHover(dt);
      this.world.update(dt);
      return;
    }

    if (this.state === 'PAUSED') {
      // Physics completely frozen while paused
      return;
    }

    if (this.state === 'COUNTDOWN') {
      this.countdownTimer -= dt;
      this.player.updateHover(dt, this.camera);
      this.world.update(dt);
      if (this.countdownTimer <= 0) {
        this.countdownTimer = 0;
        this.flyBannerTimer = LOOP_CONFIG.FLY_BANNER_DURATION;
        this.setState('PLAYING');
      }
      return;
    }

    if (this.state === 'PLAYING') {
      if (this.flyBannerTimer > 0) {
        this.flyBannerTimer = Math.max(0, this.flyBannerTimer - dt);
      }
      this.player.updatePlaying(
        dt,
        inputFrame,
        this.settings,
        this.world.getStoneRings(),
        (ringId) => this.world.notifyRingPassed(ringId),
        this.camera,
      );
      this.world.update(dt);
    }
  }

  private emitHudSnapshot(): void {
    const t = this.player.getTelemetry();
    const countdownNumber = Math.ceil(this.countdownTimer);
    let countdownText = '';
    if (this.state === 'COUNTDOWN') {
      countdownText = String(Math.max(1, countdownNumber));
    } else if (this.state === 'PLAYING' && this.flyBannerTimer > 0) {
      countdownText = 'FLY!';
    }

    this.onHudUpdate({
      gameState: this.state,
      countdownValue: countdownNumber,
      countdownText,
      speed: t.speed,
      altitude: t.altitude,
      headingDeg: t.headingDeg,
      pitchDeg: t.pitchDeg,
      hp: t.hp,
      maxHp: t.maxHp,
      mp: t.mp,
      maxMp: t.maxMp,
      stamina: t.stamina,
      maxStamina: t.maxStamina,
      isBoosting: t.isBoosting,
      isRolling: t.isRolling,
      isInvulnerable: t.isInvulnerable,
      rollCooldownRemaining: t.rollCooldownRemaining,
      rollCooldownMax: t.rollCooldownMax,
      ringBoostTimer: t.ringBoostTimer,
      ringsPassed: t.ringsPassed,
      boundaryWarning: t.boundaryWarning,
      boundaryProximity: t.boundaryProximity,
      pointerLocked: this.input.getPointerLocked(),
      speedLineIntensity: t.speedLineIntensity,
      webglContextLost: this.webglContextLost,
    });
  }
}
