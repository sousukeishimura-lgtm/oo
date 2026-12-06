import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as THREE from 'three';
import { POOL_LIMITS, SOLARIS_ATTACK_CONFIG, WORLD_COLORS } from '../config/constants';
import {
  acquireProceduralCache,
  createMagicCircleTexture,
  disposeCachedProceduralAssets,
  disposeObjectHierarchy,
  mergeStaticGeometries,
  releaseProceduralCache,
} from '../world/ProceduralModels';
import { PoolManager } from './PoolManager';
import { SoundEngine } from './SoundEngine';
import { PlayerController } from '../entities/PlayerController';
import { ProjectileSystem } from '../entities/ProjectileSystem';
import { EnemyManager } from '../entities/EnemyManager';
import type { EnemyEntity } from '../entities/EnemyManager';
import { DEFAULT_SETTINGS, MAGIC_CONFIG } from '../config/constants';
import type { PlayerInputFrame, StoneRingData } from '../types/game';

function installCanvasStub(): () => void {
  const prevDoc = (globalThis as Record<string, unknown>).document;
  let createdCanvases = 0;
  const noop = () => {};
  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    clearRect: noop,
    fillRect: noop,
    beginPath: noop,
    arc: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    fill: noop,
    save: noop,
    restore: noop,
    translate: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
  };

  (globalThis as Record<string, unknown>).document = {
    createElement(tag: string) {
      if (tag === 'canvas') {
        createdCanvases++;
        return {
          width: 0,
          height: 0,
          getContext: () => mockCtx,
        };
      }
      return {};
    },
    getCreatedCount: () => createdCanvases,
  };

  return () => {
    if (prevDoc === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDoc;
    }
  };
}

describe('ProceduralModels caching, merging & disposal', () => {
  it('caches magic circle textures by color pair and disposes MeshLambertMaterial maps without leaking', () => {
    const restore = installCanvasStub();
    try {
      disposeCachedProceduralAssets();
      const texA1 = createMagicCircleTexture('#38e4ff', '#fef08a');
      const texA2 = createMagicCircleTexture('#38e4ff', '#fef08a');
      const texB = createMagicCircleTexture('#fbbf24', '#fef08a');

      assert.strictEqual(texA1, texA2);
      assert.notStrictEqual(texA1, texB);
      assert.equal(texA1.userData.sharedCached, true);

      // Verify MeshLambertMaterial map is disposed while sharedCached textures are preserved
      const group = new THREE.Group();
      const ownedTex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
      let ownedDisposed = false;
      let sharedDisposed = false;
      ownedTex.addEventListener('dispose', () => {
        ownedDisposed = true;
      });
      texA1.addEventListener('dispose', () => {
        sharedDisposed = true;
      });

      const lambertMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshLambertMaterial({ map: ownedTex }),
      );
      const sharedMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: texA1 }),
      );
      group.add(lambertMesh, sharedMesh);

      disposeObjectHierarchy(group);
      assert.equal(ownedDisposed, true);
      assert.equal(sharedDisposed, false);

      disposeCachedProceduralAssets();
      assert.equal(sharedDisposed, true);
    } finally {
      restore();
    }
  });

  it('refcounts shared procedural assets via acquireProceduralCache / releaseProceduralCache', () => {
    const restore = installCanvasStub();
    try {
      disposeCachedProceduralAssets();
      acquireProceduralCache();
      acquireProceduralCache();

      const sharedTex = createMagicCircleTexture('#38e4ff', '#fef08a');
      let disposed = false;
      sharedTex.addEventListener('dispose', () => {
        disposed = true;
      });

      releaseProceduralCache();
      assert.equal(disposed, false);
      assert.strictEqual(createMagicCircleTexture('#38e4ff', '#fef08a'), sharedTex);

      releaseProceduralCache();
      assert.equal(disposed, true);
      assert.notStrictEqual(createMagicCircleTexture('#38e4ff', '#fef08a'), sharedTex);

      // Extra release must safely clamp at 0
      releaseProceduralCache();
      disposeCachedProceduralAssets();
    } finally {
      restore();
    }
  });

  it('merges static geometries including negative-scale mirrored parts with valid normals', () => {
    const merged = mergeStaticGeometries([
      { geo: new THREE.BoxGeometry(1, 1, 1), pos: [1, 0, 0] },
      { geo: new THREE.BoxGeometry(1, 1, 1), pos: [-1, 0, 0], scale: [-1, 1, 1] },
    ]);

    const pos = merged.attributes.position;
    const norm = merged.attributes.normal;
    assert.equal(pos.count, 72); // 2 boxes * 12 triangles * 3 vertices
    assert.equal(norm.count, 72);
    for (let i = 0; i < norm.array.length; i++) {
      assert.ok(Number.isFinite(norm.array[i]));
    }
    merged.dispose();
  });
});

