import * as THREE from 'three';
import {
  BLADE_ATTACK_CONFIG,
  BOSS_ATTACK_CONFIG,
  ENEMY_CONFIGS,
  MAGIC_CONFIG,
  SOLARIS_ATTACK_CONFIG,
  WARDEN_DEFENSE_CONFIG,
  WAVE_4_HARD_SPAWNS,
  WAVE_DEFINITIONS,
  WORLD_COLORS,
} from '../config/constants';
import {
  _tmpMat1,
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
import {
  type LockCandidate,
  evaluateWardenDefense,
  selectSoftLockTarget,
} from '../engine/combatRules';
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
  shieldHp: number;
  shieldMax: number;
  hitRadius: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  evadeDir: THREE.Vector3;
  aimDir: THREE.Vector3;
  facingDir: THREE.Vector3;
  aiState: EnemyAIState;
  stateTimer: number;
  attackCooldown: number;
  orbitAngle: number;
  orbitSign: number;
  orbitElevation: number;
  hitFlashTimer: number;
  stunTimer: number;
  breakTimer: number; // 1.5x break vulnerability window (Blade counter)
  dyingTimer: number;
  // Multi-shot / dash state (Warden 3-burst, Solaris 3-beam Judgement Ray, Blade 115m/s dash)
  burstRemaining: number;
  burstTimer: number;
  dashTimer: number;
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
  fireSolarisJudgementBeam: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onEnemyTelegraph?: (isBoss: boolean) => void;
  onBladeDash?: () => void;
}

export interface EnemyDamageResult {
  hit: boolean;
  killed: boolean;
  isBoss: boolean;
  actualDamage: number;
  shieldBlocked: boolean;
  shieldBroken: boolean;
  scoreValue: number;
  archetype: EnemyArchetype;
}

export interface EnemyHudProjectionResult {
  softLockId: number | null;
  validHardLockId: number | null;
  count: number;
}

const MAX_CONCURRENT_ATTACKERS = 3;
const DYING_DURATION = 0.36;
const HIT_FLASH_DURATION = 0.06;

const BOSS_ATTACK_POOL_P1: readonly BossAttackKind[] = ['ARCANE_RING', 'HOMING_SPEARS'];
const BOSS_ATTACK_POOL_P2: readonly BossAttackKind[] = [
  'ARCANE_RING',
  'HOMING_SPEARS',
  'ASTRAL_CANNON',
];
const SOLARIS_ATTACK_POOL_P1: readonly BossAttackKind[] = ['SOLAR_FLARE', 'JUDGEMENT_RAY'];
const SOLARIS_ATTACK_POOL_P2: readonly BossAttackKind[] = [
  'SOLAR_FLARE',
  'JUDGEMENT_RAY',
  'SUNBURST_NOVA',
];

function isBossArchetype(archetype: EnemyArchetype): boolean {
  return archetype === 'BOSS' || archetype === 'BOSS_SOLARIS';
}

export class EnemyManager {
  private readonly scene: THREE.Scene;
  private readonly pools: PoolManager;
  private readonly enemies: EnemyEntity[] = [];
  private readonly enemyById: (EnemyEntity | undefined)[] = [];
  private readonly lockCandidates: LockCandidate[] = [];
  private readonly dirToPlayer = new THREE.Vector3();
  private readonly laserEnd = new THREE.Vector3();
  private readonly hitFromDirScratch = new THREE.Vector3();
  private readonly spawnProjScratch: Parameters<EnemyAttackCallbacks['spawnEnemyProjectile']>[0] = {
    kind: 'ENEMY_BOLT',
    origin: new THREE.Vector3(),
    direction: new THREE.Vector3(),
    speed: 0,
    damage: 0,
    radius: 0,
    maxRange: 0,
    homingTurnRate: 0,
    sourceEnemyId: 0,
    launchDelay: 0,
  };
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
  private readonly hudProjectionScratch: EnemyHudProjectionResult = {
    softLockId: null,
    validHardLockId: null,
    count: 0,
  };
  private nextEntityId = 1;
  private difficulty: DifficultyLevel = 'NORMAL';
  private elapsedClock = 0;

  public constructor(scene: THREE.Scene, pools: PoolManager) {
    this.scene = scene;
    this.pools = pools;

    // Pre-allocate full roster (Zero-GC across all waves & difficulty levels)
    this.preallocatePool('SCOUT', 5);
    this.preallocatePool('SNIPER', 4);
    this.preallocatePool('BLADE', 3);
    this.preallocatePool('WARDEN', 2);
    this.preallocatePool('BOSS', 1);
    this.preallocatePool('BOSS_SOLARIS', 1);
  }

