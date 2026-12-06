import * as THREE from 'three';
import type { EnemyArchetype, ProjectedEnemyMarker } from '../types/game';

const RADAR_RADIUS_PX = 50;
const RADAR_MAX_RANGE_M = 320;
const RADAR_ALTITUDE_THRESHOLD_M = 15;
const RADAR_BACKDROP_PAD = 16;
const RADAR_BACKDROP_W = (RADAR_RADIUS_PX + RADAR_BACKDROP_PAD) * 2;
const RADAR_BACKDROP_H = (RADAR_RADIUS_PX + RADAR_BACKDROP_PAD) * 2 + 16;
const MAX_DAMAGE_POPUPS = 32;
const DAMAGE_POPUP_LIFETIME_SEC = 0.7;

const DASH_4_4: number[] = [4, 4];
const FONT_LABEL = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_DIST = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_POPUP_CRIT = '800 19px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_POPUP_NORMAL = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_RADAR = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';

export interface RadarBlipSlot {
  dx: number;
  dy: number;
  dz: number;
  archetype: EnemyArchetype;
  isBoss: boolean;
  isHardLocked: boolean;
}

interface DamagePopupSlot {
  active: boolean;
  age: number;
  lifetime: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  amount: number;
  text: string;
  isCrit: boolean;
  offsetX: number;
}

function getArchetypeLabel(archetype: EnemyArchetype): string {
  switch (archetype) {
    case 'BOSS':
      return 'ARC WITCH';
    case 'BOSS_SOLARIS':
      return 'SOLARIS';
    case 'BLADE':
      return 'BLADE';
    case 'WARDEN':
      return 'WARDEN';
    case 'SNIPER':
      return 'SNIPER';
    default:
      return 'SCOUT';
  }
}

function getArchetypeAccentColor(archetype: EnemyArchetype): string {
  switch (archetype) {
    case 'BOSS_SOLARIS':
      return '#fbbf24';
    case 'BOSS':
      return '#e879f9';
    case 'BLADE':
      return '#34d399';
    case 'WARDEN':
      return '#60a5fa';
    default:
      return '#f87171';
  }
}

/**
 * Dedicated 60FPS 2D Canvas overlay rendering:
 * 1. 3D->2D enemy target brackets, Warden shield gauges, first-order lead prediction reticles & off-screen arrows.
 * 2. Head-up 2D Mini-Radar (320m range, out-of-range edge clamp, ▲/●/▼ altitude delta) in top-right.
 * 3. Zero-GC 32-slot Floating Damage Popups (white standard hits, gold scale-pop Lance/Meteor/Reflect/Break crits).
 * Runs synchronously after WebGL render every frame with zero React re-renders.
 */
export class TargetOverlayRenderer {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly damagePopups: DamagePopupSlot[] = [];
  private readonly projScratch = new THREE.Vector3();
  private readonly labelWidthCache = new Map<string, number>();
  private radarBackdropCanvas: HTMLCanvasElement | null = null;
  private radarBackdropDpr = 0;
  private popupCursor = 0;
  private activePopupCount = 0;
  private isCleared = true;
  private width = 1;
  private height = 1;
  private dpr = 1;

  public constructor(container: HTMLElement) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.style.position = 'absolute';
    this.canvas.style.inset = '0';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.pointerEvents = 'none';
    this.canvas.style.zIndex = '5';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.dataset.testid = 'target-overlay-canvas';
    this.container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    for (let i = 0; i < MAX_DAMAGE_POPUPS; i++) {
      this.damagePopups.push({
        active: false,
        age: 0,
        lifetime: DAMAGE_POPUP_LIFETIME_SEC,
        worldX: 0,
        worldY: 0,
        worldZ: 0,
        amount: 0,
        text: '0',
        isCrit: false,
        offsetX: 0,
      });
    }

