import * as THREE from 'three';
import {
  BOSS_ATTACK_CONFIG,
  FLIGHT_CONFIG,
  MAGIC_CONFIG,
  POOL_LIMITS,
  SOLARIS_ATTACK_CONFIG,
  WORLD_COLORS,
} from '../config/constants';
import {
  _tmpQuat1,
  _tmpVec1,
  _tmpVec2,
  _tmpVec3,
  _tmpVec4,
  WORLD_UP,
  clamp,
  safeNormalize,
  segmentIntersectsSphere,
} from '../engine/MathUtils';
import { computeSplashDamage, evaluateIncomingHit } from '../engine/combatRules';
import type { PoolManager } from '../engine/PoolManager';
import type { ProjectileKind, ProjectileOwner } from '../types/game';
import type { EnemyEntity, EnemyManager } from './EnemyManager';

interface ProjectileSlot {
  active: boolean;
  owner: ProjectileOwner;
  kind: ProjectileKind;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  direction: THREE.Vector3;
  quat: THREE.Quaternion;
  speed: number;
  damage: number;
  radius: number;
  traveled: number;
  maxRange: number;
  homingTurnRate: number;
  homingDelay: number;
  launchDelay: number;
  trailAccum: number;
  spinY: number;
  scale: number;
  colorHex: number;
  targetEnemyId: number | null;
  sourceEnemyId: number | null;
  isBossSpearReflection: boolean;
  isSolarisCoreReflection: boolean;
}

interface ProjectilePool {
  readonly slots: ProjectileSlot[];
  readonly capacity: number;
  readonly outerMesh: THREE.InstancedMesh;
  readonly coreMesh: THREE.InstancedMesh;
  activeCount: number;
  overwriteCursor: number;
}

export interface ProjectileCombatEvents {
  onEnemyDamaged: (
    enemyId: number,
    damage: number,
    stunSec: number,
    hitPos: THREE.Vector3,
    isCrit: boolean,
    isPiercing: boolean,
    hitFromPos: THREE.Vector3,
  ) => void;
  onPlayerDamaged: (damage: number, guarded: boolean) => void;
  onJustGuard: (hitPos: THREE.Vector3, reflectedBossSpear: boolean) => void;
  onMeteorExplode?: (pos: THREE.Vector3) => void;
  onBladeCountered?: (bladeEnemyId: number, hitPos: THREE.Vector3) => void;
}

const HOMING_SALVO_OFFSETS: readonly { readonly rx: number; readonly uy: number }[] = [
  { rx: -0.62, uy: 0.45 },
  { rx: 0.62, uy: 0.45 },
  { rx: -0.95, uy: 0.15 },
  { rx: 0.95, uy: 0.15 },
];

const SPREAD_ANGLES: readonly number[] = [
  -MAGIC_CONFIG.SPREAD_ANGLE_RAD,
  0,
  MAGIC_CONFIG.SPREAD_ANGLE_RAD,
];

/**
 * Zero-GC instanced ProjectileSystem managing player bolts/spread/meteor, homing darts,
 * enemy projectiles, penetrating Starlight Lance rays, Boss Astral Cannon, Solaris Judgement Ray,
 * and continuous collision detection (CCD) with Bloom-ready dual-layer bright cores.
 *
 * Uses 4 dense swap-remove InstancedMesh pairs (8 scene nodes, 2 materials total) instead of
 * 688 individual meshes & 344 materials, cutting heavy combat draw calls from ~280+ to <= 8.
 */
export class ProjectileSystem {
  private readonly scene: THREE.Scene;
  private readonly rootGroup: THREE.Group;
  private readonly pools: PoolManager;

  private readonly playerBolts: ProjectilePool;
  private readonly playerMeteors: ProjectilePool;
  private readonly homingMissiles: ProjectilePool;
  private readonly enemyProjectiles: ProjectilePool;

  private readonly beamEnd = new THREE.Vector3();
  private readonly hitPoint = new THREE.Vector3();
  private readonly spreadDirScratch = new THREE.Vector3();
  private readonly splashQuatScratch = new THREE.Quaternion();
  private readonly colorScratch = new THREE.Color();

  private readonly boltGeo: THREE.CylinderGeometry;
  private readonly homingGeo: THREE.ConeGeometry;
  private readonly orbGeo: THREE.IcosahedronGeometry;
  private readonly sharedOuterMat: THREE.MeshBasicMaterial;
  private readonly sharedCoreMat: THREE.MeshBasicMaterial;

