import * as THREE from 'three';
import {
  ARENA_CONFIG,
  CAMERA_CONFIG,
  FLIGHT_CONFIG,
  MAGIC_CONFIG,
  RESOURCE_CONFIG,
  WORLD_COLORS,
} from '../config/constants';
import {
  _tmpEuler1,
  _tmpVec1,
  _tmpVec2,
  _tmpVec3,
  _tmpVec4,
  _tmpVec5,
  WORLD_UP,
  checkRingPlaneCrossing,
  clamp,
  computeLeadPosition,
  expDamp,
  expDampFactor,
  safeNormalize,
  yawToHeadingDeg,
} from '../engine/MathUtils';
import type { PoolManager } from '../engine/PoolManager';
import type {
  FlightBoundaryResult,
  GameSettings,
  HeavySpellId,
  PlayerInputFrame,
  StoneRingData,
} from '../types/game';
import {
  type BarrierRig,
  type PlayerModelRig,
  createAegisBarrierRig,
  createMagicCircleTexture,
  createPlayerWitchModel,
  disposeObjectHierarchy,
} from '../world/ProceduralModels';
import { BroomTrail } from '../world/BroomTrail';
import type { EnemyEntity } from './EnemyManager';
import {
  type BarrelRollComponents,
  type TowerCollisionResult,
  applyArenaBoundaryInto,
  clampPitch,
  computeBarrelRollComponentsInto,
  computeSpeedLineIntensity,
  computeTargetBankAngle,
  computeTargetFov,
  resolveTowerCollisionInto,
} from './flightPhysics';

export interface PlayerTelemetry {
  speed: number;
  altitude: number;
  headingDeg: number;
  pitchDeg: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  stamina: number;
  maxStamina: number;
  isBoosting: boolean;
  isRolling: boolean;
  isInvulnerable: boolean;
  rollCooldownRemaining: number;
  rollCooldownMax: number;
  ringBoostTimer: number;
  ringsPassed: number;
  boundaryWarning: boolean;
  boundaryProximity: number;
  speedLineIntensity: number;
  boltCooldown: number;
  homingCooldown: number;
  lanceCooldown: number;
  lanceCooldownMax: number;
  lanceChargeProgress: number;
  barrierActive: boolean;
  barrierCooldown: number;
  barrierJustGuardWindow: boolean;
  reticleSpread: number;
}

export interface PlayerSpellCallbacks {
  onFireBolt: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onFireSpread: (
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    right: THREE.Vector3,
  ) => void;
  onFireHoming: (
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    targetEnemyId: number | null,
  ) => void;
  onFireLance: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onFireMeteor: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onLanceChargeStart?: (duration: number) => void;
  onBarrierOpen?: () => void;
  onBarrelRoll?: () => void;
  onBlink?: () => void;
}

export class PlayerController {
  private readonly scene: THREE.Scene;
  private readonly rig: PlayerModelRig;
  private readonly barrierRig: BarrierRig;
  private readonly broomTrail: BroomTrail;
  private readonly lanceChargeMesh: THREE.Mesh;
  private readonly lanceChargeMat: THREE.MeshBasicMaterial;

  // Spatial state (pre-allocated, zero GC)
  public readonly position = new THREE.Vector3();
  private readonly prevPosition = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  public readonly forwardDir = new THREE.Vector3(0, 0, -1);
  public readonly rightDir = new THREE.Vector3(1, 0, 0);
  public readonly upDir = new THREE.Vector3(0, 1, 0);
  private readonly targetVelocity = new THREE.Vector3();
  private readonly rollVelocity = new THREE.Vector3();
  private readonly muzzlePos = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3(0, 0, -1);
  private readonly broomTailPos = new THREE.Vector3();
  private readonly blinkStartPos = new THREE.Vector3();
  private readonly blinkDir = new THREE.Vector3();
  private readonly blinkParticlePos = new THREE.Vector3();
  private readonly boundaryScratch: FlightBoundaryResult = {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    warning: false,
    proximity: 0,
  };
  private readonly towerScratch: TowerCollisionResult = {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
  };
  private readonly rollComponentsScratch: BarrelRollComponents = {
    forwardSpeed: 0,
    lateralSpeed: 0,
  };

  // Camera follow state
  private readonly cameraPos = new THREE.Vector3();
  private readonly cameraLookTarget = new THREE.Vector3();
  private currentFov: number = CAMERA_CONFIG.FOV_MIN;
  private shakeTrauma = 0;
  private shakeClock = 0;

  // Attitude & banking
  private yaw: number = ARENA_CONFIG.SPAWN_YAW;
  private pitch: number = ARENA_CONFIG.SPAWN_PITCH;
  private bankAngle = 0;
  private smoothedMouseTurn = 0;
  private hoverClock = 0;

  // Roll / Blink & boost state
  private rollTimer = 0;
  private rollDirection = 0;
  private rollForwardSpeed = 0;
  private rollCooldown = 0;
  private activeMobilityCooldownMax: number = FLIGHT_CONFIG.ROLL_COOLDOWN;
  private iFrameTimer = 0;
  private isBoosting = false;
  private ringBoostTimer = 0;
  private ringsPassed = 0;

  // Spell cooldowns & barrier state
  private boltCooldown = 0;
  private homingCooldown = 0;
  private lanceCooldown = 0;
  private activeHeavyCooldownMax: number = MAGIC_CONFIG.LANCE_COOLDOWN;
  private activeChargeSpell: HeavySpellId = 'LANCE';
  private activeChargeDuration: number = MAGIC_CONFIG.LANCE_CHARGE_TIME;
  private lanceChargeTimer = 0;
  private barrierActive = false;
  private barrierElapsed = 0;
  private barrierCooldown = 0;
  private reticleSpread = 0;

