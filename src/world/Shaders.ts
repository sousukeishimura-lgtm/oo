import * as THREE from 'three';
import type { SkyThemePalette } from '../config/constants';

export interface AtmosphericSkyUniforms {
  uZenith: { value: THREE.Color };
  uUpper: { value: THREE.Color };
  uMid: { value: THREE.Color };
  uHorizon: { value: THREE.Color };
  uCloudHaze: { value: THREE.Color };
  uLower: { value: THREE.Color };
  uCelestialDir: { value: THREE.Vector3 };
  uCelestialColor: { value: THREE.Color };
  uHaloColor: { value: THREE.Color };
  uIsMoon: { value: number };
}

/**
 * 1. Custom GLSL Atmospheric Scattering & Solar/Lunar Corona Sky Dome Shader.
 * Supports Zero-GC live theme updates via uniforms.
 */
export function createAtmosphericSkyMaterial(
  palette: SkyThemePalette,
): THREE.ShaderMaterial {
  const celestialDir = new THREE.Vector3(
    palette.celestialPos[0],
    palette.celestialPos[1] - 160,
    palette.celestialPos[2],
  ).normalize();

  const uniforms: AtmosphericSkyUniforms = {
    uZenith: { value: new THREE.Color(palette.skyZenith) },
    uUpper: { value: new THREE.Color(palette.skyUpper) },
    uMid: { value: new THREE.Color(palette.skyMid) },
    uHorizon: { value: new THREE.Color(palette.skyHorizon) },
    uCloudHaze: { value: new THREE.Color(palette.skyCloudHaze) },
    uLower: { value: new THREE.Color(palette.skyLower) },
    uCelestialDir: { value: celestialDir },
    uCelestialColor: { value: new THREE.Color(palette.celestialDiscHex) },
    uHaloColor: { value: new THREE.Color(palette.celestialHaloHex) },
    uIsMoon: { value: palette.isMoon ? 1.0 : 0.0 },
  };

  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uUpper;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uCloudHaze;
      uniform vec3 uLower;
      uniform vec3 uCelestialDir;
      uniform vec3 uCelestialColor;
      uniform vec3 uHaloColor;
      uniform float uIsMoon;
      varying vec3 vDir;

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, -1.0, 1.0);

        // Multi-band vertical atmospheric gradient
        vec3 col = uLower;
        col = mix(col, uCloudHaze, smoothstep(-0.45, -0.06, h));
        col = mix(col, uHorizon, smoothstep(-0.08, 0.04, h));
        col = mix(col, uMid, smoothstep(0.03, 0.24, h));
        col = mix(col, uUpper, smoothstep(0.22, 0.54, h));
        col = mix(col, uZenith, smoothstep(0.52, 0.92, h));

        // Horizon atmospheric haze band
        float horizonBand = exp(-abs(h - 0.01) * 14.0);
        col = mix(col, uHorizon, horizonBand * 0.28);

        // Solar / Lunar core disc + multi-layer Mie forward-scattering corona (uCelestialDir pre-normalized on CPU)
        float cosTheta = max(dot(dir, uCelestialDir), 0.0);
        float mieWide = pow(cosTheta, mix(5.0, 10.0, uIsMoon)) * mix(0.32, 0.16, uIsMoon);
        float corona = pow(cosTheta, mix(42.0, 64.0, uIsMoon)) * mix(0.68, 0.45, uIsMoon);
        float discEdge = mix(0.9968, 0.9962, uIsMoon);
        float disc = smoothstep(discEdge - 0.0014, discEdge + 0.0005, cosTheta);

        // Keep sky peak luminance safely under selective bloom threshold while retaining rich glare
        col += uHaloColor * (mieWide + corona);
        col = mix(col, uCelestialColor * 1.12, disc);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function updateAtmosphericSkyUniforms(
  material: THREE.ShaderMaterial,
  palette: SkyThemePalette,
): void {
  const u = material.uniforms as unknown as AtmosphericSkyUniforms;
  u.uZenith.value.set(palette.skyZenith);
  u.uUpper.value.set(palette.skyUpper);
  u.uMid.value.set(palette.skyMid);
  u.uHorizon.value.set(palette.skyHorizon);
  u.uCloudHaze.value.set(palette.skyCloudHaze);
  u.uLower.value.set(palette.skyLower);
  u.uCelestialDir.value
    .set(palette.celestialPos[0], palette.celestialPos[1] - 160, palette.celestialPos[2])
    .normalize();
  u.uCelestialColor.value.setHex(palette.celestialDiscHex);
  u.uHaloColor.value.setHex(palette.celestialHaloHex);
  u.uIsMoon.value = palette.isMoon ? 1.0 : 0.0;
}

/**
 * 2. Custom GLSL Fresnel Hexagonal Energy Shield Shader.
 * Transparent center with luminous Fresnel rim, procedural honeycomb hex pattern,
 * vertical scanline pulse, and gold highlight uniform for Just Guard / Phase 2 flare.
 */
