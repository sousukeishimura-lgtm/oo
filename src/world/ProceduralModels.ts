import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SKY_THEME_PALETTES, WORLD_COLORS } from '../config/constants';
import type { EnemyArchetype, SkyTheme } from '../types/game';
import { createEnergyShieldMaterial } from './Shaders';

interface StaticGeometryPart {
  geo: THREE.BufferGeometry;
  pos?: readonly [number, number, number];
  rot?: readonly [number, number, number];
  scale?: readonly [number, number, number];
  matrix?: THREE.Matrix4;
}

const magicCircleTextureCache = new Map<string, THREE.CanvasTexture>();
const sharedProceduralGeometries = new Map<string, THREE.BufferGeometry>();
let proceduralCacheRefCount = 0;

/**
 * Increments the active Engine reference count for shared procedural textures & geometries.
 */
export function acquireProceduralCache(): void {
  proceduralCacheRefCount++;
}

/**
 * Decrements the active Engine reference count and disposes cached procedural assets only
 * when the final consumer releases them (safe across multiple or StrictMode mounts).
 */
export function releaseProceduralCache(): void {
  proceduralCacheRefCount = Math.max(0, proceduralCacheRefCount - 1);
  if (proceduralCacheRefCount === 0) {
    disposeCachedProceduralAssets();
  }
}

/**
 * Merges multiple static BufferGeometries (with optional local transforms) into a single
 * non-indexed BufferGeometry, disposing intermediate geometries cleanly.
 */
export function mergeStaticGeometries(
  parts: StaticGeometryPart[],
  cacheKey?: string,
): THREE.BufferGeometry {
  if (cacheKey) {
    const cached = sharedProceduralGeometries.get(cacheKey);
    if (cached) {
      for (let i = 0; i < parts.length; i++) parts[i].geo.dispose();
      return cached;
    }
  }

  const prepared: THREE.BufferGeometry[] = [];
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scl = new THREE.Vector3();

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    p.geo.dispose();

    // Normalize attribute schema so mergeGeometries never fails on mismatched optional attributes
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        g.deleteAttribute(attrName);
      }
    }
    if (!g.attributes.normal) {
      g.computeVertexNormals();
    }

    let negScale = false;
    if (p.matrix) {
      g.applyMatrix4(p.matrix);
      negScale = p.matrix.determinant() < 0;
    } else if (p.pos || p.rot || p.scale) {
      pos.set(p.pos ? p.pos[0] : 0, p.pos ? p.pos[1] : 0, p.pos ? p.pos[2] : 0);
      euler.set(p.rot ? p.rot[0] : 0, p.rot ? p.rot[1] : 0, p.rot ? p.rot[2] : 0);
      quat.setFromEuler(euler);
      scl.set(p.scale ? p.scale[0] : 1, p.scale ? p.scale[1] : 1, p.scale ? p.scale[2] : 1);
      mat.compose(pos, quat, scl);
      g.applyMatrix4(mat);
      negScale = scl.x * scl.y * scl.z < 0;
    }

    if (negScale) {
      const posArr = g.attributes.position.array as Float32Array;
      const normArr = g.attributes.normal?.array as Float32Array | undefined;
      const uvArr = g.attributes.uv?.array as Float32Array | undefined;
      const vertCount = g.attributes.position.count;
      for (let v = 0; v < vertCount; v += 3) {
        const i1 = (v + 1) * 3;
        const i2 = (v + 2) * 3;
        for (let k = 0; k < 3; k++) {
          const tp = posArr[i1 + k];
          posArr[i1 + k] = posArr[i2 + k];
          posArr[i2 + k] = tp;
          if (normArr) {
            const tn = normArr[i1 + k];
            normArr[i1 + k] = normArr[i2 + k];
            normArr[i2 + k] = tn;
          }
        }
        if (uvArr) {
          const u1 = (v + 1) * 2;
          const u2 = (v + 2) * 2;
          for (let k = 0; k < 2; k++) {
            const tu = uvArr[u1 + k];
            uvArr[u1 + k] = uvArr[u2 + k];
            uvArr[u2 + k] = tu;
          }
        }
      }
      g.computeVertexNormals();
    }

    prepared.push(g);
  }

  const merged = mergeGeometries(prepared, false);
  for (let i = 0; i < prepared.length; i++) prepared[i].dispose();
  const result = merged ?? new THREE.BoxGeometry(0.1, 0.1, 0.1);
  if (cacheKey) {
    result.userData.sharedCached = true;
    sharedProceduralGeometries.set(cacheKey, result);
  }
  return result;
}

function getOrCreateSharedGeometry(
  cacheKey: string,
  factory: () => THREE.BufferGeometry,
): THREE.BufferGeometry {
  let geo = sharedProceduralGeometries.get(cacheKey);
  if (!geo) {
    geo = factory();
    geo.userData.sharedCached = true;
    sharedProceduralGeometries.set(cacheKey, geo);
  }
  return geo;
}

/**
 * Releases all module-level cached procedural textures & shared archetype geometries
 * and resets the active reference count to 0.
 */
export function disposeCachedProceduralAssets(): void {
  proceduralCacheRefCount = 0;
  for (const tex of magicCircleTextureCache.values()) {
    tex.dispose();
  }
  magicCircleTextureCache.clear();
  for (const geo of sharedProceduralGeometries.values()) {
    geo.dispose();
  }
  sharedProceduralGeometries.clear();
}

export interface PlayerModelRig {
  root: THREE.Group;
  bankGroup: THREE.Group;
  cloakPivot: THREE.Group;
  runeRing: THREE.Mesh;
  runeDisc: THREE.Mesh;
  thrusterCore: THREE.Mesh;
  thrusterMaterial: THREE.MeshBasicMaterial;
  staffOrb: THREE.Mesh;
  staffOrbMaterial: THREE.MeshStandardMaterial;
  hatGroup: THREE.Group;
}