describe('ProjectileSystem instanced swap-remove pool', () => {
  it('packs active projectiles densely, handles CCD hits, and resets visibility cleanly', () => {
    const restore = installCanvasStub();
    try {
      disposeCachedProceduralAssets();
      const scene = new THREE.Scene();
      const pools = new PoolManager(scene, 'HIGH');
      const projectiles = new ProjectileSystem(scene, pools);

      // Should create 8 InstancedMeshes (4 outer + 4 core) across 4 pools (Bolt/Meteor/Homing/Enemy)
      let instancedCount = 0;
      scene.traverse((obj) => {
        if (obj instanceof THREE.InstancedMesh) instancedCount++;
      });
      // 1 PoolManager particle InstancedMesh + 8 ProjectileSystem InstancedMeshes = 9
      assert.equal(instancedCount, 9);

      const origin = new THREE.Vector3(0, 150, 0);
      const dir = new THREE.Vector3(0, 0, -1);
      projectiles.spawnPlayerBolt(origin, dir);
      projectiles.spawnPlayerBolt(new THREE.Vector3(20, 150, 0), dir);

      const mockEnemy = {
        id: 1,
        archetype: 'SCOUT',
        active: true,
        alive: true,
        hitRadius: 2.0,
        position: new THREE.Vector3(0, 150, -3),
      } as unknown as EnemyEntity;

      const mockEnemyManager = {
        getEnemies: () => [mockEnemy],
        getEnemyById: (id: number | null) => (id === 1 ? mockEnemy : null),
      } as unknown as EnemyManager;

      let damageCalls = 0;
      projectiles.update(
        0.04,
        new THREE.Vector3(0, 150, 50),
        dir,
        false,
        false,
        0,
        mockEnemyManager,
        {
          onEnemyDamaged: () => {
            damageCalls++;
          },
          onPlayerDamaged: () => {},
          onJustGuard: () => {},
        },
      );

      assert.equal(damageCalls, 1);

      projectiles.clearAll();
      projectiles.dispose();
      pools.dispose();
      disposeCachedProceduralAssets();
    } finally {
      restore();
    }
  });

  it('isolates PLAYER_METEOR in its dedicated pool even when ENEMY_PROJECTILES overflows', () => {
    const restore = installCanvasStub();
    try {
      disposeCachedProceduralAssets();
      const scene = new THREE.Scene();
      const pools = new PoolManager(scene, 'HIGH');
      const projectiles = new ProjectileSystem(scene, pools);

      const dir = new THREE.Vector3(0, 0, -1);
      projectiles.spawnPlayerMeteor(new THREE.Vector3(0, 150, 0), dir);

      // Saturate and wrap the 180-slot enemy pool with 200 enemy projectiles
      const enemyOrigin = new THREE.Vector3(500, 150, 0);
      for (let i = 0; i < POOL_LIMITS.ENEMY_PROJECTILES + 20; i++) {
        projectiles.spawnEnemyProjectile({
          kind: 'ENEMY_BOLT',
          origin: enemyOrigin,
          direction: dir,
          speed: 50,
          damage: 10,
          radius: 0.5,
          maxRange: 250,
          homingTurnRate: 0,
          sourceEnemyId: 99,
          launchDelay: 0,
        });
      }

      const mockEnemy = {
        id: 2,
        archetype: 'SCOUT',
        active: true,
        alive: true,
        hitRadius: 2.0,
        position: new THREE.Vector3(0, 150, -3),
      } as unknown as EnemyEntity;

      const mockEnemyManager = {
        getEnemies: () => [mockEnemy],
        getEnemyById: (id: number | null) => (id === 2 ? mockEnemy : null),
      } as unknown as EnemyManager;

      let meteorExplosions = 0;
      let damagedByMeteor = 0;
      projectiles.update(
        0.04,
        new THREE.Vector3(0, 150, 100),
        dir,
        false,
        false,
        0,
        mockEnemyManager,
        {
          onEnemyDamaged: () => {
            damagedByMeteor++;
          },
          onPlayerDamaged: () => {},
          onJustGuard: () => {},
          onMeteorExplode: () => {
            meteorExplosions++;
          },
        },
      );

      assert.equal(meteorExplosions, 1);
      assert.equal(damagedByMeteor, 1);

      projectiles.clearAll();
      projectiles.dispose();
      pools.dispose();
      disposeCachedProceduralAssets();
    } finally {
      restore();
    }
  });
});