    this.resize(container.clientWidth, container.clientHeight);
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = nextDpr;
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.isCleared = true;
    if (this.radarBackdropDpr !== nextDpr) {
      this.rebuildRadarBackdrop(nextDpr);
    }
  }

  public spawnDamageNumber(
    worldPos: THREE.Vector3,
    damage: number,
    isCrit: boolean,
  ): void {
    const slot = this.damagePopups[this.popupCursor];
    this.popupCursor = (this.popupCursor + 1) % MAX_DAMAGE_POPUPS;
    if (!slot.active) {
      slot.active = true;
      this.activePopupCount++;
    }
    slot.age = 0;
    slot.lifetime = DAMAGE_POPUP_LIFETIME_SEC;
    slot.worldX = worldPos.x;
    slot.worldY = worldPos.y;
    slot.worldZ = worldPos.z;
    const rounded = Math.max(1, Math.round(damage));
    slot.amount = rounded;
    slot.text = isCrit ? `${rounded}!` : String(rounded);
    slot.isCrit = isCrit;
    // Slight deterministic horizontal spread so rapid hits stay legible
    slot.offsetX = ((this.popupCursor % 5) - 2) * 7;
  }

  public updatePopups(dt: number): void {
    if (this.activePopupCount === 0) return;
    for (let i = 0; i < this.damagePopups.length; i++) {
      const p = this.damagePopups[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.lifetime) {
        p.active = false;
        this.activePopupCount--;
      }
    }
  }

  public clearPopups(): void {
    if (this.activePopupCount === 0) return;
    for (let i = 0; i < this.damagePopups.length; i++) {
      this.damagePopups[i].active = false;
    }
    this.activePopupCount = 0;
  }

  public clear(): void {
    if (!this.ctx || this.isCleared) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.isCleared = true;
  }

  public render(
    markers: readonly ProjectedEnemyMarker[],
    count: number,
    camera: THREE.PerspectiveCamera,
    playerYaw: number,
    radarBlips: readonly RadarBlipSlot[],
    radarBlipCount: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    this.isCleared = false;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = w * 0.43;
    const ry = h * 0.41;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 1. Target Brackets, Lead Reticles & Off-screen Arrows
    for (let i = 0; i < count; i++) {
      const m = markers[i];
      const isBoss = m.archetype === 'BOSS' || m.archetype === 'BOSS_SOLARIS';
      const archetypeColor = getArchetypeAccentColor(m.archetype);

      if (m.onScreen && m.inFront) {
        const x = m.screenX * w;
        const y = m.screenY * h;
        const color = m.isHardLocked
          ? '#fbbf24'
          : m.isSoftLocked
            ? '#38e4ff'
            : archetypeColor;
        const half = isBoss ? 34 : m.isHardLocked ? 26 : 21;
        const corner = Math.round(half * 0.44);

        // Lead prediction reticle + subtle connector line (drawn underneath bracket)
        if (m.leadScreenX !== null && m.leadScreenY !== null) {
          const lx = m.leadScreenX * w;
          const ly = m.leadScreenY * h;
          const leadColor = m.isHardLocked ? '#fbbf24' : '#38e4ff';

          ctx.save();
          ctx.setLineDash(DASH_4_4);
          ctx.strokeStyle = 'rgba(10, 18, 34, 0.72)';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(lx, ly);
          ctx.stroke();

          ctx.strokeStyle = leadColor;
          ctx.globalAlpha = 0.65;
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();

          // Diamond lead reticle with dark contrast halo
          const lr = 9;
          ctx.beginPath();
          ctx.moveTo(lx, ly - lr);
          ctx.lineTo(lx + lr, ly);
          ctx.lineTo(lx, ly + lr);
          ctx.lineTo(lx - lr, ly);
          ctx.closePath();
          ctx.strokeStyle = 'rgba(10, 18, 34, 0.88)';
          ctx.lineWidth = 3.6;
          ctx.stroke();
          ctx.strokeStyle = leadColor;
          ctx.lineWidth = 1.6;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(lx, ly, 2, 0, Math.PI * 2);
          ctx.fillStyle = m.isHardLocked ? '#fde68a' : '#7dd3fc';
          ctx.fill();
        }

        // Four-corner target bracket (trace once, stroke dark outer halo + crisp inner line)
        this.traceCorners(ctx, x, y, half, corner);
        ctx.strokeStyle = 'rgba(10, 18, 34, 0.85)';
        ctx.lineWidth = 4.2;
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.lineWidth = m.isHardLocked ? 2.4 : 1.8;
        ctx.stroke();

        // Hard-lock inner dashed diamond
        if (m.isHardLocked) {
          ctx.save();
          ctx.setLineDash(DASH_4_4);
          ctx.beginPath();
          ctx.moveTo(x, y - half - 2);
          ctx.lineTo(x + half + 2, y);
          ctx.lineTo(x, y + half + 2);
          ctx.lineTo(x - half - 2, y);
          ctx.closePath();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1.25;
          ctx.stroke();
          ctx.restore();
        }

        // Top Archetype + Status label dark plate (cached text measurement)
        let label = getArchetypeLabel(m.archetype);
        if (m.isHardLocked) label += ' · LOCK';
        if (m.isBroken) label += ' · BREAK';
        else if (m.isStunned) label += ' · STUN';
        if (m.isTelegraphing) label += ' !';

        ctx.font = FONT_LABEL;
        let textW = this.labelWidthCache.get(label);
        if (textW === undefined) {
          textW = ctx.measureText(label).width;
          this.labelWidthCache.set(label, textW);
        }
        const plateW = textW + 10;
        const plateH = 15;
        const plateY = y - half - 13;

        ctx.fillStyle = 'rgba(10, 18, 34, 0.82)';
        ctx.fillRect(x - plateW * 0.5, plateY - plateH * 0.5, plateW, plateH);
        ctx.fillStyle = m.isBroken
          ? '#fde047'
          : m.isTelegraphing
            ? '#fca5a5'
            : color;
        ctx.fillText(label, x, plateY + 0.5);

        // Bottom compact Shield Bar (Warden) + HP bar & distance readout
        const barW = isBoss ? 62 : 48;
        const barH = 4;
        let barY = y + half + 7;

        if (m.shieldMax > 0 && m.shieldHp > 0) {
          const shRatio = Math.max(0, Math.min(1, m.shieldHp / m.shieldMax));
          ctx.fillStyle = 'rgba(2, 6, 23, 0.9)';
          ctx.fillRect(x - barW * 0.5 - 1, barY - 1, barW + 2, 5);
          ctx.fillStyle = '#60a5fa';
          ctx.fillRect(x - barW * 0.5, barY, barW * shRatio, 3);
          barY += 6;
        }

        const hpRatio = m.maxHp > 0 ? Math.max(0, Math.min(1, m.hp / m.maxHp)) : 0;

        ctx.fillStyle = 'rgba(2, 6, 23, 0.9)';
        ctx.fillRect(x - barW * 0.5 - 1, barY - 1, barW + 2, barH + 2);
        ctx.fillStyle = archetypeColor;
        ctx.fillRect(x - barW * 0.5, barY, barW * hpRatio, barH);

        const distText = `${Math.round(m.distance)}m`;
        ctx.font = FONT_DIST;
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = 'rgba(10, 18, 34, 0.9)';
        ctx.strokeText(distText, x, barY + 13);
        ctx.fillStyle = '#f1f5f9';
        ctx.fillText(distText, x, barY + 13);
      } else {
        // Off-screen directional arrow on elliptical perimeter
        const ax = cx + Math.cos(m.offscreenAngleRad) * rx;
        const ay = cy + Math.sin(m.offscreenAngleRad) * ry;
        const arrowSize = isBoss ? 14 : 10;
        const arrowFill = isBoss
          ? archetypeColor
          : m.isHardLocked
            ? '#fbbf24'
            : archetypeColor;

        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(m.offscreenAngleRad);
        ctx.beginPath();
        ctx.moveTo(arrowSize, 0);
        ctx.lineTo(-arrowSize * 0.75, -arrowSize * 0.65);
        ctx.lineTo(-arrowSize * 0.35, 0);
        ctx.lineTo(-arrowSize * 0.75, arrowSize * 0.65);
        ctx.closePath();
        ctx.fillStyle = arrowFill;
        ctx.strokeStyle = 'rgba(10, 18, 34, 0.92)';
        ctx.lineWidth = 2.2;
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2. Floating Damage Popups (3D->2D projected, Zero-GC pool)
    this.renderDamagePopups(ctx, camera, w, h);

    // 3. Top-Right 2D Head-Up Mini-Radar (320m range + edge clamp + altitude delta ▲/●/▼)
    this.renderMiniRadar(ctx, w, playerYaw, radarBlips, radarBlipCount);
  }

  private traceCorners(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    half: number,
    corner: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x - half, y - half + corner);
    ctx.lineTo(x - half, y - half);
    ctx.lineTo(x - half + corner, y - half);
    ctx.moveTo(x + half - corner, y - half);
    ctx.lineTo(x + half, y - half);
    ctx.lineTo(x + half, y - half + corner);
    ctx.moveTo(x + half, y + half - corner);
    ctx.lineTo(x + half, y + half);
    ctx.lineTo(x + half - corner, y + half);
    ctx.moveTo(x - half + corner, y + half);
    ctx.lineTo(x - half, y + half);
    ctx.lineTo(x - half, y + half - corner);
  }

  private rebuildRadarBackdrop(dpr: number): void {
    this.radarBackdropDpr = dpr;
    if (typeof document === 'undefined') return;
    if (!this.radarBackdropCanvas) {
      this.radarBackdropCanvas = document.createElement('canvas');
    }
    const offscreen = this.radarBackdropCanvas;
    offscreen.width = Math.max(1, Math.floor(RADAR_BACKDROP_W * dpr));
    offscreen.height = Math.max(1, Math.floor(RADAR_BACKDROP_H * dpr));
    const rCtx = offscreen.getContext('2d');
    if (!rCtx) return;

    rCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rCtx.clearRect(0, 0, RADAR_BACKDROP_W, RADAR_BACKDROP_H);

    const r = RADAR_RADIUS_PX;
    const cx = r + RADAR_BACKDROP_PAD;
    const cy = r + RADAR_BACKDROP_PAD;

    // Translucent dark navy radar disc
    rCtx.beginPath();
    rCtx.arc(cx, cy, r, 0, Math.PI * 2);
    rCtx.fillStyle = 'rgba(11, 20, 38, 0.8)';
    rCtx.fill();

    // Subtle forward FOV wedge (±32° pointing UP)
    const fovHalf = (32 * Math.PI) / 180;
    rCtx.beginPath();
    rCtx.moveTo(cx, cy);
    rCtx.arc(cx, cy, r - 1, -Math.PI * 0.5 - fovHalf, -Math.PI * 0.5 + fovHalf);
    rCtx.closePath();
    rCtx.fillStyle = 'rgba(56, 228, 255, 0.1)';
    rCtx.fill();

    // Inner range ring (160m) & crosshair gridlines
    rCtx.strokeStyle = 'rgba(253, 230, 138, 0.17)';
    rCtx.lineWidth = 1;
    rCtx.beginPath();
    rCtx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
    rCtx.stroke();

    rCtx.beginPath();
    rCtx.moveTo(cx - r + 5, cy);
    rCtx.lineTo(cx + r - 5, cy);
    rCtx.moveTo(cx, cy - r + 5);
    rCtx.lineTo(cx, cy + r - 5);
    rCtx.stroke();

    // Outer amber bezel (320m boundary)
    rCtx.beginPath();
    rCtx.arc(cx, cy, r, 0, Math.PI * 2);
    rCtx.strokeStyle = 'rgba(253, 230, 138, 0.48)';
    rCtx.lineWidth = 1.5;
    rCtx.stroke();

    // Subtle range caption below radar disc
    rCtx.font = FONT_RADAR;
    rCtx.textAlign = 'center';
    rCtx.textBaseline = 'top';
    rCtx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    rCtx.fillText('320M', cx, cy + r + 4);
  }

  private renderDamagePopups(
    ctx: CanvasRenderingContext2D,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): void {
    if (this.activePopupCount === 0) return;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < this.damagePopups.length; i++) {
      const p = this.damagePopups[i];
      if (!p.active) continue;

      // Single view-space transform + projection (avoids redundant matrixWorldInverse multiply)
      this.projScratch.set(p.worldX, p.worldY, p.worldZ);
      this.projScratch.applyMatrix4(camera.matrixWorldInverse);
      if (this.projScratch.z >= -0.4) continue;

      this.projScratch.applyMatrix4(camera.projectionMatrix);
      if (this.projScratch.z < -1 || this.projScratch.z > 1) continue;

      const t = Math.min(1, p.age / p.lifetime);
      const sx = (this.projScratch.x + 1) * 0.5 * w + p.offsetX;
      const sy = (1 - this.projScratch.y) * 0.5 * h - 12 - t * 44;
      const alpha = t < 0.68 ? 1 : Math.max(0, 1 - (t - 0.68) / 0.32);

      // Subtle pop-in scale punch for Starlight Lance, Meteor, Break & Just Guard reflections
      const popScale =
        p.isCrit && t < 0.16 ? 1.38 - (t / 0.16) * 0.38 : 1.0;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(sx, sy);
      if (popScale !== 1.0) {
        ctx.scale(popScale, popScale);
      }
      ctx.font = p.isCrit ? FONT_POPUP_CRIT : FONT_POPUP_NORMAL;
      ctx.lineWidth = p.isCrit ? 4.0 : 3.2;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(10, 18, 34, 0.92)';

      ctx.strokeText(p.text, 0, 0);
      ctx.fillStyle = p.isCrit ? '#fde047' : '#ffffff';
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
    }
  }

  private renderMiniRadar(
    ctx: CanvasRenderingContext2D,
    w: number,
    playerYaw: number,
    blips: readonly RadarBlipSlot[],
    blipCount: number,
  ): void {
    const r = RADAR_RADIUS_PX;
    const cx = Math.max(r + 12, Math.min(w - r - 12, w - 74));
    const cy = 128;

    ctx.save();

    // Blit pre-rendered static radar disc, FOV wedge, range rings, crosshairs, bezel & caption
    if (this.radarBackdropCanvas) {
      ctx.drawImage(
        this.radarBackdropCanvas,
        cx - (r + RADAR_BACKDROP_PAD),
        cy - (r + RADAR_BACKDROP_PAD),
        RADAR_BACKDROP_W,
        RADAR_BACKDROP_H,
      );
    }

    // Head-up horizontal basis from Three.js YXZ yaw (at yaw=0: forward=(0,-1), right=(1,0))
    const sinY = Math.sin(playerYaw);
    const cosY = Math.cos(playerYaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    const maxPlotR = r - 5;
    const scale = maxPlotR / RADAR_MAX_RANGE_M;

    for (let i = 0; i < blipCount; i++) {
      const b = blips[i];
      const relRight = b.dx * rightX + b.dz * rightZ;
      const relForward = b.dx * fwdX + b.dz * fwdZ;

      let px = relRight * scale;
      let py = -relForward * scale; // Forward = UP (-Y on 2D canvas)
      const plotLen = Math.hypot(px, py);
      if (plotLen > maxPlotR && plotLen > 1e-6) {
        // Clamp out-of-range hostiles cleanly onto the outer radar rim
        const k = maxPlotR / plotLen;
        px *= k;
        py *= k;
      }

      const ex = cx + px;
      const ey = cy + py;
      const fillColor = b.isHardLocked
        ? '#fbbf24'
        : getArchetypeAccentColor(b.archetype);
      const symSize = b.isBoss ? 5.0 : b.isHardLocked ? 4.2 : 3.4;

      ctx.fillStyle = fillColor;
      ctx.strokeStyle = 'rgba(10, 18, 34, 0.92)';
      ctx.lineWidth = 1.2;

      if (b.dy >= RADAR_ALTITUDE_THRESHOLD_M) {
        // Higher than player (+15m or more): upward triangle ▲
        ctx.beginPath();
        ctx.moveTo(ex, ey - symSize);
        ctx.lineTo(ex + symSize * 0.92, ey + symSize * 0.8);
        ctx.lineTo(ex - symSize * 0.92, ey + symSize * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (b.dy <= -RADAR_ALTITUDE_THRESHOLD_M) {
        // Lower than player (-15m or less): downward triangle ▼
        ctx.beginPath();
        ctx.moveTo(ex, ey + symSize);
        ctx.lineTo(ex + symSize * 0.92, ey - symSize * 0.8);
        ctx.lineTo(ex - symSize * 0.92, ey - symSize * 0.8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // Same altitude band: circle ●
        ctx.beginPath();
        ctx.arc(ex, ey, symSize * 0.82, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Center player cyan chevron pointing straight UP (drawn on top of blips)
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx + 4.5, cy + 4.5);
    ctx.lineTo(cx, cy + 2);
    ctx.lineTo(cx - 4.5, cy + 4.5);
    ctx.closePath();
    ctx.fillStyle = '#38e4ff';
    ctx.strokeStyle = 'rgba(10, 18, 34, 0.92)';
    ctx.lineWidth = 1.3;
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  public dispose(): void {
    this.clearPopups();
    this.clear();
    this.radarBackdropCanvas = null;
    this.labelWidthCache.clear();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
