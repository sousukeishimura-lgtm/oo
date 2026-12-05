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
  type TowerCollisionResult,
  applyArenaBoundaryInto,
  clampPitch,
  computeBarrelRollComponents,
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
  lanceChargeProgress: number;
  barrierActive: boolean;
  barrierCooldown: number;
  barrierJustGuardWindow: boolean;
  reticleSpread: number;
}

export interface PlayerSpellCallbacks {
  onFireBolt: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onFireHoming: (
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    targetEnemyId: number | null,
  ) => void;
  onFireLance: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onLanceChargeStart?: () => void;
  onBarrierOpen?: () => void;
  onBarrelRoll?: () => void;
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

  // Roll & boost state
  private rollTimer = 0;
  private rollDirection = 0;
  private rollForwardSpeed = 0;
  private rollCooldown = 0;
  private iFrameTimer = 0;
  private isBoosting = false;
  private ringBoostTimer = 0;
  private ringsPassed = 0;

  // Spell cooldowns & barrier state
  private boltCooldown = 0;
  private homingCooldown = 0;
  private lanceCooldown = 0;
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

    // Attach Aegis Barrier visual shell (radius 3.2m) to player root
    this.barrierRig = createAegisBarrierRig(MAGIC_CONFIG.BARRIER_RADIUS);
    this.rig.root.add(this.barrierRig.group);

    // Zero-GC 20-segment camera-facing billboard Broom Ribbon Trail
    this.broomTrail = new BroomTrail(this.scene, quality);

