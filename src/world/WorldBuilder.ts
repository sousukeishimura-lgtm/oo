import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  ARENA_CONFIG,
  FLOATING_ISLANDS,
  SKY_THEME_PALETTES,
  STONE_RING_SPECS,
  WORLD_COLORS,
} from '../config/constants';
import { _tmpMat1, _tmpQuat1, _tmpVec1, _tmpVec2 } from '../engine/MathUtils';
import type { QualityPreset, SkyTheme, StoneRingData } from '../types/game';
import {
  createCloudSeaTexture,
  createGrassTexturePair,
  createMagicCircleTexture,
  createRockTexturePair,
  createStoneTexturePair,
  createWaterfallTexture,
  disposeObjectHierarchy,
  mergeStaticGeometries,
} from './ProceduralModels';
import {
  createAtmosphericSkyMaterial,
  createSoftGlowPointsMaterial,
  updateAtmosphericSkyUniforms,
} from './Shaders';

function mergeCloudLobes(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = geometries.map((g) => (g.index ? g.toNonIndexed() : g.clone()));
  const merged = mergeGeometries(nonIndexed, false);
  for (const g of nonIndexed) g.dispose();
  if (!merged) {
    return new THREE.IcosahedronGeometry(1, 1);
  }
  return merged;
}

interface IslandBobMeta {
  amplitude: number;
  speed: number;
  phase: number;
}

interface IslandBobBinding {
  mesh: THREE.InstancedMesh;
  baseY: Float32Array;
  islandIdx: Uint8Array;
}

interface AnimatedStoneRing {
  data: StoneRingData;
  innerCircle: THREE.Mesh;
  innerMaterial: THREE.MeshBasicMaterial;
  flashTimer: number;
  wasFlashing: boolean;
}

interface CloudInstanceState {
  x: number;
  driftSpeed: number;
}

interface DebrisOrbitState {
  centerX: number;
  centerY: number;
  centerZ: number;
  orbitRadius: number;
  angle: number;
  angularSpeed: number;
  bobAmp: number;
  bobPhase: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  spinY: number;
}

const CLOUD_COUNT_HIGH = 150;
const CLOUD_COUNT_LOW = 72;
const STAR_COUNT_HIGH = 900;
const STAR_COUNT_LOW = 400;
const AETHER_COUNT_HIGH = 350;
const AETHER_COUNT_LOW = 150;
const AETHER_BOX_SIZE = 180;
const DEBRIS_COUNT = 60;
const DEBRIS_SPIN_AXIS = new THREE.Vector3(0.3, 1, 0.2).normalize();
const DEBRIS_AX = DEBRIS_SPIN_AXIS.x;
const DEBRIS_AY = DEBRIS_SPIN_AXIS.y;
const DEBRIS_AZ = DEBRIS_SPIN_AXIS.z;
const DEBRIS_AXX = DEBRIS_AX * DEBRIS_AX;
const DEBRIS_AYY = DEBRIS_AY * DEBRIS_AY;
const DEBRIS_AZZ = DEBRIS_AZ * DEBRIS_AZ;
const DEBRIS_AXY = DEBRIS_AX * DEBRIS_AY;
const DEBRIS_AXZ = DEBRIS_AX * DEBRIS_AZ;
const DEBRIS_AYZ = DEBRIS_AY * DEBRIS_AZ;
const WATERFALL_ISLAND_IDS = new Set([1, 2, 3, 5, 10]);

export class WorldBuilder {
  private readonly scene: THREE.Scene;
  private readonly worldGroup: THREE.Group;
  private readonly islandBobs: IslandBobMeta[] = [];
  private readonly islandBobOffsets = new Float32Array(FLOATING_ISLANDS.length);
  private readonly islandBindings: IslandBobBinding[] = [];
  private readonly stoneRings: AnimatedStoneRing[] = [];
  private readonly stoneRingDataList: StoneRingData[] = [];
  private readonly ringBaseColor = new THREE.Color(WORLD_COLORS.RING_RUNE);
  private readonly ringActiveColor = new THREE.Color(WORLD_COLORS.RING_ACTIVE);
  private readonly towerOrbitRings: THREE.Mesh[] = [];
  private readonly crystalMaterials: { mat: THREE.MeshStandardMaterial; baseIntensity: number }[] = [];
  private waterfallTexture: THREE.CanvasTexture | null = null;

  private towerSummitCrystal: THREE.Mesh | null = null;
  private beaconOrbMaterial: THREE.MeshStandardMaterial | null = null;
  private skyDomeMaterial: THREE.ShaderMaterial | null = null;
  private starfieldPoints: THREE.Points | null = null;
  private starfieldMaterial: THREE.ShaderMaterial | null = null;
  private aetherPoints: THREE.Points | null = null;
  private aetherMaterial: THREE.ShaderMaterial | null = null;
  private debrisInstancedMesh: THREE.InstancedMesh | null = null;
  private readonly debrisStates: DebrisOrbitState[] = [];

  private cloudSeaTexture: THREE.CanvasTexture | null = null;
  private cloudCeilingMesh: THREE.Mesh | null = null;
  private cloudFloorMat: THREE.MeshLambertMaterial | null = null;
  private cloudCeilingMat: THREE.MeshBasicMaterial | null = null;
  private cumulusMat: THREE.MeshLambertMaterial | null = null;
  private cloudInstancedMesh: THREE.InstancedMesh | null = null;
  private readonly cloudStates: CloudInstanceState[] = [];

  private sunLight: THREE.DirectionalLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private rimLight: THREE.DirectionalLight | null = null;
  private fog: THREE.FogExp2 | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private currentTheme: SkyTheme;
  private currentRingSealOpacity = 0.55;
  private elapsedTime = 0;
  private isSoftwareGl = false;