describe('SOLARIS Judgement Ray follow-up telegraph & SoundEngine slash dedupe', () => {
  it('enforces 0.38s follow-up telegraph with 0.15s aim-lock & white-gold laser before 2nd/3rd beams', () => {
    const restore = installCanvasStub();
    try {
      disposeCachedProceduralAssets();
      const scene = new THREE.Scene();
      const pools = new PoolManager(scene, 'HIGH');
      const enemies = new EnemyManager(scene, pools);
      enemies.setDifficulty('HARD');

      const playerPos = new THREE.Vector3(0, 214, -120);
      const playerVel = new THREE.Vector3(0, 0, 0);
      enemies.spawnWave(4, playerPos);

      const solaris = enemies.getEnemies().find((e) => e.active && e.archetype === 'BOSS_SOLARIS');
      assert.ok(solaris);

      // Force SOLARIS into JUDGEMENT_RAY telegraph almost ready to fire beam #1
      solaris.aiState = 'TELEGRAPH';
      solaris.currentBossAttack = 'JUDGEMENT_RAY';
      solaris.stateTimer = 0.01;
      solaris.aimDir.set(0, 0, -1);

      let beamCount = 0;
      const beamDirs: THREE.Vector3[] = [];
      const callbacks = {
        spawnEnemyProjectile: () => {},
        fireBossAstralCannon: () => {},
        fireSolarisJudgementBeam: (_origin: THREE.Vector3, dir: THREE.Vector3) => {
          beamCount++;
          beamDirs.push(dir.clone());
        },
      };

      let lastLaserColor = -1;
      const origUpdateLaser = pools.updateWarningLaser.bind(pools);
      pools.updateWarningLaser = (handle, start, end, colorHex, thickness) => {
        lastLaserColor = colorHex;
        origUpdateLaser(handle, start, end, colorHex, thickness);
      };

      // Step past initial telegraph -> Beam #1 fires and 0.38s follow-up telegraph starts
      enemies.update(0.02, playerPos, playerVel, callbacks);
      assert.equal(beamCount, 1);
      assert.equal(solaris.burstRemaining, SOLARIS_ATTACK_CONFIG.JUDGEMENT_BEAM_COUNT - 1);
      assert.ok(solaris.warningLaserHandle !== -1);
      assert.equal(lastLaserColor, WORLD_COLORS.SOLARIS_GOLD);

      // Step 0.10s (remaining 0.28s > 0.15s lock window): warning laser stays gold
      enemies.update(0.10, playerPos, playerVel, callbacks);
      assert.equal(beamCount, 1);
      assert.equal(lastLaserColor, WORLD_COLORS.SOLARIS_GOLD);

      // Step 0.15s (remaining 0.13s <= 0.15s lock window): aim locks and laser switches to white-gold 0xfef08a
      enemies.update(0.15, playerPos, playerVel, callbacks);
      assert.equal(beamCount, 1);
      assert.ok(solaris.warningLaserHandle !== -1);
      assert.equal(lastLaserColor, 0xfef08a);
      const lockedDir = solaris.aimDir.clone();

      // Move player dramatically during the 0.15s lock window; locked aimDir must NOT snap to new playerPos
      const dodgedPlayerPos = new THREE.Vector3(140, 260, -120);
      enemies.update(0.14, dodgedPlayerPos, playerVel, callbacks);
      assert.equal(beamCount, 2);
      assert.ok(beamDirs[1].distanceTo(lockedDir) < 1e-5);
      assert.equal(solaris.burstRemaining, 1);
      assert.ok(solaris.warningLaserHandle !== -1);
      assert.equal(lastLaserColor, WORLD_COLORS.SOLARIS_GOLD);

      // Complete 3rd beam follow-up telegraph (0.38s total) -> fires beam #3 & releases warningLaserHandle
      enemies.update(0.25, dodgedPlayerPos, playerVel, callbacks);
      assert.equal(beamCount, 2);
      assert.equal(lastLaserColor, 0xfef08a);
      enemies.update(0.15, dodgedPlayerPos, playerVel, callbacks);
      assert.equal(beamCount, 3);
      assert.equal(solaris.burstRemaining, 0);
      assert.equal(solaris.warningLaserHandle, -1);

      enemies.dispose();
      pools.dispose();
      disposeCachedProceduralAssets();
    } finally {
      restore();
    }
  });

  it('does not play Blade Dash SFX inside playEnemyFire(ENEMY_SLASH)', () => {
    const sound = new SoundEngine(0.8, 0.55);
    let bladeDashCalls = 0;
    sound.playBladeDash = () => {
      bladeDashCalls++;
    };
    sound.playEnemyFire('ENEMY_SLASH');
    assert.equal(bladeDashCalls, 0);
    sound.dispose();
  });

  it('releases SOLARIS warning laser & follow-up burst when stunned mid-burst', () => {
    const restore = installCanvasStub();
    try {
      disposeCachedProceduralAssets();
      const scene = new THREE.Scene();
      const pools = new PoolManager(scene, 'HIGH');
      const enemies = new EnemyManager(scene, pools);
      enemies.setDifficulty('HARD');

      const playerPos = new THREE.Vector3(0, 214, -120);
      enemies.spawnWave(4, playerPos);
      const solaris = enemies.getEnemies().find((e) => e.active && e.archetype === 'BOSS_SOLARIS');
      assert.ok(solaris);

      solaris.aiState = 'TELEGRAPH';
      solaris.currentBossAttack = 'JUDGEMENT_RAY';
      solaris.stateTimer = 0.01;
      solaris.aimDir.set(0, 0, -1);

      enemies.update(0.02, playerPos, new THREE.Vector3(), {
        spawnEnemyProjectile: () => {},
        fireBossAstralCannon: () => {},
        fireSolarisJudgementBeam: () => {},
      });
      assert.ok(solaris.burstRemaining > 0);
      assert.ok(solaris.warningLaserHandle !== -1);

      enemies.applyDamage(solaris.id, 10, 1.2, true);
      assert.equal(solaris.burstRemaining, 0);
      assert.equal(solaris.warningLaserHandle, -1);

      enemies.dispose();
      pools.dispose();
      disposeCachedProceduralAssets();
    } finally {
      restore();
    }
  });
});