  // Resources
  private hp: number = RESOURCE_CONFIG.MAX_HP;
  private mp: number = RESOURCE_CONFIG.MAX_MP;
  private stamina: number = RESOURCE_CONFIG.MAX_STAMINA;
  private staminaRegenDelay = 0;
  private mpRegenDelay = 0;

  // Boundary feedback
  private boundaryWarning = false;
  private boundaryProximity = 0;

  // Reusable telemetry snapshot
  private readonly telemetry: PlayerTelemetry = {
    speed: 0,
    altitude: ARENA_CONFIG.SPAWN_Y,
    headingDeg: 0,
    pitchDeg: 0,
    hp: RESOURCE_CONFIG.MAX_HP,
    maxHp: RESOURCE_CONFIG.MAX_HP,
    mp: RESOURCE_CONFIG.MAX_MP,
    maxMp: RESOURCE_CONFIG.MAX_MP,
    stamina: RESOURCE_CONFIG.MAX_STAMINA,
    maxStamina: RESOURCE_CONFIG.MAX_STAMINA,
    isBoosting: false,
    isRolling: false,
    isInvulnerable: false,
    rollCooldownRemaining: 0,
    rollCooldownMax: FLIGHT_CONFIG.ROLL_COOLDOWN,
    ringBoostTimer: 0,
    ringsPassed: 0,
    boundaryWarning: false,
    boundaryProximity: 0,
    speedLineIntensity: 0,
    boltCooldown: 0,
    homingCooldown: 0,
    lanceCooldown: 0,
    lanceCooldownMax: MAGIC_CONFIG.LANCE_COOLDOWN,
    lanceChargeProgress: 0,
    barrierActive: false,
    barrierCooldown: 0,
    barrierJustGuardWindow: false,
    reticleSpread: 0,
  };

  public constructor(scene: THREE.Scene, quality: GameSettings['quality'] = 'HIGH') {
    this.scene = scene;
    this.rig = createPlayerWitchModel();
    this.scene.add(this.rig.root);

    this.barrierRig = createAegisBarrierRig(MAGIC_CONFIG.BARRIER_RADIUS);
    this.rig.root.add(this.barrierRig.group);

    this.broomTrail = new BroomTrail(this.scene, quality);

    const chargeTex = createMagicCircleTexture('#38e4ff', '#fef08a');
    this.lanceChargeMat = new THREE.MeshBasicMaterial({
      map: chargeTex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.lanceChargeMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 3.8),
      this.lanceChargeMat,
    );
    this.lanceChargeMesh.position.set(0.32, 0.25, -2.5);
    this.lanceChargeMesh.visible = false;
    this.rig.root.add(this.lanceChargeMesh);

    this.resetToSpawn();
  }

  public setQuality(quality: GameSettings['quality']): void {
    this.broomTrail.setQuality(quality);
  }

  public getOrientation(): THREE.Quaternion {
    return this.orientation;
  }

  public resetToSpawn(): void {
    this.position.set(ARENA_CONFIG.SPAWN_X, ARENA_CONFIG.SPAWN_Y, ARENA_CONFIG.SPAWN_Z);
    this.prevPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.rollVelocity.set(0, 0, 0);
    this.yaw = ARENA_CONFIG.SPAWN_YAW;
    this.pitch = ARENA_CONFIG.SPAWN_PITCH;
    this.bankAngle = 0;
    this.smoothedMouseTurn = 0;
    this.rollTimer = 0;
    this.rollDirection = 0;
    this.rollForwardSpeed = 0;
    this.rollCooldown = 0;
    this.iFrameTimer = 0;
    this.isBoosting = false;
    this.ringBoostTimer = 0;
    this.ringsPassed = 0;
    this.boltCooldown = 0;
    this.homingCooldown = 0;
    this.lanceCooldown = 0;
    this.lanceChargeTimer = 0;
    this.barrierActive = false;
    this.barrierElapsed = 0;
    this.barrierCooldown = 0;
    this.reticleSpread = 0;
    this.hp = RESOURCE_CONFIG.MAX_HP;
    this.mp = RESOURCE_CONFIG.MAX_MP;
    this.stamina = RESOURCE_CONFIG.MAX_STAMINA;
    this.staminaRegenDelay = 0;
    this.mpRegenDelay = 0;
    this.boundaryWarning = false;
    this.boundaryProximity = 0;
    this.shakeTrauma = 0;
    this.currentFov = CAMERA_CONFIG.FOV_MIN;

    this.barrierRig.group.visible = false;
    this.lanceChargeMesh.visible = false;

    this.updateOrientationVectors();
    this.syncModelTransform(0, 0);
    this.computeBroomTailPos(this.broomTailPos);
    this.broomTrail.reset(this.broomTailPos);
    this.snapCameraRig();
  }

  public snapCameraRig(camera?: THREE.PerspectiveCamera): void {
    this.updateOrientationVectors();
    this.computeDesiredCameraPos(this.cameraPos);
    this.computeDesiredLookTarget(this.cameraLookTarget);
    if (camera) {
      camera.position.copy(this.cameraPos);
      camera.up.copy(WORLD_UP);
      camera.lookAt(this.cameraLookTarget);
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }
  }

  public addCameraShake(amount: number): void {
    this.shakeTrauma = clamp(this.shakeTrauma + amount, 0, 1);
  }

  public isInvulnerable(): boolean {
    return this.iFrameTimer > 0;
  }

  public isBarrierActive(): boolean {
    return this.barrierActive;
  }

  public getBarrierElapsed(): number {
    return this.barrierElapsed;
  }

  public getHp(): number {
    return this.hp;
  }