export interface TexturePair {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

/**
 * Generates (and caches) a glowing geometric arcane magic circle CanvasTexture
 * (double circles + hexagram + runes) keyed by color pair to minimize VRAM & draw setup.
 */
export function createMagicCircleTexture(
  primaryColor = '#38e4ff',
  secondaryColor = '#fde68a',
): THREE.CanvasTexture {
  const cacheKey = `${primaryColor}|${secondaryColor}`;
  const cached = magicCircleTextureCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    ctx.clearRect(0, 0, size, size);

    // Soft radial aura
    const grad = ctx.createRadialGradient(cx, cy, size * 0.14, cx, cy, size * 0.49);
    grad.addColorStop(0, 'rgba(56, 228, 255, 0.0)');
    grad.addColorStop(0.68, 'rgba(56, 228, 255, 0.18)');
    grad.addColorStop(0.88, 'rgba(56, 228, 255, 0.34)');
    grad.addColorStop(1, 'rgba(56, 228, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.translate(cx, cy);

    // Outer double ring
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 226, 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 206, 0, Math.PI * 2);
    ctx.stroke();

    // Arcane rune ticks between outer rings
    ctx.strokeStyle = secondaryColor;
    ctx.lineWidth = 3;
    const tickCount = 36;
    for (let i = 0; i < tickCount; i++) {
      const a = (i / tickCount) * Math.PI * 2;
      const r0 = i % 3 === 0 ? 206 : 212;
      const r1 = 224;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }

    // Hexagram (two interlocking triangles)
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 4;
    const hexR = 198;
    for (let t = 0; t < 2; t++) {
      const offset = t * (Math.PI / 3);
      ctx.beginPath();
      for (let v = 0; v <= 3; v++) {
        const angle = offset + (v * Math.PI * 2) / 3;
        const px = Math.cos(angle) * hexR;
        const py = Math.sin(angle) * hexR;
        if (v === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Inner ring & cardinal nodes
    ctx.strokeStyle = secondaryColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 114, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < 6; i++) {
      const angle = (i * Math.PI) / 3;
      const nx = Math.cos(angle) * 198;
      const ny = Math.sin(angle) * 198;
      ctx.fillStyle = secondaryColor;
      ctx.beginPath();
      ctx.arc(nx, ny, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  texture.userData.sharedCached = true;
  magicCircleTextureCache.set(cacheKey, texture);
  return texture;
}

/**
 * Generates tileable procedural weathered limestone diffuse + recessed masonry bumpMap.
 */
export function createStoneTexturePair(maxAnisotropy: number): TexturePair {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    cCtx.fillStyle = '#d6d1c6';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#d0d0d0';
    bCtx.fillRect(0, 0, size, size);

    const rows = 8;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const cols = 4;
      const colW = size / cols;
      const stagger = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const shade = 204 + ((r * 19 + c * 37) & 15) - 7;
        cCtx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 12})`;
        cCtx.fillRect(c * colW + stagger + 1.5, y + 1.5, colW - 3, rowH - 3);

        // Raised stone block face vs dark recessed mortar seams
        const bVal = 198 + ((r * 13 + c * 29) & 31);
        bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
        bCtx.fillRect(c * colW + stagger + 2, y + 2, colW - 4, rowH - 4);
      }
      cCtx.fillStyle = 'rgba(72, 68, 60, 0.3)';
      cCtx.fillRect(0, y, size, 2);
      bCtx.fillStyle = 'rgb(34, 34, 34)';
      bCtx.fillRect(0, y, size, 2.5);
    }

    for (let i = 0; i < 900; i++) {
      const px = (i * 73) % size;
      const py = (i * 139) % size;
      const alpha = (i % 5) * 0.03 + 0.04;
      cCtx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(55,50,45,${alpha})`;
      cCtx.fillRect(px, py, 2, 2);
      bCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(20,20,20,0.16)';
      bCtx.fillRect(px, py, 2, 2);
    }
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 6);
    tex.anisotropy = maxAnisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(colorCanvas, true),
    bumpMap: configure(bumpCanvas, false),
  };
}

export function createStoneTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const pair = createStoneTexturePair(maxAnisotropy);
  pair.bumpMap.dispose();
  return pair.map;
}

/**
 * Generates stratified highland rock diffuse + deep fracture bumpMap for floating island undersides.
 */
export function createRockTexturePair(maxAnisotropy: number): TexturePair {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    cCtx.fillStyle = '#6f7785';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y += 6) {
      const wave = Math.sin(y * 0.14) * 16 + Math.cos(y * 0.37) * 9;
      const v = 98 + Math.round(wave);
      cCtx.fillStyle = `rgb(${v}, ${v + 5}, ${v + 13})`;
      cCtx.fillRect(0, y, size, 6);

      const bv = Math.max(20, Math.min(240, 128 + Math.round(wave * 2.6)));
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(0, y, size, 6);
    }

    for (let i = 0; i < 720; i++) {
      const px = (i * 97) % size;
      const py = (i * 53) % size;
      const w = 4 + (i % 14);
      cCtx.fillStyle = i % 3 === 0 ? 'rgba(40,46,56,0.24)' : 'rgba(200,210,224,0.14)';
      cCtx.fillRect(px, py, w, 2);

      bCtx.fillStyle = i % 3 === 0 ? 'rgba(18,18,18,0.45)' : 'rgba(245,245,245,0.25)';
      bCtx.fillRect(px, py, w, 2);
    }
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.anisotropy = maxAnisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(colorCanvas, true),
    bumpMap: configure(bumpCanvas, false),
  };
}

export function createRockTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const pair = createRockTexturePair(maxAnisotropy);
  pair.bumpMap.dispose();
  return pair.map;
}

/**
 * Generates vibrant highland meadow grass diffuse + fine turf bumpMap.
 */
export function createGrassTexturePair(maxAnisotropy: number): TexturePair {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    cCtx.fillStyle = '#4e8a5b';
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#787878';
    bCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1200; i++) {
      const px = (i * 61) % size;
      const py = (i * 113) % size;
      const r = 2 + (i % 5);
      cCtx.fillStyle = i % 3 === 0 ? 'rgba(124, 189, 108, 0.34)' : 'rgba(48, 98, 66, 0.28)';
      cCtx.beginPath();
      cCtx.arc(px, py, r, 0, Math.PI * 2);
      cCtx.fill();

      bCtx.fillStyle = i % 3 === 0 ? 'rgba(220,220,220,0.32)' : 'rgba(40,40,40,0.28)';
      bCtx.beginPath();
      bCtx.arc(px, py, r, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.anisotropy = maxAnisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(colorCanvas, true),
    bumpMap: configure(bumpCanvas, false),
  };
}

export function createGrassTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const pair = createGrassTexturePair(maxAnisotropy);
  pair.bumpMap.dispose();
  return pair.map;
}

/**
 * Generates cascading waterfall streak & foam CanvasTexture (scrolled vertically each frame).
 */
