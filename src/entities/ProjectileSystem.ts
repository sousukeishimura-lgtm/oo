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
  speed: number;
  damage: number;
  radius: number;
  traveled: number;
  maxRange: number;
  homingTurnRate: number;
  homingDelay: number;
  launchDelay: number;
  trailAccum: number;
  targetEnemyId: number | null;
  sourceEnemyId: number | null;
  isBossSpearReflection: boolean;
  isSolarisCoreReflection: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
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
 * Zero-GC pooled ProjectileSystem managing player bolts/spread/meteor, homing darts,
 * enemy projectiles, penetrating Starlight Lance rays, Boss Astral Cannon, Solaris Judgement Ray,
 * and continuous collision detection (CCD) with Bloom-ready dual-layer bright cores.
 */
export class ProjectileSystem {
  private readonly scene: THREE.Scene;
  private readonly rootGroup: THREE.Group;
  private readonly pools: PoolManager;

  private readonly playerBolts: ProjectileSlot[] = [];
  private playerBoltCursor = 0;

  private readonly homingMissiles: ProjectileSlot[] = [];
  private homingCursor = 0;

  private readonly enemyProjectiles: ProjectileSlot[] = [];
  private enemyCursor = 0;

  private readonly beamEnd = new THREE.Vector3();
  private readonly hitPoint = new THREE.Vector3();
  private readonly spreadDirScratch = new THREE.Vector3();
  private readonly splashQuatScratch = new THREE.Quaternion();

  private readonly boltGeo: THREE.CylinderGeometry;
  private readonly homingGeo: THREE.ConeGeometry;
  private readonly orbGeo: THREE.IcosahedronGeometry;
  private readonly sharedCoreMat: THREE.MeshBasicMaterial;

  public constructor(scene: THREE.Scene, pools: PoolManager) {
    this.scene = scene;
    this.pools = pools;
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    this.boltGeo = new THREE.CylinderGeometry(0.2, 0.3, 2.3, 7);
    this.homingGeo = new THREE.ConeGeometry(0.38, 2.1, 6);
    this.orbGeo = new THREE.IcosahedronGeometry(0.68, 1);

    // Incandescent white-hot inner core shared across all projectiles for selective Bloom
    this.sharedCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    this.allocatePool(this.playerBolts, POOL_LIMITS.PLAYER_BOLTS, this.boltGeo, 'PLAYER', 'PLAYER_BOLT');
    this.allocatePool(this.homingMissiles, POOL_LIMITS.HOMING_PROJECTILES, this.homingGeo, 'PLAYER', 'PLAYER_HOMING');
    this.allocatePool(this.enemyProjectiles, POOL_LIMITS.ENEMY_PROJECTILES, this.orbGeo, 'ENEMY', 'ENEMY_BOLT');
  }

  private allocatePool(
    targetList: ProjectileSlot[],
    count: number,
    geo: THREE.BufferGeometry,
    defaultOwner: ProjectileOwner,
    defaultKind: ProjectileKind,
  ): void {
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: WORLD_COLORS.PLAYER_BOLT,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, material);

      // White-hot inner core child mesh (Zero-GC, scales automatically with parent)
      const innerCore = new THREE.Mesh(geo, this.sharedCoreMat);
      innerCore.scale.set(0.52, 0.78, 0.52);
      mesh.add(innerCore);

      mesh.visible = false;
      this.rootGroup.add(mesh);