  public takeDamage(amount: number, guarded = false): boolean {
    if (amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    this.addCameraShake(guarded ? 0.18 : 0.38);
    return this.hp <= 0;
  }

  public heal(amount: number): void {
    this.hp = Math.min(RESOURCE_CONFIG.MAX_HP, this.hp + amount);
  }

  public onJustGuardSuccess(): void {
    this.mp = Math.min(RESOURCE_CONFIG.MAX_MP, this.mp + RESOURCE_CONFIG.JUST_GUARD_MP_GAIN);
    this.addCameraShake(0.42);
  }

  public getYaw(): number {
    return this.yaw;
  }

  public cancelActiveSpells(): void {
    this.lanceChargeTimer = 0;
    this.lanceChargeMesh.visible = false;
    this.barrierActive = false;
    this.barrierElapsed = 0;
    this.barrierRig.group.visible = false;
  }

  public updateHover(dt: number, camera?: THREE.PerspectiveCamera): void {
    this.hoverClock += dt;
    const hoverOffset = Math.sin(this.hoverClock * 2.4) * 0.45;
    this.rig.root.position.set(
      this.position.x,
      this.position.y + hoverOffset,
      this.position.z,
    );
    this.updateOrientationVectors();
    this.rig.root.quaternion.copy(this.orientation);
    this.rig.bankGroup.rotation.z = Math.sin(this.hoverClock * 1.3) * 0.04;
    this.barrierRig.group.visible = false;
    this.lanceChargeMesh.visible = false;
    this.animateRigDetails(dt, 4);

    if (camera) {
      this.updateCamera(dt, camera, 0);
      this.computeBroomTailPos(this.broomTailPos);
      this.broomTrail.update(dt, this.broomTailPos, camera.position, 0, false);
    }
  }

  public updatePlaying(
    dt: number,
    input: PlayerInputFrame,
    settings: GameSettings,
    stoneRings: readonly StoneRingData[],
    onRingPassed: (ringId: number) => void,
    camera: THREE.PerspectiveCamera,
    lockedEnemy: EnemyEntity | null,
    pools: PoolManager,
    spellCallbacks: PlayerSpellCallbacks,
  ): void {
    this.hoverClock += dt;
    this.prevPosition.copy(this.position);

    const loadout = settings.loadout;
    this.activeMobilityCooldownMax =
      loadout.mobility === 'BLINK'
        ? FLIGHT_CONFIG.BLINK_COOLDOWN
        : FLIGHT_CONFIG.ROLL_COOLDOWN;
    this.activeHeavyCooldownMax =
      loadout.heavy === 'METEOR'
        ? MAGIC_CONFIG.METEOR_COOLDOWN
        : MAGIC_CONFIG.LANCE_COOLDOWN;

    // 1. Look orientation (mouse + Gamepad right-stick angular rate)
    const mouseSens = FLIGHT_CONFIG.MOUSE_SENSITIVITY_BASE * settings.mouseSensitivity;
    const stickYawDelta =
      input.lookRateX *
      FLIGHT_CONFIG.GAMEPAD_YAW_RATE_BASE *
      settings.gamepadSensitivity *
      dt;
    const stickPitchDelta =
      input.lookRateY *
      FLIGHT_CONFIG.GAMEPAD_PITCH_RATE_BASE *
      settings.gamepadSensitivity *
      dt;

    const totalYawDelta = input.mouseDeltaX * mouseSens + stickYawDelta;
    const totalPitchDelta = input.mouseDeltaY * mouseSens + stickPitchDelta;

    this.yaw -= totalYawDelta;
    const pitchSign = settings.invertY ? 1 : -1;
    this.pitch = clampPitch(this.pitch + pitchSign * totalPitchDelta);
    this.updateOrientationVectors();

    const instTurnRate = dt > 1e-5 ? clamp(totalYawDelta / dt, -2.5, 2.5) : 0;
    this.smoothedMouseTurn = expDamp(this.smoothedMouseTurn, instTurnRate, 10, dt);

    // 2. Cooldowns & timers
    if (this.rollCooldown > 0) this.rollCooldown = Math.max(0, this.rollCooldown - dt);
    if (this.iFrameTimer > 0) this.iFrameTimer = Math.max(0, this.iFrameTimer - dt);
    if (this.ringBoostTimer > 0) this.ringBoostTimer = Math.max(0, this.ringBoostTimer - dt);
    if (this.boltCooldown > 0) this.boltCooldown = Math.max(0, this.boltCooldown - dt);
    if (this.homingCooldown > 0) this.homingCooldown = Math.max(0, this.homingCooldown - dt);
    if (this.lanceCooldown > 0) this.lanceCooldown = Math.max(0, this.lanceCooldown - dt);
    if (this.barrierCooldown > 0) this.barrierCooldown = Math.max(0, this.barrierCooldown - dt);
    this.reticleSpread = expDamp(this.reticleSpread, 0, 12, dt);

    // 3. Mobility Skill Trigger (Barrel Roll vs Astral Blink on Q/E or LB/RB)
    const wantsRollLeft = input.rollLeftPressed;
    const wantsRollRight = input.rollRightPressed;
    if ((wantsRollLeft || wantsRollRight) && this.rollCooldown <= 0) {
      if (
        loadout.mobility === 'BLINK' &&
        this.stamina >= FLIGHT_CONFIG.BLINK_STAMINA_COST
      ) {
        this.performAstralBlink(input, wantsRollLeft, wantsRollRight, pools, spellCallbacks);
      } else if (
        loadout.mobility === 'ROLL' &&
        this.rollTimer <= 0 &&
        this.stamina >= FLIGHT_CONFIG.ROLL_STAMINA_COST
      ) {
        this.stamina -= FLIGHT_CONFIG.ROLL_STAMINA_COST;
        this.staminaRegenDelay = RESOURCE_CONFIG.STAMINA_REGEN_DELAY;
        this.rollDirection = wantsRollLeft ? -1 : 1;
        this.rollForwardSpeed = Math.max(0, this.velocity.dot(this.forwardDir));
        this.rollTimer = FLIGHT_CONFIG.ROLL_DURATION;
        this.iFrameTimer = FLIGHT_CONFIG.ROLL_IFRAME_DURATION;
        this.rollCooldown = FLIGHT_CONFIG.ROLL_COOLDOWN;
        this.rollVelocity.copy(this.rightDir);
        this.addCameraShake(0.26);
        spellCallbacks.onBarrelRoll?.();
      }
    }

    // 4. Boost & Stamina Consumption
    const hasMoveInput =
      input.forward !== 0 || input.strafe !== 0 || input.vertical !== 0;
    this.isBoosting =
      input.boost && hasMoveInput && this.stamina > 0.5 && this.rollTimer <= 0;

    if (this.isBoosting) {
      this.stamina = Math.max(
        0,
        this.stamina - FLIGHT_CONFIG.BOOST_STAMINA_COST_PER_SEC * dt,
      );
      this.staminaRegenDelay = RESOURCE_CONFIG.STAMINA_REGEN_DELAY;
    }

    // 5. Compute Desired Flight Velocity
    if (this.rollTimer > 0) {
      this.rollTimer = Math.max(0, this.rollTimer - dt);
      const rollRatio = this.rollTimer / FLIGHT_CONFIG.ROLL_DURATION;
      const rollParts = computeBarrelRollComponentsInto(
        this.rollForwardSpeed,
        this.rollDirection,
        rollRatio,
        this.rollComponentsScratch,
      );
      this.targetVelocity
        .copy(this.forwardDir)
        .multiplyScalar(rollParts.forwardSpeed)
        .addScaledVector(this.rollVelocity, rollParts.lateralSpeed);
      this.velocity.lerp(this.targetVelocity, expDampFactor(18, dt));
    } else if (!hasMoveInput && this.ringBoostTimer <= 0) {
      this.velocity.multiplyScalar(Math.exp(-FLIGHT_CONFIG.HOVER_DRAG * dt));
      if (this.velocity.lengthSq() < 0.01) {
        this.velocity.set(0, 0, 0);
      }
    } else {
      this.targetVelocity.set(0, 0, 0);

      if (input.forward > 0 || (this.ringBoostTimer > 0 && input.forward >= 0)) {
        const fwdSpeed =
          this.ringBoostTimer > 0
            ? FLIGHT_CONFIG.RING_BOOST_SPEED
            : this.isBoosting
              ? FLIGHT_CONFIG.BOOST_SPEED
              : FLIGHT_CONFIG.CRUISE_SPEED;
        const fwdScale = input.forward > 0 ? input.forward : 0.78;
        this.targetVelocity.addScaledVector(this.forwardDir, fwdSpeed * fwdScale);
      } else if (input.forward < 0) {
        this.targetVelocity.addScaledVector(
          this.forwardDir,
          FLIGHT_CONFIG.BACK_STRAFE_SPEED * input.forward,
        );
      }

      if (input.strafe !== 0) {
        const strafeSpeed = this.isBoosting
          ? FLIGHT_CONFIG.BACK_STRAFE_SPEED * 1.45
          : FLIGHT_CONFIG.BACK_STRAFE_SPEED;
        this.targetVelocity.addScaledVector(this.rightDir, strafeSpeed * input.strafe);
      }

      if (input.vertical !== 0) {
        const vertSpeed = this.isBoosting
          ? FLIGHT_CONFIG.VERTICAL_SPEED * 1.3
          : FLIGHT_CONFIG.VERTICAL_SPEED;
        this.targetVelocity.addScaledVector(WORLD_UP, vertSpeed * input.vertical);
      }

      _tmpVec1.copy(this.targetVelocity).sub(this.velocity);
      const diffLen = _tmpVec1.length();
      const maxDeltaV =
        (this.isBoosting || this.ringBoostTimer > 0
          ? FLIGHT_CONFIG.ACCELERATION * 1.6
          : FLIGHT_CONFIG.ACCELERATION) * dt;
      if (diffLen <= maxDeltaV) {
        this.velocity.copy(this.targetVelocity);
      } else if (diffLen > 1e-6) {
        this.velocity.addScaledVector(_tmpVec1, maxDeltaV / diffLen);
      }
    }

    // 6. Position integration
    this.position.addScaledVector(this.velocity, dt);

    // 7. Stone Arcane Ring Gate Pass-Through
    for (let i = 0; i < stoneRings.length; i++) {
      const ring = stoneRings[i];
      if (ring.cooldown > 0) continue;
      _tmpVec2.set(ring.x, ring.y, ring.z);
      _tmpVec3.set(ring.normalX, ring.normalY, ring.normalZ);
      if (
        checkRingPlaneCrossing(
          this.prevPosition,
          this.position,
          _tmpVec2,
          _tmpVec3,
          ring.radius,
        )
      ) {
        this.stamina = RESOURCE_CONFIG.MAX_STAMINA;
        this.staminaRegenDelay = 0;
        this.ringBoostTimer = FLIGHT_CONFIG.RING_BOOST_DURATION;
        this.ringsPassed += 1;
        this.velocity.copy(this.forwardDir).multiplyScalar(FLIGHT_CONFIG.RING_BOOST_IMPULSE);
        this.addCameraShake(0.36);
        onRingPassed(ring.id);
      }
    }

    // 8. Arena Boundary Containment & Central Tower Deflection (Zero-GC)
    const bounded = applyArenaBoundaryInto(
      this.position.x,
      this.position.y,
      this.position.z,
      this.velocity.x,
      this.velocity.y,
      this.velocity.z,
      dt,
      this.boundaryScratch,
    );
    this.boundaryWarning = bounded.warning;
    this.boundaryProximity = bounded.proximity;

    const deflected = resolveTowerCollisionInto(
      bounded.x,
      bounded.y,
      bounded.z,
      bounded.vx,
      bounded.vy,
      bounded.vz,
      this.towerScratch,
    );
    this.position.set(deflected.x, deflected.y, deflected.z);
    this.velocity.set(deflected.vx, deflected.vy, deflected.vz);

    // 9. Magic Abilities (Loadout-driven Primary, Homing, Heavy, Barrier)
    this.updateSpells(dt, input, settings, lockedEnemy, pools, spellCallbacks);

    // 10. Resource Regeneration
    if (this.staminaRegenDelay > 0) {
      this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - dt);
    } else if (this.stamina < RESOURCE_CONFIG.MAX_STAMINA) {
      this.stamina = Math.min(
        RESOURCE_CONFIG.MAX_STAMINA,
        this.stamina + RESOURCE_CONFIG.STAMINA_REGEN_RATE * dt,
      );
    }

    if (this.mpRegenDelay > 0) {
      this.mpRegenDelay = Math.max(0, this.mpRegenDelay - dt);
    } else if (!this.barrierActive && this.mp < RESOURCE_CONFIG.MAX_MP) {
      this.mp = Math.min(
        RESOURCE_CONFIG.MAX_MP,
        this.mp + RESOURCE_CONFIG.MP_REGEN_RATE * dt,
      );
    }

    // 11. Banking & Visual Rig Update
    const speed = this.velocity.length();
    const targetBank = computeTargetBankAngle(this.smoothedMouseTurn, input.strafe);
    this.bankAngle = expDamp(
      this.bankAngle,
      targetBank,
      FLIGHT_CONFIG.BANK_DAMP_LAMBDA,
      dt,
    );

    this.syncModelTransform(dt, speed);
    this.updateCamera(dt, camera, speed);
    this.computeBroomTailPos(this.broomTailPos);
    this.broomTrail.update(
      dt,
      this.broomTailPos,
      camera.position,
      speed,
      this.isBoosting || this.ringBoostTimer > 0,
    );
  }

