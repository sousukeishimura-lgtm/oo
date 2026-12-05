import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  ARENA_CONFIG,
  FLOATING_ISLANDS,
  STONE_RING_SPECS,
  WORLD_COLORS,
} from '../config/constants';
import { _tmpMat1, _tmpQuat1, _tmpVec1, _tmpVec2 } from '../engine/MathUtils';
import type { QualityPreset, StoneRingData } from '../types/game';
import {
  createCloudSeaTexture,
  createGrassTexture,
  createMagicCircleTexture,
  createRockTexture,
  createSkyDomeTexture,
  createStoneTexture,
  disposeObjectHierarchy,
} from './ProceduralModels';

function mergeCloudLobes(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geometries.map((g) => (g.index ? g.toNonIndexed() : g.clone()));
  const merged = mergeGeometries(nonIndexed, false);
  for (const g of nonIndexed) g.dispose();
  if (!merged) {
    return new THREE.IcosahedronGeometry(1, 1);
  }
  return merged;
}

interface AnimatedIsland {
  group: THREE.Group;
  baseY: number;
  amplitude: number;
  speed: number;
  phase: number;
}

interface AnimatedStoneRing {
  data: StoneRingData;
  innerCircle: THREE.Mesh;
  innerMaterial: THREE.MeshBasicMaterial;
  flashTimer: number;
}

interface CloudInstanceState {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  rotY: number;
  driftSpeed: number;
}

const CLOUD_COUNT_HIGH = 150;
const CLOUD_COUNT_LOW = 72;

export class WorldBuilder {
  private readonly scene: THREE.Scene;
  private readonly worldGroup: THREE.Group;
  private readonly animatedIslands: AnimatedIsland[] = [];
  private readonly stoneRings: AnimatedStoneRing[] = [];
  private readonly stoneRingDataList: StoneRingData[] = [];
  private readonly ringBaseColor = new THREE.Color(WORLD_COLORS.RING_RUNE);
  private readonly ringActiveColor = new THREE.Color(WORLD_COLORS.RING_ACTIVE);
  private readonly towerOrbitRings: THREE.Mesh[] = [];
  private towerSummitCrystal: THREE.Mesh | null = null;
  private cloudSeaTexture: THREE.CanvasTexture | null = null;
  private upperCloudTexture: THREE.CanvasTexture | null = null;
  private cloudInstancedMesh: THREE.InstancedMesh | null = null;
  private readonly cloudStates: CloudInstanceState[] = [];
  private sunLight: THREE.DirectionalLight | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private elapsedTime = 0;
  private isSoftwareGl = false;