  private preallocatePool(archetype: EnemyArchetype, count: number): void {
    const cfg = ENEMY_CONFIGS[archetype];
    for (let i = 0; i < count; i++) {
      const rig = createEnemyModel(archetype);
      rig.root.visible = false;
      this.scene.add(rig.root);

      const entity: EnemyEntity = {
        id: this.nextEntityId++,
        archetype,
        active: false,
        alive: false,
        hp: cfg.maxHp,
        maxHp: cfg.maxHp,
        shieldHp: cfg.shieldHp,
        shieldMax: cfg.shieldHp,
        hitRadius: cfg.hitRadius,
        position: new THREE.Vector3(0, -500, 0),
        velocity: new THREE.Vector3(),
        evadeDir: new THREE.Vector3(1, 0, 0),
        aimDir: new THREE.Vector3(0, 0, 1),
        facingDir: new THREE.Vector3(0, 0, 1),
        aiState: 'APPROACH',
        stateTimer: 0,
        attackCooldown: 1.5,
        orbitAngle: 0,
        orbitSign: i % 2 === 0 ? 1 : -1,
        orbitElevation: 0,
        hitFlashTimer: 0,
        stunTimer: 0,
        breakTimer: 0,
        dyingTimer: 0,
        burstRemaining: 0,
        burstTimer: 0,
        dashTimer: 0,
        bossPhase: 1,
        bossAttackCursor: 0,
        currentBossAttack: archetype === 'BOSS_SOLARIS' ? 'SOLAR_FLARE' : 'ARCANE_RING',
        warningLaserHandle: -1,
        rig,
      };
      this.enemies.push(entity);
      this.enemyById[entity.id] = entity;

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
      e.burstRemaining = 0;
      e.burstTimer = 0;
      e.dashTimer = 0;
      e.breakTimer = 0;
      e.rig.root.visible = false;
      e.rig.telegraphCircle.visible = false;
      if (e.rig.phase2Aura) e.rig.phase2Aura.visible = false;
      if (e.rig.shieldMesh) e.rig.shieldMesh.visible = false;
      this.resetHitFlash(e);
    }
  }