  /**
   * Mobility 2: Astral Blink — instant 30m spatial warp along input direction (step-clamped so
   * it never tunnels through central tower or arena walls), with 2 afterimage circles + cyan trail.
   */
  private performAstralBlink(
    input: PlayerInputFrame,
    wantsLeft: boolean,
    wantsRight: boolean,
    pools: PoolManager,
    callbacks: PlayerSpellCallbacks,
  ): void {
    this.stamina -= FLIGHT_CONFIG.BLINK_STAMINA_COST;
    this.staminaRegenDelay = RESOURCE_CONFIG.STAMINA_REGEN_DELAY;
    this.iFrameTimer = FLIGHT_CONFIG.BLINK_IFRAME_DURATION;
    this.rollCooldown = FLIGHT_CONFIG.BLINK_COOLDOWN;

    this.blinkStartPos.copy(this.position);

    // Determine blink vector: explicit movement input if held, otherwise Q/E lateral or forward
    this.blinkDir.set(0, 0, 0);
    if (input.forward !== 0 || input.strafe !== 0 || input.vertical !== 0) {
      this.blinkDir
        .addScaledVector(this.forwardDir, input.forward)
        .addScaledVector(this.rightDir, input.strafe)
        .addScaledVector(WORLD_UP, input.vertical);
    } else if (wantsLeft && !wantsRight) {
      this.blinkDir.copy(this.rightDir).negate();
    } else if (wantsRight && !wantsLeft) {
      this.blinkDir.copy(this.rightDir);
    } else {
      this.blinkDir.copy(this.forwardDir);
    }
    safeNormalize(this.blinkDir, this.forwardDir);

    // Spawn departure afterimage magic circle
    pools.spawnMagicCircle(
      this.blinkStartPos,
      this.orientation,
      WORLD_COLORS.BLINK_TRAIL,
      2.0,
      7.2,
      0.42,
      5.5,
    );

    // Step-integrate 30m warp across 5 substeps with boundary + tower checks (Zero-GC, zero clipping)
    const steps = 5;
    const stepLen = FLIGHT_CONFIG.BLINK_DISTANCE / steps;
    let curX = this.position.x;
    let curY = this.position.y;
    let curZ = this.position.z;

    for (let s = 1; s <= steps; s++) {
      curX += this.blinkDir.x * stepLen;
      curY += this.blinkDir.y * stepLen;
      curZ += this.blinkDir.z * stepLen;

      const b = applyArenaBoundaryInto(curX, curY, curZ, 0, 0, 0, 0.016, this.boundaryScratch);
      const t = resolveTowerCollisionInto(b.x, b.y, b.z, 0, 0, 0, this.towerScratch);
      const hitTower =
        Math.abs(t.x - b.x) > 1e-4 || Math.abs(t.z - b.z) > 1e-4;
      curX = t.x;
      curY = t.y;
      curZ = t.z;

      this.blinkParticlePos.set(curX, curY, curZ);
      pools.spawnExplosion(this.blinkParticlePos, WORLD_COLORS.BLINK_TRAIL, 4, 14, 0.75, 0.34);
      if (hitTower) {
        break;
      }
    }

    this.position.set(curX, curY, curZ);
    this.prevPosition.copy(this.blinkStartPos);

    // Spawn arrival afterimage magic circle & brief FOV kick
    pools.spawnMagicCircle(
      this.position,
      this.orientation,
      WORLD_COLORS.BLINK_TRAIL,
      1.6,
      6.4,
      0.38,
      -5.5,
    );
    this.currentFov = Math.min(CAMERA_CONFIG.FOV_MAX + 6, this.currentFov + 8);
    this.addCameraShake(0.24);
    callbacks.onBlink?.();
  }

