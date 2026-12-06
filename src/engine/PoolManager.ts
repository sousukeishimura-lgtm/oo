import * as THREE from 'three';
import { POOL_LIMITS } from '../config/constants';
import { WORLD_UP } from './MathUtils';
import { createMagicCircleTexture } from '../world/ProceduralModels';
import { createEnergyBeamMaterial } from '../world/Shaders';
import type { QualityPreset } from '../types/game';

interface ParticleSlot {
  active: boolean;
  age: number;
  lifetime: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  baseScale: number;
  rotSpeed: number;
  rot: number;
  colorHex: number;
}

interface MagicCircleSlot {
  active: boolean;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  spinSpeed: number;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

interface BeamSlot {
  active: boolean;
  age: number;
  lifetime: number;
  baseRadius: number;
  coreMesh: THREE.Mesh;
  auraMesh: THREE.Mesh;
  beamMaterial: THREE.ShaderMaterial;
  auraMaterial: THREE.MeshBasicMaterial;
}

interface WarningLaserSlot {
  active: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

interface ShockwaveSlot {
  active: boolean;
  age: number;
  lifetime: number;
  startRadius: number;
  endRadius: number;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

/**
 * Pre-allocated Zero-GC ring-buffer VFX Pool Manager for particles, magic circles,
 * flowing GLSL plasma beams, warning lasers, and 3D expanding shockwave rings.
 */
export class PoolManager {
  private readonly scene: THREE.Scene;
  private readonly rootGroup: THREE.Group;

  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;
  private activeParticleCount = 0;
  private quality: QualityPreset;

  private readonly magicCircles: MagicCircleSlot[] = [];
  private circleCursor = 0;
  private activeCircleCount = 0;
  private readonly sharedCircleGeo: THREE.PlaneGeometry;
  private readonly sharedCircleTex: THREE.CanvasTexture;

  private readonly beams: BeamSlot[] = [];
  private beamCursor = 0;
  private activeBeamCount = 0;
  private readonly sharedBeamGeo: THREE.CylinderGeometry;

  private readonly warningLasers: WarningLaserSlot[] = [];
  private readonly sharedLaserGeo: THREE.CylinderGeometry;

  private readonly shockwaves: ShockwaveSlot[] = [];
  private shockwaveCursor = 0;
  private activeShockwaveCount = 0;
  private readonly sharedShockwaveGeo: THREE.TorusGeometry;

  private elapsedTime = 0;

  // Class-private scratch objects (prevents aliasing with caller's _tmpVec* / _tmpQuat*)
  private readonly scratchVec1 = new THREE.Vector3();
  private readonly scratchVec2 = new THREE.Vector3();
  private readonly scratchVec3 = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchMat = new THREE.Matrix4();
  private readonly scratchColor = new THREE.Color();