  public constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    isSoftwareGl: boolean,
    initialQuality: QualityPreset,
    initialTheme: SkyTheme = 'AZURE_DAY',
  ) {
    this.scene = scene;
    this.isSoftwareGl = isSoftwareGl;
    this.currentTheme = initialTheme;
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

    this.setupEnvironmentAndLighting(renderer, initialQuality, initialTheme);
    this.buildSkyDomeAndStars(initialQuality, initialTheme);

    const stonePair = createStoneTexturePair(maxAnisotropy);
    const rockPair = createRockTexturePair(maxAnisotropy);
    const grassPair = createGrassTexturePair(maxAnisotropy);
    const magicRingTex = createMagicCircleTexture('#5eead4', '#fef08a');

    // Shared static world PBR materials (reduces material/program switches across Tower, Islands, Rings, Beacons)
    const sharedStoneMat = new THREE.MeshStandardMaterial({
      map: stonePair.map,
      bumpMap: stonePair.bumpMap,
      bumpScale: 0.35,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.1,
    });
    const sharedGoldTrimMat = new THREE.MeshStandardMaterial({
      color: WORLD_COLORS.TOWER_TRIM,
      roughness: 0.26,
      metalness: 0.88,
    });
    const sharedRockMat = new THREE.MeshStandardMaterial({
      map: rockPair.map,
      bumpMap: rockPair.bumpMap,
      bumpScale: 0.6,
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.05,
    });

    this.buildCentralArcaneTower(sharedStoneMat, sharedGoldTrimMat, sharedRockMat, magicRingTex);
    this.buildFloatingIslands(sharedRockMat, grassPair, maxAnisotropy);
    this.buildStoneRings(sharedStoneMat, sharedGoldTrimMat, magicRingTex);
    this.buildCloudLayers(maxAnisotropy, initialQuality);
    this.buildBoundaryBeacons(sharedStoneMat);
    this.buildOrbitingDebris(rockPair);
    this.buildAetherParticles(initialQuality, initialTheme);

    // Apply initial theme palette cleanly across all lights, fog, sky, clouds, stars, and crystals
    this.setSkyTheme(initialTheme);
  }

  public getStoneRings(): readonly StoneRingData[] {
    return this.stoneRingDataList;
  }

  public notifyRingPassed(ringId: number): void {
    for (let i = 0; i < this.stoneRings.length; i++) {
      const target = this.stoneRings[i];
      if (target.data.id === ringId) {
        target.flashTimer = 1.6;
        target.wasFlashing = true;
        target.data.cooldown = 2.5;
        return;
      }
    }
  }

  public setQuality(preset: QualityPreset): void {
    if (this.cloudInstancedMesh) {
      this.cloudInstancedMesh.count =
        preset === 'HIGH' ? CLOUD_COUNT_HIGH : CLOUD_COUNT_LOW;
    }
    if (this.starfieldPoints) {
      this.starfieldPoints.geometry.setDrawRange(
        0,
        preset === 'HIGH' ? STAR_COUNT_HIGH : STAR_COUNT_LOW,
      );
    }
    if (this.aetherPoints) {
      this.aetherPoints.geometry.setDrawRange(
        0,
        preset === 'HIGH' ? AETHER_COUNT_HIGH : AETHER_COUNT_LOW,
      );
    }
    if (this.sunLight) {
      this.sunLight.castShadow = !this.isSoftwareGl && preset === 'HIGH';
    }
  }

  /**
   * Switches all atmospheric colors, GLSL sky shader uniforms, directional/hemisphere/rim lights,
   * fog, cloud tints, crystal emissive boost, and starfield visibility in real time (Zero-GC).
   */
  public setSkyTheme(theme: SkyTheme): void {
    this.currentTheme = theme;
    const p = SKY_THEME_PALETTES[theme];

    if (this.skyDomeMaterial) {
      updateAtmosphericSkyUniforms(this.skyDomeMaterial, p);
    }

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(p.backgroundHex);
    } else {
      this.scene.background = new THREE.Color(p.backgroundHex);
    }

    if (this.fog) {
      this.fog.color.setHex(p.fogHex);
      this.fog.density = p.fogDensity;
    }

    if (this.sunLight) {
      this.sunLight.color.setHex(p.sunLightHex);
      this.sunLight.intensity = p.sunLightIntensity;
      this.sunLight.position.set(p.sunLightPos[0], p.sunLightPos[1], p.sunLightPos[2]);
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(p.hemiSkyHex);
      this.hemiLight.groundColor.setHex(p.hemiGroundHex);
      this.hemiLight.intensity = p.hemiIntensity;
    }
    if (this.rimLight) {
      this.rimLight.color.setHex(p.rimLightHex);
      this.rimLight.intensity = p.rimLightIntensity;
    }

    if (this.cloudFloorMat) {
      this.cloudFloorMat.color.setHex(p.cloudFloorHex);
      this.cloudFloorMat.emissive.setHex(p.cloudFloorEmissiveHex);
      this.cloudFloorMat.emissiveIntensity = p.cloudFloorEmissiveIntensity;
    }
    if (this.cloudCeilingMat) {
      this.cloudCeilingMat.color.setHex(p.cloudCeilingHex);
      this.cloudCeilingMat.opacity = p.cloudCeilingOpacity;
    }
    if (this.cumulusMat) {
      this.cumulusMat.color.setHex(p.cumulusHex);
      this.cumulusMat.emissive.setHex(p.cumulusEmissiveHex);
      this.cumulusMat.emissiveIntensity = p.cumulusEmissiveIntensity;
    }

    for (let i = 0; i < this.crystalMaterials.length; i++) {
      const entry = this.crystalMaterials[i];
      entry.mat.emissiveIntensity = entry.baseIntensity * p.crystalEmissiveBoost;
    }
    if (this.beaconOrbMaterial) {
      this.beaconOrbMaterial.emissiveIntensity = 1.15 * p.beaconEmissiveBoost;
    }
    this.currentRingSealOpacity = p.ringSealOpacity;
    for (let i = 0; i < this.stoneRings.length; i++) {
      if (this.stoneRings[i].flashTimer <= 0) {
        this.stoneRings[i].innerMaterial.opacity = p.ringSealOpacity;
      }
    }

    if (this.starfieldPoints) {
      this.starfieldPoints.visible = p.showStars;
    }
    if (this.aetherMaterial) {
      (this.aetherMaterial.uniforms.uColor.value as THREE.Color).setHex(p.aetherParticleHex);
    }
  }

  public getSkyTheme(): SkyTheme {
    return this.currentTheme;
  }

  public update(dt: number, focusPos?: THREE.Vector3): void {
    this.elapsedTime += dt;

    // 1. Floating islands gentle vertical bobbing (direct Y-offset matrix patch across InstancedMeshes)
    for (let i = 0; i < this.islandBobs.length; i++) {
      const b = this.islandBobs[i];
      this.islandBobOffsets[i] =
        Math.sin(this.elapsedTime * b.speed + b.phase) * b.amplitude;
    }
    for (let bIdx = 0; bIdx < this.islandBindings.length; bIdx++) {
      const binding = this.islandBindings[bIdx];
      const arr = binding.mesh.instanceMatrix.array as Float32Array;
      const baseYs = binding.baseY;
      const islandIdxs = binding.islandIdx;
      for (let j = 0; j < baseYs.length; j++) {
        arr[j * 16 + 13] = baseYs[j] + this.islandBobOffsets[islandIdxs[j]];
      }
      binding.mesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Central tower rotating arcane rings & hovering summit crystal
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

    // 3. Stone arcane ring portal rotation & pass flash decay
    for (let i = 0; i < this.stoneRings.length; i++) {
      const ring = this.stoneRings[i];
      ring.innerCircle.rotateZ(0.45 * dt);
      if (ring.data.cooldown > 0) {
        ring.data.cooldown = Math.max(0, ring.data.cooldown - dt);
      }
      if (ring.flashTimer > 0) {
        ring.flashTimer = Math.max(0, ring.flashTimer - dt);
        const pulse = ring.flashTimer / 1.6;
        ring.innerMaterial.color.copy(this.ringBaseColor).lerp(this.ringActiveColor, pulse);
        ring.innerMaterial.opacity = Math.min(1, this.currentRingSealOpacity + pulse * 0.4);
        ring.wasFlashing = true;
      } else if (ring.wasFlashing) {
        ring.innerMaterial.color.copy(this.ringBaseColor);
        ring.innerMaterial.opacity = this.currentRingSealOpacity;
        ring.wasFlashing = false;
      }
    }

    // 4. Shared cascading waterfall UV scroll (single shared CanvasTexture)
    if (this.waterfallTexture) {
      this.waterfallTexture.offset.y = (this.elapsedTime * 1.35) % 1;
    }

    // 5. Cloud sea slow UV drift & upper cloud ceiling subtle counter-rotation
    if (this.cloudSeaTexture) {
      this.cloudSeaTexture.offset.x = (this.elapsedTime * 0.004) % 1;
      this.cloudSeaTexture.offset.y = (this.elapsedTime * 0.0025) % 1;
    }
    if (this.cloudCeilingMesh) {
      this.cloudCeilingMesh.rotation.y += 0.004 * dt;
    }

    // 6. Mid-air cloud cluster gentle drift (direct X-column matrix patch, zero quaternion/compose)
    if (this.cloudInstancedMesh) {
      const activeCount = this.cloudInstancedMesh.count;
      const limit = 560;
      const arr = this.cloudInstancedMesh.instanceMatrix.array as Float32Array;
      for (let i = 0; i < activeCount; i++) {
        const c = this.cloudStates[i];
        c.x += c.driftSpeed * dt;
        if (c.x > limit) c.x = -limit;
        arr[i * 16 + 12] = c.x;
      }
      this.cloudInstancedMesh.instanceMatrix.needsUpdate = true;
    }

    // 7. Orbiting floating rock debris & ancient rune shards (direct Rodrigues matrix write, zero compose/setFromAxisAngle)
    if (this.debrisInstancedMesh) {
      const arr = this.debrisInstancedMesh.instanceMatrix.array as Float32Array;
      const tNow = this.elapsedTime;
      for (let i = 0; i < this.debrisStates.length; i++) {
        const d = this.debrisStates[i];
        d.angle += d.angularSpeed * dt;
        const px = d.centerX + Math.cos(d.angle) * d.orbitRadius;
        const pz = d.centerZ + Math.sin(d.angle) * d.orbitRadius;
        const py = d.centerY + Math.sin(tNow * 0.9 + d.bobPhase) * d.bobAmp;

        const theta = tNow * d.spinY + d.bobPhase;
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        const omc = 1 - c;
        const sx = d.scaleX;
        const sy = d.scaleY;
        const sz = d.scaleZ;
        const o = i * 16;

        arr[o] = (omc * DEBRIS_AXX + c) * sx;
        arr[o + 1] = (omc * DEBRIS_AXY + s * DEBRIS_AZ) * sx;
        arr[o + 2] = (omc * DEBRIS_AXZ - s * DEBRIS_AY) * sx;
        arr[o + 3] = 0;
        arr[o + 4] = (omc * DEBRIS_AXY - s * DEBRIS_AZ) * sy;
        arr[o + 5] = (omc * DEBRIS_AYY + c) * sy;
        arr[o + 6] = (omc * DEBRIS_AYZ + s * DEBRIS_AX) * sy;
        arr[o + 7] = 0;
        arr[o + 8] = (omc * DEBRIS_AXZ + s * DEBRIS_AY) * sz;
        arr[o + 9] = (omc * DEBRIS_AYZ - s * DEBRIS_AX) * sz;
        arr[o + 10] = (omc * DEBRIS_AZZ + c) * sz;
        arr[o + 11] = 0;
        arr[o + 12] = px;
        arr[o + 13] = py;
        arr[o + 14] = pz;
        arr[o + 15] = 1;
      }
      this.debrisInstancedMesh.instanceMatrix.needsUpdate = true;
    }

    // 8. Starfield gentle twinkle shader clock
    if (this.starfieldMaterial && this.starfieldPoints?.visible) {
      this.starfieldMaterial.uniforms.uTime.value = this.elapsedTime;
    }

    // 9. GPU Wrap-around 3D Floating Aether Parallax Particles (zero JS loop / zero GPU buffer upload)
    if (this.aetherMaterial) {
      this.aetherMaterial.uniforms.uTime.value = this.elapsedTime;
      const focusUniform = this.aetherMaterial.uniforms.uFocusPos.value as THREE.Vector3;
      if (focusPos) {
        focusUniform.copy(focusPos);
      } else {
        focusUniform.set(0, ARENA_CONFIG.SPAWN_Y, ARENA_CONFIG.SPAWN_Z);
      }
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
    initialTheme: SkyTheme,
  ): void {
    const p = SKY_THEME_PALETTES[initialTheme];
    this.fog = new THREE.FogExp2(p.fogHex, p.fogDensity);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(p.backgroundHex);

    // Procedural RoomEnvironment for crisp metallic & crystalline PBR reflections
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const hemiLight = new THREE.HemisphereLight(
      p.hemiSkyHex,
      p.hemiGroundHex,
      p.hemiIntensity,
    );
    hemiLight.position.set(0, 420, 0);
    this.worldGroup.add(hemiLight);
    this.hemiLight = hemiLight;

    // Single shadow-casting directional light with crisp 2048x2048 shadow map on HIGH
    const sunLight = new THREE.DirectionalLight(p.sunLightHex, p.sunLightIntensity);
    sunLight.position.set(p.sunLightPos[0], p.sunLightPos[1], p.sunLightPos[2]);
    sunLight.castShadow = !this.isSoftwareGl && quality === 'HIGH';
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 60;
    sunLight.shadow.camera.far = 960;
    const frustum = 285;
    sunLight.shadow.camera.left = -frustum;
    sunLight.shadow.camera.right = frustum;
    sunLight.shadow.camera.top = frustum;
    sunLight.shadow.camera.bottom = -frustum;
    sunLight.shadow.bias = -0.00045;
    sunLight.shadow.normalBias = 0.025;
    this.worldGroup.add(sunLight);
    this.sunLight = sunLight;

    const rimLight = new THREE.DirectionalLight(p.rimLightHex, p.rimLightIntensity);
    rimLight.position.set(-220, 140, -260);
    this.worldGroup.add(rimLight);
    this.rimLight = rimLight;
  }

  private buildSkyDomeAndStars(quality: QualityPreset, initialTheme: SkyTheme): void {
    const p = SKY_THEME_PALETTES[initialTheme];

    // Custom GLSL Atmospheric Scattering + Solar/Lunar Corona Sky Dome
    const skyGeo = new THREE.SphereGeometry(1250, 32, 24);
    const skyMat = createAtmosphericSkyMaterial(p);
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    skyDome.position.set(0, 160, 0);
    this.worldGroup.add(skyDome);
    this.skyDomeMaterial = skyMat;

    // Starfield Points (900 HIGH / 400 LOW on radius 1100m sphere, visible in STARLIT_NIGHT)
    const starPositions = new Float32Array(STAR_COUNT_HIGH * 3);
    const starPhases = new Float32Array(STAR_COUNT_HIGH);
    const starScales = new Float32Array(STAR_COUNT_HIGH);

    let starSeed = 133791;
    const nextStarRand = (): number => {
      starSeed = (Math.imul(starSeed, 1664525) + 1013904223) >>> 0;
      return starSeed / 4294967296;
    };

    for (let i = 0; i < STAR_COUNT_HIGH; i++) {
      // Uniform upper-hemisphere distribution via independent LCG draws
      const u = 0.06 + nextStarRand() * 0.92; // sin(elevation) in [0.06, 0.98]
      const theta = nextStarRand() * Math.PI * 2;
      const rHoriz = Math.sqrt(Math.max(0, 1 - u * u));
      const rad = 1100;
      starPositions[i * 3] = Math.cos(theta) * rHoriz * rad;
      starPositions[i * 3 + 1] = 160 + u * rad;
      starPositions[i * 3 + 2] = Math.sin(theta) * rHoriz * rad;
      starPhases[i] = nextStarRand() * Math.PI * 2;
      // Mostly fine pinpoint stars with occasional bright beacon stars
      const brightRoll = nextStarRand();
      starScales[i] = brightRoll > 0.88 ? 1.35 + nextStarRand() * 0.65 : 0.5 + nextStarRand() * 0.7;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhases, 1));
    starGeo.setAttribute('aScale', new THREE.BufferAttribute(starScales, 1));
    starGeo.setDrawRange(0, quality === 'HIGH' ? STAR_COUNT_HIGH : STAR_COUNT_LOW);

    const starMat = createSoftGlowPointsMaterial({
      colorHex: 0xe2f1ff,
      pointSize: 12.0,
      opacity: 0.94,
      twinkleStrength: 0.35,
      useFog: false,
    });
    const stars = new THREE.Points(starGeo, starMat);
    stars.frustumCulled = false;
    stars.visible = p.showStars;
    this.worldGroup.add(stars);
    this.starfieldPoints = stars;
    this.starfieldMaterial = starMat;
  }

  private buildCentralArcaneTower(
    stoneMat: THREE.MeshStandardMaterial,
    goldTrimMat: THREE.MeshStandardMaterial,
    rockMat: THREE.MeshStandardMaterial,
    magicTex: THREE.CanvasTexture,
  ): void {
    const towerGroup = new THREE.Group();
    this.worldGroup.add(towerGroup);

    const crystalMat = new THREE.MeshStandardMaterial({
      color: WORLD_COLORS.TOWER_CRYSTAL,
      emissive: new THREE.Color(0x0ea5e9),
      emissiveIntensity: 1.6,
      roughness: 0.14,
      metalness: 0.25,
      toneMapped: false,
    });
    this.crystalMaterials.push({ mat: crystalMat, baseIntensity: 1.6 });

    const baseY = ARENA_CONFIG.TOWER_BASE_Y;
    const h = ARENA_CONFIG.TOWER_HEIGHT;

    const rootGeo = new THREE.ConeGeometry(28, 52, 8);
    rootGeo.rotateX(Math.PI);
    const rootMesh = new THREE.Mesh(rootGeo, rockMat);
    rootMesh.position.set(0, baseY - 26, 0);
    towerGroup.add(rootMesh);

    // Merge all static stone masonry parts (plinth + lower/upper shafts + 4 buttresses -> 1 draw call & 1 shadow caster)
    const stoneParts: {
      geo: THREE.BufferGeometry;
      pos?: readonly [number, number, number];
      rot?: readonly [number, number, number];
    }[] = [
      { geo: new THREE.CylinderGeometry(24, 27, 14, 8), pos: [0, baseY + 7, 0] },
      { geo: new THREE.CylinderGeometry(13.5, 17.5, h * 0.56, 8), pos: [0, baseY + 14 + h * 0.28, 0] },
      { geo: new THREE.CylinderGeometry(9.5, 13, h * 0.34, 8), pos: [0, baseY + 17 + h * 0.73, 0] },
    ];
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2 + Math.PI / 4;
      stoneParts.push({
        geo: new THREE.BoxGeometry(3.2, 42, 4.5),
        pos: [Math.cos(angle) * 14.2, baseY + h * 0.74, Math.sin(angle) * 14.2],
        rot: [0, -angle, 0],
      });
    }
    const towerStoneMesh = new THREE.Mesh(mergeStaticGeometries(stoneParts), stoneMat);
    towerStoneMesh.castShadow = true;
    towerStoneMesh.receiveShadow = true;
    towerGroup.add(towerStoneMesh);

    // Merge static gold trims (midBand + crown -> 1 draw call)
    const crownGeo = new THREE.TorusGeometry(13.5, 1.35, 10, 24);
    crownGeo.rotateX(Math.PI / 2);
    const towerGoldMesh = new THREE.Mesh(
      mergeStaticGeometries([
        { geo: new THREE.CylinderGeometry(16.8, 15.2, 6, 8), pos: [0, baseY + 14 + h * 0.56, 0] },
        { geo: crownGeo, pos: [0, baseY + h + 2, 0] },
      ]),
      goldTrimMat,
    );
    towerGroup.add(towerGoldMesh);

    const crystalGeo = new THREE.OctahedronGeometry(8.5, 0);
    crystalGeo.scale(0.8, 1.85, 0.8);
    const summitCrystal = new THREE.Mesh(crystalGeo, crystalMat);
    summitCrystal.position.set(0, baseY + h + 14, 0);
    towerGroup.add(summitCrystal);
    this.towerSummitCrystal = summitCrystal;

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

    const haloGeo = new THREE.PlaneGeometry(54, 54);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      map: magicTex,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.set(0, baseY + h + 3, 0);
    towerGroup.add(halo);
  }

  private buildFloatingIslands(
    rockMat: THREE.MeshStandardMaterial,
    grassPair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
    maxAnisotropy: number,
  ): void {
    const grassMat = new THREE.MeshStandardMaterial({
      map: grassPair.map,
      bumpMap: grassPair.bumpMap,
      bumpScale: 0.25,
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

    const rockConeGeo = new THREE.ConeGeometry(1, 1, 7);
    rockConeGeo.rotateX(Math.PI);
    const grassCapGeo = new THREE.CylinderGeometry(1.03, 0.96, 0.14, 7);
    const treeCrownGeo = new THREE.ConeGeometry(1.6, 5.2, 6);
    const treeTrunkGeo = new THREE.CylinderGeometry(0.32, 0.48, 2.2, 6);
    const crystalGeo = new THREE.OctahedronGeometry(1, 0);

    interface InstanceBuildEntry {
      matrix: THREE.Matrix4;
      islandIdx: number;
    }

    const rockEntries: InstanceBuildEntry[] = [];
    const grassEntries: InstanceBuildEntry[] = [];
    const trunkEntries: InstanceBuildEntry[] = [];
    const crownEntries: InstanceBuildEntry[] = [];
    const waterfallEntries: InstanceBuildEntry[] = [];
    const crystalsByColor = new Map<number, InstanceBuildEntry[]>();

    const islandMat = new THREE.Matrix4();
    const localMat = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpEuler = new THREE.Euler();
    const tmpScale = new THREE.Vector3();

    const pushLocal = (
      list: InstanceBuildEntry[],
      islandIdx: number,
      px: number,
      py: number,
      pz: number,
      rx: number,
      ry: number,
      rz: number,
      sx: number,
      sy: number,
      sz: number,
    ): void => {
      tmpPos.set(px, py, pz);
      tmpEuler.set(rx, ry, rz);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(sx, sy, sz);
      localMat.compose(tmpPos, tmpQuat, tmpScale);
      const worldMat = new THREE.Matrix4().multiplyMatrices(islandMat, localMat);
      list.push({ matrix: worldMat, islandIdx });
    };

    for (let i = 0; i < FLOATING_ISLANDS.length; i++) {
      const spec = FLOATING_ISLANDS[i];
      this.islandBobs.push({
        amplitude: spec.bobAmplitude,
        speed: spec.bobSpeed,
        phase: spec.bobPhase,
      });

      tmpPos.set(spec.x, spec.y, spec.z);
      tmpEuler.set(0, spec.id * 0.9, 0);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(1, 1, 1);
      islandMat.compose(tmpPos, tmpQuat, tmpScale);

      // Main & secondary underside rock cones
      pushLocal(rockEntries, i, 0, -spec.height * 0.5, 0, 0, 0, 0, spec.radius, spec.height, spec.radius * 0.94);
      pushLocal(
        rockEntries,
        i,
        spec.radius * 0.34,
        -spec.height * 0.45,
        spec.radius * 0.18,
        0,
        0,
        0,
        spec.radius * 0.48,
        spec.height * 0.72,
        spec.radius * 0.45,
      );

      // Highland meadow grass cap
      const capHeight = Math.max(3.2, spec.radius * 0.18);
      pushLocal(grassEntries, i, 0, capHeight * 0.46, 0, 0, 0, 0, spec.radius, capHeight / 0.14, spec.radius * 0.95);

      // Trees (instanced trunks + crowns)
      const treeCount = spec.radius >= 28 ? 4 : 2;
      for (let t = 0; t < treeCount; t++) {
        const angle = (t / treeCount) * Math.PI * 2 + spec.id * 0.7;
        const dist = spec.radius * (0.42 + (t % 2) * 0.22);
        const tx = Math.cos(angle) * dist;
        const tz = Math.sin(angle) * dist;
        const topY = capHeight * 0.92;
        const treeScale = 0.85 + ((spec.id + t) % 3) * 0.22;

        pushLocal(trunkEntries, i, tx, topY + 1.1 * treeScale, tz, 0, 0, 0, treeScale, treeScale, treeScale);
        pushLocal(crownEntries, i, tx, topY + 4.1 * treeScale, tz, 0, 0, 0, treeScale, treeScale, treeScale);
      }

      // Luminous crystals grouped by shared color material
      if (spec.hasCrystal) {
        let bucket = crystalsByColor.get(spec.crystalColor);
        if (!bucket) {
          bucket = [];
          crystalsByColor.set(spec.crystalColor, bucket);
        }
        const crystalH = spec.radius * 0.42;
        pushLocal(
          bucket,
          i,
          0,
          capHeight * 0.9 + crystalH * 0.65,
          0,
          0,
          0,
          0.08,
          spec.radius * 0.13,
          crystalH,
          spec.radius * 0.13,
        );
        pushLocal(
          bucket,
          i,
          spec.radius * 0.16,
          capHeight * 0.9 + crystalH * 0.35,
          1.8,
          0.18,
          0.4,
          -0.26,
          spec.radius * 0.08,
          crystalH * 0.62,
          spec.radius * 0.08,
        );
      }

      // Cascading crossed-ribbon waterfalls (all 5 islands batched in 1 InstancedMesh + 1 texture)
      if (WATERFALL_ISLAND_IDS.has(spec.id)) {
        const fallHeight = Math.min(130, Math.max(68, spec.y - 24));
        const fallWidth = spec.radius * 0.28;
        pushLocal(
          waterfallEntries,
          i,
          0,
          capHeight * 0.3 - fallHeight * 0.5,
          spec.radius * 0.96,
          0,
          0,
          0,
          fallWidth,
          fallHeight,
          fallWidth,
        );
      }
    }

    const createBoundInstanced = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      entries: InstanceBuildEntry[],
      castShadow: boolean,
      receiveShadow: boolean,
    ): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(geo, mat, entries.length);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      mesh.frustumCulled = false;

      const baseY = new Float32Array(entries.length);
      const islandIdx = new Uint8Array(entries.length);
      for (let idx = 0; idx < entries.length; idx++) {
        const entry = entries[idx];
        mesh.setMatrixAt(idx, entry.matrix);
        baseY[idx] = entry.matrix.elements[13];
        islandIdx[idx] = entry.islandIdx;
      }
      mesh.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(mesh);
      this.islandBindings.push({ mesh, baseY, islandIdx });
      return mesh;
    };

    createBoundInstanced(rockConeGeo, rockMat, rockEntries, true, true);
    createBoundInstanced(grassCapGeo, grassMat, grassEntries, false, true);
    createBoundInstanced(treeTrunkGeo, treeTrunkMat, trunkEntries, false, false);
    createBoundInstanced(treeCrownGeo, treeFoliageMat, crownEntries, true, false);

    // One InstancedMesh per unique crystal color (4 draw calls instead of 22 meshes / 11 materials)
    for (const [colorHex, entries] of crystalsByColor.entries()) {
      const crystalMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: new THREE.Color(colorHex),
        emissiveIntensity: 1.35,
        roughness: 0.16,
        metalness: 0.22,
        toneMapped: false,
      });
      this.crystalMaterials.push({ mat: crystalMat, baseIntensity: 1.35 });
      createBoundInstanced(crystalGeo, crystalMat, entries, false, false);
    }

    // Single InstancedMesh + single shared CanvasTexture for all 5 crossed waterfalls
    if (waterfallEntries.length > 0) {
      const fallTex = createWaterfallTexture(maxAnisotropy);
      this.waterfallTexture = fallTex;
      const crossedRibbonGeo = mergeStaticGeometries([
        { geo: new THREE.PlaneGeometry(1, 1, 1, 4), rot: [0, Math.PI * 0.25, 0] },
        { geo: new THREE.PlaneGeometry(1, 1, 1, 4), rot: [0, -Math.PI * 0.25, 0] },
      ]);
      const fallMat = new THREE.MeshBasicMaterial({
        map: fallTex,
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0.64,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      createBoundInstanced(crossedRibbonGeo, fallMat, waterfallEntries, false, false);
    }
  }

  private buildStoneRings(
    stoneMat: THREE.MeshStandardMaterial,
    goldTrimMat: THREE.MeshStandardMaterial,
    magicTex: THREE.CanvasTexture,
  ): void {
    const ringRadius = ARENA_CONFIG.RING_RADIUS;

    // Merge main torus + 8 perimeter keystones into 1 reusable geometry for all 6 stone rings (54 meshes -> 1 InstancedMesh)
    const frameParts: {
      geo: THREE.BufferGeometry;
      pos?: readonly [number, number, number];
      rot?: readonly [number, number, number];
    }[] = [{ geo: new THREE.TorusGeometry(ringRadius, 1.9, 10, 32) }];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      frameParts.push({
        geo: new THREE.BoxGeometry(3.2, 4.4, 4.4),
        pos: [Math.cos(a) * ringRadius, Math.sin(a) * ringRadius, 0],
        rot: [0, 0, a],
      });
    }
    const mergedRingFrameGeo = mergeStaticGeometries(frameParts);
    const innerTrimGeo = new THREE.TorusGeometry(ringRadius - 1.5, 0.35, 8, 32);
    const portalPlaneGeo = new THREE.PlaneGeometry(ringRadius * 1.95, ringRadius * 1.95);

    const ringCount = STONE_RING_SPECS.length;
    const frameInst = new THREE.InstancedMesh(mergedRingFrameGeo, stoneMat, ringCount);
    frameInst.castShadow = true;
    frameInst.receiveShadow = true;
    frameInst.frustumCulled = false;

    const trimInst = new THREE.InstancedMesh(innerTrimGeo, goldTrimMat, ringCount);
    trimInst.frustumCulled = false;

    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    const unitScale = new THREE.Vector3(1, 1, 1);

    for (let i = 0; i < ringCount; i++) {
      const spec = STONE_RING_SPECS[i];
      euler.set(spec.pitch, spec.yaw, 0, 'YXZ');
      _tmpQuat1.setFromEuler(euler);
      _tmpVec1.set(spec.x, spec.y, spec.z);
      _tmpMat1.compose(_tmpVec1, _tmpQuat1, unitScale);

      frameInst.setMatrixAt(i, _tmpMat1);
      trimInst.setMatrixAt(i, _tmpMat1);

      const innerMaterial = new THREE.MeshBasicMaterial({
        map: magicTex,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const innerCircle = new THREE.Mesh(portalPlaneGeo, innerMaterial);
      innerCircle.position.set(spec.x, spec.y, spec.z);
      innerCircle.quaternion.copy(_tmpQuat1);
      this.worldGroup.add(innerCircle);

      _tmpVec1.set(0, 0, 1).applyQuaternion(_tmpQuat1).normalize();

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
        wasFlashing: false,
      });
    }

    frameInst.instanceMatrix.needsUpdate = true;
    trimInst.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(frameInst);
    this.worldGroup.add(trimInst);
  }

  private buildCloudLayers(maxAnisotropy: number, quality: QualityPreset): void {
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
    this.cloudFloorMat = floorMat;
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.set(0, ARENA_CONFIG.CLOUD_FLOOR_Y, 0);
    this.worldGroup.add(floorMesh);

    // Share the cloud sea CanvasTexture with the upper sky deck (saves 1 full 512x512 GPU texture)
    const ceilingGeo = new THREE.CircleGeometry(1400, 36);
    ceilingGeo.rotateX(Math.PI / 2);
    const ceilingMat = new THREE.MeshBasicMaterial({
      map: cloudSeaTex,
      color: 0xf4faff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.cloudCeilingMat = ceilingMat;
    const ceilingMesh = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceilingMesh.position.set(0, ARENA_CONFIG.CLOUD_CEILING_Y, 0);
    this.worldGroup.add(ceilingMesh);
    this.cloudCeilingMesh = ceilingMesh;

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
    this.cumulusMat = cloudMat;

    const instancedClouds = new THREE.InstancedMesh(cloudGeo, cloudMat, CLOUD_COUNT_HIGH);
    instancedClouds.frustumCulled = false;
    const cloudTintColor = new THREE.Color();

    for (let i = 0; i < CLOUD_COUNT_HIGH; i++) {
      const angle = i * 2.39996;
      const dist = 80 + ((i * 37) % 440);
      const isLowDeck = i % 3 !== 0;
      const x = Math.cos(angle) * dist;
      const y = isLowDeck ? 14 + (i % 7) * 9 : 295 + (i % 6) * 14;
      const z = Math.sin(angle) * dist;
      const scaleX = 14 + (i % 18);
      const scaleY = 5.5 + (i % 6);
      const scaleZ = 10 + ((i * 3) % 14);
      const rotY = (i * 0.5) % (Math.PI * 2);

      this.cloudStates.push({
        x,
        driftSpeed: 1.4 + (i % 5) * 0.55,
      });

      _tmpVec1.set(x, y, z);
      _tmpQuat1.setFromAxisAngle(_tmpVec2.set(0, 1, 0), rotY);
      _tmpVec2.set(scaleX, scaleY, scaleZ);
      _tmpMat1.compose(_tmpVec1, _tmpQuat1, _tmpVec2);
      instancedClouds.setMatrixAt(i, _tmpMat1);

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

  private buildBoundaryBeacons(pillarMat: THREE.MeshStandardMaterial): void {
    const pillarGeo = new THREE.CylinderGeometry(2.2, 4.2, 52, 6);
    const beaconOrbGeo = new THREE.OctahedronGeometry(3.2, 0);
    const beaconOrbMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color(0x0ea5e9),
      emissiveIntensity: 1.15,
      roughness: 0.2,
      toneMapped: false,
    });
    this.beaconOrbMaterial = beaconOrbMat;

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

  /**
   * 60 orbiting floating rock shards & ancient rune debris around the central tower & main islands (1 draw call).
   */
  private buildOrbitingDebris(
    rockPair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
  ): void {
    const shardGeo = new THREE.DodecahedronGeometry(1.0, 0);
    const shardMat = new THREE.MeshStandardMaterial({
      map: rockPair.map,
      bumpMap: rockPair.bumpMap,
      bumpScale: 0.5,
      color: 0x9aa4b4,
      roughness: 0.86,
      metalness: 0.08,
    });

    const mesh = new THREE.InstancedMesh(shardGeo, shardMat, DEBRIS_COUNT);
    mesh.frustumCulled = false;

    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const aroundTower = i < 24;
      const island = FLOATING_ISLANDS[i % 6];
      const cx = aroundTower ? 0 : island.x;
      const cy = aroundTower ? 140 + (i % 8) * 18 : island.y - 6 + ((i % 5) - 2) * 9;
      const cz = aroundTower ? 0 : island.z;
      const orbitRadius = aroundTower ? 46 + (i % 6) * 9 : island.radius + 12 + (i % 4) * 6;

      const state: DebrisOrbitState = {
        centerX: cx,
        centerY: cy,
        centerZ: cz,
        orbitRadius,
        angle: (i * 2.39996) % (Math.PI * 2),
        angularSpeed: (i % 2 === 0 ? 1 : -1) * (0.06 + (i % 5) * 0.018),
        bobAmp: 1.4 + (i % 4) * 0.65,
        bobPhase: i * 0.77,
        scaleX: 1.2 + (i % 4) * 0.55,
        scaleY: 0.9 + ((i * 3) % 4) * 0.5,
        scaleZ: 1.1 + ((i * 2) % 3) * 0.5,
        spinY: (i % 2 === 0 ? 0.45 : -0.35),
      };
      this.debrisStates.push(state);

      _tmpVec1.set(
        cx + Math.cos(state.angle) * orbitRadius,
        cy,
        cz + Math.sin(state.angle) * orbitRadius,
      );
      _tmpQuat1.identity();
      _tmpVec2.set(state.scaleX, state.scaleY, state.scaleZ);
      _tmpMat1.compose(_tmpVec1, _tmpQuat1, _tmpVec2);
      mesh.setMatrixAt(i, _tmpMat1);
    }

    mesh.instanceMatrix.needsUpdate = true;
    this.worldGroup.add(mesh);
    this.debrisInstancedMesh = mesh;
  }

  /**
   * 350 (LOW: 150) soft-glowing 3D Aether Particles wrapping smoothly around a 180m volume
   * centered on the player/camera for rich mid-air speed parallax.
   */
  private buildAetherParticles(quality: QualityPreset, initialTheme: SkyTheme): void {
    const p = SKY_THEME_PALETTES[initialTheme];
    const positions = new Float32Array(AETHER_COUNT_HIGH * 3);
    const phases = new Float32Array(AETHER_COUNT_HIGH);
    const scales = new Float32Array(AETHER_COUNT_HIGH);

    for (let i = 0; i < AETHER_COUNT_HIGH; i++) {
      // Deterministic low-discrepancy scatter across 180m box around spawn
      const rx = ((i * 73.13) % 1) - 0.5;
      const ry = ((i * 37.91) % 1) - 0.5;
      const rz = ((i * 19.47) % 1) - 0.5;
      positions[i * 3] = ARENA_CONFIG.SPAWN_X + rx * AETHER_BOX_SIZE;
      positions[i * 3 + 1] = ARENA_CONFIG.SPAWN_Y + ry * AETHER_BOX_SIZE;
      positions[i * 3 + 2] = ARENA_CONFIG.SPAWN_Z + rz * AETHER_BOX_SIZE;
      phases[i] = (i * 1.37) % (Math.PI * 2);
      scales[i] = 0.55 + ((i * 13) % 10) * 0.08;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setDrawRange(0, quality === 'HIGH' ? AETHER_COUNT_HIGH : AETHER_COUNT_LOW);

    const mat = createSoftGlowPointsMaterial({
      colorHex: p.aetherParticleHex,
      pointSize: 3.4,
      opacity: 0.62,
      twinkleStrength: 0.25,
      useFog: false,
      wrapBoxSize: AETHER_BOX_SIZE,
      driftSpeedY: 1.6,
    });
    (mat.uniforms.uFocusPos.value as THREE.Vector3).set(
      ARENA_CONFIG.SPAWN_X,
      ARENA_CONFIG.SPAWN_Y,
      ARENA_CONFIG.SPAWN_Z,
    );

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.worldGroup.add(pts);

    this.aetherPoints = pts;
    this.aetherMaterial = mat;
  }
}