  private updateSpells(
    dt: number,
    input: PlayerInputFrame,
    settings: GameSettings,
    lockedEnemy: EnemyEntity | null,
    pools: PoolManager,
    callbacks: PlayerSpellCallbacks,
  ): void {
    const loadout = settings.loadout;

    this.muzzlePos
      .copy(this.position)
      .addScaledVector(this.forwardDir, 1.8)
      .addScaledVector(this.rightDir, 0.42)
      .addScaledVector(this.upDir, 0.28);

    // --- Magic 4: Aegis Barrier (RMB / LT hold) ---
    if (input.barrierHeld) {
      if (!this.barrierActive) {
        if (
          this.barrierCooldown <= 0 &&
          this.mp >= MAGIC_CONFIG.BARRIER_ACTIVATE_MP_COST
        ) {
          this.mp -= MAGIC_CONFIG.BARRIER_ACTIVATE_MP_COST;
          this.mpRegenDelay = RESOURCE_CONFIG.MP_REGEN_DELAY;
          this.barrierActive = true;
          this.barrierElapsed = 0;
          callbacks.onBarrierOpen?.();
        }
      } else {
        this.barrierElapsed += dt;
        this.mp = Math.max(0, this.mp - MAGIC_CONFIG.BARRIER_DRAIN_MP_PER_SEC * dt);
        this.mpRegenDelay = RESOURCE_CONFIG.MP_REGEN_DELAY;
        if (this.mp <= 0.1) {
          this.barrierActive = false;
          this.barrierCooldown = MAGIC_CONFIG.BARRIER_COOLDOWN;
        }
      }
    } else if (this.barrierActive) {
      this.barrierActive = false;
      this.barrierCooldown = MAGIC_CONFIG.BARRIER_COOLDOWN;
    }

    // Visual update for Fresnel Hex Energy Shield Aegis Barrier (Zero-GC uniform update)
    this.barrierRig.group.visible = this.barrierActive;
    if (this.barrierActive) {
      const inJustWindow = this.barrierElapsed <= MAGIC_CONFIG.BARRIER_JUST_GUARD_WINDOW;
      this.barrierRig.shellMesh.rotation.y += 1.4 * dt;
      this.barrierRig.sealMesh.rotation.z -= 3.2 * dt;
      this.barrierRig.shellMaterial.uniforms.uTime.value = this.hoverClock;
      this.barrierRig.shellMaterial.uniforms.uHighlight.value = inJustWindow ? 1.0 : 0.0;
      this.barrierRig.sealMaterial.opacity = inJustWindow ? 0.95 : 0.72;
    }

    // --- Heavy Spell: Starlight Lance OR Meteor Flare (R/2 or Y) ---
    const heavyMpCost =
      loadout.heavy === 'METEOR'
        ? MAGIC_CONFIG.METEOR_MP_COST
        : MAGIC_CONFIG.LANCE_MP_COST;
    const heavyChargeDur =
      loadout.heavy === 'METEOR'
        ? MAGIC_CONFIG.METEOR_CHARGE_TIME
        : MAGIC_CONFIG.LANCE_CHARGE_TIME;

    if (
      input.lancePressed &&
      this.lanceCooldown <= 0 &&
      this.lanceChargeTimer <= 0 &&
      this.mp >= heavyMpCost
    ) {
      this.mp -= heavyMpCost;
      this.mpRegenDelay = RESOURCE_CONFIG.MP_REGEN_DELAY;
      this.activeChargeSpell = loadout.heavy;
      this.activeChargeDuration = heavyChargeDur;
      this.lanceChargeTimer = heavyChargeDur;
      this.lanceChargeMat.color.setHex(
        loadout.heavy === 'METEOR'
          ? WORLD_COLORS.PLAYER_METEOR
          : WORLD_COLORS.PLAYER_LANCE,
      );
      callbacks.onLanceChargeStart?.(heavyChargeDur);
    }

    if (this.lanceChargeTimer > 0) {
      this.lanceChargeTimer -= dt;
      const progress = clamp(
        1 - this.lanceChargeTimer / this.activeChargeDuration,
        0,
        1,
      );
      this.lanceChargeMesh.visible = true;
      this.lanceChargeMesh.scale.setScalar(0.35 + progress * 1.15);
      this.lanceChargeMesh.rotation.z += (4 + progress * 8) * dt;

      if (this.lanceChargeTimer <= 0) {
        this.lanceChargeTimer = 0;
        this.lanceChargeMesh.visible = false;
        this.lanceCooldown =
          this.activeChargeSpell === 'METEOR'
            ? MAGIC_CONFIG.METEOR_COOLDOWN
            : MAGIC_CONFIG.LANCE_COOLDOWN;
        this.reticleSpread = 1.4;
        this.addCameraShake(0.24);

        const isMeteor = this.activeChargeSpell === 'METEOR';
        this.computeAimDirection(
          lockedEnemy,
          isMeteor,
          MAGIC_CONFIG.BOLT_SOFT_LOCK_MAX_ANGLE_RAD,
          isMeteor ? MAGIC_CONFIG.METEOR_SPEED : MAGIC_CONFIG.BOLT_SPEED,
        );
        const spellColor = isMeteor
          ? WORLD_COLORS.PLAYER_METEOR
          : WORLD_COLORS.PLAYER_LANCE;
        pools.spawnMagicCircle(
          this.muzzlePos,
          this.orientation,
          spellColor,
          2.0,
          7.5,
          0.42,
          5.0,
        );
        pools.spawnExplosion(this.muzzlePos, spellColor, 14, 18, 0.78, 0.28);
        if (isMeteor) {
          callbacks.onFireMeteor(this.muzzlePos, this.aimDir);
        } else {
          callbacks.onFireLance(this.muzzlePos, this.aimDir);
        }
      }
    } else {
      this.lanceChargeMesh.visible = false;
    }

    // --- Magic 2: Homing Missiles (F/1 or X) ---
    if (
      input.homingPressed &&
      this.homingCooldown <= 0 &&
      this.mp >= MAGIC_CONFIG.HOMING_MP_COST
    ) {
      this.mp -= MAGIC_CONFIG.HOMING_MP_COST;
      this.mpRegenDelay = RESOURCE_CONFIG.MP_REGEN_DELAY;
      this.homingCooldown = MAGIC_CONFIG.HOMING_COOLDOWN;
      this.reticleSpread = 0.9;
      this.addCameraShake(0.18);

      pools.spawnMagicCircle(
        this.muzzlePos,
        this.orientation,
        WORLD_COLORS.PLAYER_HOMING,
        1.4,
        4.6,
        0.35,
        4.2,
      );
      pools.spawnExplosion(this.muzzlePos, WORLD_COLORS.PLAYER_HOMING, 8, 14, 0.56, 0.24);
      callbacks.onFireHoming(
        this.muzzlePos,
        this.forwardDir,
        this.rightDir,
        this.upDir,
        lockedEnemy ? lockedEnemy.id : null,
      );
    }

    // --- Primary Spell: Magic Bolt OR Stardust Spread (LMB / RT) ---
    const isSpread = loadout.primary === 'SPREAD';
    const primaryMpCost = isSpread
      ? MAGIC_CONFIG.SPREAD_MP_COST
      : MAGIC_CONFIG.BOLT_MP_COST;
    const primaryCd = isSpread
      ? MAGIC_CONFIG.SPREAD_COOLDOWN
      : MAGIC_CONFIG.BOLT_COOLDOWN;

    if (
      (input.primaryFireHeld || input.primaryFirePressed) &&
      this.boltCooldown <= 0 &&
      this.lanceChargeTimer <= 0 &&
      this.mp >= primaryMpCost
    ) {
      this.mp -= primaryMpCost;
      this.mpRegenDelay = RESOURCE_CONFIG.MP_REGEN_DELAY;
      this.boltCooldown = primaryCd;
      this.reticleSpread = Math.min(1.0, this.reticleSpread + (isSpread ? 0.58 : 0.42));

      this.computeAimDirection(
        lockedEnemy,
        true,
        MAGIC_CONFIG.BOLT_SOFT_LOCK_MAX_ANGLE_RAD,
        isSpread ? MAGIC_CONFIG.SPREAD_SPEED : MAGIC_CONFIG.BOLT_SPEED,
      );
      pools.spawnExplosion(
        this.muzzlePos,
        isSpread ? WORLD_COLORS.PLAYER_SPREAD : WORLD_COLORS.PLAYER_BOLT,
        isSpread ? 5 : 3,
        10,
        0.4,
        0.16,
      );
      if (isSpread) {
        callbacks.onFireSpread(this.muzzlePos, this.aimDir, this.rightDir);
      } else {
        callbacks.onFireBolt(this.muzzlePos, this.aimDir);
      }
    }
  }