  public constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    isSoftwareGl: boolean,
    initialQuality: QualityPreset,
  ) {
    this.scene = scene;
    this.isSoftwareGl = isSoftwareGl;
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

    this.setupEnvironmentAndLighting(renderer, initialQuality);
    this.buildSkyDome();

    const stoneTex = createStoneTexture(maxAnisotropy);
    const rockTex = createRockTexture(maxAnisotropy);
    const grassTex = createGrassTexture(maxAnisotropy);
    const magicRingTex = createMagicCircleTexture('#5eead4', '#fef08a');

    this.buildCentralArcaneTower(stoneTex, rockTex, magicRingTex);
    this.buildFloatingIslands(rockTex, grassTex);
    this.buildStoneRings(stoneTex, magicRingTex);
    this.buildCloudLayers(maxAnisotropy, initialQuality);
    this.buildBoundaryBeacons(stoneTex);
  }

  public getStoneRings(): readonly StoneRingData[] {
    return this.stoneRingDataList;
  }

  public notifyRingPassed(ringId: number): void {
    const target = this.stoneRings.find((r) => r.data.id === ringId);
    if (!target) return;
    target.flashTimer = 1.6;
    target.data.cooldown = 2.5;
  }

  public setQuality(preset: QualityPreset): void {
    if (this.cloudInstancedMesh) {
      this.cloudInstancedMesh.count =
        preset === 'HIGH' ? CLOUD_COUNT_HIGH : CLOUD_COUNT_LOW;
    }
    if (this.sunLight) {
      this.sunLight.castShadow = !this.isSoftwareGl && preset === 'HIGH';
    }
  }

  public update(dt: number): void {
    this.elapsedTime += dt;

    // Gentle vertical bobbing on floating islands
    for (let i = 0; i < this.animatedIslands.length; i++) {
      const island = this.animatedIslands[i];
      island.group.position.y =
        island.baseY +
        Math.sin(this.elapsedTime * island.speed + island.phase) * island.amplitude;
    }

    // Central tower rotating arcane rings & hovering summit crystal
    for (let i = 0; i < this.towerOrbitRings.length; i++) {
      const ring = this.towerOrbitRings[i];
      ring.rotation.z += (i % 2 === 0 ? 0.24 : -0.18) * dt;
      ring.rotation.x += (i % 2 === 0 ? 0.08 : -0.1) * dt;
    }
    if (this.towerSummitCrystal) {
      this.towerSummitCrystal.rotation.y += 0.65 * dt;
      this.towerSummitCrystal.position.y =
        ARENA_CONFIG.TOWER_BASE_Y +
        ARENA_CONFIG.TOWER_HEIGHT +
        14 +
        Math.sin(this.elapsedTime * 1.4) * 2.4;
    }

    // Stone arcane ring rotation & pass flash decay
    for (let i = 0; i < this.stoneRings.length; i++) {
      const ring = this.stoneRings[i];
      ring.innerCircle.rotation.z += 0.45 * dt;
      if (ring.data.cooldown > 0) {
        ring.data.cooldown = Math.max(0, ring.data.cooldown - dt);
      }
      if (ring.flashTimer > 0) {
        ring.flashTimer = Math.max(0, ring.flashTimer - dt);
        const pulse = ring.flashTimer / 1.6;
        ring.innerMaterial.color.copy(this.ringBaseColor).lerp(this.ringActiveColor, pulse);
        ring.innerMaterial.opacity = 0.55 + pulse * 0.4;
      } else {
        ring.innerMaterial.color.copy(this.ringBaseColor);
        ring.innerMaterial.opacity = 0.55;
      }
    }

    // Cloud sea slow UV drift
    if (this.cloudSeaTexture) {
      this.cloudSeaTexture.offset.x = (this.elapsedTime * 0.004) % 1;
      this.cloudSeaTexture.offset.y = (this.elapsedTime * 0.0025) % 1;
    }
    if (this.upperCloudTexture) {
      this.upperCloudTexture.offset.x = (-this.elapsedTime * 0.003) % 1;
    }

    // Mid-air cloud cluster gentle drift (Zero-GC matrix update)
    if (this.cloudInstancedMesh) {
      const activeCount = this.cloudInstancedMesh.count;
      const limit = 560;
      for (let i = 0; i < activeCount; i++) {
        const c = this.cloudStates[i];
        c.x += c.driftSpeed * dt;
        if (c.x > limit) c.x = -limit;
        _tmpVec1.set(c.x, c.y, c.z);
        _tmpQuat1.setFromAxisAngle(_tmpVec2.set(0, 1, 0), c.rotY);
        _tmpVec2.set(c.scaleX, c.scaleY, c.scaleZ);
        _tmpMat1.compose(_tmpVec1, _tmpQuat1, _tmpVec2);
        this.cloudInstancedMesh.setMatrixAt(i, _tmpMat1);
      }
      this.cloudInstancedMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    disposeObjectHierarchy(this.worldGroup);
    this.scene.remove(this.worldGroup);
    if (this.envRenderTarget) {
      this.envRenderTarget.dispose();
      this.envRenderTarget = null;
    }
    this.scene.environment = null;
  }

  private setupEnvironmentAndLighting(
    renderer: THREE.WebGLRenderer,
    quality: QualityPreset,
  ): void {
    // Horizon-matched exponential fog
    this.scene.fog = new THREE.FogExp2(WORLD_COLORS.FOG_COLOR, WORLD_COLORS.FOG_DENSITY);
    this.scene.background = new THREE.Color(WORLD_COLORS.SKY_MID);

    // Procedural RoomEnvironment for crisp metallic & crystalline PBR reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    // Cool sky / slate ground hemisphere fill
    const hemiLight = new THREE.HemisphereLight(
      WORLD_COLORS.HEMI_SKY,
      WORLD_COLORS.HEMI_GROUND,
      0.95,
    );
    hemiLight.position.set(0, 420, 0);
    this.worldGroup.add(hemiLight);

    // Warm golden directional sunlight (single shadow caster)
    const sunLight = new THREE.DirectionalLight(WORLD_COLORS.SUN_COLOR, 1.9);
    sunLight.position.set(240, 380, 210);
    sunLight.castShadow = !this.isSoftwareGl && quality === 'HIGH';
    sunLight.shadow.mapSize.width = 1024;
    sunLight.shadow.mapSize.height = 1024;
    sunLight.shadow.camera.near = 60;
    sunLight.shadow.camera.far = 920;
    const frustum = 280;
    sunLight.shadow.camera.left = -frustum;
    sunLight.shadow.camera.right = frustum;
    sunLight.shadow.camera.top = frustum;
    sunLight.shadow.camera.bottom = -frustum;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    this.worldGroup.add(sunLight);
    this.sunLight = sunLight;

    // Cool atmospheric rim light opposite sun
    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.45);
    rimLight.position.set(-220, 140, -260);
    this.worldGroup.add(rimLight);
  }

  private buildSkyDome(): void {
    const skyTex = createSkyDomeTexture();
    const skyGeo = new THREE.SphereGeometry(1250, 28, 20);
    const skyMat = new THREE.MeshBasicMaterial({
      map: skyTex,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.position.set(0, 160, 0);
    this.worldGroup.add(skyDome);

    // Bright solar halo disc aligned with directional sun
    const sunDiscGeo = new THREE.CircleGeometry(68, 24);
    const sunDiscMat = new THREE.MeshBasicMaterial({
      color: 0xfff8e1,
      fog: false,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const sunDisc = new THREE.Mesh(sunDiscGeo, sunDiscMat);
    sunDisc.position.set(480, 740, 420);
    sunDisc.lookAt(0, 180, 0);
    this.worldGroup.add(sunDisc);
  }

  private buildCentralArcaneTower(
    stoneTex: THREE.CanvasTexture,
    rockTex: THREE.CanvasTexture,
    magicTex: THREE.CanvasTexture,
  ): void {
    const towerGroup = new THREE.Group();
    this.worldGroup.add(towerGroup);

    const stoneMat = new THREE.MeshStandardMaterial({
      map: stoneTex,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.08,
    });
    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: WORLD_COLORS.TOWER_TRIM,
      roughness: 0.28,
      metalness: 0.85,
    });
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockTex,
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.04,
    });
    const crystalMat = new THREE.MeshStandardMaterial({
      color: WORLD_COLORS.TOWER_CRYSTAL,
      emissive: new THREE.Color(0x0ea5e9),
      emissiveIntensity: 0.9,
      roughness: 0.14,
      metalness: 0.25,
    });

    const baseY = ARENA_CONFIG.TOWER_BASE_Y;
    const h = ARENA_CONFIG.TOWER_HEIGHT;

    // Tapered floating island rock root beneath tower
    const rootGeo = new THREE.ConeGeometry(28, 52, 8);
    rootGeo.rotateX(Math.PI);
    const rootMesh = new THREE.Mesh(rootGeo, rockMat);
    rootMesh.position.set(0, baseY - 26, 0);
    towerGroup.add(rootMesh);

    // Wide stepped foundation plinth
    const plinthGeo = new THREE.CylinderGeometry(24, 27, 14, 8);
    const plinth = new THREE.Mesh(plinthGeo, stoneMat);
    plinth.position.set(0, baseY + 7, 0);
    plinth.receiveShadow = true;
    plinth.castShadow = true;
    towerGroup.add(plinth);

    // Lower octagonal tower shaft
    const lowerShaftGeo = new THREE.CylinderGeometry(13.5, 17.5, h * 0.56, 8);
    const lowerShaft = new THREE.Mesh(lowerShaftGeo, stoneMat);
    lowerShaft.position.set(0, baseY + 14 + h * 0.28, 0);
    lowerShaft.castShadow = true;
    lowerShaft.receiveShadow = true;
    towerGroup.add(lowerShaft);

    // Mid-level golden gallery cornice
    const midBandGeo = new THREE.CylinderGeometry(16.8, 15.2, 6, 8);
    const midBand = new THREE.Mesh(midBandGeo, goldTrimMat);
    midBand.position.set(0, baseY + 14 + h * 0.56, 0);
    towerGroup.add(midBand);

    // Upper slender spire shaft
    const upperShaftGeo = new THREE.CylinderGeometry(9.5, 13, h * 0.34, 8);
    const upperShaft = new THREE.Mesh(upperShaftGeo, stoneMat);
    upperShaft.position.set(0, baseY + 17 + h * 0.73, 0);
    upperShaft.castShadow = true;
    towerGroup.add(upperShaft);

    // 4 Architectural Buttress Pillars framing the upper sanctuary
    const buttressGeo = new THREE.BoxGeometry(3.2, 42, 4.5);
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2 + Math.PI / 4;
      const buttress = new THREE.Mesh(buttressGeo, stoneMat);
      buttress.position.set(
        Math.cos(angle) * 14.2,
        baseY + h * 0.74,
        Math.sin(angle) * 14.2,
      );
      buttress.rotation.y = -angle;
      towerGroup.add(buttress);
    }

    // Crown Observatory Ring
    const crownGeo = new THREE.TorusGeometry(13.5, 1.35, 10, 24);
    crownGeo.rotateX(Math.PI / 2);
    const crown = new THREE.Mesh(crownGeo, goldTrimMat);
    crown.position.set(0, baseY + h + 2, 0);
    towerGroup.add(crown);

    // Hovering Giant Arcane Summit Crystal
    const crystalGeo = new THREE.OctahedronGeometry(8.5, 0);
    crystalGeo.scale(0.8, 1.85, 0.8);
    const summitCrystal = new THREE.Mesh(crystalGeo, crystalMat);
    summitCrystal.position.set(0, baseY + h + 14, 0);
    towerGroup.add(summitCrystal);
    this.towerSummitCrystal = summitCrystal;

    // 2 Rotating Monumental Golden Arcane Rings orbiting the spire
    const orbitRadii = [28, 36];
    const orbitHeights = [baseY + h * 0.68, baseY + h + 10];
    for (let i = 0; i < 2; i++) {
      const ringGeo = new THREE.TorusGeometry(orbitRadii[i], 0.85, 8, 36);
      const ringMesh = new THREE.Mesh(ringGeo, goldTrimMat);
      ringMesh.position.set(0, orbitHeights[i], 0);
      ringMesh.rotation.set(i === 0 ? 1.15 : 0.75, i === 0 ? 0.3 : -0.4, 0);
      towerGroup.add(ringMesh);
      this.towerOrbitRings.push(ringMesh);
    }

    // Floating translucent arcane seal halo at base of summit
    const haloGeo = new THREE.PlaneGeometry(54, 54);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      map: magicTex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, baseY + h + 3, 0);
    towerGroup.add(halo);
  }

  private buildFloatingIslands(
    rockTex: THREE.CanvasTexture,
    grassTex: THREE.CanvasTexture,
  ): void {
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockTex,
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.05,
    });
    const grassMat = new THREE.MeshStandardMaterial({
      map: grassTex,
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.02,
    });
    const treeFoliageMat = new THREE.MeshStandardMaterial({
      color: 0x356b4b,
      roughness: 0.85,
      metalness: 0.02,
    });
    const treeTrunkMat = new THREE.MeshStandardMaterial({
      color: 0x5c4028,
      roughness: 0.9,
      metalness: 0.02,
    });

    // Shared normalized unit geometries scaled per island
    const rockConeGeo = new THREE.ConeGeometry(1, 1, 7);
    rockConeGeo.rotateX(Math.PI);
    const grassCapGeo = new THREE.CylinderGeometry(1.03, 0.96, 0.14, 7);
    const treeCrownGeo = new THREE.ConeGeometry(1.6, 5.2, 6);
    const treeTrunkGeo = new THREE.CylinderGeometry(0.32, 0.48, 2.2, 6);
    const crystalGeo = new THREE.OctahedronGeometry(1, 0);

    for (let i = 0; i < FLOATING_ISLANDS.length; i++) {
      const spec = FLOATING_ISLANDS[i];
      const group = new THREE.Group();
      group.position.set(spec.x, spec.y, spec.z);
      group.rotation.y = spec.id * 0.9;

      // Sculpted inverted rocky underside
      const rockMesh = new THREE.Mesh(rockConeGeo, rockMat);
      rockMesh.scale.set(spec.radius, spec.height, spec.radius * 0.94);
      rockMesh.position.y = -spec.height * 0.5;
      rockMesh.castShadow = true;
      rockMesh.receiveShadow = true;
      group.add(rockMesh);

      // Secondary offset rock spire on underside for silhouette complexity
      const subRock = new THREE.Mesh(rockConeGeo, rockMat);
      subRock.scale.set(spec.radius * 0.48, spec.height * 0.72, spec.radius * 0.45);
      subRock.position.set(spec.radius * 0.34, -spec.height * 0.45, spec.radius * 0.18);
      group.add(subRock);

      // Highland grassy top plateau (offset slightly above rock seam to prevent z-fighting)
      const capHeight = Math.max(3.2, spec.radius * 0.18);
      const cap = new THREE.Mesh(grassCapGeo, grassMat);
      cap.scale.set(spec.radius, capHeight / 0.14, spec.radius * 0.95);
      cap.position.y = capHeight * 0.46;
      cap.receiveShadow = true;
      group.add(cap);

      // Stylized trees rooted flush on top plateau
      const treeCount = spec.radius >= 28 ? 4 : 2;
      for (let t = 0; t < treeCount; t++) {
        const angle = (t / treeCount) * Math.PI * 2 + spec.id * 0.7;
        const dist = spec.radius * (0.42 + (t % 2) * 0.22);
        const tx = Math.cos(angle) * dist;
        const tz = Math.sin(angle) * dist;
        const topY = capHeight * 0.92;
        const treeScale = 0.85 + ((spec.id + t) % 3) * 0.22;

        const trunk = new THREE.Mesh(treeTrunkGeo, treeTrunkMat);
        trunk.scale.setScalar(treeScale);
        trunk.position.set(tx, topY + 1.1 * treeScale, tz);
        group.add(trunk);

        const crown = new THREE.Mesh(treeCrownGeo, treeFoliageMat);
        crown.scale.setScalar(treeScale);
        crown.position.set(tx, topY + 4.1 * treeScale, tz);
        crown.castShadow = true;
        group.add(crown);
      }

      // Glowing arcane crystal cluster
      if (spec.hasCrystal) {
        const crystalMat = new THREE.MeshStandardMaterial({
          color: spec.crystalColor,
          emissive: new THREE.Color(spec.crystalColor),
          emissiveIntensity: 0.75,
          roughness: 0.16,
          metalness: 0.22,
        });
        const mainCrystal = new THREE.Mesh(crystalGeo, crystalMat);
        const crystalH = spec.radius * 0.42;
        mainCrystal.scale.set(spec.radius * 0.13, crystalH, spec.radius * 0.13);
        mainCrystal.position.set(0, capHeight * 0.9 + crystalH * 0.65, 0);
        mainCrystal.rotation.z = 0.08;
        group.add(mainCrystal);

        const sideCrystal = new THREE.Mesh(crystalGeo, crystalMat);
        sideCrystal.scale.set(spec.radius * 0.08, crystalH * 0.62, spec.radius * 0.08);
        sideCrystal.position.set(spec.radius * 0.16, capHeight * 0.9 + crystalH * 0.35, 1.8);
        sideCrystal.rotation.set(0.18, 0.4, -0.26);
        group.add(sideCrystal);
      }

      this.worldGroup.add(group);
      this.animatedIslands.push({
        group,
        baseY: spec.y,
        amplitude: spec.bobAmplitude,
        speed: spec.bobSpeed,
        phase: spec.bobPhase,
      });
    }
  }

  private buildStoneRings(
    stoneTex: THREE.CanvasTexture,
    magicTex: THREE.CanvasTexture,
  ): void {
    const stoneMat = new THREE.MeshStandardMaterial({
      map: stoneTex,
      color: 0xffffff,
      roughness: 0.74,
      metalness: 0.12,
    });
    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: WORLD_COLORS.TOWER_TRIM,
      roughness: 0.26,
      metalness: 0.86,
    });

    const ringRadius = ARENA_CONFIG.RING_RADIUS; // 17.5m => 35m diameter
    const torusGeo = new THREE.TorusGeometry(ringRadius, 1.9, 10, 32);
    const innerTrimGeo = new THREE.TorusGeometry(ringRadius - 1.5, 0.35, 8, 32);
    const keystoneGeo = new THREE.BoxGeometry(3.2, 4.4, 4.4);
    const portalPlaneGeo = new THREE.PlaneGeometry(ringRadius * 1.95, ringRadius * 1.95);

    for (let i = 0; i < STONE_RING_SPECS.length; i++) {
      const spec = STONE_RING_SPECS[i];
      const ringGroup = new THREE.Group();
      ringGroup.position.set(spec.x, spec.y, spec.z);
      ringGroup.rotation.order = 'YXZ';
      ringGroup.rotation.y = spec.yaw;
      ringGroup.rotation.x = spec.pitch;

      const mainTorus = new THREE.Mesh(torusGeo, stoneMat);
      mainTorus.castShadow = true;
      mainTorus.receiveShadow = true;
      ringGroup.add(mainTorus);

      const goldInner = new THREE.Mesh(innerTrimGeo, goldTrimMat);
      ringGroup.add(goldInner);

      // 8 Architectural Stone Keystones around circumference
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const block = new THREE.Mesh(keystoneGeo, stoneMat);
        block.position.set(Math.cos(a) * ringRadius, Math.sin(a) * ringRadius, 0);
        block.rotation.z = a;
        ringGroup.add(block);
      }

      // Rotating Glowing Arcane Portal Seal inside ring
      const innerMaterial = new THREE.MeshBasicMaterial({
        map: magicTex,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const innerCircle = new THREE.Mesh(portalPlaneGeo, innerMaterial);
      ringGroup.add(innerCircle);

      this.worldGroup.add(ringGroup);

      // Compute world normal of ring opening (local +Z transformed by ring rotation)
      ringGroup.updateMatrixWorld(true);
      _tmpVec1.set(0, 0, 1).applyQuaternion(ringGroup.quaternion).normalize();

      const ringData: StoneRingData = {
        id: spec.id,
        x: spec.x,
        y: spec.y,
        z: spec.z,
        normalX: _tmpVec1.x,
        normalY: _tmpVec1.y,
        normalZ: _tmpVec1.z,
        radius: ringRadius - 1.0,
        cooldown: 0,
      };
      this.stoneRingDataList.push(ringData);
      this.stoneRings.push({
        data: ringData,
        innerCircle,
        innerMaterial,
        flashTimer: 0,
      });
    }
  }

  private buildCloudLayers(maxAnisotropy: number, quality: QualityPreset): void {
    // 1. Seamless Radial Cloud Sea Floor at y = 0 (no square horizon corner seams)
    const cloudSeaTex = createCloudSeaTexture(maxAnisotropy);
    this.cloudSeaTexture = cloudSeaTex;
    const floorGeo = new THREE.CircleGeometry(1500, 40);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshLambertMaterial({
      map: cloudSeaTex,
      color: 0xe6f2fc,
      emissive: new THREE.Color(0x5a7390),
      emissiveIntensity: 0.22,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.set(0, ARENA_CONFIG.CLOUD_FLOOR_Y, 0);
    this.worldGroup.add(floorMesh);

    // 2. Upper Translucent Radial Cloud Canopy at y = 390
    const upperTex = createCloudSeaTexture(maxAnisotropy);
    this.upperCloudTexture = upperTex;
    const ceilingGeo = new THREE.CircleGeometry(1400, 36);
    ceilingGeo.rotateX(Math.PI / 2);
    const ceilingMat = new THREE.MeshBasicMaterial({
      map: upperTex,
      color: 0xf4faff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const ceilingMesh = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceilingMesh.position.set(0, ARENA_CONFIG.CLOUD_CEILING_Y, 0);
    this.worldGroup.add(ceilingMesh);

    // 3. Instanced Volumetric 3-Lobe Fluffy Cumulus Cloud Clusters across the sky
    const lobeCenter = new THREE.IcosahedronGeometry(1.0, 1);
    const lobeLeft = new THREE.IcosahedronGeometry(0.76, 1);
    lobeLeft.translate(-0.78, -0.18, 0.14);
    const lobeRight = new THREE.IcosahedronGeometry(0.72, 1);
    lobeRight.translate(0.82, -0.22, -0.12);
    const cloudGeo = mergeCloudLobes([lobeCenter, lobeLeft, lobeRight]);
    lobeCenter.dispose();
    lobeLeft.dispose();
    lobeRight.dispose();

    const cloudMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0x8bb4db),
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.88,
    });

    const instancedClouds = new THREE.InstancedMesh(cloudGeo, cloudMat, CLOUD_COUNT_HIGH);
    instancedClouds.frustumCulled = false;
    const cloudTintColor = new THREE.Color();

    for (let i = 0; i < CLOUD_COUNT_HIGH; i++) {
      // Deterministic distribution across lower cloud deck and upper air currents
      const angle = i * 2.39996; // Golden angle
      const dist = 80 + ((i * 37) % 440);
      const isLowDeck = i % 3 !== 0;
      const y = isLowDeck
        ? 14 + (i % 7) * 9
        : 295 + (i % 6) * 14;
      const scaleX = 14 + (i % 18);
      const scaleY = 5.5 + (i % 6);
      const scaleZ = 10 + ((i * 3) % 14);

      const state: CloudInstanceState = {
        x: Math.cos(angle) * dist,
        y,
        z: Math.sin(angle) * dist,
        scaleX,
        scaleY,
        scaleZ,
        rotY: (i * 0.5) % (Math.PI * 2),
        driftSpeed: 1.4 + (i % 5) * 0.55,
      };
      this.cloudStates.push(state);

      _tmpVec1.set(state.x, state.y, state.z);
      _tmpQuat1.setFromAxisAngle(_tmpVec2.set(0, 1, 0), state.rotY);
      _tmpVec2.set(state.scaleX, state.scaleY, state.scaleZ);
      _tmpMat1.compose(_tmpVec1, _tmpQuat1, _tmpVec2);
      instancedClouds.setMatrixAt(i, _tmpMat1);

      // Warm sunlit top vs crisp sky-tinted cloud variation
      const tint = 0.95 + (i % 4) * 0.015;
      cloudTintColor.setRGB(tint, tint, Math.min(1, tint + 0.02));
      instancedClouds.setColorAt(i, cloudTintColor);
    }

    instancedClouds.instanceMatrix.needsUpdate = true;
    if (instancedClouds.instanceColor) {
      instancedClouds.instanceColor.needsUpdate = true;
    }
    instancedClouds.count = quality === 'HIGH' ? CLOUD_COUNT_HIGH : CLOUD_COUNT_LOW;
    this.worldGroup.add(instancedClouds);
    this.cloudInstancedMesh = instancedClouds;
  }

  /**
   * Subtle natural arcane perimeter obelisks at radius 450m so players sense the sky arena edge naturally.
   */
  private buildBoundaryBeacons(stoneTex: THREE.CanvasTexture): void {
    const pillarGeo = new THREE.CylinderGeometry(2.2, 4.2, 52, 6);
    const pillarMat = new THREE.MeshStandardMaterial({
      map: stoneTex,
      color: 0xffffff,
      roughness: 0.8,
      metalness: 0.1,
    });
    const beaconOrbGeo = new THREE.OctahedronGeometry(3.2, 0);
    const beaconOrbMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0284c7),
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });

    const count = 12;
    const pillars = new THREE.InstancedMesh(pillarGeo, pillarMat, count);
    const orbs = new THREE.InstancedMesh(beaconOrbGeo, beaconOrbMat, count);

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const bx = Math.cos(a) * ARENA_CONFIG.HORIZONTAL_RADIUS;
      const bz = Math.sin(a) * ARENA_CONFIG.HORIZONTAL_RADIUS;
      const by = 180 + Math.sin(i * 1.4) * 35;

      _tmpVec1.set(bx, by, bz);
      _tmpQuat1.identity();
      _tmpVec2.set(1, 1, 1);
      _tmpMat1.compose(_tmpVec1, _tmpQuat1, _tmpVec2);
      pillars.setMatrixAt(i, _tmpMat1);

      _tmpVec1.set(bx, by + 32, bz);
      _tmpMat1.compose(_tmpVec1, _tmpQuat1, _tmpVec2);
      orbs.setMatrixAt(i, _tmpMat1);
    }

    pillars.instanceMatrix.needsUpdate = true;
    orbs.instanceMatrix.needsUpdate = true;
    pillars.computeBoundingSphere();
    orbs.computeBoundingSphere();
    this.worldGroup.add(pillars);
    this.worldGroup.add(orbs);
  }
}
