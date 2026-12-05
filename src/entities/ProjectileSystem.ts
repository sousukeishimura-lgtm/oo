import * as THREE from 'three';
import {
  BOSS_ATTACK_CONFIG,
  FLIGHT_CONFIG,
  MAGIC_CONFIG,
  POOL_LIMITS,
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
import { evaluateIncomingHit } from '../engine/combatRules';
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
  targetEnemyId: number | null;
  sourceEnemyId: number | null;
  isBossSpearReflection: boolean;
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
  ) => void;
  onPlayerDamaged: (damage: number, guarded: boolean) => void;
  onJustGuard: (hitPos: THREE.Vector3, reflectedBossSpear: boolean) => void;
}

const HOMING_SALVO_OFFSETS: readonly { readonly rx: number; readonly uy: number }[] = [
  { rx: -0.62, uy: 0.45 },
  { rx: 0.62, uy: 0.45 },
  { rx: -0.95, uy: 0.15 },
  { rx: 0.95, uy: 0.15 },
];

/**
 * Zero-GC pooled ProjectileSystem managing player bolts (120), homing darts (32),
 * enemy projectiles (150), penetrating Starlight Lance rays, Boss Astral Cannon,
 * and continuous collision detection (CCD).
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

  private readonly boltGeo: THREE.CylinderGeometry;
  private readonly homingGeo: THREE.ConeGeometry;
  private readonly orbGeo: THREE.IcosahedronGeometry;

  public constructor(scene: THREE.Scene, pools: PoolManager) {
    this.scene = scene;
    this.pools = pools;
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // Shared geometries oriented along +Y (aligned dynamically via setFromUnitVectors)
    this.boltGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.2, 7);
    this.homingGeo = new THREE.ConeGeometry(0.36, 2.0, 6);
    this.orbGeo = new THREE.IcosahedronGeometry(0.65, 1);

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
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, material);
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
        targetEnemyId: null,
        sourceEnemyId: null,
        isBossSpearReflection: false,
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
      colorHex: WORLD_COLORS.PLAYER_BOLT,
      scale: 1.0,
    });
  }

  public spawnPlayerHomingSalvo(
    origin: THREE.Vector3,
    forward: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    targetEnemyId: number | null,
  ): void {
    // 4 missiles fan out symmetrically left/right & upward before homing at 4.2 rad/s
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
  ): void {
    const slot = this.playerBolts[this.playerBoltCursor];
    this.playerBoltCursor = (this.playerBoltCursor + 1) % POOL_LIMITS.PLAYER_BOLTS;

    this.initSlot(slot, {
      owner: 'PLAYER',
      kind: 'PLAYER_REFLECT',
      origin,
      direction,
      speed: MAGIC_CONFIG.BARRIER_REFLECT_SPEED,
      damage: isBossSpearReflection
        ? MAGIC_CONFIG.BARRIER_BOSS_SPEAR_REFLECT_DAMAGE
        : MAGIC_CONFIG.BARRIER_REFLECT_DAMAGE,
      radius: isBossSpearReflection ? 1.15 : 0.85,
      maxRange: 380,
      homingTurnRate: targetEnemyId !== null ? 5.5 : 0,
      homingDelay: 0,
      launchDelay: 0,
      targetEnemyId,
      sourceEnemyId: null,
      isBossSpearReflection,
      colorHex: WORLD_COLORS.BARRIER_JUST_GUARD,
      scale: isBossSpearReflection ? 2.1 : 1.5,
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
    const isHomingSpear = params.kind === 'BOSS_HOMING_SPEAR';
    const slot = isHomingSpear
      ? this.homingMissiles[this.homingCursor]
      : this.enemyProjectiles[this.enemyCursor];
    if (isHomingSpear) {
      this.homingCursor = (this.homingCursor + 1) % POOL_LIMITS.HOMING_PROJECTILES;
    } else {
      this.enemyCursor = (this.enemyCursor + 1) % POOL_LIMITS.ENEMY_PROJECTILES;
    }

    const colorHex =
      params.kind === 'ENEMY_SNIPE'
        ? WORLD_COLORS.ENEMY_SNIPE
        : params.kind === 'BOSS_RING_ORB'
          ? WORLD_COLORS.BOSS_ORB
          : params.kind === 'BOSS_HOMING_SPEAR'
            ? WORLD_COLORS.BOSS_SPEAR
            : WORLD_COLORS.ENEMY_BOLT;

    const scale =
      params.kind === 'BOSS_RING_ORB'
        ? 1.75
        : params.kind === 'BOSS_HOMING_SPEAR'
          ? 1.7
          : params.kind === 'ENEMY_SNIPE'
            ? 1.25
            : 1.0;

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
      colorHex,
      scale,
    });
  }

  /**
   * Magic 3: Starlight Lance — instant penetrating laser beam (350m, radius 1.8m, 55 dmg).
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
        events.onEnemyDamaged(e.id, MAGIC_CONFIG.LANCE_DAMAGE, 0, this.hitPoint, true);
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
    this.beamEnd.copy(origin).addScaledVector(direction, BOSS_ATTACK_CONFIG.CANNON_RANGE);
    this.pools.spawnBeam(
      origin,
      this.beamEnd,
      BOSS_ATTACK_CONFIG.CANNON_RADIUS,
      0xfef08a,
      WORLD_COLORS.BOSS_ORB,
      BOSS_ATTACK_CONFIG.CANNON_DURATION,
    );

    const hitRadius =
      (barrierActive ? MAGIC_CONFIG.BARRIER_RADIUS : FLIGHT_CONFIG.PLAYER_COLLISION_RADIUS) +
      BOSS_ATTACK_CONFIG.CANNON_RADIUS;
    if (segmentIntersectsSphere(origin, this.beamEnd, playerPos, hitRadius, this.hitPoint)) {
      _tmpVec3.copy(origin).sub(playerPos);
      safeNormalize(_tmpVec3);
      const frontDot = playerForward.dot(_tmpVec3);

      const evalRes = evaluateIncomingHit(
        BOSS_ATTACK_CONFIG.CANNON_DAMAGE,
        playerInvulnerable,
        barrierActive,
        barrierElapsedSec,
        frontDot,
      );

      if (evalRes.outcome === 'EVADED') {
        return;
      }

      if (evalRes.outcome === 'JUST_GUARD') {
        this.pools.spawnExplosion(playerPos, WORLD_COLORS.BARRIER_JUST_GUARD, 22, 32, 1.4, 0.45);
        events.onJustGuard(playerPos, false);
      } else {
        this.pools.spawnExplosion(playerPos, WORLD_COLORS.BOSS_ORB, 16, 24, 1.2, 0.4);
        events.onPlayerDamaged(evalRes.finalDamage, evalRes.outcome === 'GUARDED');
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

      // Staggered launch delay (used by Boss Arcane Ring orbs hovering in formation)
      if (p.launchDelay > 0) {
        p.launchDelay -= dt;
        p.mesh.rotation.y += 4.0 * dt;
        if (p.launchDelay <= 0) {
          // Re-aim at player right as ring orb launches
          _tmpVec1.copy(playerPos).sub(p.position);
          safeNormalize(_tmpVec1);
          p.direction.copy(_tmpVec1);
        }
        continue;
      }

      // Homing steering with clamped angular rate (rad/s)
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

      // Advance position
      p.prevPosition.copy(p.position);
      const stepDist = p.speed * dt;
      p.position.addScaledVector(p.direction, stepDist);
      p.traveled += stepDist;

      // Update mesh transform
      p.mesh.position.copy(p.position);
      _tmpQuat1.setFromUnitVectors(WORLD_UP, p.direction);
      p.mesh.quaternion.copy(_tmpQuat1);

      if (p.traveled >= p.maxRange) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      // --- CCD COLLISION DETECTION ---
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
            const stunSec =
              p.isBossSpearReflection && enemy.archetype === 'BOSS'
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
            );
            break;
          }
        }
      } else {
        // Enemy projectile vs Player (Barrier radius expands interception slightly when active)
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
          // Incoming vector from player toward projectile origin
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

          // Barrel-roll i-frames: projectile passes straight through without vanishing
          if (evalRes.outcome === 'EVADED') {
            continue;
          }

          p.active = false;
          p.mesh.visible = false;

          if (evalRes.outcome === 'JUST_GUARD') {
            // Reflect projectile back toward its attacker!
            const attacker = enemyManager.getEnemyById(p.sourceEnemyId);
            if (attacker) {
              _tmpVec4.copy(attacker.position).sub(playerPos);
              safeNormalize(_tmpVec4);
            } else {
              _tmpVec4.copy(p.direction).negate();
            }
            const isBossSpear = p.kind === 'BOSS_HOMING_SPEAR';
            this.spawnReflectedBolt(
              _tmpVec2,
              _tmpVec4,
              attacker ? attacker.id : null,
              isBossSpear,
            );
            this.pools.spawnExplosion(
              _tmpVec2,
              WORLD_COLORS.BARRIER_JUST_GUARD,
              22,
              32,
              1.35,
              0.45,
            );
            events.onJustGuard(_tmpVec2, isBossSpear);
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
    slot.targetEnemyId = cfg.targetEnemyId;
    slot.sourceEnemyId = cfg.sourceEnemyId;
    slot.isBossSpearReflection = cfg.isBossSpearReflection;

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
    this.boltGeo.dispose();
    this.homingGeo.dispose();
    this.orbGeo.dispose();
    this.scene.remove(this.rootGroup);
  }
}