    // Attach Starlight Lance casting circle directly ahead of staff
    const chargeTex = createMagicCircleTexture('#7dd3fc', '#fef08a');
    this.lanceChargeMat = new THREE.MeshBasicMaterial({
      map: chargeTex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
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

    // 1. Look orientation (YXZ Euler -> Quaternion, pitch clamped +-75 deg)
    const sens = FLIGHT_CONFIG.MOUSE_SENSITIVITY_BASE * settings.mouseSensitivity;
    this.yaw -= input.mouseDeltaX * sens;
    const pitchSign = settings.invertY ? 1 : -1;
    this.pitch = clampPitch(this.pitch + pitchSign * input.mouseDeltaY * sens);
    this.updateOrientationVectors();

    const instTurnRate = dt > 1e-5 ? clamp((input.mouseDeltaX * sens) / dt, -2.5, 2.5) : 0;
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

    // 3. Barrel Roll Dodge Trigger (Q = left, E = right)
    const wantsRollLeft = input.rollLeftPressed;
    const wantsRollRight = input.rollRightPressed;
    if (
      (wantsRollLeft || wantsRollRight) &&
      this.rollTimer <= 0 &&
      this.rollCooldown <= 0 &&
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
      const rollParts = computeBarrelRollComponents(
        this.rollForwardSpeed,
        this.rollDirection,
        rollRatio,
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

    // 9. Magic Abilities (Barrier, Bolt, Homing, Starlight Lance)
    this.updateSpells(dt, input, lockedEnemy, pools, spellCallbacks);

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

  private updateSpells(
    dt: number,
    input: PlayerInputFrame,
    lockedEnemy: EnemyEntity | null,
    pools: PoolManager,
    callbacks: PlayerSpellCallbacks,
  ): void {
    // Compute world muzzle position at right staff tip
    this.muzzlePos
      .copy(this.position)
      .addScaledVector(this.forwardDir, 1.8)
      .addScaledVector(this.rightDir, 0.42)
      .addScaledVector(this.upDir, 0.28);

    // --- Magic 4: Aegis Barrier (RMB hold) ---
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

    // Visual update for Aegis Barrier
    this.barrierRig.group.visible = this.barrierActive;
    if (this.barrierActive) {
      const inJustWindow = this.barrierElapsed <= MAGIC_CONFIG.BARRIER_JUST_GUARD_WINDOW;
      this.barrierRig.shellMesh.rotation.y += 1.4 * dt;
      this.barrierRig.sealMesh.rotation.z -= 3.2 * dt;
      this.barrierRig.shellMaterial.color.setHex(
        inJustWindow ? WORLD_COLORS.BARRIER_JUST_GUARD : WORLD_COLORS.BARRIER_COLOR,
      );
      this.barrierRig.shellMaterial.opacity = inJustWindow ? 0.42 : 0.22;
      this.barrierRig.sealMaterial.opacity = inJustWindow ? 0.95 : 0.72;
    }

    // --- Magic 3: Starlight Lance (R or 2, 0.55s cast -> 350m penetrating beam) ---
    if (
      input.lancePressed &&
      this.lanceCooldown <= 0 &&
      this.lanceChargeTimer <= 0 &&
      this.mp >= MAGIC_CONFIG.LANCE_MP_COST
    ) {
      this.mp -= MAGIC_CONFIG.LANCE_MP_COST;
      this.mpRegenDelay = RESOURCE_CONFIG.MP_REGEN_DELAY;
      this.lanceChargeTimer = MAGIC_CONFIG.LANCE_CHARGE_TIME;
      callbacks.onLanceChargeStart?.();
    }

    if (this.lanceChargeTimer > 0) {
      this.lanceChargeTimer -= dt;
      const progress = clamp(
        1 - this.lanceChargeTimer / MAGIC_CONFIG.LANCE_CHARGE_TIME,
        0,
        1,
      );
      this.lanceChargeMesh.visible = true;
      this.lanceChargeMesh.scale.setScalar(0.35 + progress * 1.15);
      this.lanceChargeMesh.rotation.z += (4 + progress * 8) * dt;

      if (this.lanceChargeTimer <= 0) {
        this.lanceChargeTimer = 0;
        this.lanceChargeMesh.visible = false;
        this.lanceCooldown = MAGIC_CONFIG.LANCE_COOLDOWN;
        this.reticleSpread = 1.4;
        this.addCameraShake(0.22);

        // Aim straight along reticle (with slight assist toward locked target if nearly aligned)
        this.computeAimDirection(lockedEnemy, false, MAGIC_CONFIG.BOLT_SOFT_LOCK_MAX_ANGLE_RAD);
        pools.spawnMagicCircle(
          this.muzzlePos,
          this.orientation,
          WORLD_COLORS.PLAYER_LANCE,
          2.0,
          7.5,
          0.42,
          5.0,
        );
        pools.spawnExplosion(this.muzzlePos, WORLD_COLORS.PLAYER_LANCE, 14, 18, 0.72, 0.28);
        callbacks.onFireLance(this.muzzlePos, this.aimDir);
      }
    } else {
      this.lanceChargeMesh.visible = false;
    }

    // --- Magic 2: Homing Missiles (F or 1, 4 missiles) ---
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

    // --- Magic 1: Magic Bolt (LMB tap/hold, rapid fire with up to 6 deg soft-lock assist) ---
    if (
      (input.primaryFireHeld || input.primaryFirePressed) &&
      this.boltCooldown <= 0 &&
      this.lanceChargeTimer <= 0 &&
      this.mp >= MAGIC_CONFIG.BOLT_MP_COST
    ) {
      this.mp -= MAGIC_CONFIG.BOLT_MP_COST;
      this.mpRegenDelay = RESOURCE_CONFIG.MP_REGEN_DELAY;
      this.boltCooldown = MAGIC_CONFIG.BOLT_COOLDOWN;
      this.reticleSpread = Math.min(1.0, this.reticleSpread + 0.42);

      this.computeAimDirection(lockedEnemy, true, MAGIC_CONFIG.BOLT_SOFT_LOCK_MAX_ANGLE_RAD);
      pools.spawnExplosion(this.muzzlePos, WORLD_COLORS.PLAYER_BOLT, 3, 9, 0.36, 0.16);
      callbacks.onFireBolt(this.muzzlePos, this.aimDir);
    }
  }

  /**
   * Computes projectile direction from muzzle toward camera crosshair point,
   * applying up to `maxAssistAngleRad` (6 deg) auto-aim toward the locked target's lead position.
   */
  private computeAimDirection(
    lockedEnemy: EnemyEntity | null,
    useLead: boolean,
    maxAssistAngleRad: number,
  ): void {
    // Baseline crosshair ray point 180m ahead of camera look direction
    _tmpVec4
      .copy(this.cameraLookTarget)
      .sub(this.cameraPos);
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
        MAGIC_CONFIG.BOLT_SPEED,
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
    this.telemetry.ringBoostTimer = this.ringBoostTimer;
    this.telemetry.ringsPassed = this.ringsPassed;
    this.telemetry.boundaryWarning = this.boundaryWarning;
    this.telemetry.boundaryProximity = this.boundaryProximity;
    this.telemetry.speedLineIntensity = computeSpeedLineIntensity(speed);
    this.telemetry.boltCooldown = this.boltCooldown;
    this.telemetry.homingCooldown = this.homingCooldown;
    this.telemetry.lanceCooldown = this.lanceCooldown;
    this.telemetry.lanceChargeProgress =
      this.lanceChargeTimer > 0
        ? clamp(1 - this.lanceChargeTimer / MAGIC_CONFIG.LANCE_CHARGE_TIME, 0, 1)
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
      this.lanceChargeTimer > 0 ? 3.2 : boosted ? 2.4 : 1.3 + speedRatio * 0.5;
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