  public constructor(scene: THREE.Scene, pools: PoolManager) {
    this.scene = scene;
    this.pools = pools;
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.boltGeo = new THREE.CylinderGeometry(0.2, 0.3, 2.3, 7);
    this.homingGeo = new THREE.ConeGeometry(0.38, 2.1, 6);
    this.orbGeo = new THREE.IcosahedronGeometry(0.68, 1);

    // Outer glow shell material shared across all instanced pools (tinted via per-instance instanceColor)
    this.sharedOuterMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    // Incandescent white-hot inner core shared across all projectiles for selective Bloom
    this.sharedCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.playerBolts = this.createInstancedPool(
      POOL_LIMITS.PLAYER_BOLTS,
      this.boltGeo,
      'PLAYER',
      'PLAYER_BOLT',
    );
    this.playerMeteors = this.createInstancedPool(
      POOL_LIMITS.PLAYER_METEORS,
      this.orbGeo,
      'PLAYER',
      'PLAYER_METEOR',
    );
    this.homingMissiles = this.createInstancedPool(
      POOL_LIMITS.HOMING_PROJECTILES,
      this.homingGeo,
      'PLAYER',
      'PLAYER_HOMING',
    );
    this.enemyProjectiles = this.createInstancedPool(
      POOL_LIMITS.ENEMY_PROJECTILES,
      this.orbGeo,
      'ENEMY',
      'ENEMY_BOLT',
    );
  }

  private createInstancedPool(
    capacity: number,
    geo: THREE.BufferGeometry,
    defaultOwner: ProjectileOwner,
    defaultKind: ProjectileKind,
  ): ProjectilePool {
    const outerMesh = new THREE.InstancedMesh(geo, this.sharedOuterMat, capacity);
    outerMesh.frustumCulled = false;
    outerMesh.count = 0;
    outerMesh.visible = false;

    const coreMesh = new THREE.InstancedMesh(geo, this.sharedCoreMat, capacity);
    coreMesh.frustumCulled = false;
    coreMesh.count = 0;
    coreMesh.visible = false;

    // Pre-allocate instanceColor buffer upfront (Zero-GC at runtime)
    this.colorScratch.setHex(0xffffff);
    for (let i = 0; i < capacity; i++) {
      outerMesh.setColorAt(i, this.colorScratch);
    }
    if (outerMesh.instanceColor) {
      outerMesh.instanceColor.needsUpdate = true;
    }

    this.rootGroup.add(outerMesh);
    this.rootGroup.add(coreMesh);

    const slots: ProjectileSlot[] = [];
    for (let i = 0; i < capacity; i++) {
      slots.push({
        active: false,
        owner: defaultOwner,
        kind: defaultKind,
        position: new THREE.Vector3(),
        prevPosition: new THREE.Vector3(),
        direction: new THREE.Vector3(0, 0, -1),
        quat: new THREE.Quaternion(),
        speed: 100,
        damage: 10,
        radius: 0.5,
        traveled: 0,
        maxRange: 280,
        homingTurnRate: 0,
        homingDelay: 0,
        launchDelay: 0,
        trailAccum: 0,
        spinY: 0,
        scale: 1,
        colorHex: WORLD_COLORS.PLAYER_BOLT,
        targetEnemyId: null,
        sourceEnemyId: null,
        isBossSpearReflection: false,
        isSolarisCoreReflection: false,
      });
    }

    return {
      slots,
      capacity,
      outerMesh,
      coreMesh,
      activeCount: 0,
      overwriteCursor: 0,
    };
  }

  private clearPool(pool: ProjectilePool): void {
    for (let i = 0; i < pool.activeCount; i++) {
      pool.slots[i].active = false;
    }
    pool.activeCount = 0;
    pool.overwriteCursor = 0;
    pool.outerMesh.count = 0;
    pool.outerMesh.visible = false;
    pool.coreMesh.count = 0;
    pool.coreMesh.visible = false;
  }

  public clearAll(): void {
    this.clearPool(this.playerBolts);
    this.clearPool(this.playerMeteors);
    this.clearPool(this.homingMissiles);
    this.clearPool(this.enemyProjectiles);
  }

  public spawnPlayerBolt(origin: THREE.Vector3, direction: THREE.Vector3): void {
    this.spawnIntoPool(
      this.playerBolts,
      'PLAYER',
      'PLAYER_BOLT',
      origin,
      direction,
      MAGIC_CONFIG.BOLT_SPEED,
      MAGIC_CONFIG.BOLT_DAMAGE,
      MAGIC_CONFIG.BOLT_RADIUS,
      MAGIC_CONFIG.BOLT_RANGE,
      0,
      0,
      0,
      null,
      null,
      false,
      false,
      WORLD_COLORS.PLAYER_BOLT,
      1.0,
    );
  }

  /**
   * Primary 2: Stardust Spread — 3 horizontal fan bolts (-5.5, 0, +5.5 deg).
   */
  public spawnPlayerSpread(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    right: THREE.Vector3,
  ): void {
    for (let i = 0; i < SPREAD_ANGLES.length; i++) {
      const angle = SPREAD_ANGLES[i];
      this.spreadDirScratch
        .copy(direction)
        .multiplyScalar(Math.cos(angle))
        .addScaledVector(right, Math.sin(angle));
      safeNormalize(this.spreadDirScratch, direction);

      this.spawnIntoPool(
        this.playerBolts,
        'PLAYER',
        'PLAYER_SPREAD',
        origin,
        this.spreadDirScratch,
        MAGIC_CONFIG.SPREAD_SPEED,
        MAGIC_CONFIG.SPREAD_DAMAGE,
        MAGIC_CONFIG.SPREAD_RADIUS,
        MAGIC_CONFIG.SPREAD_RANGE,
        0,
        0,
        0,
        null,
        null,
        false,
        false,
        WORLD_COLORS.PLAYER_SPREAD,
        0.92,
      );
    }
  }