  public constructor(scene: THREE.Scene, quality: QualityPreset) {
    this.scene = scene;
    this.quality = quality;
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // 1. Pre-allocate pooled particles in one InstancedMesh (HDR toneMapped: false for Bloom)
    const particleGeo = new THREE.OctahedronGeometry(0.45, 0);
    const particleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.particleMesh = new THREE.InstancedMesh(
      particleGeo,
      particleMat,
      POOL_LIMITS.PARTICLES,
    );
    this.particleMesh.frustumCulled = false;

    this.scratchMat.makeScale(0, 0, 0);
    for (let i = 0; i < POOL_LIMITS.PARTICLES; i++) {
      this.particles.push({
        active: false,
        age: 0,
        lifetime: 0.5,
        x: 0,
        y: -1000,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        baseScale: 1,
        rotSpeed: 4,
        rot: 0,
        colorHex: 0xffffff,
      });
      this.particleMesh.setMatrixAt(i, this.scratchMat);
      this.particleMesh.setColorAt(i, this.scratchColor.setHex(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.particleMesh.count = 0;
    this.particleMesh.visible = false;
    this.rootGroup.add(this.particleMesh);

    // 2. Pre-allocate pooled magic circles
    this.sharedCircleGeo = new THREE.PlaneGeometry(1, 1);
    this.sharedCircleTex = createMagicCircleTexture('#38e4ff', '#fef08a');
    for (let i = 0; i < POOL_LIMITS.MAGIC_CIRCLES; i++) {
      const material = new THREE.MeshBasicMaterial({
        map: this.sharedCircleTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.sharedCircleGeo, material);
      mesh.visible = false;
      this.rootGroup.add(mesh);
      this.magicCircles.push({
        active: false,
        age: 0,
        lifetime: 0.5,
        startScale: 1,
        endScale: 3,
        spinSpeed: 3,
        mesh,
        material,
      });
    }

    // 3. Pre-allocate pooled flowing GLSL plasma beams
    this.sharedBeamGeo = new THREE.CylinderGeometry(1, 1, 1, 14, 1, true);
    for (let i = 0; i < POOL_LIMITS.BEAMS; i++) {
      const beamMaterial = createEnergyBeamMaterial(0xffffff, 0x38bdf8);
      const auraMaterial = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const coreMesh = new THREE.Mesh(this.sharedBeamGeo, beamMaterial);
      const auraMesh = new THREE.Mesh(this.sharedBeamGeo, auraMaterial);
      coreMesh.visible = false;
      auraMesh.visible = false;
      this.rootGroup.add(coreMesh);
      this.rootGroup.add(auraMesh);
      this.beams.push({
        active: false,
        age: 0,
        lifetime: 0.4,
        baseRadius: 1.4,
        coreMesh,
        auraMesh,
        beamMaterial,
        auraMaterial,
      });
    }

    // 4. Pre-allocate warning laser sight lines
    this.sharedLaserGeo = new THREE.CylinderGeometry(0.08, 0.08, 1, 6, 1, true);
    for (let i = 0; i < POOL_LIMITS.WARNING_LASERS; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xf43f5e,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.sharedLaserGeo, material);
      mesh.visible = false;
      this.rootGroup.add(mesh);
      this.warningLasers.push({ active: false, mesh, material });
    }

    // 5. Pre-allocate 3D Expanding Shockwave Rings (thin sharp glowing torus)
    this.sharedShockwaveGeo = new THREE.TorusGeometry(1.0, 0.075, 8, 32);
    for (let i = 0; i < POOL_LIMITS.SHOCKWAVES; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.sharedShockwaveGeo, material);
      mesh.visible = false;
      this.rootGroup.add(mesh);
      this.shockwaves.push({
        active: false,
        age: 0,
        lifetime: 0.45,
        startRadius: 1.5,
        endRadius: 14,
        mesh,
        material,
      });
    }
  }

  public setQuality(quality: QualityPreset): void {
    this.quality = quality;
  }

  public clearAll(): void {
    for (let i = 0; i < this.activeParticleCount; i++) {
      this.particles[i].active = false;
    }
    this.activeParticleCount = 0;
    this.particleCursor = 0;
    this.particleMesh.count = 0;
    this.particleMesh.visible = false;

    for (let i = 0; i < this.magicCircles.length; i++) {
      this.magicCircles[i].active = false;
      this.magicCircles[i].mesh.visible = false;
    }
    this.activeCircleCount = 0;
    for (let i = 0; i < this.beams.length; i++) {
      this.beams[i].active = false;
      this.beams[i].coreMesh.visible = false;
      this.beams[i].auraMesh.visible = false;
    }
    this.activeBeamCount = 0;
    for (let i = 0; i < this.warningLasers.length; i++) {
      this.warningLasers[i].active = false;
      this.warningLasers[i].mesh.visible = false;
    }
    for (let i = 0; i < this.shockwaves.length; i++) {
      this.shockwaves[i].active = false;
      this.shockwaves[i].mesh.visible = false;
    }
    this.activeShockwaveCount = 0;
  }

  public spawnExplosion(
    origin: THREE.Vector3,
    colorHex: number,
    count: number,
    speed: number,
    baseScale = 1.0,
    lifetime = 0.52,
  ): void {
    const actualCount =
      this.quality === 'LOW' ? Math.max(4, Math.floor(count * 0.5)) : count;
    const arr = this.particleMesh.instanceMatrix.array as Float32Array;
    const capacity = POOL_LIMITS.PARTICLES;
    this.scratchColor.setHex(colorHex);
    for (let i = 0; i < actualCount; i++) {
      let slotIndex: number;
      if (this.activeParticleCount < capacity) {
        slotIndex = this.activeParticleCount;
        this.activeParticleCount++;
      } else {
        slotIndex = this.particleCursor;
        this.particleCursor = (this.particleCursor + 1) % capacity;
      }
      const slot = this.particles[slotIndex];

      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const sqrtOneMinusU2 = Math.sqrt(Math.max(0, 1 - u * u));
      const spd = speed * (0.45 + Math.random() * 0.85);

      slot.active = true;
      slot.age = 0;
      slot.lifetime = lifetime * (0.65 + Math.random() * 0.55);
      slot.x = origin.x;
      slot.y = origin.y;
      slot.z = origin.z;
      slot.vx = sqrtOneMinusU2 * Math.cos(theta) * spd;
      slot.vy = u * spd;
      slot.vz = sqrtOneMinusU2 * Math.sin(theta) * spd;
      slot.baseScale = baseScale * (0.65 + Math.random() * 0.85);
      slot.rotSpeed = (Math.random() - 0.5) * 14;
      slot.rot = Math.random() * Math.PI * 2;
      slot.colorHex = colorHex;

      const s = slot.baseScale;
      const cosR = Math.cos(slot.rot) * s;
      const sinR = Math.sin(slot.rot) * s;
      const o = slotIndex * 16;
      arr[o] = cosR;
      arr[o + 1] = 0;
      arr[o + 2] = -sinR;
      arr[o + 3] = 0;
      arr[o + 4] = 0;
      arr[o + 5] = s;
      arr[o + 6] = 0;
      arr[o + 7] = 0;
      arr[o + 8] = sinR;
      arr[o + 9] = 0;
      arr[o + 10] = cosR;
      arr[o + 11] = 0;
      arr[o + 12] = slot.x;
      arr[o + 13] = slot.y;
      arr[o + 14] = slot.z;
      arr[o + 15] = 1;

      this.particleMesh.setColorAt(slotIndex, this.scratchColor);
    }
    this.particleMesh.count = this.activeParticleCount;
    this.particleMesh.visible = this.activeParticleCount > 0;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  public spawnMagicCircle(
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    colorHex: number,
    startScale: number,
    endScale: number,
    lifetime = 0.45,
    spinSpeed = 3.2,
  ): void {
    const slot = this.magicCircles[this.circleCursor];
    this.circleCursor = (this.circleCursor + 1) % POOL_LIMITS.MAGIC_CIRCLES;

    if (!slot.active) {
      slot.active = true;
      this.activeCircleCount++;
    }
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.spinSpeed = spinSpeed;
    slot.mesh.position.copy(position);
    slot.mesh.quaternion.copy(quaternion);
    slot.mesh.scale.setScalar(startScale);
    slot.material.color.setHex(colorHex);
    slot.material.opacity = 0.92;
    slot.mesh.visible = true;
  }

  /**
   * Spawns a crisp 3D expanding luminous shockwave ring (Zero-GC ring buffer).
   */
  public spawnShockwave(
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    colorHex: number,
    startRadius: number,
    endRadius: number,
    lifetime = 0.42,
  ): void {
    const slot = this.shockwaves[this.shockwaveCursor];
    this.shockwaveCursor = (this.shockwaveCursor + 1) % POOL_LIMITS.SHOCKWAVES;

    if (!slot.active) {
      slot.active = true;
      this.activeShockwaveCount++;
    }
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.startRadius = startRadius;
    slot.endRadius = endRadius;
    slot.mesh.position.copy(position);
    slot.mesh.quaternion.copy(quaternion);
    slot.mesh.scale.setScalar(startRadius);
    slot.material.color.setHex(colorHex);
    slot.material.opacity = 0.95;
    slot.mesh.visible = true;
  }

  public spawnBeam(
    start: THREE.Vector3,
    end: THREE.Vector3,
    radius: number,
    coreColorHex: number,
    auraColorHex: number,
    lifetime: number,
  ): void {
    const slot = this.beams[this.beamCursor];
    this.beamCursor = (this.beamCursor + 1) % POOL_LIMITS.BEAMS;

    this.scratchVec1.copy(end).sub(start);
    const length = Math.max(this.scratchVec1.length(), 0.1);
    this.scratchVec2.copy(this.scratchVec1).divideScalar(length);
    this.scratchVec3.copy(start).addScaledVector(this.scratchVec2, length * 0.5);
    this.scratchQuat.setFromUnitVectors(WORLD_UP, this.scratchVec2);

    if (!slot.active) {
      slot.active = true;
      this.activeBeamCount++;
    }
    slot.age = 0;
    slot.lifetime = lifetime;
    slot.baseRadius = radius;

    slot.coreMesh.position.copy(this.scratchVec3);
    slot.coreMesh.quaternion.copy(this.scratchQuat);
    slot.coreMesh.scale.set(radius * 0.72, length, radius * 0.72);
    (slot.beamMaterial.uniforms.uCoreColor.value as THREE.Color).setHex(coreColorHex);
    (slot.beamMaterial.uniforms.uAuraColor.value as THREE.Color).setHex(auraColorHex);
    slot.beamMaterial.uniforms.uOpacity.value = 0.98;
    slot.beamMaterial.uniforms.uTime.value = this.elapsedTime;
    slot.coreMesh.visible = true;

    slot.auraMesh.position.copy(this.scratchVec3);
    slot.auraMesh.quaternion.copy(this.scratchQuat);
    slot.auraMesh.scale.set(radius * 1.18, length, radius * 1.18);
    slot.auraMaterial.color.setHex(auraColorHex);
    slot.auraMaterial.opacity = 0.36;
    slot.auraMesh.visible = true;
  }

  public acquireWarningLaser(): number {
    for (let i = 0; i < this.warningLasers.length; i++) {
      if (!this.warningLasers[i].active) {
        this.warningLasers[i].active = true;
        this.warningLasers[i].mesh.visible = true;
        return i;
      }
    }
    return -1;
  }

  public updateWarningLaser(
    handle: number,
    start: THREE.Vector3,
    end: THREE.Vector3,
    colorHex: number,
    thickness = 1.0,
  ): void {
    if (handle < 0 || handle >= this.warningLasers.length) return;
    const slot = this.warningLasers[handle];
    if (!slot.active) return;

    this.scratchVec1.copy(end).sub(start);
    const length = Math.max(this.scratchVec1.length(), 0.1);
    this.scratchVec2.copy(this.scratchVec1).divideScalar(length);
    this.scratchVec3.copy(start).addScaledVector(this.scratchVec2, length * 0.5);
    this.scratchQuat.setFromUnitVectors(WORLD_UP, this.scratchVec2);

    slot.mesh.position.copy(this.scratchVec3);
    slot.mesh.quaternion.copy(this.scratchQuat);
    slot.mesh.scale.set(thickness, length, thickness);
    slot.material.color.setHex(colorHex);
    slot.mesh.visible = true;
  }

  public releaseWarningLaser(handle: number): void {
    if (handle < 0 || handle >= this.warningLasers.length) return;
    this.warningLasers[handle].active = false;
    this.warningLasers[handle].mesh.visible = false;
  }

  public updateVFX(dt: number): void {
    this.elapsedTime += dt;

    // 1. Update particles (dense swap-remove + hoisted drag + direct Y-rotation/scale matrix write)
    if (this.activeParticleCount > 0) {
      const drag = Math.exp(-3.2 * dt);
      const arr = this.particleMesh.instanceMatrix.array as Float32Array;
      const particles = this.particles;
      let colorDirty = false;
      let i = 0;

      while (i < this.activeParticleCount) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.lifetime) {
          const last = this.activeParticleCount - 1;
          this.activeParticleCount = last;
          if (i !== last) {
            const moved = particles[last];
            particles[i] = moved;
            particles[last] = p;
            p.active = false;
            this.scratchColor.setHex(moved.colorHex);
            this.particleMesh.setColorAt(i, this.scratchColor);
            colorDirty = true;
          } else {
            p.active = false;
          }
          continue;
        }

        p.vx *= drag;
        p.vy *= drag;
        p.vz *= drag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.rot += p.rotSpeed * dt;

        const t = p.age / p.lifetime;
        const s = p.baseScale * (1 - t);
        const cosR = Math.cos(p.rot) * s;
        const sinR = Math.sin(p.rot) * s;
        const o = i * 16;
        arr[o] = cosR;
        arr[o + 1] = 0;
        arr[o + 2] = -sinR;
        arr[o + 3] = 0;
        arr[o + 4] = 0;
        arr[o + 5] = s;
        arr[o + 6] = 0;
        arr[o + 7] = 0;
        arr[o + 8] = sinR;
        arr[o + 9] = 0;
        arr[o + 10] = cosR;
        arr[o + 11] = 0;
        arr[o + 12] = p.x;
        arr[o + 13] = p.y;
        arr[o + 14] = p.z;
        arr[o + 15] = 1;
        i++;
      }

      this.particleMesh.count = this.activeParticleCount;
      const hasAny = this.activeParticleCount > 0;
      this.particleMesh.visible = hasAny;
      if (hasAny) {
        this.particleMesh.instanceMatrix.needsUpdate = true;
        if (colorDirty && this.particleMesh.instanceColor) {
          this.particleMesh.instanceColor.needsUpdate = true;
        }
      }
    }

    // 2. Update magic circles
    if (this.activeCircleCount > 0) {
      for (let i = 0; i < this.magicCircles.length; i++) {
        const c = this.magicCircles[i];
        if (!c.active) continue;
        c.age += dt;
        if (c.age >= c.lifetime) {
          c.active = false;
          this.activeCircleCount--;
          c.mesh.visible = false;
          continue;
        }
        const t = c.age / c.lifetime;
        const scale = c.startScale + (c.endScale - c.startScale) * (1 - (1 - t) * (1 - t));
        c.mesh.scale.setScalar(scale);
        c.mesh.rotateZ(c.spinSpeed * dt);
        c.material.opacity = (1 - t) * 0.92;
      }
    }

    // 3. Update flowing GLSL plasma beams
    if (this.activeBeamCount > 0) {
      for (let i = 0; i < this.beams.length; i++) {
        const b = this.beams[i];
        if (!b.active) continue;
        b.age += dt;
        if (b.age >= b.lifetime) {
          b.active = false;
          this.activeBeamCount--;
          b.coreMesh.visible = false;
          b.auraMesh.visible = false;
          continue;
        }
        const t = b.age / b.lifetime;
        const widthFade = 1 - t * 0.7;
        b.coreMesh.scale.x = b.baseRadius * 0.72 * widthFade;
        b.coreMesh.scale.z = b.baseRadius * 0.72 * widthFade;
        b.auraMesh.scale.x = b.baseRadius * (1.18 + t * 0.45);
        b.auraMesh.scale.z = b.baseRadius * (1.18 + t * 0.45);
        b.beamMaterial.uniforms.uTime.value = this.elapsedTime;
        b.beamMaterial.uniforms.uOpacity.value = (1 - t) * 0.98;
        b.auraMaterial.opacity = (1 - t) * 0.36;
      }
    }

    // 4. Update 3D expanding shockwave rings
    if (this.activeShockwaveCount > 0) {
      for (let i = 0; i < this.shockwaves.length; i++) {
        const sw = this.shockwaves[i];
        if (!sw.active) continue;
        sw.age += dt;
        if (sw.age >= sw.lifetime) {
          sw.active = false;
          this.activeShockwaveCount--;
          sw.mesh.visible = false;
          continue;
        }
        const t = sw.age / sw.lifetime;
        const eased = 1 - (1 - t) * (1 - t) * (1 - t);
        const rad = sw.startRadius + (sw.endRadius - sw.startRadius) * eased;
        sw.mesh.scale.setScalar(rad);
        sw.material.opacity = (1 - t) * 0.95;
      }
    }
  }

  public dispose(): void {
    this.particleMesh.geometry.dispose();
    (this.particleMesh.material as THREE.Material).dispose();

    this.sharedCircleGeo.dispose();
    if (!this.sharedCircleTex.userData?.sharedCached) {
      this.sharedCircleTex.dispose();
    }
    for (const c of this.magicCircles) c.material.dispose();

    this.sharedBeamGeo.dispose();
    for (const b of this.beams) {
      b.beamMaterial.dispose();
      b.auraMaterial.dispose();
    }

    this.sharedLaserGeo.dispose();
    for (const l of this.warningLasers) l.material.dispose();

    this.sharedShockwaveGeo.dispose();
    for (const sw of this.shockwaves) sw.material.dispose();

    this.scene.remove(this.rootGroup);
  }
}
