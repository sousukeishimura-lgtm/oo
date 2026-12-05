import * as THREE from 'three';
import { WORLD_COLORS } from '../config/constants';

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

/**
 * Generates a glowing geometric arcane magic circle CanvasTexture (double circles + hexagram + runes).
 */
export function createMagicCircleTexture(
  primaryColor = '#38e4ff',
  secondaryColor = '#fde68a',
): THREE.CanvasTexture {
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
  return texture;
}

/**
 * Generates a tileable procedural weathered limestone texture for the ancient tower and rings.
 */
export function createStoneTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#d6d1c6';
    ctx.fillRect(0, 0, size, size);

    // Subtle masonry blocks
    const rows = 8;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const cols = 4;
      const colW = size / cols;
      const stagger = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const shade = 204 + ((r * 19 + c * 37) & 15) - 7;
        ctx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 12})`;
        ctx.fillRect(c * colW + stagger + 1, y + 1, colW - 2, rowH - 2);
      }
      ctx.fillStyle = 'rgba(72, 68, 60, 0.28)';
      ctx.fillRect(0, y, size, 1.5);
    }

    // Fine mineral speckle
    for (let i = 0; i < 900; i++) {
      const px = (i * 73) % size;
      const py = (i * 139) % size;
      const alpha = (i % 5) * 0.03 + 0.04;
      ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(55,50,45,${alpha})`;
      ctx.fillRect(px, py, 2, 2);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 6);
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a stratified highland rock texture for floating island undersides.
 */
export function createRockTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#6f7785';
    ctx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y += 6) {
      const v = 98 + Math.round(Math.sin(y * 0.14) * 16 + Math.cos(y * 0.37) * 9);
      ctx.fillStyle = `rgb(${v}, ${v + 5}, ${v + 13})`;
      ctx.fillRect(0, y, size, 6);
    }

    for (let i = 0; i < 700; i++) {
      const px = (i * 97) % size;
      const py = (i * 53) % size;
      const w = 4 + (i % 12);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(40,46,56,0.22)' : 'rgba(200,210,224,0.14)';
      ctx.fillRect(px, py, w, 2);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a vibrant highland meadow grass texture for floating island caps.
 */
export function createGrassTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#4e8a5b';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1200; i++) {
      const px = (i * 61) % size;
      const py = (i * 113) % size;
      const r = 2 + (i % 5);
      ctx.fillStyle = i % 3 === 0 ? 'rgba(124, 189, 108, 0.32)' : 'rgba(48, 98, 66, 0.28)';
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.anisotropy = maxAnisotropy;
  texture.needsUpdate = true;
  return texture;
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
 * Generates a seamless vertical atmospheric sky gradient texture for the sky dome.
 */
export function createSkyDomeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, '#17427d'); // High zenith cobalt
    grad.addColorStop(0.24, '#2e72bd'); // Crisp upper azure
    grad.addColorStop(0.44, '#79bae9'); // Bright mid-sky
    grad.addColorStop(0.54, '#d9eefc'); // Sunlit horizon band
    grad.addColorStop(0.62, '#d2e6f7'); // Cloud-sea haze
    grad.addColorStop(1.0, '#b5d0e8'); // Deep lower mist
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 512);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates polished walnut wood grain for the broomstick shaft.
 */
function createWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#6c3e22';
    ctx.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 3) {
      const shade = 88 + Math.round(Math.sin(x * 0.4) * 14);
      ctx.fillStyle = `rgb(${shade}, ${Math.round(shade * 0.56)}, ${Math.round(shade * 0.32)})`;
      ctx.fillRect(x, 0, 2, 128);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the composite procedural 3D Witch + Broomstick hero model.
 * Forward faces -Z; +Y is up; +X is right.
 */
export function createPlayerWitchModel(): PlayerModelRig {
  const root = new THREE.Group();
  const bankGroup = new THREE.Group();
  root.add(bankGroup);

  const woodTex = createWoodTexture();
  const magicTex = createMagicCircleTexture('#38e4ff', '#fef08a');

  // Materials (varied roughness & metalness across adjacent parts)
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.08,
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
    emissiveIntensity: 1.6,
    roughness: 0.2,
    metalness: 0.4,
  });
  const runeDiscMat = new THREE.MeshBasicMaterial({
    map: magicTex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const thrusterMaterial = new THREE.MeshBasicMaterial({
    color: 0x38e4ff,
    transparent: true,
    opacity: 0.75,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const staffOrbMaterial = new THREE.MeshStandardMaterial({
    color: WORLD_COLORS.STAFF_ORB,
    emissive: new THREE.Color(WORLD_COLORS.STAFF_ORB),
    emissiveIntensity: 1.4,
    roughness: 0.12,
    metalness: 0.1,
  });

  // 1. Broomstick Shaft (primary silhouette along Z, nose at -Z)
  const shaftGeo = new THREE.CylinderGeometry(0.058, 0.072, 3.3, 12);
  shaftGeo.rotateX(Math.PI / 2);
  const shaft = new THREE.Mesh(shaftGeo, woodMat);
  shaft.position.set(0, -0.18, 0.15);
  shaft.castShadow = true;
  bankGroup.add(shaft);

  // Brass Nose Finial
  const noseGeo = new THREE.ConeGeometry(0.082, 0.34, 12);
  noseGeo.rotateX(-Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, goldMat);
  nose.position.set(0, -0.18, -1.62);
  bankGroup.add(nose);

  // Brass Collar Bands
  const bandGeo = new THREE.TorusGeometry(0.092, 0.022, 8, 16);
  const frontBand = new THREE.Mesh(bandGeo, goldMat);
  frontBand.position.set(0, -0.18, -1.25);
  bankGroup.add(frontBand);

  const rearBand = new THREE.Mesh(bandGeo, goldMat);
  rearBand.position.set(0, -0.18, 1.02);
  bankGroup.add(rearBand);

  // Swept Arcane Winglets (ExtrudeGeometry with bevel)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.lineTo(0.48, 0.18);
  wingShape.lineTo(0.36, -0.06);
  wingShape.lineTo(0.06, -0.14);
  wingShape.closePath();
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.03,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  const rightWing = new THREE.Mesh(wingGeo, goldMat);
  rightWing.position.set(0.06, -0.18, -0.88);
  rightWing.rotation.set(0.2, -0.35, -0.15);
  bankGroup.add(rightWing);

  const leftWing = new THREE.Mesh(wingGeo, goldMat);
  leftWing.scale.x = -1;
  leftWing.position.set(-0.06, -0.18, -0.88);
  leftWing.rotation.set(0.2, 0.35, 0.15);
  bankGroup.add(leftWing);

  // Glowing Arcane Rune Ring + Magic Circle Disc around broom neck
  const runeRingGeo = new THREE.TorusGeometry(0.32, 0.022, 8, 28);
  const runeRing = new THREE.Mesh(runeRingGeo, runeRingMat);
  runeRing.position.set(0, -0.18, 0.96);
  bankGroup.add(runeRing);

  const runeDiscGeo = new THREE.PlaneGeometry(0.92, 0.92);
  const runeDisc = new THREE.Mesh(runeDiscGeo, runeDiscMat);
  runeDisc.position.set(0, -0.18, 0.96);
  bankGroup.add(runeDisc);

  // Broom Bristle Tail (LatheGeometry sculpted tapered brush)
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

  // Aether Thruster Core Cone behind bristles (scales with speed/boost)
  const thrusterGeo = new THREE.ConeGeometry(0.24, 1.45, 12, 1, true);
  thrusterGeo.rotateX(Math.PI / 2);
  const thrusterCore = new THREE.Mesh(thrusterGeo, thrusterMaterial);
  thrusterCore.position.set(0, -0.18, 2.35);
  bankGroup.add(thrusterCore);

  // 2. Witch Rider Silhouette
  // Lower Tunic & Seated Skirt
  const torsoGeo = new THREE.CylinderGeometry(0.18, 0.34, 0.72, 12);
  const torso = new THREE.Mesh(torsoGeo, cloakMat);
  torso.position.set(0, 0.24, -0.05);
  torso.rotation.x = 0.24; // Slight aerodynamic forward lean
  torso.castShadow = true;
  bankGroup.add(torso);

  // Sash Belt
  const sashGeo = new THREE.TorusGeometry(0.23, 0.036, 8, 16);
  sashGeo.rotateX(Math.PI / 2 + 0.24);
  const sash = new THREE.Mesh(sashGeo, goldMat);
  sash.position.set(0, 0.2, -0.04);
  bankGroup.add(sash);

  // Shoulder Mantle
  const mantleGeo = new THREE.ConeGeometry(0.38, 0.32, 12);
  const mantle = new THREE.Mesh(mantleGeo, liningMat);
  mantle.position.set(0, 0.56, -0.14);
  mantle.rotation.x = 0.22;
  bankGroup.add(mantle);

  // Articulated Flowing Cloak (pivoted at shoulders so it streams back with flight speed)
  const cloakPivot = new THREE.Group();
  cloakPivot.position.set(0, 0.56, 0.04);
  bankGroup.add(cloakPivot);

  const cloakGeo = new THREE.PlaneGeometry(0.76, 1.28, 4, 6);
  // Subtle flare toward bottom of cloak
  const posAttr = cloakGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const py = posAttr.getY(i);
    const px = posAttr.getX(i);
    const t = (0.64 - py) / 1.28; // 0 at top, 1 at hem
    posAttr.setX(i, px * (0.65 + t * 0.65));
    posAttr.setZ(i, Math.sin(t * Math.PI) * 0.14);
  }
  cloakGeo.computeVertexNormals();
  const cloakMesh = new THREE.Mesh(cloakGeo, cloakMat);
  cloakMesh.position.set(0, -0.62, 0.08);
  cloakMesh.rotation.x = 0.72;
  cloakMesh.castShadow = true;
  cloakPivot.add(cloakMesh);

  // Head + Silver Hair Silhouette
  const headGeo = new THREE.SphereGeometry(0.17, 14, 12);
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.set(0, 0.77, -0.2);
  bankGroup.add(head);

  const hairGeo = new THREE.SphereGeometry(0.185, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.65);
  const hair = new THREE.Mesh(hairGeo, hairMat);
  hair.position.set(0, 0.79, -0.17);
  hair.rotation.x = -0.35;
  bankGroup.add(hair);

  // Iconic Pointed Witch Hat (Composite: wide brim + tilted cone + gold band)
  const hatGroup = new THREE.Group();
  hatGroup.position.set(0, 0.89, -0.2);
  hatGroup.rotation.set(-0.18, 0, 0.05);
  bankGroup.add(hatGroup);

  const brimGeo = new THREE.CylinderGeometry(0.52, 0.56, 0.035, 20);
  const brim = new THREE.Mesh(brimGeo, hatMat);
  brim.castShadow = true;
  hatGroup.add(brim);

  const hatBandGeo = new THREE.CylinderGeometry(0.21, 0.23, 0.08, 16);
  const hatBand = new THREE.Mesh(hatBandGeo, goldMat);
  hatBand.position.y = 0.05;
  hatGroup.add(hatBand);

  const hatConeGeo = new THREE.ConeGeometry(0.22, 0.64, 16);
  const hatCone = new THREE.Mesh(hatConeGeo, hatMat);
  hatCone.position.set(0, 0.36, 0.05);
  hatCone.rotation.x = -0.2;
  hatCone.castShadow = true;
  hatGroup.add(hatCone);

  // 3. Arcane Casting Staff (mounted along right side of rider)
  const staffGroup = new THREE.Group();
  staffGroup.position.set(0.36, 0.32, -0.42);
  staffGroup.rotation.set(Math.PI / 2 - 0.14, 0, -0.08);
  bankGroup.add(staffGroup);

  const staffShaftGeo = new THREE.CylinderGeometry(0.025, 0.03, 1.45, 8);
  const staffShaft = new THREE.Mesh(staffShaftGeo, woodMat);
  staffGroup.add(staffShaft);

  const staffCradleGeo = new THREE.TorusGeometry(0.11, 0.02, 8, 14, Math.PI * 1.45);
  const staffCradle = new THREE.Mesh(staffCradleGeo, goldMat);
  staffCradle.position.y = -0.78;
  staffCradle.rotation.z = -Math.PI * 0.22;
  staffGroup.add(staffCradle);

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

/**
 * Recursively disposes all geometries, materials, and attached textures inside an Object3D tree.
 */
export function disposeObjectHierarchy(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh || obj instanceof THREE.Line) {
      if (obj.geometry) {
        geometries.add(obj.geometry);
      }
      const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of matList) {
        if (!mat) continue;
        materials.add(mat);
        if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshBasicMaterial) {
          if (mat.map) textures.add(mat.map);
        }
        if (mat instanceof THREE.MeshStandardMaterial) {
          if (mat.normalMap) textures.add(mat.normalMap);
          if (mat.roughnessMap) textures.add(mat.roughnessMap);
          if (mat.bumpMap) textures.add(mat.bumpMap);
          if (mat.emissiveMap) textures.add(mat.emissiveMap);
        }
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}