describe('Astral Blink ring crossing & tower collision stop (M-1)', () => {
  const makeIdleInput = (): PlayerInputFrame => ({
    forward: 0,
    strafe: 0,
    vertical: 0,
    boost: false,
    rollLeftPressed: false,
    rollRightPressed: false,
    primaryFireHeld: false,
    primaryFirePressed: false,
    homingPressed: false,
    lancePressed: false,
    barrierHeld: false,
    barrierPressed: false,
    hardLockPressed: false,
    mouseDeltaX: 0,
    mouseDeltaY: 0,
    lookRateX: 0,
    lookRateY: 0,
    pausePressed: false,
    gamepadStartPressed: false,
    gamepadConfirmPressed: false,
  });

  it('triggers stone ring pass-through along Astral Blink trajectory and stops at central tower', () => {
    const restore = installCanvasStub();
    try {
      disposeCachedProceduralAssets();
      const scene = new THREE.Scene();
      const pools = new PoolManager(scene, 'HIGH');
      const player = new PlayerController(scene, 'HIGH');
      const camera = new THREE.PerspectiveCamera(65, 16 / 9, 0.3, 1600);

      const blinkSettings = {
        ...DEFAULT_SETTINGS,
        loadout: { ...DEFAULT_SETTINGS.loadout, mobility: 'BLINK' as const },
      };

      // Position player facing -Z at (0, 185, 140) with a stone ring directly ahead at z = 122
      player.position.set(0, 185, 140);
      const ring: StoneRingData = {
        id: 7,
        x: 0,
        y: 185,
        z: 122,
        normalX: 0,
        normalY: 0,
        normalZ: 1,
        radius: 16.5,
        cooldown: 0,
      };

      const input = makeIdleInput();
      input.forward = 1;
      input.rollLeftPressed = true;

      const passedRings: number[] = [];
      player.updatePlaying(
        0.016,
        input,
        blinkSettings,
        [ring],
        (ringId) => passedRings.push(ringId),
        camera,
        null,
        pools,
        {
          onFireBolt: () => {},
          onFireSpread: () => {},
          onFireHoming: () => {},
          onFireLance: () => {},
          onFireMeteor: () => {},
        },
      );

      assert.deepEqual(passedRings, [7]);
      assert.equal(player.getTelemetry().ringsPassed, 1);

      // Reset and position player 10m from the central tower center (tower radius = 17m -> edge around z=17)
      // Wait for blink cooldown via resetToSpawn, then place at (0, 185, 30) facing tower at (0, *, 0)
      player.resetToSpawn();
      player.position.set(0, 185, 30);
      player.updatePlaying(
        0.016,
        input,
        blinkSettings,
        [],
        () => {},
        camera,
        null,
        pools,
        {
          onFireBolt: () => {},
          onFireSpread: () => {},
          onFireHoming: () => {},
          onFireLance: () => {},
          onFireMeteor: () => {},
        },
      );

      // 30m blink into tower should stop right outside the tower collision perimeter instead of tunneling
      const radialDist = Math.hypot(player.position.x, player.position.z);
      assert.ok(radialDist >= 16.9 && radialDist < 20, `expected stop near tower perimeter, got ${radialDist}`);
      assert.equal(MAGIC_CONFIG.METEOR_RADIUS > 0, true);

      player.dispose();
      pools.dispose();
      disposeCachedProceduralAssets();
    } finally {
      restore();
    }
  });
});
