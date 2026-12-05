import * as THREE from 'three';
import {
  ARENA_CONFIG,
  BOSS_ATTACK_CONFIG,
  ENEMY_CONFIGS,
  MAGIC_CONFIG,
  WAVE_DEFINITIONS,
  WORLD_COLORS,
} from '../config/constants';
import {
  _tmpVec1,
  _tmpVec2,
  _tmpVec3,
  _tmpVec4,
  _tmpVec5,
  WORLD_UP,
  clamp,
  computeLeadPosition,
  expDampFactor,
  safeNormalize,
} from '../engine/MathUtils';
import { type LockCandidate, selectSoftLockTarget } from '../engine/combatRules';
import type { PoolManager } from '../engine/PoolManager';
import type {
  BossAttackKind,
  BossHudInfo,
  DifficultyLevel,
  EnemyAIState,
  EnemyArchetype,
  FlightBoundaryResult,
  ProjectedEnemyMarker,
  ProjectileKind,
} from '../types/game';
import {
  type EnemyModelRig,
  createEnemyModel,
  disposeObjectHierarchy,
} from '../world/ProceduralModels';
import {
  type TowerCollisionResult,
  applyArenaBoundaryInto,
  resolveTowerCollisionInto,
} from './flightPhysics';

export interface EnemyEntity {
  id: number;
  archetype: EnemyArchetype;
  active: boolean;
  alive: boolean;
  hp: number;
  maxHp: number;
  hitRadius: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  evadeDir: THREE.Vector3;
  aimDir: THREE.Vector3;
  aiState: EnemyAIState;
  stateTimer: number;
  attackCooldown: number;
  orbitAngle: number;
  orbitSign: number;
  orbitElevation: number;
  hitFlashTimer: number;
  stunTimer: number;
  dyingTimer: number;
  bossPhase: 1 | 2;
  bossAttackCursor: number;
  currentBossAttack: BossAttackKind;
  warningLaserHandle: number;
  rig: EnemyModelRig;
}

export interface EnemyAttackCallbacks {
  spawnEnemyProjectile: (params: {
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
  }) => void;
  fireBossAstralCannon: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onEnemyTelegraph?: (isBoss: boolean) => void;
}

export interface EnemyDamageResult {
  hit: boolean;
  killed: boolean;
  isBoss: boolean;
  scoreValue: number;
  archetype: EnemyArchetype;
}

const MAX_CONCURRENT_ATTACKERS = 3;
const DYING_DURATION = 0.36;
const HIT_FLASH_DURATION = 0.06;

export class EnemyManager {
  private readonly scene: THREE.Scene;
  private readonly pools: PoolManager;
  private readonly enemies: EnemyEntity[] = [];
  private readonly lockCandidates: LockCandidate[] = [];
  private readonly dirToPlayer = new THREE.Vector3();
  private readonly laserEnd = new THREE.Vector3();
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
  private nextEntityId = 1;
  private difficulty: DifficultyLevel = 'NORMAL';
  private elapsedClock = 0;

  public constructor(scene: THREE.Scene, pools: PoolManager) {
    this.scene = scene;
    this.pools = pools;

    // Pre-allocate full roster so spawning waves never calls new Mesh() at runtime
    this.preallocatePool('SCOUT', 5);
    this.preallocatePool('SNIPER', 4);
    this.preallocatePool('BOSS', 1);
  }

  private preallocatePool(archetype: EnemyArchetype, count: number): void {
    const cfg = ENEMY_CONFIGS[archetype];
    for (let i = 0; i < count; i++) {
      const rig = createEnemyModel(archetype);
      rig.root.visible = false;
      this.scene.add(rig.root);

      this.enemies.push({
        id: this.nextEntityId++,
        archetype,
        active: false,
        alive: false,
        hp: cfg.maxHp,
        maxHp: cfg.maxHp,
        hitRadius: cfg.hitRadius,
        position: new THREE.Vector3(0, -500, 0),
        velocity: new THREE.Vector3(),
        evadeDir: new THREE.Vector3(1, 0, 0),
        aimDir: new THREE.Vector3(0, 0, 1),
        aiState: 'APPROACH',
        stateTimer: 0,
        attackCooldown: 1.5,
        orbitAngle: 0,
        orbitSign: i % 2 === 0 ? 1 : -1,
        orbitElevation: 0,
        hitFlashTimer: 0,
        stunTimer: 0,
        dyingTimer: 0,
        bossPhase: 1,
        bossAttackCursor: 0,
        currentBossAttack: 'ARCANE_RING',
        warningLaserHandle: -1,
        rig,
      });

      this.lockCandidates.push({
        id: 0,
        inFront: false,
        pixelDistFromCenter: 0,
        worldDistance: 0,
      });
    }
  }