      targetList.push({
        active: false,
        owner: defaultOwner,
        kind: defaultKind,
        position: new THREE.Vector3(),
        prevPosition: new THREE.Vector3(),
        direction: new THREE.Vector3(0, 0, -1),
        speed: 100,
        damage: 10,
        radius: 0.5,
        traveled: 0,
        maxRange: 280,
        homingTurnRate: 0,
        homingDelay: 0,
        launchDelay: 0,
        trailAccum: 0,
        targetEnemyId: null,
        sourceEnemyId: null,
        isBossSpearReflection: false,
        isSolarisCoreReflection: false,
        mesh,
        material,
      });
    }
  }

  public clearAll(): void {
    const clearList = (list: ProjectileSlot[]): void => {
      for (let i = 0; i < list.length; i++) {
        list[i].active = false;
        list[i].mesh.visible = false;
      }
    };
    clearList(this.playerBolts);
    clearList(this.homingMissiles);
    clearList(this.enemyProjectiles);
  }

  public spawnPlayerBolt(origin: THREE.Vector3, direction: THREE.Vector3): void {
    const slot = this.playerBolts[this.playerBoltCursor];
    this.playerBoltCursor = (this.playerBoltCursor + 1) % POOL_LIMITS.PLAYER_BOLTS;

    this.initSlot(slot, {
      owner: 'PLAYER',
      kind: 'PLAYER_BOLT',
      origin,
      direction,
      speed: MAGIC_CONFIG.BOLT_SPEED,
      damage: MAGIC_CONFIG.BOLT_DAMAGE,
      radius: MAGIC_CONFIG.BOLT_RADIUS,
      maxRange: MAGIC_CONFIG.BOLT_RANGE,
      homingTurnRate: 0,
      homingDelay: 0,
      launchDelay: 0,
      targetEnemyId: null,
      sourceEnemyId: null,
      isBossSpearReflection: false,
      isSolarisCoreReflection: false,
      colorHex: WORLD_COLORS.PLAYER_BOLT,
      scale: 1.0,
    });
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
      const slot = this.playerBolts[this.playerBoltCursor];
      this.playerBoltCursor = (this.playerBoltCursor + 1) % POOL_LIMITS.PLAYER_BOLTS;

      const angle = SPREAD_ANGLES[i];
      this.spreadDirScratch
        .copy(direction)
        .multiplyScalar(Math.cos(angle))
        .addScaledVector(right, Math.sin(angle));
      safeNormalize(this.spreadDirScratch, direction);

      this.initSlot(slot, {
        owner: 'PLAYER',
        kind: 'PLAYER_SPREAD',
        origin,
        direction: this.spreadDirScratch,
        speed: MAGIC_CONFIG.SPREAD_SPEED,
        damage: MAGIC_CONFIG.SPREAD_DAMAGE,
        radius: MAGIC_CONFIG.SPREAD_RADIUS,
        maxRange: MAGIC_CONFIG.SPREAD_RANGE,
        homingTurnRate: 0,
        homingDelay: 0,
        launchDelay: 0,
        targetEnemyId: null,
        sourceEnemyId: null,
        isBossSpearReflection: false,
        isSolarisCoreReflection: false,
        colorHex: WORLD_COLORS.PLAYER_SPREAD,
        scale: 0.92,
      });
    }
  }

  /**
   * Heavy 2: Meteor Flare — giant fiery orb (105 m/s, range 300m) that detonates in a 22m AoE.
   */
  public spawnPlayerMeteor(origin: THREE.Vector3, direction: THREE.Vector3): void {
    const slot = this.enemyProjectiles[this.enemyCursor];
    this.enemyCursor = (this.enemyCursor + 1) % POOL_LIMITS.ENEMY_PROJECTILES;

    this.initSlot(slot, {
      owner: 'PLAYER',
      kind: 'PLAYER_METEOR',
      origin,
      direction,
      speed: MAGIC_CONFIG.METEOR_SPEED,
      damage: MAGIC_CONFIG.METEOR_MAX_DAMAGE,
      radius: MAGIC_CONFIG.METEOR_RADIUS,
      maxRange: MAGIC_CONFIG.METEOR_RANGE,
      homingTurnRate: 0,
      homingDelay: 0,
      launchDelay: 0,
      targetEnemyId: null,
      sourceEnemyId: null,
      isBossSpearReflection: false,
      isSolarisCoreReflection: false,
      colorHex: WORLD_COLORS.PLAYER_METEOR,
      scale: 2.8,
    });
  }

  public spawnPlayerHomingSalvo(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    targetEnemyId: number | null,
  ): void {
    for (let i = 0; i < MAGIC_CONFIG.HOMING_COUNT; i++) {
      const slot = this.homingMissiles[this.homingCursor];
      this.homingCursor = (this.homingCursor + 1) % POOL_LIMITS.HOMING_PROJECTILES;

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

      this.initSlot(slot, {
        owner: 'PLAYER',
        kind: 'PLAYER_HOMING',
        origin: _tmpVec2,
        direction: _tmpVec1,
        speed: MAGIC_CONFIG.HOMING_SPEED,
        damage: MAGIC_CONFIG.HOMING_DAMAGE,
        radius: MAGIC_CONFIG.HOMING_RADIUS,
        maxRange: MAGIC_CONFIG.HOMING_RANGE,
        homingTurnRate: targetEnemyId !== null ? MAGIC_CONFIG.HOMING_TURN_RATE : 0,
        homingDelay: MAGIC_CONFIG.HOMING_SPREAD_DELAY,
        launchDelay: 0,
        targetEnemyId,
        sourceEnemyId: null,
        isBossSpearReflection: false,
        isSolarisCoreReflection: false,
        colorHex: WORLD_COLORS.PLAYER_HOMING,
        scale: 1.2,
      });
    }
  }

  public spawnReflectedBolt(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    targetEnemyId: number | null,
    isBossSpearReflection: boolean,
    isSolarisCoreReflection = false,
  ): void {
    const slot = this.playerBolts[this.playerBoltCursor];
    this.playerBoltCursor = (this.playerBoltCursor + 1) % POOL_LIMITS.PLAYER_BOLTS;

    const damage = isSolarisCoreReflection
      ? MAGIC_CONFIG.BARRIER_SOLARIS_CORE_REFLECT_DAMAGE
      : isBossSpearReflection
        ? MAGIC_CONFIG.BARRIER_BOSS_SPEAR_REFLECT_DAMAGE
        : MAGIC_CONFIG.BARRIER_REFLECT_DAMAGE;

    this.initSlot(slot, {
      owner: 'PLAYER',
      kind: 'PLAYER_REFLECT',
      origin,
      direction,
      speed: MAGIC_CONFIG.BARRIER_REFLECT_SPEED,
      damage,
      radius: isSolarisCoreReflection ? 1.35 : isBossSpearReflection ? 1.15 : 0.85,
      maxRange: 400,
      homingTurnRate: targetEnemyId !== null ? 5.8 : 0,
      homingDelay: 0,
      launchDelay: 0,
      targetEnemyId,
      sourceEnemyId: null,
      isBossSpearReflection,
      isSolarisCoreReflection,
      colorHex: WORLD_COLORS.BARRIER_JUST_GUARD,
      scale: isSolarisCoreReflection ? 2.4 : isBossSpearReflection ? 2.1 : 1.5,
    });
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
    const slot = useSpearMesh
      ? this.homingMissiles[this.homingCursor]
      : this.enemyProjectiles[this.enemyCursor];
    if (useSpearMesh) {
      this.homingCursor = (this.homingCursor + 1) % POOL_LIMITS.HOMING_PROJECTILES;
    } else {
      this.enemyCursor = (this.enemyCursor + 1) % POOL_LIMITS.ENEMY_PROJECTILES;
    }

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

    this.initSlot(slot, {
      owner: 'ENEMY',
      kind: params.kind,
      origin: params.origin,
      direction: params.direction,
      speed: params.speed,
      damage: params.damage,
      radius: params.radius,
      maxRange: params.maxRange,
      homingTurnRate: params.homingTurnRate,
      homingDelay: 0.1,
      launchDelay: params.launchDelay,
      targetEnemyId: null,
      sourceEnemyId: params.sourceEnemyId,
      isBossSpearReflection: false,
      isSolarisCoreReflection: false,
      colorHex,
      scale,
    });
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
    list: ProjectileSlot[],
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
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.active) continue;

      if (p.launchDelay > 0) {
        p.launchDelay -= dt;
        p.mesh.rotation.y += 4.0 * dt;
        if (p.launchDelay <= 0 && p.kind === 'BOSS_RING_ORB') {
          _tmpVec1.copy(playerPos).sub(p.position);
          safeNormalize(_tmpVec1);
          p.direction.copy(_tmpVec1);
        }
        continue;
      }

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
            }
          }
        }
      }

      p.prevPosition.copy(p.position);
      const stepDist = p.speed * dt;
      p.position.addScaledVector(p.direction, stepDist);
      p.traveled += stepDist;

      p.mesh.position.copy(p.position);
      _tmpQuat1.setFromUnitVectors(WORLD_UP, p.direction);
      p.mesh.quaternion.copy(_tmpQuat1);

      // Fiery trail embers while Meteor Flare flies
      if (p.kind === 'PLAYER_METEOR') {
        p.trailAccum += dt;
        if (p.trailAccum >= 0.04) {
          p.trailAccum = 0;
          this.pools.spawnExplosion(p.position, WORLD_COLORS.PLAYER_METEOR, 3, 12, 0.9, 0.28);
        }
      }

      if (p.traveled >= p.maxRange) {
        p.active = false;
        p.mesh.visible = false;
        if (p.kind === 'PLAYER_METEOR') {
          this.detonateMeteor(p.position, enemies, events);
        }
        continue;
      }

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
            p.active = false;
            p.mesh.visible = false;

            if (p.kind === 'PLAYER_METEOR') {
              this.detonateMeteor(_tmpVec2, enemies, events);
              break;
            }

            const stunSec =
              p.isSolarisCoreReflection && enemy.archetype === 'BOSS_SOLARIS'
                ? MAGIC_CONFIG.BARRIER_SOLARIS_CORE_STUN_SEC
                : p.isBossSpearReflection && enemy.archetype === 'BOSS'
                  ? MAGIC_CONFIG.BARRIER_BOSS_SPEAR_STUN_SEC
                  : 0;

            this.pools.spawnExplosion(
              _tmpVec2,
              p.material.color.getHex(),
              p.kind === 'PLAYER_REFLECT' ? 20 : 10,
              22,
              p.kind === 'PLAYER_REFLECT' ? 1.3 : 0.85,
              0.38,
            );
            events.onEnemyDamaged(
              enemy.id,
              p.damage,
              stunSec,
              _tmpVec2,
              p.kind === 'PLAYER_REFLECT',
              p.kind === 'PLAYER_REFLECT',
              p.prevPosition,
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

          if (evalRes.outcome === 'EVADED') {
            continue;
          }

          p.active = false;
          p.mesh.visible = false;

          if (evalRes.outcome === 'JUST_GUARD') {
            const attacker = enemyManager.getEnemyById(p.sourceEnemyId);

            // Blade Witch melee slash wave countered by Just Guard -> immediate stun & 1.5x break!
            if (p.kind === 'ENEMY_SLASH' && attacker) {
              events.onBladeCountered?.(attacker.id, _tmpVec2);
            }

            if (attacker) {
              _tmpVec4.copy(attacker.position).sub(playerPos);
              safeNormalize(_tmpVec4);
            } else {
              _tmpVec4.copy(p.direction).negate();
            }
            const isBossSpear = p.kind === 'BOSS_HOMING_SPEAR';
            const isSolarisCore = p.kind === 'SOLARIS_CORE_SPEAR';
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
                : p.material.color.getHex(),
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
  }

  private initSlot(
    slot: ProjectileSlot,
    cfg: {
      owner: ProjectileOwner;
      kind: ProjectileKind;
      origin: THREE.Vector3;
      direction: THREE.Vector3;
      speed: number;
      damage: number;
      radius: number;
      maxRange: number;
      homingTurnRate: number;
      homingDelay: number;
      launchDelay: number;
      targetEnemyId: number | null;
      sourceEnemyId: number | null;
      isBossSpearReflection: boolean;
      isSolarisCoreReflection: boolean;
      colorHex: number;
      scale: number;
    },
  ): void {
    slot.active = true;
    slot.owner = cfg.owner;
    slot.kind = cfg.kind;
    slot.position.copy(cfg.origin);
    slot.prevPosition.copy(cfg.origin);
    slot.direction.copy(cfg.direction);
    safeNormalize(slot.direction);
    slot.speed = cfg.speed;
    slot.damage = cfg.damage;
    slot.radius = cfg.radius;
    slot.traveled = 0;
    slot.maxRange = cfg.maxRange;
    slot.homingTurnRate = cfg.homingTurnRate;
    slot.homingDelay = cfg.homingDelay;
    slot.launchDelay = cfg.launchDelay;
    slot.trailAccum = 0;
    slot.targetEnemyId = cfg.targetEnemyId;
    slot.sourceEnemyId = cfg.sourceEnemyId;
    slot.isBossSpearReflection = cfg.isBossSpearReflection;
    slot.isSolarisCoreReflection = cfg.isSolarisCoreReflection;

    slot.material.color.setHex(cfg.colorHex);
    slot.mesh.position.copy(slot.position);
    slot.mesh.scale.setScalar(cfg.scale);
    _tmpQuat1.setFromUnitVectors(WORLD_UP, slot.direction);
    slot.mesh.quaternion.copy(_tmpQuat1);
    slot.mesh.visible = true;
  }

  public dispose(): void {
    const disposeList = (list: ProjectileSlot[]): void => {
      for (const s of list) s.material.dispose();
    };
    disposeList(this.playerBolts);
    disposeList(this.homingMissiles);
    disposeList(this.enemyProjectiles);
    this.sharedCoreMat.dispose();
    this.boltGeo.dispose();
    this.homingGeo.dispose();
    this.orbGeo.dispose();
    this.scene.remove(this.rootGroup);
  }
}