  public spawnWave(waveNumber: number, playerPos: THREE.Vector3): void {
    this.clearAll();
    const waveIdx = clamp(waveNumber - 1, 0, WAVE_DEFINITIONS.length - 1);
    const isFinalHardWave =
      waveIdx === WAVE_DEFINITIONS.length - 1 && this.difficulty === 'HARD';
    const spawns = isFinalHardWave
      ? WAVE_4_HARD_SPAWNS
      : WAVE_DEFINITIONS[waveIdx].spawns;
    const hpMult = this.difficulty === 'HARD' ? 1.25 : 1.0;

    let spawnIndex = 0;
    for (let s = 0; s < spawns.length; s++) {
      const group = spawns[s];
      for (let c = 0; c < group.count; c++) {
        const entity = this.acquireInactive(group.archetype);
        if (!entity) continue;

        const cfg = ENEMY_CONFIGS[group.archetype];
        entity.active = true;
        entity.alive = true;
        entity.maxHp = Math.round(cfg.maxHp * hpMult);
        entity.hp = entity.maxHp;
        entity.shieldMax = cfg.shieldHp;
        entity.shieldHp = cfg.shieldHp;
        entity.aiState = 'APPROACH';
        entity.stateTimer = 0;
        entity.attackCooldown = 1.4 + spawnIndex * 0.6;
        entity.hitFlashTimer = 0;
        entity.stunTimer = 0;
        entity.breakTimer = 0;
        entity.dyingTimer = 0;
        entity.burstRemaining = 0;
        entity.burstTimer = 0;
        entity.dashTimer = 0;
        entity.bossPhase = 1;
        entity.bossAttackCursor = 0;
        entity.currentBossAttack =
          group.archetype === 'BOSS_SOLARIS' ? 'SOLAR_FLARE' : 'ARCANE_RING';
        entity.orbitSign = spawnIndex % 2 === 0 ? 1 : -1;
        entity.orbitAngle = spawnIndex * 1.15 - 1.1;
        entity.orbitElevation = ((spawnIndex % 3) - 1) * 18;

        if (isBossArchetype(group.archetype)) {
          entity.position.set(0, 214, 34);
        } else if (group.archetype === 'SNIPER') {
          const side = c % 2 === 0 ? -1 : 1;
          entity.position.set(
            side * (92 + c * 28),
            218 + (c % 2) * 26,
            clamp(playerPos.z - 165, -240, 120),
          );
        } else if (group.archetype === 'WARDEN') {
          entity.position.set(
            clamp(playerPos.x + (c === 0 ? 0 : 48), -220, 220),
            clamp(playerPos.y + 8, 110, 270),
            clamp(playerPos.z - 108, -190, 140),
          );
        } else if (group.archetype === 'BLADE') {
          const side = c % 2 === 0 ? -1 : 1;
          entity.position.set(
            clamp(playerPos.x + side * 66, -250, 250),
            clamp(playerPos.y + 12, 100, 280),
            clamp(playerPos.z - 98, -200, 150),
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
        entity.facingDir.copy(playerPos).sub(entity.position);
        safeNormalize(entity.facingDir);
        entity.rig.root.position.copy(entity.position);
        entity.rig.root.scale.setScalar(1);
        entity.rig.root.visible = true;
        entity.rig.telegraphCircle.visible = false;
        if (entity.rig.phase2Aura) entity.rig.phase2Aura.visible = false;
        if (entity.rig.shieldMesh) {
          entity.rig.shieldMesh.visible = entity.shieldHp > 0;
        }
        this.resetHitFlash(entity);

        const spawnColor =
          group.archetype === 'BOSS_SOLARIS'
            ? WORLD_COLORS.SOLARIS_GOLD
            : group.archetype === 'BOSS'
              ? WORLD_COLORS.BOSS_AURA
              : group.archetype === 'BLADE'
                ? WORLD_COLORS.BLADE_ACCENT
                : group.archetype === 'WARDEN'
                  ? WORLD_COLORS.WARDEN_SHIELD
                  : WORLD_COLORS.SCOUT_ACCENT;

        this.pools.spawnMagicCircle(
          entity.position,
          entity.rig.root.quaternion,
          spawnColor,
          1.5,
          isBossArchetype(group.archetype) ? 14 : 6.5,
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
    const e = this.enemyById[id];
    return e && e.active && e.alive ? e : null;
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
      if (e.active && e.alive && isBossArchetype(e.archetype)) {
        return e.bossPhase;
      }
    }
    return null;
  }

  public getBossHudInfo(): BossHudInfo | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.active && e.alive && (e.archetype === 'BOSS' || e.archetype === 'BOSS_SOLARIS')) {
        return {
          archetype: e.archetype,
          name: e.archetype === 'BOSS_SOLARIS' ? 'SOLARIS' : 'ARC WITCH',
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

  /**
   * Counter-stuns a Blade Witch on Just Guard (2.0s stun + 1.5x break vulnerability).
   */
  public applyBladeCounterStun(enemyId: number): void {
    const enemy = this.getEnemyById(enemyId);
    if (!enemy || enemy.archetype !== 'BLADE') return;
    enemy.aiState = 'STUNNED';
    enemy.stunTimer = Math.max(enemy.stunTimer, BLADE_ATTACK_CONFIG.COUNTER_STUN_SEC);
    enemy.breakTimer = Math.max(enemy.breakTimer, BLADE_ATTACK_CONFIG.COUNTER_STUN_SEC);
    enemy.burstRemaining = 0;
    enemy.burstTimer = 0;
    enemy.dashTimer = 0;
    enemy.rig.telegraphCircle.visible = false;
    if (enemy.warningLaserHandle !== -1) {
      this.pools.releaseWarningLaser(enemy.warningLaserHandle);
      enemy.warningLaserHandle = -1;
    }
    this.pools.spawnShockwave(
      enemy.position,
      enemy.rig.root.quaternion,
      WORLD_COLORS.BARRIER_JUST_GUARD,
      1.5,
      10,
      0.38,
    );
  }

  public applyDamage(
    enemyId: number,
    damage: number,
    stunSec = 0,
    isPiercing = false,
    hitFromPos?: THREE.Vector3,
  ): EnemyDamageResult | null {
    const enemy = this.getEnemyById(enemyId);
    if (!enemy) return null;

    const cfg = ENEMY_CONFIGS[enemy.archetype];
    let effectiveDamage = damage;
    let totalStun = stunSec;
    let shieldBlocked = false;
    let shieldBroken = false;

    // Blade Witch counter-break 1.5x damage vulnerability
    if (enemy.breakTimer > 0) {
      effectiveDamage = Math.round(effectiveDamage * BLADE_ATTACK_CONFIG.BREAK_DAMAGE_MULT);
    }

    // Aegis Warden frontal 140-degree shield defense
    if (enemy.archetype === 'WARDEN' && enemy.shieldHp > 0) {
      let frontDot = 1.0;
      if (hitFromPos) {
        this.hitFromDirScratch.copy(hitFromPos).sub(enemy.position);
        safeNormalize(this.hitFromDirScratch);
        frontDot = enemy.facingDir.dot(this.hitFromDirScratch);
      }
      const def = evaluateWardenDefense({
        rawDamage: effectiveDamage,
        shieldHp: enemy.shieldHp,
        frontDot,
        isPiercing,
      });
      effectiveDamage = def.hpDamage;
      enemy.shieldHp = Math.max(0, enemy.shieldHp - def.shieldDamage);
      shieldBlocked = def.shieldBlocked;
      shieldBroken = def.shieldBroken;
      totalStun = Math.max(totalStun, def.stunSec);

      if (enemy.rig.shieldMesh) {
        enemy.rig.shieldMesh.visible = enemy.shieldHp > 0;
      }
      if (shieldBroken) {
        this.pools.spawnExplosion(enemy.position, WORLD_COLORS.WARDEN_SHIELD, 26, 36, 1.45, 0.55);
        this.pools.spawnShockwave(
          enemy.position,
          enemy.rig.root.quaternion,
          WORLD_COLORS.BARRIER_JUST_GUARD,
          2.0,
          12.5,
          0.42,
        );
      }
    }

    enemy.hp = Math.max(0, enemy.hp - effectiveDamage);
    enemy.hitFlashTimer = HIT_FLASH_DURATION;
    this.setHitFlash(enemy);

    const boss = isBossArchetype(enemy.archetype);

    // Boss Phase 2 transition at <= 50% HP (Arc Witch & Solaris)
    if (
      boss &&
      enemy.bossPhase === 1 &&
      enemy.hp > 0 &&
      enemy.hp <= enemy.maxHp * BOSS_ATTACK_CONFIG.PHASE2_HP_RATIO
    ) {
      enemy.bossPhase = 2;
      if (enemy.rig.phase2Aura) {
        enemy.rig.phase2Aura.visible = true;
      }
      const phaseColor =
        enemy.archetype === 'BOSS_SOLARIS'
          ? WORLD_COLORS.SOLARIS_FLARE
          : WORLD_COLORS.BOSS_AURA;
      this.pools.spawnExplosion(enemy.position, phaseColor, 34, 38, 1.85, 0.72);
      this.pools.spawnMagicCircle(
        enemy.position,
        enemy.rig.root.quaternion,
        WORLD_COLORS.BOSS_GOLD,
        3.0,
        19,
        0.75,
        3.5,
      );
      this.pools.spawnShockwave(
        enemy.position,
        enemy.rig.root.quaternion,
        phaseColor,
        3.0,
        24,
        0.55,
      );
    }

    if (enemy.hp <= 0) {
      enemy.alive = false;
      enemy.aiState = 'DYING';
      enemy.dyingTimer = DYING_DURATION;
      enemy.burstRemaining = 0;
      enemy.burstTimer = 0;
      enemy.dashTimer = 0;
      enemy.rig.telegraphCircle.visible = false;
      if (enemy.rig.shieldMesh) enemy.rig.shieldMesh.visible = false;
      if (enemy.warningLaserHandle !== -1) {
        this.pools.releaseWarningLaser(enemy.warningLaserHandle);
        enemy.warningLaserHandle = -1;
      }

      const burstColor =
        enemy.archetype === 'BOSS_SOLARIS'
          ? WORLD_COLORS.SOLARIS_GOLD
          : enemy.archetype === 'BOSS'
            ? WORLD_COLORS.BOSS_AURA
            : enemy.archetype === 'SNIPER'
              ? WORLD_COLORS.SNIPER_ACCENT
              : enemy.archetype === 'BLADE'
                ? WORLD_COLORS.BLADE_ACCENT
                : enemy.archetype === 'WARDEN'
                  ? WORLD_COLORS.WARDEN_SHIELD
                  : WORLD_COLORS.SCOUT_ACCENT;

      this.pools.spawnExplosion(
        enemy.position,
        burstColor,
        boss ? 44 : 24,
        boss ? 46 : 28,
        boss ? 2.2 : 1.15,
        boss ? 0.8 : 0.6,
      );
      this.pools.spawnShockwave(
        enemy.position,
        enemy.rig.root.quaternion,
        burstColor,
        boss ? 3.5 : 1.4,
        boss ? 28 : 11.5,
        boss ? 0.65 : 0.38,
      );
      if (boss) {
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
        isBoss: boss,
        actualDamage: effectiveDamage,
        shieldBlocked,
        shieldBroken,
        scoreValue: cfg.scoreValue,
        archetype: enemy.archetype,
      };
    }

    if (totalStun > 0) {
      enemy.aiState = 'STUNNED';
      enemy.stunTimer = Math.max(enemy.stunTimer, totalStun);
      enemy.burstRemaining = 0;
      enemy.burstTimer = 0;
      enemy.dashTimer = 0;
      enemy.rig.telegraphCircle.visible = false;
      if (enemy.warningLaserHandle !== -1) {
        this.pools.releaseWarningLaser(enemy.warningLaserHandle);
        enemy.warningLaserHandle = -1;
      }
    } else if (
      !boss &&
      enemy.archetype !== 'WARDEN' &&
      enemy.aiState === 'ORBIT_STRAFE' &&
      Math.random() < 0.35
    ) {
      enemy.aiState = 'EVADE';
      enemy.stateTimer = 0.65;
      enemy.orbitSign = -enemy.orbitSign;
    }

    return {
      hit: true,
      killed: false,
      isBoss: boss,
      actualDamage: effectiveDamage,
      shieldBlocked,
      shieldBroken,
      scoreValue: 0,
      archetype: enemy.archetype,
    };
  }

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

    let activeAttackers = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (
        e.active &&
        e.alive &&
        !isBossArchetype(e.archetype) &&
        (e.aiState === 'TELEGRAPH' || e.aiState === 'ATTACK')
      ) {
        activeAttackers++;
      }
    }

    const hardCooldownMult = this.difficulty === 'HARD' ? 0.82 : 1.0;
    const stunDrag = Math.exp(-4.5 * dt);
    const telegraphDrag = Math.exp(-3.5 * dt);
    const evadeDamp = expDampFactor(6.5, dt);
    const approachDamp = expDampFactor(3.8, dt);
    const orbitDamp = expDampFactor(4.0, dt);

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;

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

      if (e.hitFlashTimer > 0) {
        e.hitFlashTimer -= dt;
        if (e.hitFlashTimer <= 0) {
          this.resetHitFlash(e);
        }
      }
      if (e.breakTimer > 0) {
        e.breakTimer = Math.max(0, e.breakTimer - dt);
      }

      const cfg = ENEMY_CONFIGS[e.archetype];
      const boss = isBossArchetype(e.archetype);
      this.dirToPlayer.copy(playerPos).sub(e.position);
      const distToPlayer = this.dirToPlayer.length();
      safeNormalize(this.dirToPlayer);

      // Animate accent rings, Fresnel shaders, and Solaris seraph wings
      for (let r = 0; r < e.rig.accentRings.length; r++) {
        const speed = boss && e.bossPhase === 2 ? 2.6 : 1.3;
        e.rig.accentRings[r].rotation.z += (r % 2 === 0 ? speed : -speed) * dt;
      }
      if (e.rig.phase2Aura && e.rig.phase2Aura.visible) {
        e.rig.phase2Aura.rotation.y += 1.2 * dt;
        if (e.rig.phase2AuraMaterial) {
          e.rig.phase2AuraMaterial.uniforms.uTime.value = this.elapsedClock;
        }
      }
      if (e.rig.shieldMesh && e.rig.shieldMesh.visible && e.rig.shieldMaterial) {
        e.rig.shieldMaterial.uniforms.uTime.value = this.elapsedClock;
      }
      if (e.rig.solarWings) {
        e.rig.solarWings.rotation.x = Math.sin(this.elapsedClock * 2.2) * 0.08;
      }

      if (e.attackCooldown > 0) {
        e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      }

      // Active multi-shot burst queue (Warden 3-round burst & Solaris 3-beam Judgement Ray with follow-up telegraph)
      if (e.burstRemaining > 0 && e.aiState !== 'STUNNED') {
        e.burstTimer -= dt;
        if (e.archetype === 'WARDEN') {
          if (e.burstTimer <= 0) {
            e.burstRemaining--;
            e.burstTimer = WARDEN_DEFENSE_CONFIG.BURST_INTERVAL_SEC;
            _tmpVec2.copy(playerPos).sub(e.position);
            safeNormalize(_tmpVec2);
            this.emitProjectile(
              callbacks,
              'ENEMY_BOLT',
              e.position,
              _tmpVec2,
              cfg.projectileSpeed,
              cfg.projectileDamage,
              cfg.projectileRadius,
              250,
              0,
              e.id,
              0,
            );
          }
        } else if (e.archetype === 'BOSS_SOLARIS') {
          if (e.burstTimer <= 0) {
            e.burstRemaining--;
            callbacks.fireSolarisJudgementBeam(e.position, e.aimDir);
            if (e.burstRemaining > 0) {
              e.burstTimer = SOLARIS_ATTACK_CONFIG.JUDGEMENT_FOLLOWUP_TELEGRAPH;
              if (e.warningLaserHandle === -1) {
                e.warningLaserHandle = this.pools.acquireWarningLaser();
              }
              _tmpVec2.copy(playerPos).addScaledVector(playerVel, 0.14).sub(e.position);
              safeNormalize(_tmpVec2);
              e.aimDir.copy(_tmpVec2);
              this.laserEnd
                .copy(e.position)
                .addScaledVector(e.aimDir, SOLARIS_ATTACK_CONFIG.JUDGEMENT_RANGE);
              this.pools.updateWarningLaser(
                e.warningLaserHandle,
                e.position,
                this.laserEnd,
                WORLD_COLORS.SOLARIS_GOLD,
                1.8,
              );
            } else if (e.warningLaserHandle !== -1) {
              this.pools.releaseWarningLaser(e.warningLaserHandle);
              e.warningLaserHandle = -1;
            }
          } else {
            if (e.warningLaserHandle === -1) {
              e.warningLaserHandle = this.pools.acquireWarningLaser();
            }
            if (e.burstTimer > SOLARIS_ATTACK_CONFIG.JUDGEMENT_FOLLOWUP_LOCK_WINDOW) {
              _tmpVec2.copy(playerPos).addScaledVector(playerVel, 0.14).sub(e.position);
              safeNormalize(_tmpVec2);
              e.aimDir.copy(_tmpVec2);
            }
            const followupProgress = clamp(
              1 - e.burstTimer / SOLARIS_ATTACK_CONFIG.JUDGEMENT_FOLLOWUP_TELEGRAPH,
              0,
              1,
            );
            this.laserEnd
              .copy(e.position)
              .addScaledVector(e.aimDir, SOLARIS_ATTACK_CONFIG.JUDGEMENT_RANGE);
            const followupColor =
              e.burstTimer <= SOLARIS_ATTACK_CONFIG.JUDGEMENT_FOLLOWUP_LOCK_WINDOW
                ? 0xfef08a
                : WORLD_COLORS.SOLARIS_GOLD;
            this.pools.updateWarningLaser(
              e.warningLaserHandle,
              e.position,
              this.laserEnd,
              followupColor,
              1.8 + followupProgress * 2.0,
            );
          }
        }
      }

      // --- AI STATE MACHINE ---
      if (e.aiState === 'STUNNED') {
        if (e.warningLaserHandle !== -1) {
          this.pools.releaseWarningLaser(e.warningLaserHandle);
          e.warningLaserHandle = -1;
        }
        e.burstRemaining = 0;
        e.burstTimer = 0;
        e.stunTimer -= dt;
        e.velocity.multiplyScalar(stunDrag);
        e.rig.bodyGroup.rotation.z = Math.sin(this.elapsedClock * 26) * 0.28;
        if (e.stunTimer <= 0) {
          e.rig.bodyGroup.rotation.z = 0;
          e.aiState = 'ORBIT_STRAFE';
          e.attackCooldown = 1.0;
        }
      } else if (e.aiState === 'ATTACK' && e.archetype === 'BLADE') {
        // High-speed 115 m/s melee interceptor dash
        e.dashTimer -= dt;
        e.velocity.copy(e.aimDir).multiplyScalar(BLADE_ATTACK_CONFIG.DASH_SPEED);
        if (e.dashTimer <= 0) {
          e.velocity.multiplyScalar(0.35);
          e.aiState = 'ORBIT_STRAFE';
        }
      } else if (e.aiState === 'TELEGRAPH') {
        e.stateTimer -= dt;
        const totalTelegraph = this.getTelegraphDuration(e);
        const progress = clamp(1 - e.stateTimer / totalTelegraph, 0, 1);

        e.velocity.multiplyScalar(telegraphDrag);
        e.rig.telegraphCircle.visible = true;
        e.rig.telegraphCircle.scale.setScalar(0.35 + progress * 0.95);
        e.rig.telegraphCircle.rotation.z += (3.5 + progress * 5.0) * dt;

        // Lock aim during final 0.25s for fair dodging
        if (e.stateTimer > 0.25) {
          computeLeadPosition(
            e.position,
            playerPos,
            playerVel,
            cfg.projectileSpeed,
            _tmpVec2,
          );
          _tmpVec2.lerp(playerPos, 0.5).sub(e.position);
          safeNormalize(_tmpVec2);
          e.aimDir.copy(_tmpVec2);
        }

        const needsLaser =
          e.archetype === 'SNIPER' ||
          e.archetype === 'BLADE' ||
          (e.archetype === 'BOSS' && e.currentBossAttack === 'ASTRAL_CANNON') ||
          (e.archetype === 'BOSS_SOLARIS' && e.currentBossAttack === 'JUDGEMENT_RAY');

        if (needsLaser) {
          if (e.warningLaserHandle === -1) {
            e.warningLaserHandle = this.pools.acquireWarningLaser();
          }
          const laserRange =
            e.archetype === 'BLADE'
              ? 85
              : boss
                ? BOSS_ATTACK_CONFIG.CANNON_RANGE
                : 320;
          this.laserEnd.copy(e.position).addScaledVector(e.aimDir, laserRange);
          const laserColor =
            e.stateTimer <= 0.25
              ? 0xfef08a
              : e.archetype === 'BLADE'
                ? WORLD_COLORS.BLADE_ACCENT
                : e.archetype === 'BOSS_SOLARIS'
                  ? WORLD_COLORS.SOLARIS_GOLD
                  : 0xf43f5e;
          const laserThickness = boss ? 1.8 + progress * 2.0 : 0.9 + progress * 0.75;
          this.pools.updateWarningLaser(
            e.warningLaserHandle,
            e.position,
            this.laserEnd,
            laserColor,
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
            boss && e.bossPhase === 2 ? BOSS_ATTACK_CONFIG.PHASE2_COOLDOWN_MULT : 1.0;
          e.attackCooldown = cfg.attackCooldown * phaseMult * hardCooldownMult;
          if (e.archetype === 'BLADE') {
            e.aiState = 'ATTACK';
            e.dashTimer = BLADE_ATTACK_CONFIG.DASH_DURATION;
          } else {
            e.aiState = 'ORBIT_STRAFE';
          }
        }
      } else if (e.aiState === 'EVADE') {
        e.stateTimer -= dt;
        _tmpVec2.crossVectors(this.dirToPlayer, WORLD_UP);
        safeNormalize(_tmpVec2);
        _tmpVec2.multiplyScalar(e.orbitSign * cfg.speed * 1.45);
        _tmpVec2.y = Math.sin(this.elapsedClock * 3 + e.id) * 10;
        e.velocity.lerp(_tmpVec2, evadeDamp);
        if (e.stateTimer <= 0) {
          e.aiState = 'ORBIT_STRAFE';
        }
      } else {
        const idealDist = (cfg.minRange + cfg.maxRange) * 0.5;
        if (distToPlayer > cfg.maxRange) {
          e.aiState = 'APPROACH';
          _tmpVec2.copy(this.dirToPlayer).multiplyScalar(cfg.speed * 1.12);
          e.velocity.lerp(_tmpVec2, approachDamp);
        } else {
          e.aiState = 'ORBIT_STRAFE';
          if (
            distToPlayer < cfg.minRange * 0.62 &&
            !boss &&
            e.archetype !== 'BLADE' &&
            e.archetype !== 'WARDEN'
          ) {
            e.aiState = 'EVADE';
            e.stateTimer = 0.75;
          } else {
            _tmpVec2.crossVectors(this.dirToPlayer, WORLD_UP);
            safeNormalize(_tmpVec2);
            const radialPush = clamp((distToPlayer - idealDist) * 0.45, -18, 18);
            const desiredY = clamp(
              playerPos.y +
                e.orbitElevation +
                Math.sin(this.elapsedClock * 1.1 + e.id) * 14,
              65,
              325,
            );
            const vertVel = clamp((desiredY - e.position.y) * 1.2, -18, 18);
            const strafeScale = e.archetype === 'WARDEN' ? 0.55 : 0.92;

            _tmpVec3
              .copy(_tmpVec2)
              .multiplyScalar(e.orbitSign * cfg.speed * strafeScale)
              .addScaledVector(this.dirToPlayer, radialPush);
            _tmpVec3.y = vertVel;

            e.velocity.lerp(_tmpVec3, orbitDamp);
          }

          const canAttack =
            e.attackCooldown <= 0 &&
            e.burstRemaining <= 0 &&
            (boss || activeAttackers < MAX_CONCURRENT_ATTACKERS);
          if (canAttack) {
            if (!boss) activeAttackers++;
            this.beginTelegraph(e, playerPos);
            if (e.archetype === 'SNIPER' || e.archetype === 'BLADE' || boss) {
              callbacks.onEnemyTelegraph?.(boss);
            }
          }
        }
      }

      // Integrate position & Arena / Tower clamping (Zero-GC)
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

      // Update visual root & facingDir (model forward is -Z; direct matrix lookAt avoids Object3D hierarchy walk)
      e.rig.root.position.copy(e.position);
      const faceDir =
        e.aiState === 'TELEGRAPH' || e.aiState === 'ATTACK' || e.burstRemaining > 0
          ? e.aimDir
          : this.dirToPlayer;
      e.facingDir.copy(faceDir);
      safeNormalize(e.facingDir);
      _tmpVec4.copy(e.position).sub(e.facingDir);
      _tmpMat1.lookAt(_tmpVec4, e.position, WORLD_UP);
      e.rig.root.quaternion.setFromRotationMatrix(_tmpMat1);
    }
  }

  public projectEnemiesToHud(
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    viewportW: number,
    viewportH: number,
    hardLockId: number | null,
    outMarkers: ProjectedEnemyMarker[],
  ): EnemyHudProjectionResult {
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

      _tmpVec1.copy(e.position).applyMatrix4(camera.matrixWorldInverse);
      const inFront = _tmpVec1.z < -0.5;

      // Project directly from view-space position (eliminates redundant matrixWorldInverse multiply)
      _tmpVec2.copy(_tmpVec1).applyMatrix4(camera.projectionMatrix);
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
      const offscreenAngleRad = onScreen ? 0 : Math.atan2(dyPx, dxPx);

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
          shieldHp: 0,
          shieldMax: 0,
          isBroken: false,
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
      m.shieldHp = Math.max(0, Math.round(e.shieldHp));
      m.shieldMax = e.shieldMax;
      m.isBroken = e.breakTimer > 0;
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

    this.hudProjectionScratch.softLockId = softLockId;
    this.hudProjectionScratch.validHardLockId = validHardLockId;
    this.hudProjectionScratch.count = markerCount;
    return this.hudProjectionScratch;
  }

  public dispose(): void {
    this.clearAll();
    for (let i = 0; i < this.enemies.length; i++) {
      disposeObjectHierarchy(this.enemies[i].rig.root);
      this.scene.remove(this.enemies[i].rig.root);
    }
  }

  private getTelegraphDuration(e: EnemyEntity): number {
    if (e.archetype === 'BOSS' && e.currentBossAttack === 'ASTRAL_CANNON') {
      return BOSS_ATTACK_CONFIG.CANNON_TELEGRAPH;
    }
    if (e.archetype === 'BOSS_SOLARIS') {
      if (e.currentBossAttack === 'JUDGEMENT_RAY') {
        return SOLARIS_ATTACK_CONFIG.JUDGEMENT_TELEGRAPH;
      }
      if (e.currentBossAttack === 'SUNBURST_NOVA') {
        return SOLARIS_ATTACK_CONFIG.NOVA_TELEGRAPH;
      }
    }
    return ENEMY_CONFIGS[e.archetype].telegraphDuration;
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
    e.aiState = 'TELEGRAPH';

    _tmpVec5.copy(playerPos).sub(e.position);
    safeNormalize(_tmpVec5);
    e.aimDir.copy(_tmpVec5);

    if (e.archetype === 'BOSS') {
      const pool = e.bossPhase === 2 ? BOSS_ATTACK_POOL_P2 : BOSS_ATTACK_POOL_P1;
      e.currentBossAttack = pool[e.bossAttackCursor % pool.length];
      e.bossAttackCursor++;
    } else if (e.archetype === 'BOSS_SOLARIS') {
      const pool = e.bossPhase === 2 ? SOLARIS_ATTACK_POOL_P2 : SOLARIS_ATTACK_POOL_P1;
      e.currentBossAttack = pool[e.bossAttackCursor % pool.length];
      e.bossAttackCursor++;
    }

    e.stateTimer = this.getTelegraphDuration(e);
  }

  private emitProjectile(
    callbacks: EnemyAttackCallbacks,
    kind: ProjectileKind,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    speed: number,
    damage: number,
    radius: number,
    maxRange: number,
    homingTurnRate: number,
    sourceEnemyId: number,
    launchDelay: number,
  ): void {
    const p = this.spawnProjScratch;
    p.kind = kind;
    p.origin = origin;
    p.direction = direction;
    p.speed = speed;
    p.damage = damage;
    p.radius = radius;
    p.maxRange = maxRange;
    p.homingTurnRate = homingTurnRate;
    p.sourceEnemyId = sourceEnemyId;
    p.launchDelay = launchDelay;
    callbacks.spawnEnemyProjectile(p);
  }

  private executeAttack(e: EnemyEntity, callbacks: EnemyAttackCallbacks): void {
    const cfg = ENEMY_CONFIGS[e.archetype];

    if (e.archetype === 'SCOUT') {
      this.emitProjectile(
        callbacks,
        'ENEMY_BOLT',
        e.position,
        e.aimDir,
        cfg.projectileSpeed,
        cfg.projectileDamage,
        cfg.projectileRadius,
        260,
        0,
        e.id,
        0,
      );
      return;
    }

    if (e.archetype === 'SNIPER') {
      this.emitProjectile(
        callbacks,
        'ENEMY_SNIPE',
        e.position,
        e.aimDir,
        cfg.projectileSpeed,
        cfg.projectileDamage,
        cfg.projectileRadius,
        340,
        0,
        e.id,
        0,
      );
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

    if (e.archetype === 'BLADE') {
      callbacks.onBladeDash?.();
      this.emitProjectile(
        callbacks,
        'ENEMY_SLASH',
        e.position,
        e.aimDir,
        BLADE_ATTACK_CONFIG.DASH_SPEED + 18,
        cfg.projectileDamage,
        cfg.projectileRadius,
        BLADE_ATTACK_CONFIG.SLASH_RANGE,
        0,
        e.id,
        0,
      );
      this.pools.spawnMagicCircle(
        e.position,
        e.rig.root.quaternion,
        WORLD_COLORS.BLADE_ACCENT,
        1.6,
        6.2,
        0.34,
        5.2,
      );
      return;
    }

    if (e.archetype === 'WARDEN') {
      // Fire shot 1 immediately and queue 2 more rounds at 0.22s intervals
      this.emitProjectile(
        callbacks,
        'ENEMY_BOLT',
        e.position,
        e.aimDir,
        cfg.projectileSpeed,
        cfg.projectileDamage,
        cfg.projectileRadius,
        250,
        0,
        e.id,
        0,
      );
      e.burstRemaining = WARDEN_DEFENSE_CONFIG.BURST_COUNT - 1;
      e.burstTimer = WARDEN_DEFENSE_CONFIG.BURST_INTERVAL_SEC;
      return;
    }

    if (e.archetype === 'BOSS_SOLARIS') {
      if (e.currentBossAttack === 'SOLAR_FLARE') {
        const count =
          e.bossPhase === 2
            ? SOLARIS_ATTACK_CONFIG.FLARE_COUNT_P2
            : SOLARIS_ATTACK_CONFIG.FLARE_COUNT_P1;
        _tmpVec2.crossVectors(e.aimDir, WORLD_UP);
        safeNormalize(_tmpVec2);
        _tmpVec3.crossVectors(_tmpVec2, e.aimDir);
        safeNormalize(_tmpVec3);

        for (let i = 0; i < count; i++) {
          const angle = (i / 6) * Math.PI * 2 + i * 0.28;
          const ringRad = 6.5 + (i % 3) * 1.4;
          _tmpVec4
            .copy(e.position)
            .addScaledVector(_tmpVec2, Math.cos(angle) * ringRad)
            .addScaledVector(_tmpVec3, Math.sin(angle) * ringRad);
          _tmpVec5
            .copy(e.aimDir)
            .addScaledVector(_tmpVec2, Math.cos(angle) * 0.14)
            .addScaledVector(_tmpVec3, Math.sin(angle) * 0.14);
          safeNormalize(_tmpVec5);

          this.emitProjectile(
            callbacks,
            'SOLARIS_FLARE',
            _tmpVec4,
            _tmpVec5,
            SOLARIS_ATTACK_CONFIG.FLARE_SPEED,
            SOLARIS_ATTACK_CONFIG.FLARE_DAMAGE,
            SOLARIS_ATTACK_CONFIG.FLARE_RADIUS,
            360,
            0,
            e.id,
            0.05 * i,
          );
        }
        return;
      }

      if (e.currentBossAttack === 'JUDGEMENT_RAY') {
        callbacks.fireSolarisJudgementBeam(e.position, e.aimDir);
        e.burstRemaining = SOLARIS_ATTACK_CONFIG.JUDGEMENT_BEAM_COUNT - 1;
        e.burstTimer = SOLARIS_ATTACK_CONFIG.JUDGEMENT_FOLLOWUP_TELEGRAPH;
        if (e.burstRemaining > 0) {
          if (e.warningLaserHandle === -1) {
            e.warningLaserHandle = this.pools.acquireWarningLaser();
          }
          this.laserEnd
            .copy(e.position)
            .addScaledVector(e.aimDir, SOLARIS_ATTACK_CONFIG.JUDGEMENT_RANGE);
          this.pools.updateWarningLaser(
            e.warningLaserHandle,
            e.position,
            this.laserEnd,
            WORLD_COLORS.SOLARIS_GOLD,
            1.8,
          );
        }
        return;
      }

      // SUNBURST_NOVA (Phase 2): 8 omnidirectional fast light spears + 1 central reflectable core spear
      _tmpVec2.crossVectors(e.aimDir, WORLD_UP);
      safeNormalize(_tmpVec2);
      _tmpVec3.crossVectors(_tmpVec2, e.aimDir);
      safeNormalize(_tmpVec3);

      for (let i = 0; i < SOLARIS_ATTACK_CONFIG.NOVA_RING_SPEARS; i++) {
        const a = (i / SOLARIS_ATTACK_CONFIG.NOVA_RING_SPEARS) * Math.PI * 2;
        _tmpVec4
          .copy(e.aimDir)
          .addScaledVector(_tmpVec2, Math.cos(a) * 0.34)
          .addScaledVector(_tmpVec3, Math.sin(a) * 0.34);
        safeNormalize(_tmpVec4);

        this.emitProjectile(
          callbacks,
          'SOLARIS_SPEAR',
          e.position,
          _tmpVec4,
          SOLARIS_ATTACK_CONFIG.NOVA_SPEAR_SPEED,
          SOLARIS_ATTACK_CONFIG.NOVA_SPEAR_DAMAGE,
          0.8,
          360,
          0,
          e.id,
          0.04,
        );
      }

      // Central golden reflectable core spear (Just Guard reflection -> 90 dmg + 2.0s stun)
      this.emitProjectile(
        callbacks,
        'SOLARIS_CORE_SPEAR',
        e.position,
        e.aimDir,
        SOLARIS_ATTACK_CONFIG.NOVA_CORE_SPEED,
        SOLARIS_ATTACK_CONFIG.NOVA_CORE_DAMAGE,
        SOLARIS_ATTACK_CONFIG.NOVA_CORE_RADIUS,
        380,
        1.8,
        e.id,
        0,
      );
      return;
    }

    // Arc Witch BOSS 3-attack rotation
    if (e.currentBossAttack === 'ARCANE_RING') {
      const ringCount =
        e.bossPhase === 2
          ? BOSS_ATTACK_CONFIG.RING_COUNT_P2
          : BOSS_ATTACK_CONFIG.RING_COUNT_P1;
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
        this.emitProjectile(
          callbacks,
          'BOSS_RING_ORB',
          _tmpVec4,
          e.aimDir,
          BOSS_ATTACK_CONFIG.RING_ORB_SPEED,
          BOSS_ATTACK_CONFIG.RING_ORB_DAMAGE,
          BOSS_ATTACK_CONFIG.RING_ORB_RADIUS,
          340,
          0,
          e.id,
          0.14 + i * 0.08,
        );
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
        this.emitProjectile(
          callbacks,
          'BOSS_HOMING_SPEAR',
          _tmpVec3,
          _tmpVec4,
          BOSS_ATTACK_CONFIG.SPEAR_SPEED,
          BOSS_ATTACK_CONFIG.SPEAR_DAMAGE,
          BOSS_ATTACK_CONFIG.SPEAR_RADIUS,
          340,
          BOSS_ATTACK_CONFIG.SPEAR_TURN_RATE,
          e.id,
          0.06 * i,
        );
      }
      return;
    }

    callbacks.fireBossAstralCannon(e.position, e.aimDir);
  }

  private setHitFlash(e: EnemyEntity): void {
    for (let i = 0; i < e.rig.hitFlashMaterials.length; i++) {
      e.rig.hitFlashMaterials[i].emissive.setHex(0xffffff);
      e.rig.hitFlashMaterials[i].emissiveIntensity = 1.6;
    }
  }

  private resetHitFlash(e: EnemyEntity): void {
    for (let i = 0; i < e.rig.hitFlashMaterials.length; i++) {
      e.rig.hitFlashMaterials[i].emissive.setHex(e.rig.baseEmissiveColors[i]);
      e.rig.hitFlashMaterials[i].emissiveIntensity =
        e.rig.baseEmissiveColors[i] === 0 ? 0 : 2.0;
    }
  }
}