  public setDifficulty(difficulty: DifficultyLevel): void {
    this.difficulty = difficulty;
  }

  public clearAll(): void {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.warningLaserHandle !== -1) {
        this.pools.releaseWarningLaser(e.warningLaserHandle);
        e.warningLaserHandle = -1;
      }
      e.active = false;
      e.alive = false;
      e.rig.root.visible = false;
      e.rig.telegraphCircle.visible = false;
      if (e.rig.phase2Aura) e.rig.phase2Aura.visible = false;
      this.resetHitFlash(e);
    }
  }

  public spawnWave(waveNumber: number, playerPos: THREE.Vector3): void {
    this.clearAll();
    const def = WAVE_DEFINITIONS[clamp(waveNumber - 1, 0, WAVE_DEFINITIONS.length - 1)];
    const hpMult = this.difficulty === 'HARD' ? 1.25 : 1.0;

    let spawnIndex = 0;
    for (let s = 0; s < def.spawns.length; s++) {
      const group = def.spawns[s];
      for (let c = 0; c < group.count; c++) {
        const entity = this.acquireInactive(group.archetype);
        if (!entity) continue;

        const cfg = ENEMY_CONFIGS[group.archetype];
        entity.active = true;
        entity.alive = true;
        entity.maxHp = Math.round(cfg.maxHp * hpMult);
        entity.hp = entity.maxHp;
        entity.aiState = 'APPROACH';
        entity.stateTimer = 0;
        entity.attackCooldown = 1.4 + spawnIndex * 0.65;
        entity.hitFlashTimer = 0;
        entity.stunTimer = 0;
        entity.dyingTimer = 0;
        entity.bossPhase = 1;
        entity.bossAttackCursor = 0;
        entity.orbitSign = spawnIndex % 2 === 0 ? 1 : -1;
        entity.orbitAngle = (spawnIndex * 1.15) - 1.1;
        entity.orbitElevation = ((spawnIndex % 3) - 1) * 20;

        // Place enemies clearly ahead across the sky arena so they frame the opening vista
        if (group.archetype === 'BOSS') {
          entity.position.set(0, 212, 36);
        } else if (group.archetype === 'SNIPER') {
          const side = c % 2 === 0 ? -1 : 1;
          entity.position.set(
            side * (92 + c * 28),
            218 + (c % 2) * 26,
            clamp(playerPos.z - 165, -240, 120),
          );
        } else {
          const fanOffset = (c - (group.count - 1) * 0.5) * 44;
          entity.position.set(
            clamp(playerPos.x + fanOffset, -280, 280),
            clamp(playerPos.y + ((c % 3) - 1) * 14, 95, 290),
            clamp(playerPos.z - 115 - (c % 2) * 24, -220, 150),
          );
        }

        entity.velocity.set(0, 0, 0);
        entity.rig.root.position.copy(entity.position);
        entity.rig.root.scale.setScalar(1);
        entity.rig.root.visible = true;
        entity.rig.telegraphCircle.visible = false;
        if (entity.rig.phase2Aura) entity.rig.phase2Aura.visible = false;
        this.resetHitFlash(entity);

        // Dramatic spawn magic circle burst
        this.pools.spawnMagicCircle(
          entity.position,
          entity.rig.root.quaternion,
          group.archetype === 'BOSS' ? WORLD_COLORS.BOSS_AURA : WORLD_COLORS.SCOUT_ACCENT,
          1.5,
          group.archetype === 'BOSS' ? 14 : 6.5,
          0.6,
          2.8,
        );

        spawnIndex++;
      }
    }
  }

  public getEnemies(): readonly EnemyEntity[] {
    return this.enemies;
  }

  public getEnemyById(id: number | null): EnemyEntity | null {
    if (id === null) return null;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].id === id && this.enemies[i].active && this.enemies[i].alive) {
        return this.enemies[i];
      }
    }
    return null;
  }

  public getAliveCount(): number {
    let count = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].active && this.enemies[i].alive) count++;
    }
    return count;
  }

  public getBossPhase(): 1 | 2 | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.active && e.alive && e.archetype === 'BOSS') {
        return e.bossPhase;
      }
    }
    return null;
  }

  public getBossHudInfo(): BossHudInfo | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.active && e.alive && e.archetype === 'BOSS') {
        return {
          name: 'ARC WITCH',
          hp: Math.max(0, Math.round(e.hp)),
          maxHp: e.maxHp,
          phase: e.bossPhase,
          isStunned: e.aiState === 'STUNNED',
          isTelegraphing: e.aiState === 'TELEGRAPH',
        };
      }
    }
    return null;
  }

  public applyDamage(
    enemyId: number,
    damage: number,
    stunSec = 0,
  ): EnemyDamageResult | null {
    const enemy = this.getEnemyById(enemyId);
    if (!enemy) return null;

    const cfg = ENEMY_CONFIGS[enemy.archetype];
    enemy.hp = Math.max(0, enemy.hp - damage);
    enemy.hitFlashTimer = HIT_FLASH_DURATION;
    this.setHitFlash(enemy);

    // Boss Phase 2 transition at <= 50% HP
    if (
      enemy.archetype === 'BOSS' &&
      enemy.bossPhase === 1 &&
      enemy.hp > 0 &&
      enemy.hp <= enemy.maxHp * BOSS_ATTACK_CONFIG.PHASE2_HP_RATIO
    ) {
      enemy.bossPhase = 2;
      if (enemy.rig.phase2Aura) {
        enemy.rig.phase2Aura.visible = true;
      }
      this.pools.spawnExplosion(enemy.position, WORLD_COLORS.BOSS_AURA, 32, 36, 1.8, 0.7);
      this.pools.spawnMagicCircle(
        enemy.position,
        enemy.rig.root.quaternion,
        WORLD_COLORS.BOSS_GOLD,
        3.0,
        18,
        0.75,
        3.5,
      );
    }

    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.aiState = 'DYING';
      enemy.dyingTimer = DYING_DURATION;
      enemy.rig.telegraphCircle.visible = false;
      if (enemy.warningLaserHandle !== -1) {
        this.pools.releaseWarningLaser(enemy.warningLaserHandle);
        enemy.warningLaserHandle = -1;
      }
      this.pools.spawnExplosion(
        enemy.position,
        enemy.archetype === 'BOSS'
          ? WORLD_COLORS.BOSS_AURA
          : enemy.archetype === 'SNIPER'
            ? WORLD_COLORS.SNIPER_ACCENT
            : WORLD_COLORS.SCOUT_ACCENT,
        enemy.archetype === 'BOSS' ? 40 : 24,
        enemy.archetype === 'BOSS' ? 44 : 28,
        enemy.archetype === 'BOSS' ? 2.1 : 1.15,
        enemy.archetype === 'BOSS' ? 0.78 : 0.6,
      );
      if (enemy.archetype === 'BOSS') {
        this.pools.spawnMagicCircle(
          enemy.position,
          enemy.rig.root.quaternion,
          WORLD_COLORS.BOSS_GOLD,
          3.5,
          24,
          0.75,
          4.0,
        );
      }
      return {
        hit: true,
        killed: true,
        isBoss: enemy.archetype === 'BOSS',
        scoreValue: cfg.scoreValue,
        archetype: enemy.archetype,
      };
    }

    // Apply stun (e.g., reflected boss homing spear!)
    if (stunSec > 0) {
      enemy.aiState = 'STUNNED';
      enemy.stunTimer = Math.max(enemy.stunTimer, stunSec);
      enemy.rig.telegraphCircle.visible = false;
      if (enemy.warningLaserHandle !== -1) {
        this.pools.releaseWarningLaser(enemy.warningLaserHandle);
        enemy.warningLaserHandle = -1;
      }
    } else if (
      enemy.archetype !== 'BOSS' &&
      enemy.aiState === 'ORBIT_STRAFE' &&
      Math.random() < 0.35
    ) {
      // Responsive lateral evade after taking fire
      enemy.aiState = 'EVADE';
      enemy.stateTimer = 0.65;
      enemy.orbitSign = -enemy.orbitSign;
    }

    return {
      hit: true,
      killed: false,
      isBoss: enemy.archetype === 'BOSS',
      scoreValue: 0,
      archetype: enemy.archetype,
    };
  }

  /**
   * Advances only dying dissolve animations (used during boss slow-motion outro
   * so the boss smoothly dissolves while surviving escorts cannot move or fire).
   */
  public updateDyingOnly(dt: number): void {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || e.alive) continue;
      e.dyingTimer -= dt;
      const progress = clamp(1 - e.dyingTimer / DYING_DURATION, 0, 1);
      e.rig.root.scale.setScalar(Math.max(0.01, 1 - progress * 0.92));
      e.rig.bodyGroup.rotation.y += 12 * dt;
      e.rig.bodyGroup.rotation.z += 7 * dt;
      if (e.dyingTimer <= 0) {
        e.active = false;
        e.rig.root.visible = false;
        this.resetHitFlash(e);
      }
    }
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    callbacks: EnemyAttackCallbacks,
  ): void {
    this.elapsedClock += dt;

    // Count currently telegraphing/attacking non-boss enemies for crowd token fairness
    let activeAttackers = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (
        e.active &&
        e.alive &&
        e.archetype !== 'BOSS' &&
        (e.aiState === 'TELEGRAPH' || e.aiState === 'ATTACK')
      ) {
        activeAttackers++;
      }
    }

    const hardCooldownMult = this.difficulty === 'HARD' ? 0.82 : 1.0;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;

      // Dying dissolve transition
      if (!e.alive) {
        e.dyingTimer -= dt;
        const progress = clamp(1 - e.dyingTimer / DYING_DURATION, 0, 1);
        e.rig.root.scale.setScalar(Math.max(0.01, 1 - progress * 0.92));
        e.rig.bodyGroup.rotation.y += 12 * dt;
        e.rig.bodyGroup.rotation.z += 7 * dt;
        if (e.dyingTimer <= 0) {
          e.active = false;
          e.rig.root.visible = false;
          this.resetHitFlash(e);
        }
        continue;
      }

      // Hit flash decay
      if (e.hitFlashTimer > 0) {
        e.hitFlashTimer -= dt;
        if (e.hitFlashTimer <= 0) {
          this.resetHitFlash(e);
        }
      }

      const cfg = ENEMY_CONFIGS[e.archetype];
      this.dirToPlayer.copy(playerPos).sub(e.position);
      const distToPlayer = this.dirToPlayer.length();
      safeNormalize(this.dirToPlayer); // Dedicated field immune to pool/callback scratch clobbering

      // Spin accent rings & phase 2 aura
      for (let r = 0; r < e.rig.accentRings.length; r++) {
        const speed = e.archetype === 'BOSS' && e.bossPhase === 2 ? 2.6 : 1.3;
        e.rig.accentRings[r].rotation.z += (r % 2 === 0 ? speed : -speed) * dt;
      }
      if (e.rig.phase2Aura && e.rig.phase2Aura.visible) {
        e.rig.phase2Aura.rotation.y += 1.4 * dt;
        e.rig.phase2Aura.rotation.x += 0.7 * dt;
      }

      if (e.attackCooldown > 0) {
        e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      }

      // --- STUNNED STATE ---
      if (e.aiState === 'STUNNED') {
        e.stunTimer -= dt;
        e.velocity.multiplyScalar(Math.exp(-4.5 * dt));
        e.rig.bodyGroup.rotation.z = Math.sin(this.elapsedClock * 26) * 0.28;
        if (e.stunTimer <= 0) {
          e.rig.bodyGroup.rotation.z = 0;
          e.aiState = 'ORBIT_STRAFE';
          e.attackCooldown = 1.0;
        }
      } else if (e.aiState === 'TELEGRAPH') {
        e.stateTimer -= dt;
        const totalTelegraph =
          e.archetype === 'BOSS' && e.currentBossAttack === 'ASTRAL_CANNON'
            ? BOSS_ATTACK_CONFIG.CANNON_TELEGRAPH
            : cfg.telegraphDuration;
        const progress = clamp(1 - e.stateTimer / totalTelegraph, 0, 1);

        // Slow hover during telegraph so attack silhouette is clear
        e.velocity.multiplyScalar(Math.exp(-3.5 * dt));
        e.rig.telegraphCircle.visible = true;
        e.rig.telegraphCircle.scale.setScalar(0.35 + progress * 0.95);
        e.rig.telegraphCircle.rotation.z += (3.5 + progress * 5.0) * dt;

        // Track aim toward player (lock final aim during last 0.25s so dodge is fair!)
        if (e.stateTimer > 0.25) {
          computeLeadPosition(
            e.position,
            playerPos,
            playerVel,
            cfg.projectileSpeed,
            _tmpVec2,
          );
          // Blend 50% lead + 50% direct so dodging works intuitively
          _tmpVec2.lerp(playerPos, 0.5).sub(e.position);
          safeNormalize(_tmpVec2);
          e.aimDir.copy(_tmpVec2);
        }

        // Update red warning laser sight for Sniper & Boss Astral Cannon
        const needsLaser =
          e.archetype === 'SNIPER' ||
          (e.archetype === 'BOSS' && e.currentBossAttack === 'ASTRAL_CANNON');
        if (needsLaser) {
          if (e.warningLaserHandle === -1) {
            e.warningLaserHandle = this.pools.acquireWarningLaser();
          }
          const laserRange =
            e.archetype === 'BOSS' ? BOSS_ATTACK_CONFIG.CANNON_RANGE : 320;
          this.laserEnd.copy(e.position).addScaledVector(e.aimDir, laserRange);
          const laserThickness =
            e.archetype === 'BOSS' ? 1.8 + progress * 2.0 : 0.9 + progress * 0.7;
          this.pools.updateWarningLaser(
            e.warningLaserHandle,
            e.position,
            this.laserEnd,
            e.stateTimer <= 0.25 ? 0xfef08a : 0xf43f5e,
            laserThickness,
          );
        }

        if (e.stateTimer <= 0) {
          e.rig.telegraphCircle.visible = false;
          if (e.warningLaserHandle !== -1) {
            this.pools.releaseWarningLaser(e.warningLaserHandle);
            e.warningLaserHandle = -1;
          }
          this.executeAttack(e, callbacks);
          const phaseMult =
            e.archetype === 'BOSS' && e.bossPhase === 2
              ? BOSS_ATTACK_CONFIG.PHASE2_COOLDOWN_MULT
              : 1.0;
          e.attackCooldown = cfg.attackCooldown * phaseMult * hardCooldownMult;
          e.aiState = 'ORBIT_STRAFE';
        }
      } else if (e.aiState === 'EVADE') {
        e.stateTimer -= dt;
        // Rapid lateral dash perpendicular to player vector
        _tmpVec2.crossVectors(this.dirToPlayer, WORLD_UP);
        safeNormalize(_tmpVec2);
        _tmpVec2.multiplyScalar(e.orbitSign * cfg.speed * 1.45);
        _tmpVec2.y = Math.sin(this.elapsedClock * 3 + e.id) * 10;
        e.velocity.lerp(_tmpVec2, expDampFactor(6.5, dt));
        if (e.stateTimer <= 0) {
          e.aiState = 'ORBIT_STRAFE';
        }
      } else {
        // APPROACH or ORBIT_STRAFE
        const idealDist = (cfg.minRange + cfg.maxRange) * 0.5;
        if (distToPlayer > cfg.maxRange) {
          e.aiState = 'APPROACH';
          _tmpVec2.copy(this.dirToPlayer).multiplyScalar(cfg.speed * 1.12);
          e.velocity.lerp(_tmpVec2, expDampFactor(3.8, dt));
        } else {
          e.aiState = 'ORBIT_STRAFE';
          // Emergency evade if player dives right into face
          if (distToPlayer < cfg.minRange * 0.62 && e.archetype !== 'BOSS') {
            e.aiState = 'EVADE';
            e.stateTimer = 0.75;
          } else {
            // Compute tangent orbit + gentle radial correction + vertical wave
            _tmpVec2.crossVectors(this.dirToPlayer, WORLD_UP);
            safeNormalize(_tmpVec2);
            const radialPush = clamp((distToPlayer - idealDist) * 0.45, -18, 18);
            const desiredY = clamp(
              playerPos.y +
                e.orbitElevation +
                Math.sin(this.elapsedClock * 1.1 + e.id) * 16,
              65,
              325,
            );
            const vertVel = clamp((desiredY - e.position.y) * 1.2, -18, 18);

            _tmpVec3
              .copy(_tmpVec2)
              .multiplyScalar(e.orbitSign * cfg.speed * 0.92)
              .addScaledVector(this.dirToPlayer, radialPush);
            _tmpVec3.y = vertVel;

            e.velocity.lerp(_tmpVec3, expDampFactor(4.0, dt));
          }

          // Initiate TELEGRAPH when cooldown ready and token available
          const canAttack =
            e.attackCooldown <= 0 &&
            (e.archetype === 'BOSS' || activeAttackers < MAX_CONCURRENT_ATTACKERS);
          if (canAttack) {
            if (e.archetype !== 'BOSS') activeAttackers++;
            this.beginTelegraph(e, playerPos);
            if (e.archetype === 'SNIPER' || e.archetype === 'BOSS') {
              callbacks.onEnemyTelegraph?.(e.archetype === 'BOSS');
            }
          }
        }
      }

      // Integrate position & keep inside sky arena + outside central tower (Zero-GC)
      e.position.addScaledVector(e.velocity, dt);
      const bounded = applyArenaBoundaryInto(
        e.position.x,
        e.position.y,
        e.position.z,
        e.velocity.x,
        e.velocity.y,
        e.velocity.z,
        dt,
        this.boundaryScratch,
      );
      const deflected = resolveTowerCollisionInto(
        bounded.x,
        bounded.y,
        bounded.z,
        bounded.vx,
        bounded.vy,
        bounded.vz,
        this.towerScratch,
      );
      e.position.set(deflected.x, deflected.y, deflected.z);
      e.velocity.set(deflected.vx, deflected.vy, deflected.vz);

      // Update visual root & orient toward aimDir during telegraph or player otherwise (model forward is -Z)
      e.rig.root.position.copy(e.position);
      const faceDir = e.aiState === 'TELEGRAPH' ? e.aimDir : this.dirToPlayer;
      _tmpVec4.copy(e.position).sub(faceDir); // LookAt points +Z, so invert to point -Z forward
      e.rig.root.lookAt(_tmpVec4);
    }
  }

  /**
   * Projects all alive enemies into viewport coordinates for HUD target brackets,
   * offscreen directional arrows, soft-lock selection, and 1st-order lead reticle.
   */
  public projectEnemiesToHud(
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    viewportW: number,
    viewportH: number,
    hardLockId: number | null,
    outMarkers: ProjectedEnemyMarker[],
  ): { softLockId: number | null; validHardLockId: number | null; count: number } {
    let validHardLockId: number | null = null;
    let markerCount = 0;
    let lockCandidateCount = 0;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active || !e.alive) continue;

      const worldDistance = e.position.distanceTo(playerPos);
      if (hardLockId === e.id && worldDistance <= MAGIC_CONFIG.HARD_LOCK_MAX_DIST) {
        validHardLockId = e.id;
      }

      // Transform into camera space to reliably detect front vs behind camera
      _tmpVec1.copy(e.position).applyMatrix4(camera.matrixWorldInverse);
      const inFront = _tmpVec1.z < -0.5;

      // Project into NDC
      _tmpVec2.copy(e.position).project(camera);
      let ndcX = _tmpVec2.x;
      let ndcY = _tmpVec2.y;
      if (!inFront) {
        ndcX = -ndcX;
        ndcY = -ndcY;
      }

      const screenX = (ndcX + 1) * 0.5;
      const screenY = (1 - ndcY) * 0.5;
      const onScreen =
        inFront &&
        _tmpVec2.z >= -1 &&
        _tmpVec2.z <= 1 &&
        screenX >= 0.04 &&
        screenX <= 0.96 &&
        screenY >= 0.05 &&
        screenY <= 0.95;

      const dxPx = (screenX - 0.5) * viewportW;
      const dyPx = (screenY - 0.5) * viewportH;
      const pixelDist = Math.hypot(dxPx, dyPx);
      const offscreenAngleRad = Math.atan2(dyPx, dxPx);

      const cand = this.lockCandidates[lockCandidateCount];
      cand.id = e.id;
      cand.inFront = inFront && _tmpVec2.z >= -1 && _tmpVec2.z <= 1;
      cand.pixelDistFromCenter = pixelDist;
      cand.worldDistance = worldDistance;
      lockCandidateCount++;

      let m = outMarkers[markerCount];
      if (!m) {
        m = {
          id: e.id,
          archetype: e.archetype,
          screenX: 0.5,
          screenY: 0.5,
          inFront: true,
          onScreen: false,
          offscreenAngleRad: 0,
          distance: 0,
          hp: 0,
          maxHp: 1,
          isSoftLocked: false,
          isHardLocked: false,
          isTelegraphing: false,
          isStunned: false,
          leadScreenX: null,
          leadScreenY: null,
        };
        outMarkers.push(m);
      }
      m.id = e.id;
      m.archetype = e.archetype;
      m.screenX = clamp(screenX, 0.04, 0.96);
      m.screenY = clamp(screenY, 0.05, 0.95);
      m.inFront = inFront;
      m.onScreen = onScreen;
      m.offscreenAngleRad = offscreenAngleRad;
      m.distance = Math.round(worldDistance);
      m.hp = Math.max(0, Math.round(e.hp));
      m.maxHp = e.maxHp;
      m.isSoftLocked = false;
      m.isHardLocked = validHardLockId === e.id;
      m.isTelegraphing = e.aiState === 'TELEGRAPH';
      m.isStunned = e.aiState === 'STUNNED';
      m.leadScreenX = null;
      m.leadScreenY = null;
      markerCount++;
    }

    const softLockId = selectSoftLockTarget(
      this.lockCandidates,
      MAGIC_CONFIG.SOFT_LOCK_RADIUS_PX,
      MAGIC_CONFIG.SOFT_LOCK_MAX_DIST,
      lockCandidateCount,
    );
    const primaryLockId = validHardLockId ?? softLockId;

    // Populate lock flags & 1st-order lead indicator for active locked target
    for (let i = 0; i < markerCount; i++) {
      const m = outMarkers[i];
      m.isSoftLocked = m.id === softLockId;
      m.isHardLocked = m.id === validHardLockId;

      if (m.id === primaryLockId && m.onScreen) {
        const enemy = this.getEnemyById(m.id);
        if (enemy) {
          computeLeadPosition(
            playerPos,
            enemy.position,
            enemy.velocity,
            MAGIC_CONFIG.BOLT_SPEED,
            _tmpVec5,
          );
          _tmpVec5.project(camera);
          if (_tmpVec5.z >= -1 && _tmpVec5.z <= 1) {
            const lx = (_tmpVec5.x + 1) * 0.5;
            const ly = (1 - _tmpVec5.y) * 0.5;
            if (lx >= 0.02 && lx <= 0.98 && ly >= 0.02 && ly <= 0.98) {
              m.leadScreenX = lx;
              m.leadScreenY = ly;
            }
          }
        }
      }
    }

    return { softLockId, validHardLockId, count: markerCount };
  }

  public dispose(): void {
    this.clearAll();
    for (let i = 0; i < this.enemies.length; i++) {
      disposeObjectHierarchy(this.enemies[i].rig.root);
      this.scene.remove(this.enemies[i].rig.root);
    }
  }

  private acquireInactive(archetype: EnemyArchetype): EnemyEntity | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active && e.archetype === archetype) {
        return e;
      }
    }
    return null;
  }

  private beginTelegraph(e: EnemyEntity, playerPos: THREE.Vector3): void {
    const cfg = ENEMY_CONFIGS[e.archetype];
    e.aiState = 'TELEGRAPH';

    _tmpVec5.copy(playerPos).sub(e.position);
    safeNormalize(_tmpVec5);
    e.aimDir.copy(_tmpVec5);

    if (e.archetype === 'BOSS') {
      const pool: readonly BossAttackKind[] =
        e.bossPhase === 2
          ? ['ARCANE_RING', 'HOMING_SPEARS', 'ASTRAL_CANNON']
          : ['ARCANE_RING', 'HOMING_SPEARS'];
      e.currentBossAttack = pool[e.bossAttackCursor % pool.length];
      e.bossAttackCursor++;
      e.stateTimer =
        e.currentBossAttack === 'ASTRAL_CANNON'
          ? BOSS_ATTACK_CONFIG.CANNON_TELEGRAPH
          : cfg.telegraphDuration;
    } else {
      e.stateTimer = cfg.telegraphDuration;
    }
  }

  private executeAttack(e: EnemyEntity, callbacks: EnemyAttackCallbacks): void {
    const cfg = ENEMY_CONFIGS[e.archetype];

    if (e.archetype === 'SCOUT') {
      callbacks.spawnEnemyProjectile({
        kind: 'ENEMY_BOLT',
        origin: e.position,
        direction: e.aimDir,
        speed: cfg.projectileSpeed,
        damage: cfg.projectileDamage,
        radius: cfg.projectileRadius,
        maxRange: 260,
        homingTurnRate: 0,
        sourceEnemyId: e.id,
        launchDelay: 0,
      });
      return;
    }

    if (e.archetype === 'SNIPER') {
      callbacks.spawnEnemyProjectile({
        kind: 'ENEMY_SNIPE',
        origin: e.position,
        direction: e.aimDir,
        speed: cfg.projectileSpeed,
        damage: cfg.projectileDamage,
        radius: cfg.projectileRadius,
        maxRange: 340,
        homingTurnRate: 0,
        sourceEnemyId: e.id,
        launchDelay: 0,
      });
      this.pools.spawnMagicCircle(
        e.position,
        e.rig.root.quaternion,
        WORLD_COLORS.SNIPER_ACCENT,
        1.5,
        5.5,
        0.35,
        4.0,
      );
      return;
    }

    // BOSS 3-attack rotation
    if (e.currentBossAttack === 'ARCANE_RING') {
      const ringCount =
        e.bossPhase === 2
          ? BOSS_ATTACK_CONFIG.RING_COUNT_P2
          : BOSS_ATTACK_CONFIG.RING_COUNT_P1;
      // Construct orthonormal basis perpendicular to aimDir
      _tmpVec2.crossVectors(e.aimDir, WORLD_UP);
      safeNormalize(_tmpVec2);
      _tmpVec3.crossVectors(_tmpVec2, e.aimDir);
      safeNormalize(_tmpVec3);

      for (let i = 0; i < ringCount; i++) {
        const angle = (i / ringCount) * Math.PI * 2;
        const ringRad = 7.5;
        _tmpVec4
          .copy(e.position)
          .addScaledVector(_tmpVec2, Math.cos(angle) * ringRad)
          .addScaledVector(_tmpVec3, Math.sin(angle) * ringRad);
        callbacks.spawnEnemyProjectile({
          kind: 'BOSS_RING_ORB',
          origin: _tmpVec4,
          direction: e.aimDir,
          speed: BOSS_ATTACK_CONFIG.RING_ORB_SPEED,
          damage: BOSS_ATTACK_CONFIG.RING_ORB_DAMAGE,
          radius: BOSS_ATTACK_CONFIG.RING_ORB_RADIUS,
          maxRange: 340,
          homingTurnRate: 0,
          sourceEnemyId: e.id,
          launchDelay: 0.14 + i * 0.08,
        });
      }
      return;
    }

    if (e.currentBossAttack === 'HOMING_SPEARS') {
      _tmpVec2.crossVectors(e.aimDir, WORLD_UP);
      safeNormalize(_tmpVec2);
      for (let i = 0; i < BOSS_ATTACK_CONFIG.SPEAR_COUNT; i++) {
        const offset = (i - 1) * 5.0;
        _tmpVec3
          .copy(e.position)
          .addScaledVector(_tmpVec2, offset)
          .addScaledVector(WORLD_UP, i === 1 ? 3.5 : 0.8);
        _tmpVec4.copy(e.aimDir).addScaledVector(_tmpVec2, (i - 1) * 0.25);
        safeNormalize(_tmpVec4);
        callbacks.spawnEnemyProjectile({
          kind: 'BOSS_HOMING_SPEAR',
          origin: _tmpVec3,
          direction: _tmpVec4,
          speed: BOSS_ATTACK_CONFIG.SPEAR_SPEED,
          damage: BOSS_ATTACK_CONFIG.SPEAR_DAMAGE,
          radius: BOSS_ATTACK_CONFIG.SPEAR_RADIUS,
          maxRange: 340,
          homingTurnRate: BOSS_ATTACK_CONFIG.SPEAR_TURN_RATE,
          sourceEnemyId: e.id,
          launchDelay: 0.06 * i,
        });
      }
      return;
    }

    // ASTRAL_CANNON (Phase 2 extreme laser)
    callbacks.fireBossAstralCannon(e.position, e.aimDir);
  }

  private setHitFlash(e: EnemyEntity): void {
    for (let i = 0; i < e.rig.hitFlashMaterials.length; i++) {
      e.rig.hitFlashMaterials[i].emissive.setHex(0xffffff);
      e.rig.hitFlashMaterials[i].emissiveIntensity = 1.4;
    }
  }

  private resetHitFlash(e: EnemyEntity): void {
    for (let i = 0; i < e.rig.hitFlashMaterials.length; i++) {
      e.rig.hitFlashMaterials[i].emissive.setHex(e.rig.baseEmissiveColors[i]);
      e.rig.hitFlashMaterials[i].emissiveIntensity =
        e.rig.baseEmissiveColors[i] === 0 ? 0 : 1.5;
    }
  }
}