  private computeAimDirection(
    lockedEnemy: EnemyEntity | null,
    useLead: boolean,
    maxAssistAngleRad: number,
    projSpeed: number = MAGIC_CONFIG.BOLT_SPEED,
  ): void {
    _tmpVec4.copy(this.cameraLookTarget).sub(this.cameraPos);
    safeNormalize(_tmpVec4, this.forwardDir);
    _tmpVec5.copy(this.cameraPos).addScaledVector(_tmpVec4, 180);

    this.aimDir.copy(_tmpVec5).sub(this.muzzlePos);
    safeNormalize(this.aimDir, this.forwardDir);

    if (!lockedEnemy) return;

    if (useLead) {
      computeLeadPosition(
        this.muzzlePos,
        lockedEnemy.position,
        lockedEnemy.velocity,
        projSpeed,
        _tmpVec5,
      );
    } else {
      _tmpVec5.copy(lockedEnemy.position);
    }

    _tmpVec4.copy(_tmpVec5).sub(this.muzzlePos);
    safeNormalize(_tmpVec4, this.aimDir);

    const dot = clamp(this.aimDir.dot(_tmpVec4), -1, 1);
    const angle = Math.acos(dot);
    if (angle <= maxAssistAngleRad) {
      this.aimDir.copy(_tmpVec4);
    } else if (angle > 1e-4 && angle < maxAssistAngleRad * 3.5) {
      const alpha = maxAssistAngleRad / angle;
      this.aimDir.lerp(_tmpVec4, alpha);
      safeNormalize(this.aimDir, this.forwardDir);
    }
  }