  /**
   * Heavy 2: Meteor Flare — giant fiery orb (105 m/s, range 300m) that detonates in a 22m AoE.
   */
  public spawnPlayerMeteor(origin: THREE.Vector3, direction: THREE.Vector3): void {
    this.spawnIntoPool(
      this.playerMeteors,
      'PLAYER',
      'PLAYER_METEOR',
      origin,
      direction,
      MAGIC_CONFIG.METEOR_SPEED,
      MAGIC_CONFIG.METEOR_MAX_DAMAGE,
      MAGIC_CONFIG.METEOR_RADIUS,
      MAGIC_CONFIG.METEOR_RANGE,
      0,
      0,
      0,
      null,
      null,
      false,
      false,
      WORLD_COLORS.PLAYER_METEOR,
      2.8,
    );
  }

  public spawnPlayerHomingSalvo(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    targetEnemyId: number | null,
  ): void {
    for (let i = 0; i < MAGIC_CONFIG.HOMING_COUNT; i++) {
      const off = HOMING_SALVO_OFFSETS[i];
      _tmpVec1
        .copy(forward)
        .addScaledVector(right, off.rx)
        .addScaledVector(up, off.uy);
      safeNormalize(_tmpVec1);

      _tmpVec2
        .copy(origin)
        .addScaledVector(right, off.rx * 1.4)
        .addScaledVector(up, off.uy * 1.2);

      this.spawnIntoPool(
        this.homingMissiles,
        'PLAYER',
        'PLAYER_HOMING',
        _tmpVec2,
        _tmpVec1,
        MAGIC_CONFIG.HOMING_SPEED,
        MAGIC_CONFIG.HOMING_DAMAGE,
        MAGIC_CONFIG.HOMING_RADIUS,
        MAGIC_CONFIG.HOMING_RANGE,
        targetEnemyId !== null ? MAGIC_CONFIG.HOMING_TURN_RATE : 0,
        MAGIC_CONFIG.HOMING_SPREAD_DELAY,
        0,
        targetEnemyId,
        null,
        false,
        false,
        WORLD_COLORS.PLAYER_HOMING,
        1.2,
      );
    }
  }

  public spawnReflectedBolt(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    targetEnemyId: number | null,
    isBossSpearReflection: boolean,
    isSolarisCoreReflection = false,
  ): void {
    const damage = isSolarisCoreReflection
      ? MAGIC_CONFIG.BARRIER_SOLARIS_CORE_REFLECT_DAMAGE
      : isBossSpearReflection
        ? MAGIC_CONFIG.BARRIER_BOSS_SPEAR_REFLECT_DAMAGE
        : MAGIC_CONFIG.BARRIER_REFLECT_DAMAGE;

    this.spawnIntoPool(
      this.playerBolts,
      'PLAYER',
      'PLAYER_REFLECT',
      origin,
      direction,
      MAGIC_CONFIG.BARRIER_REFLECT_SPEED,
      damage,
      isSolarisCoreReflection ? 1.35 : isBossSpearReflection ? 1.15 : 0.85,
      400,
      targetEnemyId !== null ? 5.8 : 0,
      0,
      0,
      targetEnemyId,
      null,
      isBossSpearReflection,
      isSolarisCoreReflection,
      WORLD_COLORS.BARRIER_JUST_GUARD,
      isSolarisCoreReflection ? 2.4 : isBossSpearReflection ? 2.1 : 1.5,
    );
  }

  public spawnEnemyProjectile(params: {
    kind: ProjectileKind;
    origin: THREE.Vector3;
    direction: THREE.Vector3;
    speed: number;
    damage: number;
    radius: number;
    maxRange: number;
    homingTurnRate: number;
    sourceEnemyId: number;
    launchDelay: number;
  }): void {
    const useSpearMesh =
      params.kind === 'BOSS_HOMING_SPEAR' ||
      params.kind === 'SOLARIS_SPEAR' ||
      params.kind === 'SOLARIS_CORE_SPEAR';
    const targetPool = useSpearMesh ? this.homingMissiles : this.enemyProjectiles;

    const colorHex =
      params.kind === 'ENEMY_SNIPE'
        ? WORLD_COLORS.ENEMY_SNIPE
        : params.kind === 'ENEMY_SLASH'
          ? WORLD_COLORS.ENEMY_SLASH
          : params.kind === 'BOSS_RING_ORB'
            ? WORLD_COLORS.BOSS_ORB
            : params.kind === 'BOSS_HOMING_SPEAR'
              ? WORLD_COLORS.BOSS_SPEAR
              : params.kind === 'SOLARIS_FLARE'
                ? WORLD_COLORS.SOLARIS_FLARE
                : params.kind === 'SOLARIS_CORE_SPEAR'
                  ? WORLD_COLORS.BARRIER_JUST_GUARD
                  : params.kind === 'SOLARIS_SPEAR'
                    ? WORLD_COLORS.SOLARIS_GOLD
                    : WORLD_COLORS.ENEMY_BOLT;

    const scale =
      params.kind === 'BOSS_RING_ORB' || params.kind === 'SOLARIS_FLARE'
        ? 1.75
        : params.kind === 'SOLARIS_CORE_SPEAR'
          ? 2.25
          : params.kind === 'BOSS_HOMING_SPEAR' || params.kind === 'SOLARIS_SPEAR'
            ? 1.75
            : params.kind === 'ENEMY_SLASH'
              ? 1.9
              : params.kind === 'ENEMY_SNIPE'
                ? 1.25
                : 1.05;

    this.spawnIntoPool(
      targetPool,
      'ENEMY',
      params.kind,
      params.origin,
      params.direction,
      params.speed,
      params.damage,
      params.radius,
      params.maxRange,
      params.homingTurnRate,
      0.1,
      params.launchDelay,
      null,
      params.sourceEnemyId,
      false,
      false,
      colorHex,
      scale,
    );
  }