export function createWaterfallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(125, 211, 252, 0.0)');
    grad.addColorStop(0.18, 'rgba(186, 230, 253, 0.55)');
    grad.addColorStop(0.5, 'rgba(224, 242, 254, 0.78)');
    grad.addColorStop(0.82, 'rgba(186, 230, 253, 0.55)');
    grad.addColorStop(1, 'rgba(125, 211, 252, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Vertical frothy streams
    for (let i = 0; i < 60; i++) {
      const sx = 16 + ((i * 29) % (w - 32));
      const sy = (i * 53) % h;
      const len = 26 + (i % 48);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 255, 255, 0.52)' : 'rgba(125, 211, 252, 0.4)';
      ctx.fillRect(sx, sy, 2 + (i % 3), len);
      if (sy + len > h) {
        ctx.fillRect(sx, 0, 2 + (i % 3), sy + len - h);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft layered sunlit cloud sea texture.
 */
export function createCloudSeaTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#e7f2fc';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 85; i++) {
      const cx = (i * 197 + 43) % size;
      const cy = (i * 131 + 29) % size;
      const rad = 36 + (i % 54);
      const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      if (i % 2 === 0) {
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.65)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
      } else {
        grad.addColorStop(0, 'rgba(176, 208, 236, 0.42)');
        grad.addColorStop(1, 'rgba(176, 208, 236, 0.0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(6, 6);
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a seamless vertical atmospheric sky gradient texture for a given SkyTheme.
 */
export function createSkyDomeTexture(theme: SkyTheme = 'AZURE_DAY'): THREE.CanvasTexture {
  const p = SKY_THEME_PALETTES[theme];
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, p.skyZenith);
    grad.addColorStop(0.24, p.skyUpper);
    grad.addColorStop(0.44, p.skyMid);
    grad.addColorStop(0.54, p.skyHorizon);
    grad.addColorStop(0.64, p.skyCloudHaze);
    grad.addColorStop(1.0, p.skyLower);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 512);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates polished walnut wood grain diffuse + fine grain bumpMap for the broomstick shaft.
 */
function createWoodTexturePair(): TexturePair {
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = 128;
  colorCanvas.height = 128;
  const cCtx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 128;
  bumpCanvas.height = 128;
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    cCtx.fillStyle = '#6c3e22';
    cCtx.fillRect(0, 0, 128, 128);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 3) {
      const wave = Math.sin(x * 0.4) * 14;
      const shade = 88 + Math.round(wave);
      cCtx.fillStyle = `rgb(${shade}, ${Math.round(shade * 0.56)}, ${Math.round(shade * 0.32)})`;
      cCtx.fillRect(x, 0, 2, 128);

      const bv = 128 + Math.round(wave * 3.2);
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(x, 0, 2, 128);
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

/**
 * Builds the composite procedural 3D Witch + Broomstick hero model.
 * Forward faces -Z; +Y is up; +X is right.
 */
export function createPlayerWitchModel(): PlayerModelRig {
  const root = new THREE.Group();
  const bankGroup = new THREE.Group();
  root.add(bankGroup);

  const woodPair = createWoodTexturePair();
  const magicTex = createMagicCircleTexture('#38e4ff', '#fef08a');

  const woodMat = new THREE.MeshStandardMaterial({
    map: woodPair.map,
    bumpMap: woodPair.bumpMap,
    bumpScale: 0.04,
    color: 0xffffff,
    roughness: 0.56,
    metalness: 0.1,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.BROOM_GOLD,
    roughness: 0.22,
    metalness: 0.88,
  });
  const strawMat = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.BROOM_STRAW,
    roughness: 0.88,
    metalness: 0.04,
  });
  const cloakMat = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.WITCH_CLOAK,
    roughness: 0.78,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const liningMat = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.WITCH_LINING,
    roughness: 0.52,
    metalness: 0.15,
  });
  const hatMat = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.WITCH_HAT,
    roughness: 0.72,
    metalness: 0.06,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xf6d8c3,
    roughness: 0.55,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0xe6e1d6,
    roughness: 0.5,
    metalness: 0.12,
  });
  const runeRingMat = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.BROOM_RUNE,
    emissive: new THREE.Color(WORLD_COLORS.BROOM_RUNE),
    emissiveIntensity: 2.2,
    roughness: 0.18,
    metalness: 0.35,
    toneMapped: false,
  });
  const runeDiscMat = new THREE.MeshBasicMaterial({
    map: magicTex,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const thrusterMaterial = new THREE.MeshBasicMaterial({
    color: 0x38e4ff,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const staffOrbMaterial = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.STAFF_ORB,
    emissive: new THREE.Color(WORLD_COLORS.STAFF_ORB),
    emissiveIntensity: 2.1,
    roughness: 0.12,
    metalness: 0.1,
    toneMapped: false,
  });

  // 1. Broomstick + Staff Static Wood Parts (merged into 1 draw call)
  const staffGroup = new THREE.Group();
  staffGroup.position.set(0.36, 0.32, -0.42);
  staffGroup.rotation.set(Math.PI / 2 - 0.14, 0, -0.08);
  staffGroup.updateMatrix();
  bankGroup.add(staffGroup);

  const shaftGeo = new THREE.CylinderGeometry(0.058, 0.072, 3.3, 12);
  shaftGeo.rotateX(Math.PI / 2);
  const mergedWoodGeo = mergeStaticGeometries([
    { geo: shaftGeo, pos: [0, -0.18, 0.15] },
    { geo: new THREE.CylinderGeometry(0.025, 0.03, 1.45, 8), matrix: staffGroup.matrix },
  ]);
  const woodMesh = new THREE.Mesh(mergedWoodGeo, woodMat);
  woodMesh.castShadow = true;
  bankGroup.add(woodMesh);

  // Merged Static Gold Parts on Broom, Sash, and Staff Cradle (7 meshes -> 1 draw call)
  const noseGeo = new THREE.ConeGeometry(0.082, 0.34, 12);
  noseGeo.rotateX(-Math.PI / 2);
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.lineTo(0.48, 0.18);
  wingShape.lineTo(0.36, -0.06);
  wingShape.lineTo(0.06, -0.14);
  wingShape.closePath();
  const wingExtrudeOpts = {
    depth: 0.03,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 2,
  };
  const sashGeo = new THREE.TorusGeometry(0.23, 0.036, 8, 16);
  sashGeo.rotateX(Math.PI / 2 + 0.24);
  const cradleLocal = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -0.78, 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI * 0.22)),
    new THREE.Vector3(1, 1, 1),
  );
  const cradleWorld = new THREE.Matrix4().multiplyMatrices(staffGroup.matrix, cradleLocal);

  const mergedGoldGeo = mergeStaticGeometries([
    { geo: noseGeo, pos: [0, -0.18, -1.62] },
    { geo: new THREE.TorusGeometry(0.092, 0.022, 8, 16), pos: [0, -0.18, -1.25] },
    { geo: new THREE.TorusGeometry(0.092, 0.022, 8, 16), pos: [0, -0.18, 1.02] },
    {
      geo: new THREE.ExtrudeGeometry(wingShape, wingExtrudeOpts),
      pos: [0.06, -0.18, -0.88],
      rot: [0.2, -0.35, -0.15],
    },
    {
      geo: new THREE.ExtrudeGeometry(wingShape, wingExtrudeOpts),
      pos: [-0.06, -0.18, -0.88],
      rot: [0.2, 0.35, 0.15],
      scale: [-1, 1, 1],
    },
    { geo: sashGeo, pos: [0, 0.2, -0.04] },
    { geo: new THREE.TorusGeometry(0.11, 0.02, 8, 14, Math.PI * 1.45), matrix: cradleWorld },
  ]);
  bankGroup.add(new THREE.Mesh(mergedGoldGeo, goldMat));

  const runeRingGeo = new THREE.TorusGeometry(0.32, 0.022, 8, 28);
  const runeRing = new THREE.Mesh(runeRingGeo, runeRingMat);
  runeRing.position.set(0, -0.18, 0.96);
  bankGroup.add(runeRing);

  const runeDiscGeo = new THREE.PlaneGeometry(0.92, 0.92);
  const runeDisc = new THREE.Mesh(runeDiscGeo, runeDiscMat);
  runeDisc.position.set(0, -0.18, 0.96);
  bankGroup.add(runeDisc);

  const bristlePoints = [
    new THREE.Vector2(0.08, 0),
    new THREE.Vector2(0.26, 0.25),
    new THREE.Vector2(0.34, 0.62),
    new THREE.Vector2(0.28, 1.05),
    new THREE.Vector2(0.14, 1.38),
    new THREE.Vector2(0.02, 1.52),
  ];
  const bristleGeo = new THREE.LatheGeometry(bristlePoints, 14);
  bristleGeo.rotateX(Math.PI / 2);
  const bristles = new THREE.Mesh(bristleGeo, strawMat);
  bristles.position.set(0, -0.18, 1.04);
  bristles.castShadow = true;
  bankGroup.add(bristles);

  const thrusterGeo = new THREE.ConeGeometry(0.24, 1.45, 12, 1, true);
  thrusterGeo.rotateX(Math.PI / 2);
  const thrusterCore = new THREE.Mesh(thrusterGeo, thrusterMaterial);
  thrusterCore.position.set(0, -0.18, 2.35);
  bankGroup.add(thrusterCore);

  // 2. Witch Rider Silhouette
  const torsoGeo = new THREE.CylinderGeometry(0.18, 0.34, 0.72, 12);
  const torso = new THREE.Mesh(torsoGeo, cloakMat);
  torso.position.set(0, 0.24, -0.05);
  torso.rotation.x = 0.24;
  torso.castShadow = true;
  bankGroup.add(torso);

  const mantleGeo = new THREE.ConeGeometry(0.38, 0.32, 12);
  const mantle = new THREE.Mesh(mantleGeo, liningMat);
  mantle.position.set(0, 0.56, -0.14);
  mantle.rotation.x = 0.22;
  bankGroup.add(mantle);

  const cloakPivot = new THREE.Group();
  cloakPivot.position.set(0, 0.56, 0.04);
  bankGroup.add(cloakPivot);

  const cloakGeo = new THREE.PlaneGeometry(0.76, 1.28, 4, 6);
  const posAttr = cloakGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const py = posAttr.getY(i);
    const px = posAttr.getX(i);
    const t = (0.64 - py) / 1.28;
    posAttr.setX(i, px * (0.65 + t * 0.65));
    posAttr.setZ(i, Math.sin(t * Math.PI) * 0.14);
  }
  cloakGeo.computeVertexNormals();
  const cloakMesh = new THREE.Mesh(cloakGeo, cloakMat);
  cloakMesh.position.set(0, -0.62, 0.08);
  cloakMesh.rotation.x = 0.72;
  cloakMesh.castShadow = true;
  cloakPivot.add(cloakMesh);

  const headGeo = new THREE.SphereGeometry(0.17, 14, 12);
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.set(0, 0.77, -0.2);
  bankGroup.add(head);

  const hairGeo = new THREE.SphereGeometry(0.185, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65);
  const hair = new THREE.Mesh(hairGeo, hairMat);
  hair.position.set(0, 0.79, -0.17);
  hair.rotation.x = -0.35;
  bankGroup.add(hair);

  const hatGroup = new THREE.Group();
  hatGroup.position.set(0, 0.89, -0.2);
  hatGroup.rotation.set(-0.18, 0, 0.05);
  bankGroup.add(hatGroup);

  const mergedHatGeo = mergeStaticGeometries([
    { geo: new THREE.CylinderGeometry(0.52, 0.56, 0.035, 20) },
    { geo: new THREE.ConeGeometry(0.22, 0.64, 16), pos: [0, 0.36, 0.05], rot: [-0.2, 0, 0] },
  ]);
  const hatMesh = new THREE.Mesh(mergedHatGeo, hatMat);
  hatMesh.castShadow = true;
  hatGroup.add(hatMesh);

  const hatBandGeo = new THREE.CylinderGeometry(0.21, 0.23, 0.08, 16);
  const hatBand = new THREE.Mesh(hatBandGeo, goldMat);
  hatBand.position.y = 0.05;
  hatGroup.add(hatBand);

  const staffOrbGeo = new THREE.OctahedronGeometry(0.085, 1);
  const staffOrb = new THREE.Mesh(staffOrbGeo, staffOrbMaterial);
  staffOrb.position.y = -0.82;
  staffGroup.add(staffOrb);

  return {
    root,
    bankGroup,
    cloakPivot,
    runeRing,
    runeDisc,
    thrusterCore,
    thrusterMaterial,
    staffOrb,
    staffOrbMaterial,
    hatGroup,
  };
}

