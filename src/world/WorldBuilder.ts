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
const AETHER_HALF_BOX = AETHER_BOX_SIZE * 0.5;
const DEBRIS_COUNT = 60;

export class WorldBuilder {
  private readonly scene: THREE.Scene;
  private readonly worldGroup: THREE.Group;
  private readonly animatedIslands: AnimatedIsland[] = [];
  private readonly stoneRings: AnimatedStoneRing[] = [];
  private readonly stoneRingDataList: StoneRingData[] = [];
  private readonly ringBaseColor = new THREE.Color(WORLD_COLORS.RING_RUNE);
  private readonly ringActiveColor = new THREE.Color(WORLD_COLORS.RING_ACTIVE);
  private readonly towerOrbitRings: THREE.Mesh[] = [];
  private readonly crystalMaterials: { mat: THREE.MeshStandardMaterial; baseIntensity: number }[] = [];
  private readonly waterfallTextures: THREE.CanvasTexture[] = [];

  private towerSummitCrystal: THREE.Mesh | null = null;
  private beaconOrbMaterial: THREE.MeshStandardMaterial | null = null;
  private skyDomeMaterial: THREE.ShaderMaterial | null = null;
  private starfieldPoints: THREE.Points | null = null;
  private starfieldMaterial: THREE.ShaderMaterial | null = null;
  private aetherPoints: THREE.Points | null = null;
  private aetherMaterial: THREE.ShaderMaterial | null = null;
  private aetherPositions: Float32Array | null = null;
  private aetherPosAttr: THREE.BufferAttribute | null = null;
  private debrisInstancedMesh: THREE.InstancedMesh | null = null;
  private readonly debrisStates: DebrisOrbitState[] = [];

  private cloudSeaTexture: THREE.CanvasTexture | null = null;
  private upperCloudTexture: THREE.CanvasTexture | null = null;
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

    this.buildCentralArcaneTower(stonePair, rockPair, magicRingTex);
    this.buildFloatingIslands(rockPair, grassPair, maxAnisotropy);
    this.buildStoneRings(stonePair, magicRingTex);
    this.buildCloudLayers(maxAnisotropy, initialQuality);
    this.buildBoundaryBeacons(stonePair);
    this.buildOrbitingDebris(rockPair);
    this.buildAetherParticles(initialQuality, initialTheme);

    // Apply initial theme palette cleanly across all lights, fog, sky, clouds, stars, and crystals
    this.setSkyTheme(initialTheme);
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