  public getTelemetry(): PlayerTelemetry {
    const speed = this.velocity.length();
    this.telemetry.speed = speed;
    this.telemetry.altitude = this.position.y;
    this.telemetry.headingDeg = yawToHeadingDeg(this.yaw);
    this.telemetry.pitchDeg = (this.pitch * 180) / Math.PI;
    this.telemetry.hp = this.hp;
    this.telemetry.mp = this.mp;
    this.telemetry.stamina = this.stamina;
    this.telemetry.isBoosting = this.isBoosting || this.ringBoostTimer > 0;
    this.telemetry.isRolling = this.rollTimer > 0;
    this.telemetry.isInvulnerable = this.iFrameTimer > 0;
    this.telemetry.rollCooldownRemaining = this.rollCooldown;
    this.telemetry.rollCooldownMax = this.activeMobilityCooldownMax;
    this.telemetry.ringBoostTimer = this.ringBoostTimer;
    this.telemetry.ringsPassed = this.ringsPassed;
    this.telemetry.boundaryWarning = this.boundaryWarning;
    this.telemetry.boundaryProximity = this.boundaryProximity;
    this.telemetry.speedLineIntensity = computeSpeedLineIntensity(speed);
    this.telemetry.boltCooldown = this.boltCooldown;
    this.telemetry.homingCooldown = this.homingCooldown;
    this.telemetry.lanceCooldown = this.lanceCooldown;
    this.telemetry.lanceCooldownMax = this.activeHeavyCooldownMax;
    this.telemetry.lanceChargeProgress =
      this.lanceChargeTimer > 0
        ? clamp(1 - this.lanceChargeTimer / this.activeChargeDuration, 0, 1)
        : 0;
    this.telemetry.barrierActive = this.barrierActive;
    this.telemetry.barrierCooldown = this.barrierCooldown;
    this.telemetry.barrierJustGuardWindow =
      this.barrierActive &&
      this.barrierElapsed <= MAGIC_CONFIG.BARRIER_JUST_GUARD_WINDOW;
    this.telemetry.reticleSpread = this.reticleSpread;
    return this.telemetry;
  }