export function createEnergyShieldMaterial(
  baseColorHex: number,
  highlightColorHex = 0xfef08a,
  baseOpacity = 0.65,
  hexScale = 9.0,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBaseColor: { value: new THREE.Color(baseColorHex) },
      uHighlightColor: { value: new THREE.Color(highlightColorHex) },
      uHighlight: { value: 0 },
      uOpacity: { value: baseOpacity },
      uHexScale: { value: hexScale },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec2 vUv;
      varying vec3 vLocalPos;
      void main() {
        vUv = uv;
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBaseColor;
      uniform vec3 uHighlightColor;
      uniform float uHighlight;
      uniform float uOpacity;
      uniform float uHexScale;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      varying vec2 vUv;
      varying vec3 vLocalPos;

      float hexEdgeDistance(vec2 p) {
        p = abs(p);
        float c = dot(p, vec2(0.5, 0.8660254));
        return max(c, p.x);
      }

      float hexGrid(vec2 uv) {
        vec2 r = vec2(1.0, 1.7320508);
        vec2 h = r * 0.5;
        vec2 a = mod(uv, r) - h;
        vec2 b = mod(uv - h, r) - h;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        float d = 0.5 - hexEdgeDistance(gv);
        return smoothstep(0.055, 0.015, d);
      }

      void main() {
        vec3 n = normalize(vNormalView);
        if (!gl_FrontFacing) n = -n;
        float fresnel = pow(1.0 - clamp(abs(dot(n, normalize(vViewDir))), 0.0, 1.0), 2.15);

        vec2 gridUv = vec2(vUv.x * 2.0, vUv.y) * uHexScale;
        float hex = hexGrid(gridUv);

        // Vertical traveling scanline wave
        float scanWave = 0.5 + 0.5 * sin(vLocalPos.y * 2.8 - uTime * 5.2);
        float scanLine = pow(scanWave, 6.0);

        vec3 tint = mix(uBaseColor, uHighlightColor, clamp(uHighlight, 0.0, 1.0));
        float pattern = fresnel * 1.15 + hex * (0.28 + fresnel * 0.65) + scanLine * 0.34;
        float alpha = clamp(pattern * uOpacity * (1.0 + uHighlight * 0.45), 0.0, 0.96);

        // Push rim slightly above 1.0 so selective Bloom catches the shield edge cleanly
        vec3 finalRgb = tint * (1.1 + fresnel * 0.95 + scanLine * 0.45 + uHighlight * 0.55);
        gl_FragColor = vec4(finalRgb, alpha);
      }
    `,
  });
}

/**
 * 3. Custom GLSL Flowing Energy Beam Shader (Starlight Lance, Astral Cannon, Judgement Ray).
 */
export function createEnergyBeamMaterial(
  coreColorHex: number,
  auraColorHex: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.95 },
      uCoreColor: { value: new THREE.Color(coreColorHex) },
      uAuraColor: { value: new THREE.Color(auraColorHex) },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uCoreColor;
      uniform vec3 uAuraColor;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        float facing = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
        float coreMask = pow(facing, 1.8);

        // High-speed axial plasma filaments scrolling along beam length
        float flow1 = sin(vUv.y * 42.0 - uTime * 28.0 + sin(vUv.x * 12.566) * 1.4) * 0.5 + 0.5;
        float flow2 = sin(vUv.y * 86.0 - uTime * 46.0 - vUv.x * 18.849) * 0.5 + 0.5;
        float plasma = 0.62 + 0.38 * (flow1 * 0.65 + flow2 * 0.35);

        // Soft end caps along beam length
        float endFade = smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
        vec3 col = mix(uAuraColor * 1.35, uCoreColor * 1.9, coreMask) * plasma;
        float alpha = clamp((0.35 + coreMask * 0.65) * uOpacity * endFade, 0.0, 1.0);

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * 4. Soft Circular Glow Point Shader for Starfield & 3D Wrap-Around Aether Parallax Particles.
 * Avoids harsh square dots and supports subtle per-star twinkle animation.
 */
export function createSoftGlowPointsMaterial(params: {
  colorHex: number;
  pointSize: number;
  opacity: number;
  twinkleStrength: number;
  useFog: boolean;
  wrapBoxSize?: number;
  driftSpeedY?: number;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(params.colorHex) },
      uSize: { value: params.pointSize },
      uOpacity: { value: params.opacity },
      uTwinkle: { value: params.twinkleStrength },
      uFocusPos: { value: new THREE.Vector3() },
      uBoxSize: { value: params.wrapBoxSize ?? 0 },
      uDriftSpeedY: { value: params.driftSpeedY ?? 0 },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: params.useFog,
    toneMapped: false,
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aScale;
      uniform float uTime;
      uniform float uSize;
      uniform float uTwinkle;
      uniform vec3 uFocusPos;
      uniform float uBoxSize;
      uniform float uDriftSpeedY;
      varying float vTwinkle;
      void main() {
        vec3 pos = position;
        if (uBoxSize > 0.0) {
          pos.y += uTime * uDriftSpeedY;
          float halfBox = uBoxSize * 0.5;
          pos = uFocusPos + mod(pos - uFocusPos + halfBox, uBoxSize) - halfBox;
        }
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        float dist = max(-mvPos.z, 1.0);
        gl_PointSize = clamp((uSize * aScale * 260.0) / dist, 1.5, 22.0);
        vTwinkle = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * 2.4 + aPhase));
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vTwinkle;
      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float glow = exp(-r2 * 18.0);
        float alpha = glow * uOpacity * vTwinkle;
        gl_FragColor = vec4(uColor * (1.0 + glow * 0.45), alpha);
      }
    `,
  });
}
