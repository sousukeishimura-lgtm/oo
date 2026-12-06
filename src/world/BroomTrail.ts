import * as THREE from 'three';
import { WORLD_COLORS } from '../config/constants';
import { clamp, expDamp, safeNormalize } from '../engine/MathUtils';
import type { QualityPreset } from '../types/game';

const TRAIL_SEGMENTS = 20;
const TRAIL_POINTS = TRAIL_SEGMENTS + 1;
const VERTEX_COUNT = TRAIL_POINTS * 2;

/**
 * Zero-GC camera-facing billboard Ribbon Trail emitting behind the witch's broom tail.
 * Pre-allocates a fixed 20-segment BufferGeometry and rewrites position/color buffers in place.
 */
export class BroomTrail {
  private readonly scene: THREE.Scene;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly mesh: THREE.Mesh;

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;

  // Fixed-size ring/shift history of 21 3D points (Zero-GC)
  private readonly histX = new Float32Array(TRAIL_POINTS);
  private readonly histY = new Float32Array(TRAIL_POINTS);
  private readonly histZ = new Float32Array(TRAIL_POINTS);

  // Pre-allocated scratch vectors & colors (never allocated in update)
  private readonly currPt = new THREE.Vector3();
  private readonly nextPt = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly toCam = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly cyanColor = new THREE.Color(WORLD_COLORS.BROOM_RUNE);
  private readonly goldColor = new THREE.Color(WORLD_COLORS.RING_ACTIVE);
  private readonly activeColor = new THREE.Color(WORLD_COLORS.BROOM_RUNE);

  private boostBlend = 0;
  private opacityFactor = 0;
  private quality: QualityPreset;
  private initialized = false;

  public constructor(scene: THREE.Scene, quality: QualityPreset = 'HIGH') {
    this.scene = scene;
    this.quality = quality;

    this.positions = new Float32Array(VERTEX_COUNT * 3);
    this.colors = new Float32Array(VERTEX_COUNT * 3);
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);

    const indices: number[] = [];
    for (let i = 0; i < TRAIL_SEGMENTS; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('color', this.colAttr);
    this.geometry.setIndex(indices);

    this.material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  public setQuality(quality: QualityPreset): void {
    this.quality = quality;
  }

  public reset(origin: THREE.Vector3): void {
    for (let i = 0; i < TRAIL_POINTS; i++) {
      this.histX[i] = origin.x;
      this.histY[i] = origin.y;
      this.histZ[i] = origin.z;
    }
    this.boostBlend = 0;
    this.opacityFactor = 0;
    this.initialized = true;
    this.mesh.visible = false;
  }

  public update(
    dt: number,
    tailPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    speed: number,
    isBoosted: boolean,
  ): void {
    if (!this.initialized) {
      this.reset(tailPos);
      return;
    }

    for (let i = TRAIL_POINTS - 1; i > 0; i--) {
      this.histX[i] = this.histX[i - 1];
      this.histY[i] = this.histY[i - 1];
      this.histZ[i] = this.histZ[i - 1];
    }
    this.histX[0] = tailPos.x;
    this.histY[0] = tailPos.y;
    this.histZ[0] = tailPos.z;

    this.boostBlend = expDamp(this.boostBlend, isBoosted ? 1 : 0, 8, dt);
    this.activeColor.copy(this.cyanColor).lerp(this.goldColor, this.boostBlend);

    const targetOpacity = speed <= 4 ? 0 : clamp((speed - 4) / 28, 0, 1);
    this.opacityFactor = expDamp(this.opacityFactor, targetOpacity, 7, dt);

    if (this.opacityFactor < 0.015) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;

    const isLow = this.quality === 'LOW';
    const baseHalfWidth = (isLow ? 0.24 : 0.44) * (1 + this.boostBlend * 0.44);
    this.material.opacity = (isLow ? 0.6 : 0.92) * this.opacityFactor;

    // Slight HDR luminance lift at head so selective Bloom catches broom exhaust
    const lum = 1.25 + this.boostBlend * 0.4;
    const r = this.activeColor.r * lum;
    const g = this.activeColor.g * lum;
    const b = this.activeColor.b * lum;

    for (let i = 0; i < TRAIL_POINTS; i++) {
      this.currPt.set(this.histX[i], this.histY[i], this.histZ[i]);

      if (i < TRAIL_POINTS - 1) {
        this.nextPt.set(this.histX[i + 1], this.histY[i + 1], this.histZ[i + 1]);
        this.tangent.copy(this.currPt).sub(this.nextPt);
      } else {
        this.nextPt.set(this.histX[i - 1], this.histY[i - 1], this.histZ[i - 1]);
        this.tangent.copy(this.nextPt).sub(this.currPt);
      }
      safeNormalize(this.tangent);

      this.toCam.copy(cameraPos).sub(this.currPt);
      safeNormalize(this.toCam);
      this.side.crossVectors(this.tangent, this.toCam);
      safeNormalize(this.side);

      const t = i / TRAIL_SEGMENTS;
      const taper = (1 - t) * (1 - t * 0.35);
      const halfW = baseHalfWidth * taper;

      const vBase = i * 6;
      this.positions[vBase] = this.currPt.x - this.side.x * halfW;
      this.positions[vBase + 1] = this.currPt.y - this.side.y * halfW;
      this.positions[vBase + 2] = this.currPt.z - this.side.z * halfW;

      this.positions[vBase + 3] = this.currPt.x + this.side.x * halfW;
      this.positions[vBase + 4] = this.currPt.y + this.side.y * halfW;
      this.positions[vBase + 5] = this.currPt.z + this.side.z * halfW;

      const intensity = (1 - t) * (1 - t);
      this.colors[vBase] = r * intensity;
      this.colors[vBase + 1] = g * intensity;
      this.colors[vBase + 2] = b * intensity;

      this.colors[vBase + 3] = r * intensity;
      this.colors[vBase + 4] = g * intensity;
      this.colors[vBase + 5] = b * intensity;
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.scene.remove(this.mesh);
  }
}