    // 1. Floating islands gentle vertical bobbing
    for (let i = 0; i < this.animatedIslands.length; i++) {
      const island = this.animatedIslands[i];
      island.group.position.y =
        island.baseY +
        Math.sin(this.elapsedTime * island.speed + island.phase) * island.amplitude;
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

    // 3. Stone arcane ring rotation & pass flash decay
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
        ring.innerMaterial.opacity = Math.min(1, this.currentRingSealOpacity + pulse * 0.4);
      } else {
        ring.innerMaterial.color.copy(this.ringBaseColor);
        ring.innerMaterial.opacity = this.currentRingSealOpacity;
      }
    }

    // 4. Cascading waterfall UV scroll
    for (let i = 0; i < this.waterfallTextures.length; i++) {
      this.waterfallTextures[i].offset.y = (this.elapsedTime * 1.35 + i * 0.23) % 1;
    }

    // 5. Cloud sea slow UV drift
    if (this.cloudSeaTexture) {
      this.cloudSeaTexture.offset.x = (this.elapsedTime * 0.004) % 1;
      this.cloudSeaTexture.offset.y = (this.elapsedTime * 0.0025) % 1;
    }
    if (this.upperCloudTexture) {
      this.upperCloudTexture.offset.x = (-this.elapsedTime * 0.003) % 1;
    }

    // 6. Mid-air cloud cluster gentle drift (Zero-GC matrix update)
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

    // 7. Orbiting floating rock debris & ancient rune shards (1 InstancedMesh draw call)
    if (this.debrisInstancedMesh) {
      for (let i = 0; i < this.debrisStates.length; i++) {
        const d = this.debrisStates[i];
        d.angle += d.angularSpeed * dt;
        const px = d.centerX + Math.cos(d.angle) * d.orbitRadius;
        const pz = d.centerZ + Math.sin(d.angle) * d.orbitRadius;
        const py = d.centerY + Math.sin(this.elapsedTime * 0.9 + d.bobPhase) * d.bobAmp;
        _tmpVec1.set(px, py, pz);
        _tmpQuat1.setFromAxisAngle(
          _tmpVec2.set(0.3, 1, 0.2).normalize(),
          this.elapsedTime * d.spinY + d.bobPhase,
        );
        _tmpVec2.set(d.scaleX, d.scaleY, d.scaleZ);
        _tmpMat1.compose(_tmpVec1, _tmpQuat1, _tmpVec2);
        this.debrisInstancedMesh.setMatrixAt(i, _tmpMat1);
      }
      this.debrisInstancedMesh.instanceMatrix.needsUpdate = true;
    }

    // 8. Starfield gentle twinkle shader clock
    if (this.starfieldMaterial && this.starfieldPoints?.visible) {
      this.starfieldMaterial.uniforms.uTime.value = this.elapsedTime;
    }

    // 9. Wrap-around 3D Floating Aether Parallax Particles (180m cube around player/camera)
    if (this.aetherMaterial && this.aetherPositions && this.aetherPosAttr && this.aetherPoints) {
      this.aetherMaterial.uniforms.uTime.value = this.elapsedTime;
      const fx = focusPos ? focusPos.x : 0;
      const fy = focusPos ? focusPos.y : ARENA_CONFIG.SPAWN_Y;
      const fz = focusPos ? focusPos.z : ARENA_CONFIG.SPAWN_Z;
      const count = this.aetherPoints.geometry.drawRange.count;
      const pos = this.aetherPositions;
      const driftY = 1.6 * dt;

      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        let x = pos[idx];
        let y = pos[idx + 1] + driftY;
        let z = pos[idx + 2];

        // Modulo wrap into [focus - 90, focus + 90] cube
        let dx = x - fx;
        let dy = y - fy;
        let dz = z - fz;
        if (dx > AETHER_HALF_BOX) x -= Math.ceil((dx - AETHER_HALF_BOX) / AETHER_BOX_SIZE) * AETHER_BOX_SIZE;
        else if (dx < -AETHER_HALF_BOX) x += Math.ceil((-dx - AETHER_HALF_BOX) / AETHER_BOX_SIZE) * AETHER_BOX_SIZE;

        if (dy > AETHER_HALF_BOX) y -= Math.ceil((dy - AETHER_HALF_BOX) / AETHER_BOX_SIZE) * AETHER_BOX_SIZE;
        else if (dy < -AETHER_HALF_BOX) y += Math.ceil((-dy - AETHER_HALF_BOX) / AETHER_BOX_SIZE) * AETHER_BOX_SIZE;

        if (dz > AETHER_HALF_BOX) z -= Math.ceil((dz - AETHER_HALF_BOX) / AETHER_BOX_SIZE) * AETHER_BOX_SIZE;
        else if (dz < -AETHER_HALF_BOX) z += Math.ceil((-dz - AETHER_HALF_BOX) / AETHER_BOX_SIZE) * AETHER_BOX_SIZE;

        pos[idx] = x;
        pos[idx + 1] = y;
        pos[idx + 2] = z;
      }
      this.aetherPosAttr.needsUpdate = true;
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
    stonePair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
    rockPair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
    magicTex: THREE.CanvasTexture,
  ): void {
    const towerGroup = new THREE.Group();
    this.worldGroup.add(towerGroup);

    const stoneMat = new THREE.MeshStandardMaterial({
      map: stonePair.map,
      bumpMap: stonePair.bumpMap,
      bumpScale: 0.35,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.08,
    });
    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: WORLD_COLORS.TOWER_TRIM,
      roughness: 0.26,
      metalness: 0.88,
    });
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockPair.map,
      bumpMap: rockPair.bumpMap,
      bumpScale: 0.6,
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.04,
    });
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

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(24, 27, 14, 8), stoneMat);
    plinth.position.set(0, baseY + 7, 0);
    plinth.receiveShadow = true;
    plinth.castShadow = true;
    towerGroup.add(plinth);

    const lowerShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(13.5, 17.5, h * 0.56, 8),
      stoneMat,
    );
    lowerShaft.position.set(0, baseY + 14 + h * 0.28, 0);
    lowerShaft.castShadow = true;
    lowerShaft.receiveShadow = true;
    towerGroup.add(lowerShaft);

    const midBand = new THREE.Mesh(new THREE.CylinderGeometry(16.8, 15.2, 6, 8), goldTrimMat);
    midBand.position.set(0, baseY + 14 + h * 0.56, 0);
    towerGroup.add(midBand);

    const upperShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(9.5, 13, h * 0.34, 8),
      stoneMat,
    );
    upperShaft.position.set(0, baseY + 17 + h * 0.73, 0);
    upperShaft.castShadow = true;
    towerGroup.add(upperShaft);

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

    const crownGeo = new THREE.TorusGeometry(13.5, 1.35, 10, 24);
    crownGeo.rotateX(Math.PI / 2);
    const crown = new THREE.Mesh(crownGeo, goldTrimMat);
    crown.position.set(0, baseY + h + 2, 0);
    towerGroup.add(crown);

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
    rockPair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
    grassPair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
    maxAnisotropy: number,
  ): void {
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockPair.map,
      bumpMap: rockPair.bumpMap,
      bumpScale: 0.6,
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.05,
    });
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

    // 5 prominent floating islands receive animated cascading waterfalls
    const waterfallIslandIds = new Set([1, 2, 3, 5, 10]);

    for (let i = 0; i < FLOATING_ISLANDS.length; i++) {
      const spec = FLOATING_ISLANDS[i];
      const group = new THREE.Group();
      group.position.set(spec.x, spec.y, spec.z);
      group.rotation.y = spec.id * 0.9;

      const rockMesh = new THREE.Mesh(rockConeGeo, rockMat);
      rockMesh.scale.set(spec.radius, spec.height, spec.radius * 0.94);
      rockMesh.position.y = -spec.height * 0.5;
      rockMesh.castShadow = true;
      rockMesh.receiveShadow = true;
      group.add(rockMesh);

      const subRock = new THREE.Mesh(rockConeGeo, rockMat);
      subRock.scale.set(spec.radius * 0.48, spec.height * 0.72, spec.radius * 0.45);
      subRock.position.set(spec.radius * 0.34, -spec.height * 0.45, spec.radius * 0.18);
      group.add(subRock);

      const capHeight = Math.max(3.2, spec.radius * 0.18);
      const cap = new THREE.Mesh(grassCapGeo, grassMat);
      cap.scale.set(spec.radius, capHeight / 0.14, spec.radius * 0.95);
      cap.position.y = capHeight * 0.46;
      cap.receiveShadow = true;
      group.add(cap);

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

      if (spec.hasCrystal) {
        const crystalMat = new THREE.MeshStandardMaterial({
          color: spec.crystalColor,
          emissive: new THREE.Color(spec.crystalColor),
          emissiveIntensity: 1.35,
          roughness: 0.16,
          metalness: 0.22,
          toneMapped: false,
        });
        this.crystalMaterials.push({ mat: crystalMat, baseIntensity: 1.35 });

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

      // Cascading translucent waterfall ribbon falling from island rim toward the cloud sea
      if (waterfallIslandIds.has(spec.id)) {
        const fallTex = createWaterfallTexture(maxAnisotropy);
        this.waterfallTextures.push(fallTex);
        const fallHeight = Math.min(130, Math.max(68, spec.y - 24));
        const fallWidth = spec.radius * 0.28;
        const fallGeo = new THREE.PlaneGeometry(fallWidth, fallHeight, 1, 4);
        const fallMat = new THREE.MeshBasicMaterial({
          map: fallTex,
          color: 0xe0f2fe,
          transparent: true,
          opacity: 0.64,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const fallMesh = new THREE.Mesh(fallGeo, fallMat);
        fallMesh.position.set(0, capHeight * 0.3 - fallHeight * 0.5, spec.radius * 0.96);
        fallMesh.rotation.y = Math.PI * 0.25;
        group.add(fallMesh);

        const fallMeshCross = new THREE.Mesh(fallGeo, fallMat);
        fallMeshCross.position.copy(fallMesh.position);
        fallMeshCross.rotation.y = -Math.PI * 0.25;
        group.add(fallMeshCross);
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
    stonePair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
    magicTex: THREE.CanvasTexture,
  ): void {
    const stoneMat = new THREE.MeshStandardMaterial({
      map: stonePair.map,
      bumpMap: stonePair.bumpMap,
      bumpScale: 0.35,
      color: 0xffffff,
      roughness: 0.74,
      metalness: 0.12,
    });
    const goldTrimMat = new THREE.MeshStandardMaterial({
      color: WORLD_COLORS.TOWER_TRIM,
      roughness: 0.26,
      metalness: 0.86,
    });

    const ringRadius = ARENA_CONFIG.RING_RADIUS;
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

      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const block = new THREE.Mesh(keystoneGeo, stoneMat);
        block.position.set(Math.cos(a) * ringRadius, Math.sin(a) * ringRadius, 0);
        block.rotation.z = a;
        ringGroup.add(block);
      }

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
      ringGroup.add(innerCircle);

      this.worldGroup.add(ringGroup);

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
    this.cloudCeilingMat = ceilingMat;
    const ceilingMesh = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceilingMesh.position.set(0, ARENA_CONFIG.CLOUD_CEILING_Y, 0);
    this.worldGroup.add(ceilingMesh);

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
      const y = isLowDeck ? 14 + (i % 7) * 9 : 295 + (i % 6) * 14;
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

  private buildBoundaryBeacons(
    stonePair: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture },
  ): void {
    const pillarGeo = new THREE.CylinderGeometry(2.2, 4.2, 52, 6);
    const pillarMat = new THREE.MeshStandardMaterial({
      map: stonePair.map,
      bumpMap: stonePair.bumpMap,
      bumpScale: 0.35,
      color: 0xffffff,
      roughness: 0.8,
      metalness: 0.1,
    });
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

    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', posAttr);
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    geo.setDrawRange(0, quality === 'HIGH' ? AETHER_COUNT_HIGH : AETHER_COUNT_LOW);

    const mat = createSoftGlowPointsMaterial({
      colorHex: p.aetherParticleHex,
      pointSize: 3.4,
      opacity: 0.62,
      twinkleStrength: 0.25,
      useFog: false,
    });

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.worldGroup.add(pts);

    this.aetherPoints = pts;
    this.aetherMaterial = mat;
    this.aetherPositions = positions;
    this.aetherPosAttr = posAttr;
  }
}
