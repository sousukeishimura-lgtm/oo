import * as THREE from 'three';
import {
  ARENA_CONFIG,
  CAMERA_CONFIG,
  FLIGHT_CONFIG,
  RESOURCE_CONFIG,
  WORLD_COLORS,
} from '../config/constants';
import {
  _tmpEuler1,
  _tmpVec1,
  _tmpVec2,
  _tmpVec3,
  _tmpVec4,
  WORLD_UP,
  checkRingPlaneCrossing,
  clamp,
  expDamp,
  expDampFactor,
  yawToHeadingDeg,
} from '../engine/MathUtils';
import type {
  GameSettings,
  PlayerInputFrame,
  StoneRingData,
} from '../types/game';
import {
  type PlayerModelRig,
  createPlayerWitchModel,
  disposeObjectHierarchy,
} from '../world/ProceduralModels';
import {
  applyArenaBoundary,
  clampPitch,
  computeSpeedLineIntensity,
  computeTargetBankAngle,
  computeTargetFov,
  resolveTowerCollision,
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
}

export class PlayerController {
  private readonly scene: THREE.Scene;
  private readonly rig: PlayerModelRig;

  // Spatial state (pre-allocated, zero GC)
  public readonly position = new THREE.Vector3();
  private readonly prevPosition = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  private readonly forwardDir = new THREE.Vector3(0, 0, -1);
  private readonly rightDir = new THREE.Vector3(1, 0, 0);
  private readonly upDir = new THREE.Vector3(0, 1, 0);
  private readonly targetVelocity = new THREE.Vector3();
  private readonly rollVelocity = new THREE.Vector3();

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
  private rollDirection = 0; // -1 left, +1 right
  private rollCooldown = 0;
  private iFrameTimer = 0;
  private isBoosting = false;
  private ringBoostTimer = 0;
  private ringsPassed = 0;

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
  };

  public constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rig = createPlayerWitchModel();
    this.scene.add(this.rig.root);
    this.resetToSpawn();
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
    this.rollCooldown = 0;
    this.iFrameTimer = 0;
    this.isBoosting = false;
    this.ringBoostTimer = 0;
    this.ringsPassed = 0;
    this.hp = RESOURCE_CONFIG.MAX_HP;
    this.mp = RESOURCE_CONFIG.MAX_MP;
    this.stamina = RESOURCE_CONFIG.MAX_STAMINA;
    this.staminaRegenDelay = 0;
    this.mpRegenDelay = 0;
    this.boundaryWarning = false;
    this.boundaryProximity = 0;
    this.shakeTrauma = 0;
    this.currentFov = CAMERA_CONFIG.FOV_MIN;

    this.updateOrientationVectors();
    this.syncModelTransform(0, 0);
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

  /**
   * Gentle hovering animation used during TITLE and COUNTDOWN states.
   */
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
    this.animateRigDetails(dt, 4);

    if (camera) {
      this.updateCamera(dt, camera, 0);
    }
  }

  /**
   * Full 6DoF-inspired flight physics, barrel roll, boost, ring gates, boundary pushback, and camera.
   */
  public updatePlaying(
    dt: number,
    input: PlayerInputFrame,
    settings: GameSettings,
    stoneRings: readonly StoneRingData[],
    onRingPassed: (ringId: number) => void,
    camera: THREE.PerspectiveCamera,
  ): void {
    this.hoverClock += dt;
    this.prevPosition.copy(this.position);

    // 1. Look orientation (YXZ Euler -> Quaternion, pitch strictly clamped ±75° to prevent gimbal lock)
    const sens = FLIGHT_CONFIG.MOUSE_SENSITIVITY_BASE * settings.mouseSensitivity;
    this.yaw -= input.mouseDeltaX * sens;
    const pitchSign = settings.invertY ? 1 : -1;
    this.pitch = clampPitch(this.pitch + pitchSign * input.mouseDeltaY * sens);
    this.updateOrientationVectors();

    // Smooth mouse turn rate for natural broom banking
    const instTurnRate = dt > 1e-5 ? clamp((input.mouseDeltaX * sens) / dt, -2.5, 2.5) : 0;
    this.smoothedMouseTurn = expDamp(this.smoothedMouseTurn, instTurnRate, 10, dt);

    // 2. Cooldowns & timers
    if (this.rollCooldown > 0) this.rollCooldown = Math.max(0, this.rollCooldown - dt);
    if (this.iFrameTimer > 0) this.iFrameTimer = Math.max(0, this.iFrameTimer - dt);
    if (this.ringBoostTimer > 0) this.ringBoostTimer = Math.max(0, this.ringBoostTimer - dt);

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
      this.rollTimer = FLIGHT_CONFIG.ROLL_DURATION;
      this.iFrameTimer = FLIGHT_CONFIG.ROLL_IFRAME_DURATION;
      this.rollCooldown = FLIGHT_CONFIG.ROLL_COOLDOWN;
      this.rollVelocity.copy(this.rightDir).multiplyScalar(this.rollDirection * FLIGHT_CONFIG.ROLL_SPEED);
      this.addCameraShake(0.26);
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
      // Preserve a bit of forward momentum while dashing sideways cleanly
      this.targetVelocity
        .copy(this.rollVelocity)
        .multiplyScalar(0.55 + 0.45 * rollRatio);
      this.velocity.lerp(this.targetVelocity, expDampFactor(18, dt));
    } else if (!hasMoveInput && this.ringBoostTimer <= 0) {
      // Smooth exponential hover drag when no movement key is held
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

      // Accelerate smoothly toward targetVelocity using physical acceleration cap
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

    // 7. Check Stone Arcane Ring Gate Pass-Through (Stamina Full Restore + Speed Boost)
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

    // 8. Arena Boundary Containment & Central Tower Deflection
    const bounded = applyArenaBoundary(
      this.position.x,
      this.position.y,
      this.position.z,
      this.velocity.x,
      this.velocity.y,
      this.velocity.z,
      dt,
    );
    this.boundaryWarning = bounded.warning;
    this.boundaryProximity = bounded.proximity;

    const deflected = resolveTowerCollision(
      bounded.x,
      bounded.y,
      bounded.z,
      bounded.vx,
      bounded.vy,
      bounded.vz,
    );
    this.position.set(deflected.x, deflected.y, deflected.z);
    this.velocity.set(deflected.vx, deflected.vy, deflected.vz);

    // 9. Resource Regeneration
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
    } else if (this.mp < RESOURCE_CONFIG.MAX_MP) {
      this.mp = Math.min(
        RESOURCE_CONFIG.MAX_MP,
        this.mp + RESOURCE_CONFIG.MP_REGEN_RATE * dt,
      );
    }

    // 10. Banking & Visual Rig Update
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
    return this.telemetry;
  }

  public dispose(): void {
    disposeObjectHierarchy(this.rig.root);
    this.scene.remove(this.rig.root);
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

    // Combine banking tilt with full 360-degree barrel roll rotation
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

    // Cloak streams backward with airspeed + gentle flutter
    const flutter = Math.sin(this.hoverClock * (6 + speedRatio * 14)) * (0.04 + speedRatio * 0.08);
    this.rig.cloakPivot.rotation.x = 0.16 + speedRatio * 0.62 + flutter;

    // Spin broom's glowing arcane ring and magic circle
    const runeSpeed = boosted ? 4.8 : 1.6 + speedRatio * 1.4;
    this.rig.runeRing.rotation.z += runeSpeed * dt;
    this.rig.runeDisc.rotation.z -= runeSpeed * 0.75 * dt;

    // Thruster flame cone scales & shifts cyan -> gold during boost / ring boost
    const thrusterScaleZ = 0.35 + speedRatio * 1.35 + (boosted ? 0.65 : 0);
    const thrusterScaleXY = 0.7 + speedRatio * 0.45 + (boosted ? 0.25 : 0);
    this.rig.thrusterCore.scale.set(thrusterScaleXY, thrusterScaleXY, thrusterScaleZ);
    this.rig.thrusterMaterial.color.setHex(
      boosted ? WORLD_COLORS.RING_ACTIVE : WORLD_COLORS.BROOM_RUNE,
    );
    this.rig.thrusterMaterial.opacity = 0.3 + clamp(speedRatio * 0.55, 0, 0.65);

    // Staff crystal spin & glow
    this.rig.staffOrb.rotation.y += 2.2 * dt;
    this.rig.staffOrbMaterial.emissiveIntensity = boosted ? 2.4 : 1.3 + speedRatio * 0.5;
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

    // Apply decaying trauma^2 camera shake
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

    // Dynamic speed-linked FOV (65° idle -> 84° boost max)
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