export interface BarrierRig {
  group: THREE.Group;
  shellMesh: THREE.Mesh;
  shellMaterial: THREE.ShaderMaterial;
  sealMesh: THREE.Mesh;
  sealMaterial: THREE.MeshBasicMaterial;
}

export function createAegisBarrierRig(radius: number): BarrierRig {
  const group = new THREE.Group();
  group.visible = false;

  // Upgraded Fresnel + Hexagonal Honeycomb Energy Shield Shader
  const shellGeo = new THREE.SphereGeometry(radius, 28, 20);
  const shellMaterial = createEnergyShieldMaterial(
    WORLD_COLORS.BARRIER_COLOR,
    WORLD_COLORS.BARRIER_JUST_GUARD,
    0.58,
    10.0,
  );
  const shellMesh = new THREE.Mesh(shellGeo, shellMaterial);
  group.add(shellMesh);

  const sealTex = createMagicCircleTexture('#38e4ff', '#fef08a');
  const sealGeo = new THREE.PlaneGeometry(radius * 2.0, radius * 2.0);
  const sealMaterial = new THREE.MeshBasicMaterial({
    map: sealTex,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const sealMesh = new THREE.Mesh(sealGeo, sealMaterial);
  sealMesh.position.set(0, 0, -radius * 0.88);
  group.add(sealMesh);

  return { group, shellMesh, shellMaterial, sealMesh, sealMaterial };
}

export interface EnemyModelRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  accentRings: THREE.Object3D[];
  telegraphCircle: THREE.Mesh;
  telegraphMaterial: THREE.MeshBasicMaterial;
  hitFlashMaterials: THREE.MeshStandardMaterial[];
  baseEmissiveColors: number[];
  phase2Aura: THREE.Mesh | null;
  phase2AuraMaterial: THREE.ShaderMaterial | null;
  shieldMesh: THREE.Mesh | null;
  shieldMaterial: THREE.ShaderMaterial | null;
  solarWings: THREE.Group | null;
}

/**
 * Builds distinct composite 3D procedural silhouettes for Scout, Sniper, Blade, Warden, Arc Witch Boss, and Solaris Boss.
 * Forward faces -Z.
 */
export function createEnemyModel(archetype: EnemyArchetype): EnemyModelRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const accentRings: THREE.Object3D[] = [];
  const hitFlashMaterials: THREE.MeshStandardMaterial[] = [];
  const baseEmissiveColors: number[] = [];
  let phase2Aura: THREE.Mesh | null = null;
  let phase2AuraMaterial: THREE.ShaderMaterial | null = null;
  let shieldMesh: THREE.Mesh | null = null;
  let shieldMaterial: THREE.ShaderMaterial | null = null;
  let solarWings: THREE.Group | null = null;

  const registerMat = (mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    hitFlashMaterials.push(mat);
    baseEmissiveColors.push(mat.emissive.getHex());
    return mat;
  };

  if (archetype === 'SCOUT') {
    const robeMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.SCOUT_ROBE,
        roughness: 0.72,
        metalness: 0.1,
      }),
    );
    const darkMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e1b2e,
        roughness: 0.65,
        metalness: 0.18,
      }),
    );
    const glowMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.SCOUT_ACCENT,
        emissive: new THREE.Color(WORLD_COLORS.SCOUT_ACCENT),
        emissiveIntensity: 2.0,
        roughness: 0.2,
        metalness: 0.3,
        toneMapped: false,
      }),
    );

    const darkGeo = getOrCreateSharedGeometry('enemy:SCOUT:dark', () => {
      const shaftGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.2, 10);
      shaftGeo.rotateX(Math.PI / 2);
      return mergeStaticGeometries([
        { geo: shaftGeo, pos: [0, -0.35, 0.2] },
        { geo: new THREE.SphereGeometry(0.32, 10, 8), pos: [0, 1.5, -0.1] },
      ]);
    });
    bodyGroup.add(new THREE.Mesh(darkGeo, darkMat));

    const robeGeo = getOrCreateSharedGeometry('enemy:SCOUT:robe', () =>
      mergeStaticGeometries([
        { geo: new THREE.BoxGeometry(2.1, 0.08, 0.55), pos: [0, -0.3, -0.6] },
        { geo: new THREE.ConeGeometry(0.75, 1.85, 10), pos: [0, 0.5, 0] },
        { geo: new THREE.CylinderGeometry(0.95, 1.0, 0.07, 14), pos: [0, 1.72, -0.1] },
        { geo: new THREE.ConeGeometry(0.46, 1.2, 12), pos: [0, 2.3, 0.02], rot: [-0.22, 0, 0] },
      ]),
    );
    bodyGroup.add(new THREE.Mesh(robeGeo, robeMat));

    const tailGeo = getOrCreateSharedGeometry('enemy:SCOUT:tail', () => {
      const g = new THREE.ConeGeometry(0.45, 1.5, 10);
      g.rotateX(Math.PI / 2);
      return g;
    });
    const tail = new THREE.Mesh(tailGeo, glowMat);
    tail.position.set(0, -0.35, 2.2);
    bodyGroup.add(tail);

    const ringGeo = getOrCreateSharedGeometry(
      'enemy:SCOUT:ring',
      () => new THREE.TorusGeometry(0.95, 0.06, 8, 20),
    );
    const ring = new THREE.Mesh(ringGeo, glowMat);
    ring.position.set(0, 0.5, 0.9);
    bodyGroup.add(ring);
    accentRings.push(ring);
  } else if (archetype === 'SNIPER') {
    const robeMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.SNIPER_ROBE,
        roughness: 0.65,
        metalness: 0.16,
      }),
    );
    const goldMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xd4af37,
        roughness: 0.25,
        metalness: 0.85,
      }),
    );
    const crimsonMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.SNIPER_ACCENT,
        emissive: new THREE.Color(WORLD_COLORS.SNIPER_ACCENT),
        emissiveIntensity: 2.2,
        roughness: 0.15,
        metalness: 0.25,
        toneMapped: false,
      }),
    );

    const goldGeo = getOrCreateSharedGeometry('enemy:SNIPER:gold', () => {
      const rifleGeo = new THREE.CylinderGeometry(0.08, 0.11, 5.2, 8);
      rifleGeo.rotateX(Math.PI / 2);
      return mergeStaticGeometries([
        { geo: new THREE.CylinderGeometry(1.65, 1.25, 0.35, 8), pos: [0, -1.25, 0] },
        { geo: rifleGeo, pos: [0.65, 0.45, -1.6] },
      ]);
    });
    bodyGroup.add(new THREE.Mesh(goldGeo, goldMat));

    const robeGeo = getOrCreateSharedGeometry('enemy:SNIPER:robe', () =>
      mergeStaticGeometries([
        { geo: new THREE.CylinderGeometry(0.45, 0.95, 2.4, 10), pos: [0, 0.1, 0] },
        { geo: new THREE.ConeGeometry(0.62, 1.15, 10), pos: [0, 1.65, 0] },
      ]),
    );
    bodyGroup.add(new THREE.Mesh(robeGeo, robeMat));

    const scopeRing1Geo = getOrCreateSharedGeometry(
      'enemy:SNIPER:ring1',
      () => new THREE.TorusGeometry(0.45, 0.055, 8, 18),
    );
    const scopeRing1 = new THREE.Mesh(scopeRing1Geo, crimsonMat);
    scopeRing1.position.set(0.65, 0.45, -3.2);
    bodyGroup.add(scopeRing1);
    accentRings.push(scopeRing1);

    const scopeRing2Geo = getOrCreateSharedGeometry(
      'enemy:SNIPER:ring2',
      () => new THREE.TorusGeometry(1.5, 0.07, 8, 24),
    );
    const scopeRing2 = new THREE.Mesh(scopeRing2Geo, crimsonMat);
    scopeRing2.position.set(0, 0.3, 0.85);
    bodyGroup.add(scopeRing2);
    accentRings.push(scopeRing2);
  } else if (archetype === 'BLADE') {
    // Blade Witch: Sleek obsidian + emerald twin-lance melee interceptor
    const obsidianMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.BLADE_ROBE,
        roughness: 0.42,
        metalness: 0.55,
      }),
    );
    const emeraldMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.BLADE_ACCENT,
        emissive: new THREE.Color(WORLD_COLORS.BLADE_ACCENT),
        emissiveIntensity: 2.3,
        roughness: 0.14,
        metalness: 0.2,
        toneMapped: false,
      }),
    );
    const silverMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.25,
        metalness: 0.85,
      }),
    );

    const obsidianGeo = getOrCreateSharedGeometry('enemy:BLADE:obsidian', () => {
      const hullGeo = new THREE.ConeGeometry(0.45, 4.6, 6);
      hullGeo.rotateX(-Math.PI / 2);
      return mergeStaticGeometries([
        { geo: hullGeo, pos: [0, -0.35, -0.4] },
        { geo: new THREE.ConeGeometry(0.65, 1.9, 8), pos: [0, 0.45, 0.1], rot: [0.35, 0, 0] },
      ]);
    });
    bodyGroup.add(new THREE.Mesh(obsidianGeo, obsidianMat));

    const bladesGeo = getOrCreateSharedGeometry('enemy:BLADE:emeraldStatic', () => {
      const leftGeo = new THREE.ConeGeometry(0.24, 4.4, 4);
      leftGeo.rotateX(-Math.PI / 2);
      const rightGeo = new THREE.ConeGeometry(0.24, 4.4, 4);
      rightGeo.rotateX(-Math.PI / 2);
      return mergeStaticGeometries([
        { geo: leftGeo, pos: [-1.35, 0.1, -1.6], rot: [0, 0, 0.28] },
        { geo: rightGeo, pos: [1.35, 0.1, -1.6], rot: [0, 0, -0.28] },
        { geo: new THREE.ConeGeometry(0.22, 1.25, 6), pos: [0, 1.9, 0.2], rot: [-0.75, 0, 0] },
      ]);
    });
    bodyGroup.add(new THREE.Mesh(bladesGeo, emeraldMat));

    const helmGeo = getOrCreateSharedGeometry(
      'enemy:BLADE:helm',
      () => new THREE.OctahedronGeometry(0.44, 0),
    );
    const helm = new THREE.Mesh(helmGeo, silverMat);
    helm.position.set(0, 1.38, -0.35);
    bodyGroup.add(helm);

    const ringGeo = getOrCreateSharedGeometry(
      'enemy:BLADE:ring',
      () => new THREE.TorusGeometry(1.15, 0.065, 8, 22),
    );
    const ring = new THREE.Mesh(ringGeo, emeraldMat);
    ring.position.set(0, 0.25, 1.15);
    bodyGroup.add(ring);
    accentRings.push(ring);
  } else if (archetype === 'WARDEN') {
    // Aegis Warden: Platinum armored sentinel + floating translucent hexagonal magic greatshield
    const platinumMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.WARDEN_ROBE,
        roughness: 0.35,
        metalness: 0.65,
      }),
    );
    const navyMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e3a5f,
        roughness: 0.55,
        metalness: 0.25,
      }),
    );
    const azureGlow = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.WARDEN_SHIELD,
        emissive: new THREE.Color(WORLD_COLORS.WARDEN_SHIELD),
        emissiveIntensity: 2.0,
        roughness: 0.15,
        metalness: 0.3,
        toneMapped: false,
      }),
    );

    const baseGeo = getOrCreateSharedGeometry(
      'enemy:WARDEN:base',
      () => new THREE.CylinderGeometry(1.85, 1.3, 0.55, 6),
    );
    const base = new THREE.Mesh(baseGeo, navyMat);
    base.position.set(0, -1.35, 0);
    bodyGroup.add(base);

    const platinumGeo = getOrCreateSharedGeometry('enemy:WARDEN:platinum', () =>
      mergeStaticGeometries([
        { geo: new THREE.CylinderGeometry(0.75, 1.25, 2.5, 8), pos: [0, 0.15, 0.2] },
        { geo: new THREE.OctahedronGeometry(0.68, 0), pos: [-1.15, 1.05, 0.15] },
        { geo: new THREE.OctahedronGeometry(0.68, 0), pos: [1.15, 1.05, 0.15] },
        { geo: new THREE.CylinderGeometry(0.52, 0.58, 0.72, 6), pos: [0, 1.75, 0.1] },
      ]),
    );
    bodyGroup.add(new THREE.Mesh(platinumGeo, platinumMat));

    const haloGeo = getOrCreateSharedGeometry(
      'enemy:WARDEN:halo',
      () => new THREE.TorusGeometry(1.65, 0.08, 8, 24),
    );
    const halo = new THREE.Mesh(haloGeo, azureGlow);
    halo.position.set(0, 0.6, 1.15);
    bodyGroup.add(halo);
    accentRings.push(halo);

    // Floating Translucent Hexagonal Magic Greatshield facing forward (-Z)
    const shieldGeo = getOrCreateSharedGeometry('enemy:WARDEN:shield', () => {
      const g = new THREE.CylinderGeometry(2.65, 2.65, 0.18, 6);
      g.rotateX(Math.PI / 2);
      return g;
    });
    shieldMaterial = createEnergyShieldMaterial(WORLD_COLORS.WARDEN_SHIELD, 0xfef08a, 0.78, 7.0);
    shieldMesh = new THREE.Mesh(shieldGeo, shieldMaterial);
    shieldMesh.position.set(0, 0.35, -2.55);
    bodyGroup.add(shieldMesh);
  } else if (archetype === 'BOSS_SOLARIS') {
    // 2nd Boss: SOLARIS (Sun Seraph Witch) — white-silver & gold regalia, 6 light wings, dual solar rings
    const robeMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.SOLARIS_ROBE,
        roughness: 0.36,
        metalness: 0.35,
      }),
    );
    const goldMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.SOLARIS_GOLD,
        roughness: 0.18,
        metalness: 0.92,
      }),
    );
    const flareMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.SOLARIS_FLARE,
        emissive: new THREE.Color(WORLD_COLORS.SOLARIS_GOLD),
        emissiveIntensity: 2.4,
        roughness: 0.12,
        metalness: 0.2,
        toneMapped: false,
      }),
    );

    const robeGeo = getOrCreateSharedGeometry('enemy:SOLARIS:robe', () =>
      mergeStaticGeometries([
        { geo: new THREE.ConeGeometry(1.9, 4.6, 12), pos: [0, -0.4, 0] },
        { geo: new THREE.SphereGeometry(0.52, 12, 10), pos: [0, 2.28, 0] },
      ]),
    );
    bodyGroup.add(new THREE.Mesh(robeGeo, robeMat));

    const goldGeo = getOrCreateSharedGeometry('enemy:SOLARIS:gold', () =>
      mergeStaticGeometries([
        { geo: new THREE.CylinderGeometry(0.95, 1.25, 1.6, 10), pos: [0, 1.1, 0] },
        { geo: new THREE.TorusGeometry(0.82, 0.1, 8, 20), pos: [0, 2.7, 0], rot: [Math.PI / 2, 0, 0] },
      ]),
    );
    bodyGroup.add(new THREE.Mesh(goldGeo, goldMat));

    // Merged Radiant Sun Diadem Spikes (6 meshes -> 1 draw call)
    const spikesGeo = getOrCreateSharedGeometry('enemy:SOLARIS:spikes', () => {
      const parts: StaticGeometryPart[] = [];
      for (let s = 0; s < 6; s++) {
        const a = (s / 6) * Math.PI * 2;
        parts.push({
          geo: new THREE.ConeGeometry(0.14, 1.05, 5),
          pos: [Math.cos(a) * 0.85, 3.15, Math.sin(a) * 0.85],
          rot: [Math.sin(a) * 0.32, 0, -Math.cos(a) * 0.32],
        });
      }
      return mergeStaticGeometries(parts);
    });
    bodyGroup.add(new THREE.Mesh(spikesGeo, flareMat));

    // Merged 6 Luminous Seraph Light Wings inside animated pivot (6 meshes -> 1 draw call)
    solarWings = new THREE.Group();
    solarWings.position.set(0, 1.2, 0.9);
    bodyGroup.add(solarWings);
    const wingsGeo = getOrCreateSharedGeometry('enemy:SOLARIS:wings', () => {
      const wingElevations = [1.5, 0.1, -1.25];
      const wingTilts = [0.48, 0.05, -0.42];
      const parts: StaticGeometryPart[] = [];
      for (let pair = 0; pair < 3; pair++) {
        const lg = new THREE.OctahedronGeometry(1.0, 0);
        lg.scale(3.1, 0.52, 0.24);
        parts.push({
          geo: lg,
          pos: [-3.1 - pair * 0.25, wingElevations[pair], pair * 0.25],
          rot: [0, 0, wingTilts[pair]],
        });
        const rg = new THREE.OctahedronGeometry(1.0, 0);
        rg.scale(3.1, 0.52, 0.24);
        parts.push({
          geo: rg,
          pos: [3.1 + pair * 0.25, wingElevations[pair], pair * 0.25],
          rot: [0, 0, -wingTilts[pair]],
        });
      }
      return mergeStaticGeometries(parts);
    });
    solarWings.add(new THREE.Mesh(wingsGeo, flareMat));

    // Dual Golden Solar Halo Rings
    const solarHalo1Geo = getOrCreateSharedGeometry(
      'enemy:SOLARIS:halo1',
      () => new THREE.TorusGeometry(3.4, 0.12, 8, 32),
    );
    const solarHalo1 = new THREE.Mesh(solarHalo1Geo, goldMat);
    solarHalo1.position.set(0, 1.1, 1.6);
    bodyGroup.add(solarHalo1);
    accentRings.push(solarHalo1);

    const solarHalo2Geo = getOrCreateSharedGeometry(
      'enemy:SOLARIS:halo2',
      () => new THREE.TorusGeometry(4.5, 0.14, 8, 36),
    );
    const solarHalo2 = new THREE.Mesh(solarHalo2Geo, flareMat);
    solarHalo2.position.set(0, 1.1, 1.9);
    bodyGroup.add(solarHalo2);
    accentRings.push(solarHalo2);

    // Phase 2 Incandescent Solar Flare Aura (Fresnel Hex Energy Shield Shader)
    const auraDomeGeo = getOrCreateSharedGeometry(
      'enemy:SOLARIS:auraDome',
      () => new THREE.SphereGeometry(5.0, 24, 18),
    );
    phase2AuraMaterial = createEnergyShieldMaterial(WORLD_COLORS.SOLARIS_FLARE, 0xfef08a, 0.62, 11.0);
    phase2Aura = new THREE.Mesh(auraDomeGeo, phase2AuraMaterial);
    phase2Aura.position.set(0, 0.8, 0);
    phase2Aura.visible = false;
    bodyGroup.add(phase2Aura);
  } else {
    // BOSS: Arc Witch (Grand Sovereign Witch)
    const robeMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.BOSS_ROBE,
        roughness: 0.58,
        metalness: 0.22,
      }),
    );
    const goldMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.BOSS_GOLD,
        roughness: 0.22,
        metalness: 0.9,
      }),
    );
    const auraMat = registerMat(
      new THREE.MeshStandardMaterial({
        color: WORLD_COLORS.BOSS_AURA,
        emissive: new THREE.Color(0xa855f7),
        emissiveIntensity: 2.2,
        roughness: 0.15,
        metalness: 0.3,
        toneMapped: false,
      }),
    );

    const robeGeo = getOrCreateSharedGeometry('enemy:BOSS:robe', () =>
      mergeStaticGeometries([
        { geo: new THREE.ConeGeometry(1.75, 4.2, 12), pos: [0, -0.35, 0] },
        { geo: new THREE.CylinderGeometry(1.9, 2.05, 0.14, 20), pos: [0, 2.35, 0] },
        { geo: new THREE.ConeGeometry(0.85, 2.35, 16), pos: [0, 3.85, 0.18], rot: [-0.18, 0, 0] },
      ]),
    );
    bodyGroup.add(new THREE.Mesh(robeGeo, robeMat));

    const goldGeo = getOrCreateSharedGeometry('enemy:BOSS:gold', () =>
      mergeStaticGeometries([
        { geo: new THREE.TorusGeometry(1.1, 0.2, 8, 18), pos: [0, 1.35, 0], rot: [Math.PI / 2, 0, 0] },
        { geo: new THREE.CylinderGeometry(0.82, 0.88, 0.34, 16), pos: [0, 2.55, 0] },
        { geo: new THREE.CylinderGeometry(0.11, 0.14, 6.2, 10), pos: [1.5, 0.8, -1.0], rot: [0.45, 0, 0] },
      ]),
    );
    bodyGroup.add(new THREE.Mesh(goldGeo, goldMat));

    const auraStaticGeo = getOrCreateSharedGeometry('enemy:BOSS:auraStatic', () => {
      const lg = new THREE.OctahedronGeometry(1.0, 0);
      lg.scale(2.6, 0.55, 0.28);
      const rg = new THREE.OctahedronGeometry(1.0, 0);
      rg.scale(2.6, 0.55, 0.28);
      return mergeStaticGeometries([
        { geo: lg, pos: [-2.5, 1.2, 0.8], rot: [0, 0, 0.32] },
        { geo: rg, pos: [2.5, 1.2, 0.8], rot: [0, 0, -0.32] },
        { geo: new THREE.OctahedronGeometry(0.62, 0), pos: [1.5, 3.6, -2.3] },
      ]);
    });
    bodyGroup.add(new THREE.Mesh(auraStaticGeo, auraMat));

    const ringRadii = [2.6, 3.4, 4.1];
    for (let i = 0; i < ringRadii.length; i++) {
      const rGeo = getOrCreateSharedGeometry(
        `enemy:BOSS:ring${i}`,
        () => new THREE.TorusGeometry(ringRadii[i], 0.1, 8, 28),
      );
      const rMesh = new THREE.Mesh(rGeo, i === 1 ? auraMat : goldMat);
      rMesh.position.set(0, 0.9, 1.3 + i * 0.2);
      bodyGroup.add(rMesh);
      accentRings.push(rMesh);
    }

    // Phase 2 Fresnel Hex Energy Shield Dome (replaces wireframe)
    const auraDomeGeo = getOrCreateSharedGeometry(
      'enemy:BOSS:auraDome',
      () => new THREE.SphereGeometry(4.5, 24, 18),
    );
    phase2AuraMaterial = createEnergyShieldMaterial(0xe879f9, 0xfef08a, 0.56, 10.0);
    phase2Aura = new THREE.Mesh(auraDomeGeo, phase2AuraMaterial);
    phase2Aura.position.set(0, 0.6, 0);
    phase2Aura.visible = false;
    bodyGroup.add(phase2Aura);
  }

  // Forward Attack Telegraph Magic Circle (hidden until TELEGRAPH state)
  const isBoss = archetype === 'BOSS' || archetype === 'BOSS_SOLARIS';
  const circlePrimary =
    archetype === 'BOSS_SOLARIS'
      ? '#fbbf24'
      : archetype === 'BOSS'
        ? '#e879f9'
        : archetype === 'SNIPER'
          ? '#f43f5e'
          : archetype === 'BLADE'
            ? '#34d399'
            : archetype === 'WARDEN'
              ? '#60a5fa'
              : '#fb923c';
  const circleTex = createMagicCircleTexture(circlePrimary, '#fef08a');
  const telegraphMaterial = new THREE.MeshBasicMaterial({
    map: circleTex,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const circleSize = isBoss ? 9.8 : 4.4;
  const telegraphGeo = getOrCreateSharedGeometry(
    isBoss ? 'enemy:telegraph:boss' : 'enemy:telegraph:normal',
    () => new THREE.PlaneGeometry(circleSize, circleSize),
  );
  const telegraphCircle = new THREE.Mesh(telegraphGeo, telegraphMaterial);
  telegraphCircle.position.set(0, 0.4, isBoss ? -5.0 : -3.2);
  telegraphCircle.visible = false;
  root.add(telegraphCircle);

  return {
    root,
    bodyGroup,
    accentRings,
    telegraphCircle,
    telegraphMaterial,
    hitFlashMaterials,
    baseEmissiveColors,
    phase2Aura,
    phase2AuraMaterial,
    shieldMesh,
    shieldMaterial,
    solarWings,
  };
}

/**
 * Recursively disposes all geometries, materials, and attached textures inside an Object3D tree.
 */
export function disposeObjectHierarchy(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.InstancedMesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.Points
    ) {
      if (obj.geometry && !obj.geometry.userData?.sharedCached) {
        geometries.add(obj.geometry);
      }
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of matList) {
        if (!mat) continue;
        materials.add(mat);
        if (
          mat instanceof THREE.MeshStandardMaterial ||
          mat instanceof THREE.MeshBasicMaterial ||
          mat instanceof THREE.MeshLambertMaterial
        ) {
          if (mat.map && !mat.map.userData?.sharedCached) textures.add(mat.map);
        }
        if (mat instanceof THREE.MeshStandardMaterial) {
          if (mat.normalMap && !mat.normalMap.userData?.sharedCached) textures.add(mat.normalMap);
          if (mat.roughnessMap && !mat.roughnessMap.userData?.sharedCached) {
            textures.add(mat.roughnessMap);
          }
          if (mat.bumpMap && !mat.bumpMap.userData?.sharedCached) textures.add(mat.bumpMap);
          if (mat.emissiveMap && !mat.emissiveMap.userData?.sharedCached) {
            textures.add(mat.emissiveMap);
          }
        } else if (mat instanceof THREE.MeshLambertMaterial) {
          if (mat.emissiveMap && !mat.emissiveMap.userData?.sharedCached) {
            textures.add(mat.emissiveMap);
          }
        }
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}