  /**
   * Heavy 1: Starlight Lance — instant penetrating laser beam (350m, radius 1.8m, 55 dmg, pierces Warden shield).
   */
  public fireStarlightLance(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    enemies: readonly EnemyEntity[],
    events: ProjectileCombatEvents,
  ): number {
    this.beamEnd.copy(origin).addScaledVector(direction, MAGIC_CONFIG.LANCE_RANGE);
    this.pools.spawnBeam(
      origin,
      this.beamEnd,
      MAGIC_CONFIG.LANCE_RADIUS,
      0xffffff,
      WORLD_COLORS.PLAYER_LANCE,
      MAGIC_CONFIG.LANCE_BEAM_DURATION,
    );

    let hits = 0;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.active || !e.alive) continue;
      const hitRadius = e.hitRadius + MAGIC_CONFIG.LANCE_RADIUS;
      if (segmentIntersectsSphere(origin, this.beamEnd, e.position, hitRadius, this.hitPoint)) {
        hits++;
        this.pools.spawnExplosion(this.hitPoint, WORLD_COLORS.PLAYER_LANCE, 18, 28, 1.35, 0.45);
        events.onEnemyDamaged(
          e.id,
          MAGIC_CONFIG.LANCE_DAMAGE,
          0,
          this.hitPoint,
          true,
          true,
          origin,
        );
      }
    }
    return hits;
  }

  /**
   * Boss Phase 2 Astral Cannon — colossal sweeping beam checked against player with Barrier / Just Guard.
   */
  public fireBossAstralCannon(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    playerInvulnerable: boolean,
    barrierActive: boolean,
    barrierElapsedSec: number,
    events: ProjectileCombatEvents,
  ): void {
    this.fireEnemyBeam({
      origin,
      direction,
      range: BOSS_ATTACK_CONFIG.CANNON_RANGE,
      radius: BOSS_ATTACK_CONFIG.CANNON_RADIUS,
      damage: BOSS_ATTACK_CONFIG.CANNON_DAMAGE,
      duration: BOSS_ATTACK_CONFIG.CANNON_DURATION,
      coreColor: 0xfef08a,
      auraColor: WORLD_COLORS.BOSS_ORB,
      playerPos,
      playerForward,
      playerInvulnerable,
      barrierActive,
      barrierElapsedSec,
      events,
    });
  }

  /**
   * Solaris Judgement Ray — rapid golden sniper beam checked against player with Barrier / Just Guard.
   */
  public fireSolarisJudgementBeam(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    playerInvulnerable: boolean,
    barrierActive: boolean,
    barrierElapsedSec: number,
    events: ProjectileCombatEvents,
  ): void {
    this.fireEnemyBeam({
      origin,
      direction,
      range: SOLARIS_ATTACK_CONFIG.JUDGEMENT_RANGE,
      radius: SOLARIS_ATTACK_CONFIG.JUDGEMENT_RADIUS,
      damage: SOLARIS_ATTACK_CONFIG.JUDGEMENT_DAMAGE,
      duration: SOLARIS_ATTACK_CONFIG.JUDGEMENT_DURATION,
      coreColor: 0xffffff,
      auraColor: WORLD_COLORS.SOLARIS_GOLD,
      playerPos,
      playerForward,
      playerInvulnerable,
      barrierActive,
      barrierElapsedSec,
      events,
    });
  }

  private fireEnemyBeam(cfg: {
    origin: THREE.Vector3;
    direction: THREE.Vector3;
    range: number;
    radius: number;
    damage: number;
    duration: number;
    coreColor: number;
    auraColor: number;
    playerPos: THREE.Vector3;
    playerForward: THREE.Vector3;
    playerInvulnerable: boolean;
    barrierActive: boolean;
    barrierElapsedSec: number;
    events: ProjectileCombatEvents;
  }): void {
    this.beamEnd.copy(cfg.origin).addScaledVector(cfg.direction, cfg.range);
    this.pools.spawnBeam(
      cfg.origin,
      this.beamEnd,
      cfg.radius,
      cfg.coreColor,
      cfg.auraColor,
      cfg.duration,
    );

    const hitRadius =
      (cfg.barrierActive ? MAGIC_CONFIG.BARRIER_RADIUS : FLIGHT_CONFIG.PLAYER_COLLISION_RADIUS) +
      cfg.radius;
    if (segmentIntersectsSphere(cfg.origin, this.beamEnd, cfg.playerPos, hitRadius, this.hitPoint)) {
      _tmpVec3.copy(cfg.origin).sub(cfg.playerPos);
      safeNormalize(_tmpVec3);
      const frontDot = cfg.playerForward.dot(_tmpVec3);

      const evalRes = evaluateIncomingHit(
        cfg.damage,
        cfg.playerInvulnerable,
        cfg.barrierActive,
        cfg.barrierElapsedSec,
        frontDot,
      );

      if (evalRes.outcome === 'EVADED') {
        return;
      }

      if (evalRes.outcome === 'JUST_GUARD') {
        this.pools.spawnExplosion(cfg.playerPos, WORLD_COLORS.BARRIER_JUST_GUARD, 22, 32, 1.4, 0.45);
        cfg.events.onJustGuard(cfg.playerPos, false);
      } else {
        this.pools.spawnExplosion(cfg.playerPos, cfg.auraColor, 16, 24, 1.2, 0.4);
        cfg.events.onPlayerDamaged(evalRes.finalDamage, evalRes.outcome === 'GUARDED');
      }
    }
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    playerInvulnerable: boolean,
    barrierActive: boolean,
    barrierElapsedSec: number,
    enemyManager: EnemyManager,
    events: ProjectileCombatEvents,
  ): void {
    const enemies = enemyManager.getEnemies();
    this.updatePool(
      this.playerBolts,
      dt,
      playerPos,
      playerForward,
      playerInvulnerable,
      barrierActive,
      barrierElapsedSec,
      enemyManager,
      enemies,
      events,
    );
    this.updatePool(
      this.playerMeteors,
      dt,
      playerPos,
      playerForward,
      playerInvulnerable,
      barrierActive,
      barrierElapsedSec,
      enemyManager,
      enemies,
      events,
    );
    this.updatePool(
      this.homingMissiles,
      dt,
      playerPos,
      playerForward,
      playerInvulnerable,
      barrierActive,
      barrierElapsedSec,
      enemyManager,
      enemies,
      events,
    );
    this.updatePool(
      this.enemyProjectiles,
      dt,
      playerPos,
      playerForward,
      playerInvulnerable,
      barrierActive,
      barrierElapsedSec,
      enemyManager,
      enemies,
      events,
    );
  }

  private detonateMeteor(
    center: THREE.Vector3,
    enemies: readonly EnemyEntity[],
    events: ProjectileCombatEvents,
  ): void {
    this.splashQuatScratch.identity();
    this.pools.spawnExplosion(center, WORLD_COLORS.PLAYER_METEOR, 22, 38, 1.65, 0.62);
    this.pools.spawnExplosion(center, WORLD_COLORS.SOLARIS_GOLD, 14, 28, 1.35, 0.55);
    this.pools.spawnMagicCircle(
      center,
      this.splashQuatScratch,
      WORLD_COLORS.PLAYER_METEOR,
      2.5,
      MAGIC_CONFIG.METEOR_SPLASH_RADIUS * 1.45,
      0.58,
      3.8,
    );
    this.pools.spawnShockwave(
      center,
      this.splashQuatScratch,
      WORLD_COLORS.SOLARIS_GOLD,
      2.0,
      MAGIC_CONFIG.METEOR_SPLASH_RADIUS,
      0.48,
    );

    events.onMeteorExplode?.(center);

    for (let i = 0; i < enemies.length; i++) {
      const enemy = enemies[i];
      if (!enemy.active || !enemy.alive) continue;
      const dist = enemy.position.distanceTo(center);
      const splashDmg = computeSplashDamage(
        dist,
        MAGIC_CONFIG.METEOR_SPLASH_RADIUS,
        MAGIC_CONFIG.METEOR_MAX_DAMAGE,
        MAGIC_CONFIG.METEOR_MIN_DAMAGE,
      );
      if (splashDmg > 0) {
        events.onEnemyDamaged(
          enemy.id,
          splashDmg,
          MAGIC_CONFIG.METEOR_STUN_SEC,
          enemy.position,
          true,
          true,
          center,
        );
      }
    }
  }

  private updatePool(
    pool: ProjectilePool,
    dt: number,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    playerInvulnerable: boolean,
    barrierActive: boolean,
    barrierElapsedSec: number,
    enemyManager: EnemyManager,
    enemies: readonly EnemyEntity[],
    events: ProjectileCombatEvents,
  ): void {
    if (pool.activeCount === 0) {
      if (pool.outerMesh.visible) {
        pool.outerMesh.count = 0;
        pool.outerMesh.visible = false;
        pool.coreMesh.count = 0;
        pool.coreMesh.visible = false;
      }
      return;
    }

    const slots = pool.slots;
    const outerArr = pool.outerMesh.instanceMatrix.array as Float32Array;
    const coreArr = pool.coreMesh.instanceMatrix.array as Float32Array;
    let colorDirty = false;
    let i = 0;

    while (i < pool.activeCount) {
      const p = slots[i];

      if (p.launchDelay > 0) {
        p.launchDelay -= dt;
        p.spinY += 4.0 * dt;
        if (p.launchDelay <= 0) {
          if (p.kind === 'BOSS_RING_ORB') {
            _tmpVec1.copy(playerPos).sub(p.position);
            safeNormalize(_tmpVec1);
            p.direction.copy(_tmpVec1);
            p.quat.setFromUnitVectors(WORLD_UP, p.direction);
          }
          this.writeInstanceMatrices(outerArr, coreArr, i, p.position, p.quat, p.scale);
        } else {
          _tmpQuat1.setFromAxisAngle(WORLD_UP, p.spinY);
          this.writeInstanceMatrices(outerArr, coreArr, i, p.position, _tmpQuat1, p.scale);
        }
        i++;
        continue;
      }

      let orientDirty = false;
      if (p.homingTurnRate > 0) {
        if (p.homingDelay > 0) {
          p.homingDelay -= dt;
        } else {
          let hasTarget = false;
          if (p.owner === 'PLAYER') {
            const target = enemyManager.getEnemyById(p.targetEnemyId);
            if (target) {
              _tmpVec1.copy(target.position).sub(p.position);
              hasTarget = true;
            }
          } else {
            _tmpVec1.copy(playerPos).sub(p.position);
            hasTarget = true;
          }

          if (hasTarget) {
            safeNormalize(_tmpVec1);
            const maxAngle = p.homingTurnRate * dt;
            const dot = clamp(p.direction.dot(_tmpVec1), -1, 1);
            const angle = Math.acos(dot);
            if (angle > 1e-4) {
              const alpha = Math.min(1, maxAngle / angle);
              p.direction.lerp(_tmpVec1, alpha);
              safeNormalize(p.direction);
              p.quat.setFromUnitVectors(WORLD_UP, p.direction);
              orientDirty = true;
            }
          }
        }
      }

      p.prevPosition.copy(p.position);
      const stepDist = p.speed * dt;
      p.position.addScaledVector(p.direction, stepDist);
      p.traveled += stepDist;

      // Fiery trail embers while Meteor Flare flies
      if (p.kind === 'PLAYER_METEOR') {
        p.trailAccum += dt;
        if (p.trailAccum >= 0.04) {
          p.trailAccum = 0;
          this.pools.spawnExplosion(p.position, WORLD_COLORS.PLAYER_METEOR, 3, 12, 0.9, 0.28);
        }
      }

      if (p.traveled >= p.maxRange) {
        const isMeteor = p.kind === 'PLAYER_METEOR';
        if (isMeteor) {
          _tmpVec4.copy(p.position);
        }
        if (this.deactivateSlotAt(pool, i)) {
          colorDirty = true;
        }
        if (isMeteor) {
          this.detonateMeteor(_tmpVec4, enemies, events);
        }
        continue;
      }

      let removed = false;
      if (p.owner === 'PLAYER') {
        for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
          const enemy = enemies[eIdx];
          if (!enemy.active || !enemy.alive) continue;
          const hitR = enemy.hitRadius + p.radius;
          if (
            segmentIntersectsSphere(
              p.prevPosition,
              p.position,
              enemy.position,
              hitR,
              _tmpVec2,
            )
          ) {
            const pKind = p.kind;
            const pDamage = p.damage;
            const pColorHex = p.colorHex;
            const isBossSpearRefl = p.isBossSpearReflection;
            const isSolarisCoreRefl = p.isSolarisCoreReflection;
            _tmpVec4.copy(p.prevPosition);

            if (this.deactivateSlotAt(pool, i)) {
              colorDirty = true;
            }
            removed = true;

            if (pKind === 'PLAYER_METEOR') {
              this.detonateMeteor(_tmpVec2, enemies, events);
              break;
            }

            const stunSec =
              isSolarisCoreRefl && enemy.archetype === 'BOSS_SOLARIS'
                ? MAGIC_CONFIG.BARRIER_SOLARIS_CORE_STUN_SEC
                : isBossSpearRefl && enemy.archetype === 'BOSS'
                  ? MAGIC_CONFIG.BARRIER_BOSS_SPEAR_STUN_SEC
                  : 0;

            this.pools.spawnExplosion(
              _tmpVec2,
              pColorHex,
              pKind === 'PLAYER_REFLECT' ? 20 : 10,
              22,
              pKind === 'PLAYER_REFLECT' ? 1.3 : 0.85,
              0.38,
            );
            events.onEnemyDamaged(
              enemy.id,
              pDamage,
              stunSec,
              _tmpVec2,
              pKind === 'PLAYER_REFLECT',
              pKind === 'PLAYER_REFLECT',
              _tmpVec4,
            );
            break;
          }
        }
      } else {
        const playerHitR =
          (barrierActive ? MAGIC_CONFIG.BARRIER_RADIUS : FLIGHT_CONFIG.PLAYER_COLLISION_RADIUS) +
          p.radius;
        if (
          segmentIntersectsSphere(
            p.prevPosition,
            p.position,
            playerPos,
            playerHitR,
            _tmpVec2,
          )
        ) {
          _tmpVec3.copy(p.prevPosition).sub(playerPos);
          safeNormalize(_tmpVec3);
          const frontDot = playerForward.dot(_tmpVec3);

          const evalRes = evaluateIncomingHit(
            p.damage,
            playerInvulnerable,
            barrierActive,
            barrierElapsedSec,
            frontDot,
          );

          if (evalRes.outcome !== 'EVADED') {
            const pKind = p.kind;
            const pColorHex = p.colorHex;
            const pSourceEnemyId = p.sourceEnemyId;
            _tmpVec4.copy(p.direction);

            if (this.deactivateSlotAt(pool, i)) {
              colorDirty = true;
            }
            removed = true;

            if (evalRes.outcome === 'JUST_GUARD') {
              const attacker = enemyManager.getEnemyById(pSourceEnemyId);

              // Blade Witch melee slash wave countered by Just Guard -> immediate stun & 1.5x break!
              if (pKind === 'ENEMY_SLASH' && attacker) {
                events.onBladeCountered?.(attacker.id, _tmpVec2);
              }

              if (attacker) {
                _tmpVec4.copy(attacker.position).sub(playerPos);
                safeNormalize(_tmpVec4);
              } else {
                _tmpVec4.negate();
              }
              const isBossSpear = pKind === 'BOSS_HOMING_SPEAR';
              const isSolarisCore = pKind === 'SOLARIS_CORE_SPEAR';
              this.spawnReflectedBolt(
                _tmpVec2,
                _tmpVec4,
                attacker ? attacker.id : null,
                isBossSpear,
                isSolarisCore,
              );
              this.pools.spawnExplosion(
                _tmpVec2,
                WORLD_COLORS.BARRIER_JUST_GUARD,
                22,
                32,
                1.35,
                0.45,
              );
              events.onJustGuard(_tmpVec2, isBossSpear || isSolarisCore);
            } else {
              this.pools.spawnExplosion(
                _tmpVec2,
                evalRes.outcome === 'GUARDED'
                  ? WORLD_COLORS.BARRIER_COLOR
                  : pColorHex,
                12,
                22,
                1.0,
                0.38,
              );
              events.onPlayerDamaged(evalRes.finalDamage, evalRes.outcome === 'GUARDED');
            }
          }
        }
      }

      if (removed) {
        continue;
      }

      if (orientDirty) {
        this.writeInstanceMatrices(outerArr, coreArr, i, p.position, p.quat, p.scale);
      } else {
        const o = i * 16;
        outerArr[o + 12] = p.position.x;
        outerArr[o + 13] = p.position.y;
        outerArr[o + 14] = p.position.z;
        coreArr[o + 12] = p.position.x;
        coreArr[o + 13] = p.position.y;
        coreArr[o + 14] = p.position.z;
      }
      i++;
    }

    const active = pool.activeCount;
    pool.outerMesh.count = active;
    pool.coreMesh.count = active;
    const hasAny = active > 0;
    pool.outerMesh.visible = hasAny;
    pool.coreMesh.visible = hasAny;
    if (hasAny) {
      pool.outerMesh.instanceMatrix.needsUpdate = true;
      pool.coreMesh.instanceMatrix.needsUpdate = true;
      if (colorDirty && pool.outerMesh.instanceColor) {
        pool.outerMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private deactivateSlotAt(pool: ProjectilePool, idx: number): boolean {
    const last = pool.activeCount - 1;
    pool.activeCount = last;
    if (idx !== last) {
      const removedSlot = pool.slots[idx];
      const movedSlot = pool.slots[last];
      pool.slots[idx] = movedSlot;
      pool.slots[last] = removedSlot;
      removedSlot.active = false;
      this.colorScratch.setHex(movedSlot.colorHex);
      pool.outerMesh.setColorAt(idx, this.colorScratch);
      this.writeInstanceMatrices(
        pool.outerMesh.instanceMatrix.array as Float32Array,
        pool.coreMesh.instanceMatrix.array as Float32Array,
        idx,
        movedSlot.position,
        movedSlot.quat,
        movedSlot.scale,
      );
      return true;
    }
    pool.slots[last].active = false;
    return false;
  }

  private writeInstanceMatrices(
    outerArr: Float32Array,
    coreArr: Float32Array,
    index: number,
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    scale: number,
  ): void {
    const qx = quat.x;
    const qy = quat.y;
    const qz = quat.z;
    const qw = quat.w;

    const x2 = qx + qx;
    const y2 = qy + qy;
    const z2 = qz + qz;
    const xx = qx * x2;
    const xy = qx * y2;
    const xz = qx * z2;
    const yy = qy * y2;
    const yz = qy * z2;
    const zz = qz * z2;
    const wx = qw * x2;
    const wy = qw * y2;
    const wz = qw * z2;

    const r00 = 1 - (yy + zz);
    const r10 = xy + wz;
    const r20 = xz - wy;

    const r01 = xy - wz;
    const r11 = 1 - (xx + zz);
    const r21 = yz + wx;

    const r02 = xz + wy;
    const r12 = yz - wx;
    const r22 = 1 - (xx + yy);

    const o = index * 16;
    outerArr[o] = r00 * scale;
    outerArr[o + 1] = r10 * scale;
    outerArr[o + 2] = r20 * scale;
    outerArr[o + 3] = 0;
    outerArr[o + 4] = r01 * scale;
    outerArr[o + 5] = r11 * scale;
    outerArr[o + 6] = r21 * scale;
    outerArr[o + 7] = 0;
    outerArr[o + 8] = r02 * scale;
    outerArr[o + 9] = r12 * scale;
    outerArr[o + 10] = r22 * scale;
    outerArr[o + 11] = 0;
    outerArr[o + 12] = pos.x;
    outerArr[o + 13] = pos.y;
    outerArr[o + 14] = pos.z;
    outerArr[o + 15] = 1;

    const coreXZ = scale * 0.52;
    const coreY = scale * 0.78;
    coreArr[o] = r00 * coreXZ;
    coreArr[o + 1] = r10 * coreXZ;
    coreArr[o + 2] = r20 * coreXZ;
    coreArr[o + 3] = 0;
    coreArr[o + 4] = r01 * coreY;
    coreArr[o + 5] = r11 * coreY;
    coreArr[o + 6] = r21 * coreY;
    coreArr[o + 7] = 0;
    coreArr[o + 8] = r02 * coreXZ;
    coreArr[o + 9] = r12 * coreXZ;
    coreArr[o + 10] = r22 * coreXZ;
    coreArr[o + 11] = 0;
    coreArr[o + 12] = pos.x;
    coreArr[o + 13] = pos.y;
    coreArr[o + 14] = pos.z;
    coreArr[o + 15] = 1;
  }

  private spawnIntoPool(
    pool: ProjectilePool,
    owner: ProjectileOwner,
    kind: ProjectileKind,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    speed: number,
    damage: number,
    radius: number,
    maxRange: number,
    homingTurnRate: number,
    homingDelay: number,
    launchDelay: number,
    targetEnemyId: number | null,
    sourceEnemyId: number | null,
    isBossSpearReflection: boolean,
    isSolarisCoreReflection: boolean,
    colorHex: number,
    scale: number,
  ): void {
    let idx: number;
    if (pool.activeCount < pool.capacity) {
      idx = pool.activeCount;
      pool.activeCount++;
    } else {
      idx = pool.overwriteCursor;
      pool.overwriteCursor = (pool.overwriteCursor + 1) % pool.capacity;
    }

    const slot = pool.slots[idx];
    slot.active = true;
    slot.owner = owner;
    slot.kind = kind;
    slot.position.copy(origin);
    slot.prevPosition.copy(origin);
    slot.direction.copy(direction);
    safeNormalize(slot.direction);
    slot.quat.setFromUnitVectors(WORLD_UP, slot.direction);
    slot.speed = speed;
    slot.damage = damage;
    slot.radius = radius;
    slot.traveled = 0;
    slot.maxRange = maxRange;
    slot.homingTurnRate = homingTurnRate;
    slot.homingDelay = homingDelay;
    slot.launchDelay = launchDelay;
    slot.trailAccum = 0;
    slot.spinY = 0;
    slot.scale = scale;
    slot.colorHex = colorHex;
    slot.targetEnemyId = targetEnemyId;
    slot.sourceEnemyId = sourceEnemyId;
    slot.isBossSpearReflection = isBossSpearReflection;
    slot.isSolarisCoreReflection = isSolarisCoreReflection;

    this.colorScratch.setHex(colorHex);
    pool.outerMesh.setColorAt(idx, this.colorScratch);
    this.writeInstanceMatrices(
      pool.outerMesh.instanceMatrix.array as Float32Array,
      pool.coreMesh.instanceMatrix.array as Float32Array,
      idx,
      slot.position,
      slot.quat,
      scale,
    );
    pool.outerMesh.count = pool.activeCount;
    pool.coreMesh.count = pool.activeCount;
    pool.outerMesh.visible = true;
    pool.coreMesh.visible = true;
    pool.outerMesh.instanceMatrix.needsUpdate = true;
    pool.coreMesh.instanceMatrix.needsUpdate = true;
    if (pool.outerMesh.instanceColor) {
      pool.outerMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.sharedOuterMat.dispose();
    this.sharedCoreMat.dispose();
    this.boltGeo.dispose();
    this.homingGeo.dispose();
    this.orbGeo.dispose();
    this.scene.remove(this.rootGroup);
  }
}
