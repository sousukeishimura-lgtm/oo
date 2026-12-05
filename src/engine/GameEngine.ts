import * as THREE from 'three';
import {
  ARENA_CONFIG,
  CAMERA_CONFIG,
  DEFAULT_SETTINGS,
  LOOP_CONFIG,
  MAGIC_CONFIG,
  RESOURCE_CONFIG,
  SCORE_CONFIG,
  WAVE_DEFINITIONS,
} from '../config/constants';
import { EnemyManager } from '../entities/EnemyManager';
import { PlayerController } from '../entities/PlayerController';
import {
  type ProjectileCombatEvents,
  ProjectileSystem,
} from '../entities/ProjectileSystem';
import type {
  GameRecords,
  GameSettings,
  GameState,
  HudSnapshot,
  ProjectedEnemyMarker,
  ResultSummary,
} from '../types/game';
import { recordRunResult } from '../config/recordsStorage';
import { WorldBuilder } from '../world/WorldBuilder';
import {
  type RadarBlipSlot,
  TargetOverlayRenderer,
} from '../ui/TargetOverlayRenderer';
import { InputManager } from './InputManager';
import { PoolManager } from './PoolManager';
import { type BgmMode, SoundEngine } from './SoundEngine';
import { buildResultSummary } from './combatRules';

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
  private readonly pools: PoolManager;
  private readonly player: PlayerController;
  private readonly enemies: EnemyManager;
  private readonly projectiles: ProjectileSystem;
  private readonly targetOverlay: TargetOverlayRenderer;
  private readonly sound: SoundEngine;
  private readonly input: InputManager;
  private readonly onHudUpdate: (snapshot: HudSnapshot) => void;
  private readonly onRecordsUpdated?: (records: GameRecords) => void;
  private readonly isSoftwareGl: boolean;

  private settings: GameSettings;
  private state: GameState = 'TITLE';
  private pausedFromState: GameState = 'PLAYING';
  private timeScale = 1.0;
  private hitStopTimer = 0;
  private pendingBossVictory = false;
  private bossOutroTimer = 0;
  private bossWarningTimer = 0;
  private countdownTimer = 0;
  private lastCountdownStep = 0;
  private flyBannerTimer = 0;
  private waveClearTimer = 0;
  private titleOrbitAngle = 0.35;
  private hudEmitAccum = 0;
  private lastTimestamp = 0;
  private frameHandle = 0;
  private isDisposed = false;
  private hadPointerLockInPlay = false;
  private webglContextLost = false;

  // Combat & Wave Session State
  private currentWave = 1;
  private combatScore = 0;
  private combo = 0;
  private comboTimer = 0;
  private justGuardCount = 0;
  private enemiesDefeated = 0;
  private combatElapsedSec = 0;
  private hitMarkerTimer = 0;
  private justGuardBannerTimer = 0;
  private damageFlashTimer = 0;
  private hardLockEnemyId: number | null = null;
  private softLockEnemyId: number | null = null;
  private readonly projectedMarkers: ProjectedEnemyMarker[] = [];
  private projectedMarkerCount = 0;
  private readonly radarBlips: RadarBlipSlot[] = [];
  private resultSummary: ResultSummary | null = null;

  public constructor(
    container: HTMLElement,
    onHudUpdate: (snapshot: HudSnapshot) => void,
    initialSettings: GameSettings = DEFAULT_SETTINGS,
    autostart = false,
    onRecordsUpdated?: (records: GameRecords) => void,
  ) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.onRecordsUpdated = onRecordsUpdated;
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
    this.pools = new PoolManager(this.scene, this.settings.quality);
    this.player = new PlayerController(this.scene, this.settings.quality);
    this.enemies = new EnemyManager(this.scene, this.pools);
    this.enemies.setDifficulty(this.settings.difficulty);
    this.projectiles = new ProjectileSystem(this.scene, this.pools);
    this.targetOverlay = new TargetOverlayRenderer(this.container);
    this.sound = new SoundEngine(
      this.settings.masterVolume,
      this.settings.bgmVolume,
    );

    // Pre-allocate Zero-GC radar blip slots matching the full enemy roster
    for (let i = 0; i < 16; i++) {
      this.radarBlips.push({
        dx: 0,
        dy: 0,
        dz: 0,
        isBoss: false,
        isHardLocked: false,
      });
    }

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
    if (autostart) {
      this.updateEnemyHudProjections();
      this.renderTargetOverlay();
    }

    this.lastTimestamp = performance.now();
    this.scheduleNextFrame();
  }

  public startFlight(): void {
    if (this.isDisposed) return;
    this.sound.unlock();
    this.sound.setMuted(false);
    this.resetCombatSession();
    this.countdownTimer = LOOP_CONFIG.COUNTDOWN_DURATION;
    this.lastCountdownStep = Math.ceil(this.countdownTimer);
    this.flyBannerTimer = 0;
    this.setState('COUNTDOWN');
    this.sound.playCountdownTick(false);
    this.player.snapCameraRig(this.camera);
    this.input.requestPointerLock();
    this.renderer.domElement.focus();
  }

  public startPlayingImmediate(): void {
    if (this.isDisposed) return;
    this.resetCombatSession();
    this.countdownTimer = 0;
    this.lastCountdownStep = 0;
    this.flyBannerTimer = 0;
    this.setState('PLAYING');
    this.player.snapCameraRig(this.camera);
    this.renderer.domElement.focus();
  }

  public pauseGame(): void {
    if (
      this.state !== 'PLAYING' &&
      this.state !== 'COUNTDOWN' &&
      this.state !== 'WAVE_CLEAR'
    ) {
      return;
    }
    this.pausedFromState = this.state;
    this.input.clearState();
    this.input.exitPointerLock();
    this.sound.setMuted(true);
    this.setState('PAUSED');
  }

  public resumeGame(): void {
    if (this.state !== 'PAUSED') return;
    this.input.clearState();
    this.hadPointerLockInPlay = false;
    this.sound.unlock();
    this.sound.setMuted(false);
    this.setState(this.pausedFromState);
    this.input.requestPointerLock();
    this.renderer.domElement.focus();
  }

  public returnToTitle(): void {
    this.input.clearState();
    this.input.exitPointerLock();
    this.sound.stopLanceCharge();
    this.sound.setBgmMode('NONE');
    this.sound.setMuted(false);
    this.sound.updateWind(0, false, false);
    this.player.resetToSpawn();
    this.enemies.clearAll();
    this.projectiles.clearAll();
    this.pools.clearAll();
    this.countdownTimer = 0;
    this.lastCountdownStep = 0;
    this.flyBannerTimer = 0;
    this.waveClearTimer = 0;
    this.hitStopTimer = 0;
    this.pendingBossVictory = false;
    this.bossOutroTimer = 0;
    this.bossWarningTimer = 0;
    this.timeScale = 1.0;
    this.hadPointerLockInPlay = false;
    this.resultSummary = null;
    this.hardLockEnemyId = null;
    this.softLockEnemyId = null;
    this.projectedMarkerCount = 0;
    this.targetOverlay.clearPopups();
    this.targetOverlay.clear();
    this.setState('TITLE');
    this.updateTitleCamera();
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial };
    if (partial.quality) {
      this.applyPixelRatio();
      this.renderer.shadowMap.enabled =
        !this.isSoftwareGl && this.settings.quality === 'HIGH';
      this.world.setQuality(this.settings.quality);
      this.pools.setQuality(this.settings.quality);
      this.player.setQuality(this.settings.quality);
    }
    if (partial.difficulty) {
      this.enemies.setDifficulty(this.settings.difficulty);
    }
    if (typeof partial.masterVolume === 'number') {
      this.sound.setMasterVolume(this.settings.masterVolume);
    }
    if (typeof partial.bgmVolume === 'number') {
      this.sound.setBgmVolume(this.settings.bgmVolume);
    }
  }

  public getSettings(): GameSettings {
    return { ...this.settings };
  }

  public requestPointerLock(): void {
    if (
      this.state === 'PLAYING' ||
      this.state === 'COUNTDOWN' ||
      this.state === 'WAVE_CLEAR'
    ) {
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
    this.sound.dispose();
    this.targetOverlay.dispose();
    this.projectiles.dispose();
    this.enemies.dispose();
    this.player.dispose();
    this.pools.dispose();
    this.world.dispose();
    this.renderer.dispose();

    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }

  private resetCombatSession(): void {
    this.sound.stopLanceCharge();
    this.sound.setBgmMode('NONE');
    this.player.resetToSpawn();
    this.input.clearState();
    this.projectiles.clearAll();
    this.pools.clearAll();
    this.hadPointerLockInPlay = false;
    this.timeScale = 1.0;
    this.hitStopTimer = 0;
    this.pendingBossVictory = false;
    this.bossOutroTimer = 0;
    this.bossWarningTimer = 0;
    this.waveClearTimer = 0;
    this.currentWave = 1;
    this.combatScore = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.justGuardCount = 0;
    this.enemiesDefeated = 0;
    this.combatElapsedSec = 0;
    this.hitMarkerTimer = 0;
    this.justGuardBannerTimer = 0;
    this.damageFlashTimer = 0;
    this.hardLockEnemyId = null;
    this.softLockEnemyId = null;
    this.resultSummary = null;
    this.targetOverlay.clearPopups();

    this.enemies.setDifficulty(this.settings.difficulty);
    this.enemies.spawnWave(1, this.player.position);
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

  private syncBgmMode(): void {
    let desired: BgmMode = 'NONE';
    if (
      (this.state === 'PLAYING' || this.state === 'WAVE_CLEAR') &&
      !this.pendingBossVictory &&
      this.bossOutroTimer <= 0
    ) {
      if (this.currentWave >= WAVE_DEFINITIONS.length) {
        desired = this.enemies.getBossPhase() === 2 ? 'BOSS_P2' : 'BOSS_P1';
      } else {
        desired = 'NORMAL';
      }
    }
    if (this.sound.getBgmMode() !== desired) {
      this.sound.setBgmMode(desired);
    }
  }

  private setState(next: GameState): void {
    this.state = next;
    if (next === 'TITLE') {
      document.body.dataset.state = 'title';
    } else if (next === 'PAUSED') {
      document.body.dataset.state = 'paused';
    } else if (next === 'VICTORY' || next === 'GAME_OVER') {
      document.body.dataset.state = 'gameover';
    } else {
      document.body.dataset.state = 'playing';
    }
    this.syncBgmMode();
    this.emitHudSnapshot();
  }

  private readonly handleCanvasClick = (): void => {
    if (
      this.state === 'PLAYING' ||
      this.state === 'COUNTDOWN' ||
      this.state === 'WAVE_CLEAR'
    ) {
      this.input.requestPointerLock();
      this.renderer.domElement.focus();
    }
  };

  private readonly handlePointerLockChange = (locked: boolean): void => {
    if (locked) {
      if (
        this.state === 'PLAYING' ||
        this.state === 'COUNTDOWN' ||
        this.state === 'WAVE_CLEAR'
      ) {
        this.hadPointerLockInPlay = true;
      }
    } else if (
      this.hadPointerLockInPlay &&
      (this.state === 'PLAYING' ||
        this.state === 'COUNTDOWN' ||
        this.state === 'WAVE_CLEAR')
    ) {
      this.hadPointerLockInPlay = false;
      this.pauseGame();
      return;
    }
    this.emitHudSnapshot();
  };

  private readonly handlePauseShortcut = (): void => {
    if (
      this.state === 'PLAYING' ||
      this.state === 'COUNTDOWN' ||
      this.state === 'WAVE_CLEAR'
    ) {
      this.pauseGame();
    } else if (this.state === 'PAUSED') {
      this.resumeGame();
    }
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.sound.setMuted(true);
      if (
        this.state === 'PLAYING' ||
        this.state === 'COUNTDOWN' ||
        this.state === 'WAVE_CLEAR'
      ) {
        this.pauseGame();
      }
    } else if (this.state !== 'PAUSED') {
      this.sound.setMuted(false);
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
    this.targetOverlay.resize(width, height);
    if (!this.webglContextLost) {
      this.renderer.render(this.scene, this.camera);
      this.renderTargetOverlay();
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

    // 2. Hitstop handling (real-time timers tick, simulation pauses)
    if (this.state !== 'PAUSED' && this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - clampedRawDt);
      if (this.hitStopTimer <= 0 && this.pendingBossVictory && this.state === 'PLAYING') {
        // Stage 2 of boss defeat: 0.9s real-time slow-motion outro before Victory ResultScreen
        this.pendingBossVictory = false;
        this.bossOutroTimer = LOOP_CONFIG.BOSS_OUTRO_DURATION;
        this.timeScale = LOOP_CONFIG.END_SLOWMO_SCALE;
        this.projectiles.clearAll();
        this.sound.setBgmMode('NONE');
      }
    } else {
      this.stepSimulation(dt, clampedRawDt);
    }

    // Real-time countdown for Stage 2 boss slow-motion outro (strictly uses clampedRawDt, never scaled dt)
    if (this.state === 'PLAYING' && this.bossOutroTimer > 0) {
      this.bossOutroTimer = Math.max(0, this.bossOutroTimer - clampedRawDt);
      if (this.bossOutroTimer <= 0) {
        this.triggerEndState(true);
      }
    }

    if (this.state !== 'PAUSED') {
      this.targetOverlay.updatePopups(clampedRawDt);
    }

    // 9. Render 3D scene + synchronous 60FPS 2D target/radar/damage overlay
    if (!this.webglContextLost) {
      this.renderer.render(this.scene, this.camera);
    }
    this.renderTargetOverlay();

    // 10. Throttled HUD snapshot push (~25Hz)
    this.hudEmitAccum += clampedRawDt;
    if (this.hudEmitAccum >= LOOP_CONFIG.HUD_EMIT_INTERVAL) {
      this.hudEmitAccum = 0;
      this.emitHudSnapshot();
    }

    this.scheduleNextFrame();
  };

  private readonly combatEvents: ProjectileCombatEvents = {
    onEnemyDamaged: (enemyId, damage, stunSec, hitPos, isCrit) => {
      this.hitMarkerTimer = MAGIC_CONFIG.HIT_MARKER_DURATION;
      this.sound.playHit();
      this.targetOverlay.spawnDamageNumber(hitPos, damage, isCrit);
      const result = this.enemies.applyDamage(enemyId, damage, stunSec);
      if (!result) return;

      if (result.isBoss && !result.killed) {
        // Seamless BGM shift if boss crossed into Phase 2 (<= 50% HP)
        this.syncBgmMode();
      }

      if (stunSec > 0) {
        this.hitStopTimer = Math.max(this.hitStopTimer, 0.05);
        this.player.addCameraShake(0.35);
      }

      if (result.killed) {
        this.enemiesDefeated += 1;
        this.combo += 1;
        this.comboTimer = SCORE_CONFIG.COMBO_WINDOW_SEC;
        const comboMult = 1 + Math.min(this.combo - 1, 8) * 0.1;
        this.combatScore += Math.round(result.scoreValue * comboMult);
        this.sound.playEnemyDefeat(result.isBoss);

        if (this.hardLockEnemyId === enemyId) {
          this.hardLockEnemyId = null;
        }

        if (result.isBoss && this.state === 'PLAYING') {
          // Stage 1: 0.14s boss-kill hitstop + 0.65 camera shake + clear hostile shots
          this.hitStopTimer = Math.max(this.hitStopTimer, 0.14);
          this.player.addCameraShake(0.65);
          this.pendingBossVictory = true;
          this.projectiles.clearAll();
          this.sound.setBgmMode('NONE');
        } else {
          this.hitStopTimer = Math.max(this.hitStopTimer, 0.03);
          this.player.addCameraShake(0.22);
        }
      }
    },
    onPlayerDamaged: (damage, guarded) => {
      // Complete invulnerability protection during boss defeat hitstop & slow-motion outro
      if (this.state !== 'PLAYING' || this.pendingBossVictory || this.bossOutroTimer > 0) {
        return;
      }
      this.damageFlashTimer = guarded ? 0.12 : 0.25;
      this.sound.playPlayerDamage(guarded);
      if (!guarded) {
        this.combo = 0;
        this.comboTimer = 0;
      }
      const defeated = this.player.takeDamage(damage, guarded);
      if (defeated) {
        this.triggerEndState(false);
      }
    },
    onJustGuard: () => {
      if (this.state !== 'PLAYING' || this.pendingBossVictory || this.bossOutroTimer > 0) {
        return;
      }
      this.justGuardCount += 1;
      this.justGuardBannerTimer = MAGIC_CONFIG.JUST_GUARD_BANNER_DURATION;
      this.hitStopTimer = Math.max(this.hitStopTimer, MAGIC_CONFIG.JUST_GUARD_HITSTOP);
      this.player.onJustGuardSuccess();
      this.sound.playJustGuard();
      // Golden shockwave ring VFX around player on Just Guard
      this.pools.spawnMagicCircle(
        this.player.position,
        this.player.getOrientation(),
        0xfef08a,
        2.2,
        13.5,
        0.48,
        5.5,
      );
      this.pools.spawnExplosion(this.player.position, 0xfef08a, 16, 26, 1.15, 0.42);
    },
  };

  private stepSimulation(dt: number, rawDt: number): void {
    // 3. Poll input
    const inputFrame = this.input.poll();

    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - rawDt);
    if (this.justGuardBannerTimer > 0) {
      this.justGuardBannerTimer = Math.max(0, this.justGuardBannerTimer - rawDt);
    }
    if (this.damageFlashTimer > 0) {
      this.damageFlashTimer = Math.max(0, this.damageFlashTimer - rawDt);
    }
    if (this.bossWarningTimer > 0) {
      this.bossWarningTimer = Math.max(0, this.bossWarningTimer - rawDt);
    }
    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer <= 0) this.combo = 0;
    }

    if (this.state === 'TITLE') {
      this.titleOrbitAngle += CAMERA_CONFIG.TITLE_ORBIT_SPEED * dt;
      this.updateTitleCamera();
      this.player.updateHover(dt);
      this.world.update(dt);
      this.sound.updateWind(0, false, false);
      return;
    }

    if (this.state === 'PAUSED') {
      this.sound.updateWind(0, false, false);
      return;
    }

    if (this.state === 'COUNTDOWN') {
      this.countdownTimer -= dt;
      this.player.updateHover(dt, this.camera);
      this.pools.updateVFX(dt);
      this.world.update(dt);
      this.updateEnemyHudProjections();
      this.sound.updateWind(6, false, true);

      const nextStep = Math.ceil(this.countdownTimer);
      if (nextStep > 0 && nextStep < this.lastCountdownStep) {
        this.lastCountdownStep = nextStep;
        this.sound.playCountdownTick(false);
      }

      if (this.countdownTimer <= 0) {
        this.countdownTimer = 0;
        this.lastCountdownStep = 0;
        this.flyBannerTimer = LOOP_CONFIG.FLY_BANNER_DURATION;
        this.sound.playCountdownTick(true);
        this.setState('PLAYING');
      }
      return;
    }

    if (this.state === 'VICTORY' || this.state === 'GAME_OVER') {
      // Dramatic 0.25x slow-motion scene continues in background behind ResultScreen
      this.player.updateHover(dt, this.camera);
      this.pools.updateVFX(dt);
      this.world.update(dt);
      this.sound.updateWind(0, false, false);
      return;
    }

    // PLAYING or WAVE_CLEAR
    if (this.flyBannerTimer > 0) {
      this.flyBannerTimer = Math.max(0, this.flyBannerTimer - dt);
    }

    if (this.state === 'PLAYING') {
      this.combatElapsedSec += dt;
    }

    // Hard lock-on toggle / cycle (Tab or Middle Click)
    if (inputFrame.hardLockPressed) {
      this.toggleHardLock();
    }

    const activeLockEnemy =
      this.enemies.getEnemyById(this.hardLockEnemyId) ??
      this.enemies.getEnemyById(this.softLockEnemyId);

    // 4. Player flight + 4 magic spells
    this.player.updatePlaying(
      dt,
      inputFrame,
      this.settings,
      this.world.getStoneRings(),
      (ringId) => {
        this.world.notifyRingPassed(ringId);
        this.sound.playRingBoost();
        // Radiant burst VFX around player & arcane stone ring on pass-through
        this.pools.spawnExplosion(
          this.player.position,
          0xfbbf24,
          24,
          34,
          1.25,
          0.55,
        );
        this.pools.spawnMagicCircle(
          this.player.position,
          this.player.getOrientation(),
          0xfbbf24,
          2.5,
          15.0,
          0.5,
          4.2,
        );
      },
      this.camera,
      activeLockEnemy,
      this.pools,
      {
        onFireBolt: (origin, direction) => {
          this.projectiles.spawnPlayerBolt(origin, direction);
          this.sound.playBolt();
        },
        onFireHoming: (origin, fwd, right, up, targetId) => {
          this.projectiles.spawnPlayerHomingSalvo(origin, fwd, right, up, targetId);
          this.sound.playHomingSalvo();
        },
        onLanceChargeStart: () => {
          this.sound.playLanceCharge(MAGIC_CONFIG.LANCE_CHARGE_TIME);
        },
        onFireLance: (origin, direction) => {
          this.sound.playLanceFire();
          const hits = this.projectiles.fireStarlightLance(
            origin,
            direction,
            this.enemies.getEnemies(),
            this.combatEvents,
          );
          if (hits > 0) {
            this.hitStopTimer = Math.max(this.hitStopTimer, 0.05);
            this.player.addCameraShake(0.35);
          }
        },
        onBarrierOpen: () => {
          this.sound.playBarrierOpen();
        },
        onBarrelRoll: () => {
          this.sound.playBarrelRoll();
        },
      },
    );

    // Update speed-reactive wind ambience
    const playerTelemetry = this.player.getTelemetry();
    this.sound.updateWind(playerTelemetry.speed, playerTelemetry.isBoosting, true);

    // 5. Enemy AI (halted during boss defeat slow-mo outro so escorts never interfere)
    if (
      this.state === 'PLAYING' &&
      !this.pendingBossVictory &&
      this.bossOutroTimer <= 0
    ) {
      this.enemies.update(dt, this.player.position, this.player.velocity, {
        spawnEnemyProjectile: (params) => {
          this.projectiles.spawnEnemyProjectile(params);
          this.sound.playEnemyFire(params.kind);
        },
        fireBossAstralCannon: (origin, direction) => {
          this.sound.playLanceFire();
          this.projectiles.fireBossAstralCannon(
            origin,
            direction,
            this.player.position,
            this.player.forwardDir,
            this.player.isInvulnerable(),
            this.player.isBarrierActive(),
            this.player.getBarrierElapsed(),
            this.combatEvents,
          );
        },
        onEnemyTelegraph: (isBoss) => {
          this.sound.playEnemyTelegraph(isBoss);
        },
      });
    } else if (this.state === 'PLAYING' && this.bossOutroTimer > 0) {
      this.enemies.updateDyingOnly(dt);
    }

    // 6. Projectiles & CCD collision
    this.projectiles.update(
      dt,
      this.player.position,
      this.player.forwardDir,
      this.player.isInvulnerable() || this.pendingBossVictory || this.bossOutroTimer > 0,
      this.player.isBarrierActive(),
      this.player.getBarrierElapsed(),
      this.enemies,
      this.combatEvents,
    );

    // 7 & 8. VFX & World
    this.pools.updateVFX(dt);
    this.world.update(dt);

    // Update 3D->2D enemy projections & soft-lock
    this.updateEnemyHudProjections();

    // Check Wave Clear / Victory transition (respect pendingBossVictory & bossOutroTimer)
    if (
      this.state === 'PLAYING' &&
      !this.pendingBossVictory &&
      this.bossOutroTimer <= 0 &&
      this.enemies.getAliveCount() === 0
    ) {
      if (this.currentWave >= WAVE_DEFINITIONS.length) {
        this.triggerEndState(true);
      } else {
        this.waveClearTimer = LOOP_CONFIG.WAVE_CLEAR_DURATION;
        this.player.heal(RESOURCE_CONFIG.WAVE_CLEAR_HEAL);
        this.projectiles.clearAll();
        this.targetOverlay.clearPopups();
        this.setState('WAVE_CLEAR');
      }
    } else if (this.state === 'WAVE_CLEAR') {
      this.waveClearTimer -= dt;
      if (this.waveClearTimer <= 0) {
        this.waveClearTimer = 0;
        this.currentWave += 1;
        this.enemies.spawnWave(this.currentWave, this.player.position);
        if (this.currentWave === WAVE_DEFINITIONS.length) {
          this.bossWarningTimer = LOOP_CONFIG.BOSS_WARNING_DURATION;
          this.sound.playBossWarning();
        }
        this.setState('PLAYING');
      }
    }
  }

  private toggleHardLock(): void {
    if (this.hardLockEnemyId !== null) {
      // Unlock if pressing again
      this.hardLockEnemyId = null;
      return;
    }

    if (this.softLockEnemyId !== null) {
      this.hardLockEnemyId = this.softLockEnemyId;
      return;
    }

    // Fallback: lock closest alive enemy within HARD_LOCK_MAX_DIST
    let bestId: number | null = null;
    let bestDist: number = MAGIC_CONFIG.HARD_LOCK_MAX_DIST;
    const list = this.enemies.getEnemies();
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.active || !e.alive) continue;
      const d = e.position.distanceTo(this.player.position);
      if (d < bestDist) {
        bestDist = d;
        bestId = e.id;
      }
    }
    this.hardLockEnemyId = bestId;
  }

  private updateEnemyHudProjections(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.updateMatrixWorld();
    const res = this.enemies.projectEnemiesToHud(
      this.camera,
      this.player.position,
      width,
      height,
      this.hardLockEnemyId,
      this.projectedMarkers,
    );
    this.softLockEnemyId = res.softLockId;
    this.hardLockEnemyId = res.validHardLockId;
    this.projectedMarkerCount = res.count;
  }

  private renderTargetOverlay(): void {
    if (
      this.state === 'COUNTDOWN' ||
      this.state === 'PLAYING' ||
      this.state === 'WAVE_CLEAR' ||
      this.state === 'PAUSED'
    ) {
      const enemies = this.enemies.getEnemies();
      const px = this.player.position.x;
      const py = this.player.position.y;
      const pz = this.player.position.z;
      let blipCount = 0;
      for (let i = 0; i < enemies.length && blipCount < this.radarBlips.length; i++) {
        const e = enemies[i];
        if (!e.active || !e.alive) continue;
        const slot = this.radarBlips[blipCount++];
        slot.dx = e.position.x - px;
        slot.dy = e.position.y - py;
        slot.dz = e.position.z - pz;
        slot.isBoss = e.archetype === 'BOSS';
        slot.isHardLocked = e.id === this.hardLockEnemyId;
      }

      this.targetOverlay.render(
        this.projectedMarkers,
        this.projectedMarkerCount,
        this.camera,
        this.player.getYaw(),
        this.radarBlips,
        blipCount,
      );
    } else {
      this.targetOverlay.clear();
    }
  }

  private triggerEndState(victory: boolean): void {
    this.pendingBossVictory = false;
    this.bossOutroTimer = 0;
    this.hitStopTimer = 0;
    this.bossWarningTimer = 0;
    this.timeScale = LOOP_CONFIG.END_SLOWMO_SCALE;
    this.input.clearState();
    this.input.exitPointerLock();
    this.sound.stopLanceCharge();
    this.sound.setBgmMode('NONE');
    this.sound.updateWind(0, false, false);
    this.hadPointerLockInPlay = false;
    this.projectiles.clearAll();
    this.targetOverlay.clearPopups();
    if (victory) {
      // Clear any remaining escort enemies smoothly
      this.enemies.clearAll();
    }

    const baseSummary = buildResultSummary({
      victory,
      difficulty: this.settings.difficulty,
      combatScore: this.combatScore,
      justGuardCount: this.justGuardCount,
      remainingHp: this.player.getHp(),
      clearTimeSec: this.combatElapsedSec,
      enemiesDefeated: this.enemiesDefeated,
      wavesCleared: victory ? WAVE_DEFINITIONS.length : this.currentWave - 1,
    });

    const merged = recordRunResult(this.settings.difficulty, baseSummary);
    this.resultSummary = {
      ...baseSummary,
      isNewBestScore: merged.isNewBestScore,
      isNewBestTime: merged.isNewBestTime,
    };
    this.onRecordsUpdated?.(merged.records);

    this.setState(victory ? 'VICTORY' : 'GAME_OVER');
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
      wave: this.currentWave,
      maxWaves: WAVE_DEFINITIONS.length,
      enemiesRemaining: this.enemies.getAliveCount(),
      score: this.combatScore + this.justGuardCount * SCORE_CONFIG.JUST_GUARD_BONUS,
      combo: this.combo,
      justGuardCount: this.justGuardCount,
      waveClearTimer: this.waveClearTimer,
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
      boltCooldown: t.boltCooldown,
      homingCooldown: t.homingCooldown,
      homingCooldownMax: MAGIC_CONFIG.HOMING_COOLDOWN,
      lanceCooldown: t.lanceCooldown,
      lanceCooldownMax: MAGIC_CONFIG.LANCE_COOLDOWN,
      lanceChargeProgress: t.lanceChargeProgress,
      barrierActive: t.barrierActive,
      barrierCooldown: t.barrierCooldown,
      barrierJustGuardWindow: t.barrierJustGuardWindow,
      hitMarkerTimer: this.hitMarkerTimer,
      justGuardBannerTimer: this.justGuardBannerTimer,
      damageFlashTimer: this.damageFlashTimer,
      bossWarningTimer: this.bossWarningTimer,
      reticleSpread: t.reticleSpread,
      hardLockEnemyId: this.hardLockEnemyId,
      softLockEnemyId: this.softLockEnemyId,
      bossInfo: this.enemies.getBossHudInfo(),
      resultSummary: this.resultSummary,
    });
  }
}