  public dispose(): void {
    this.broomTrail.dispose();
    disposeObjectHierarchy(this.rig.root);
    this.scene.remove(this.rig.root);
  }

  private computeBroomTailPos(out: THREE.Vector3): void {
    out
      .copy(this.position)
      .addScaledVector(this.forwardDir, -2.25)
      .addScaledVector(this.upDir, -0.28);
  }

  private updateOrientationVectors(): void {
    _tmpEuler1.set(this.pitch, this.yaw, 0, 'YXZ');
    this.orientation.setFromEuler(_tmpEuler1);
    this.forwardDir.set(0, 0, -1).applyQuaternion(this.orientation).normalize();
    this.rightDir.set(1, 0, 0).applyQuaternion(this.orientation).normalize();
    this.upDir.set(0, 1, 0).applyQuaternion(this.orientation).normalize();
  }

  private syncModelTransform(dt: number, speed: number): void {
    this.rig.root.position.copy(this.position);
    this.rig.root.quaternion.copy(this.orientation);

    let rollSpin = 0;
    if (this.rollTimer > 0) {
      const progress = 1 - this.rollTimer / FLIGHT_CONFIG.ROLL_DURATION;
      rollSpin = -this.rollDirection * progress * Math.PI * 2;
    }
    this.rig.bankGroup.rotation.z = this.bankAngle + rollSpin;

    this.animateRigDetails(dt, speed);
  }

  private animateRigDetails(dt: number, speed: number): void {
    const speedRatio = clamp(speed / FLIGHT_CONFIG.BOOST_SPEED, 0, 1.2);
    const boosted = this.isBoosting || this.ringBoostTimer > 0;

    const flutter =
      Math.sin(this.hoverClock * (6 + speedRatio * 14)) * (0.04 + speedRatio * 0.08);
    this.rig.cloakPivot.rotation.x = 0.16 + speedRatio * 0.62 + flutter;

    const runeSpeed = boosted ? 4.8 : 1.6 + speedRatio * 1.4;
    this.rig.runeRing.rotation.z += runeSpeed * dt;
    this.rig.runeDisc.rotation.z -= runeSpeed * 0.75 * dt;

    const thrusterScaleZ = 0.35 + speedRatio * 1.35 + (boosted ? 0.65 : 0);
    const thrusterScaleXY = 0.7 + speedRatio * 0.45 + (boosted ? 0.25 : 0);
    this.rig.thrusterCore.scale.set(thrusterScaleXY, thrusterScaleXY, thrusterScaleZ);
    this.rig.thrusterMaterial.color.setHex(
      boosted ? WORLD_COLORS.RING_ACTIVE : WORLD_COLORS.BROOM_RUNE,
    );
    this.rig.thrusterMaterial.opacity = 0.3 + clamp(speedRatio * 0.55, 0, 0.65);

    this.rig.staffOrb.rotation.y += 2.2 * dt;
    this.rig.staffOrbMaterial.emissiveIntensity =
      this.lanceChargeTimer > 0 ? 3.2 : boosted ? 2.6 : 1.9 + speedRatio * 0.5;
  }

  private computeDesiredCameraPos(out: THREE.Vector3): void {
    out
      .copy(this.position)
      .addScaledVector(this.forwardDir, -CAMERA_CONFIG.OFFSET_BACK)
      .addScaledVector(this.upDir, CAMERA_CONFIG.OFFSET_UP)
      .addScaledVector(this.rightDir, CAMERA_CONFIG.OFFSET_RIGHT);
  }

  private computeDesiredLookTarget(out: THREE.Vector3): void {
    out
      .copy(this.position)
      .addScaledVector(this.forwardDir, CAMERA_CONFIG.LOOK_AHEAD_DIST)
      .addScaledVector(this.upDir, 0.85);
  }

  private updateCamera(
    dt: number,
    camera: THREE.PerspectiveCamera,
    speed: number,
  ): void {
    this.computeDesiredCameraPos(_tmpVec1);
    this.computeDesiredLookTarget(_tmpVec2);

    const followAlpha = expDampFactor(CAMERA_CONFIG.FOLLOW_DAMP_LAMBDA, dt);
    const lookAlpha = expDampFactor(CAMERA_CONFIG.FOLLOW_DAMP_LAMBDA * 1.5, dt);
    this.cameraPos.lerp(_tmpVec1, followAlpha);
    this.cameraLookTarget.lerp(_tmpVec2, lookAlpha);

    _tmpVec4.copy(this.cameraPos);
    if (this.shakeTrauma > 0.001) {
      this.shakeClock += dt * 42;
      const shakeMag = this.shakeTrauma * this.shakeTrauma * 0.55;
      _tmpVec4.addScaledVector(this.rightDir, Math.sin(this.shakeClock * 1.1) * shakeMag);
      _tmpVec4.addScaledVector(this.upDir, Math.cos(this.shakeClock * 1.45) * shakeMag);
      this.shakeTrauma = Math.max(0, this.shakeTrauma - CAMERA_CONFIG.SHAKE_DECAY * dt);
    }

    camera.position.copy(_tmpVec4);
    camera.up.copy(WORLD_UP);
    camera.lookAt(this.cameraLookTarget);

    const targetFov = computeTargetFov(speed);
    const nextFov = expDamp(
      this.currentFov,
      targetFov,
      CAMERA_CONFIG.FOV_DAMP_LAMBDA,
      dt,
    );
    if (Math.abs(nextFov - this.currentFov) > 0.02) {
      this.currentFov = nextFov;
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }
  }
}
