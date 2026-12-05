import type { ProjectedEnemyMarker } from '../types/game';

function getArchetypeLabel(archetype: ProjectedEnemyMarker['archetype']): string {
  if (archetype === 'BOSS') return 'ARC WITCH';
  if (archetype === 'SNIPER') return 'SNIPER';
  return 'SCOUT';
}

/**
 * Dedicated 60FPS 2D Canvas overlay for 3D->2D enemy target brackets,
 * first-order lead prediction reticles, and off-screen directional arrows.
 * Runs synchronously after WebGL render every frame with zero React re-renders.
 */
export class TargetOverlayRenderer {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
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
    this.resize(container.clientWidth, container.clientHeight);
  }

  public resize(width: number, height: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
  }

  public clear(): void {
    if (!this.ctx) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  public render(
    markers: readonly ProjectedEnemyMarker[],
    count: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    if (count <= 0) return;

    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = w * 0.43;
    const ry = h * 0.41;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < count; i++) {
      const m = markers[i];

      if (m.onScreen && m.inFront) {
        const x = m.screenX * w;
        const y = m.screenY * h;
        const color = m.isHardLocked
          ? '#fbbf24'
          : m.isSoftLocked
            ? '#38e4ff'
            : m.archetype === 'BOSS'
              ? '#e879f9'
              : '#f87171';
        const half =
          m.archetype === 'BOSS' ? 34 : m.isHardLocked ? 26 : 21;
        const corner = Math.round(half * 0.44);

        // 1. Lead prediction reticle + subtle connector line (drawn underneath bracket)
        if (m.leadScreenX !== null && m.leadScreenY !== null) {
          const lx = m.leadScreenX * w;
          const ly = m.leadScreenY * h;
          const leadColor = m.isHardLocked ? '#fbbf24' : '#38e4ff';

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(10, 18, 34, 0.72)';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(lx, ly);
          ctx.stroke();

          ctx.strokeStyle = leadColor;
          ctx.globalAlpha = 0.65;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(lx, ly);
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

        // 2. Four-corner target bracket (dark outer halo + crisp inner line)
        const drawCorners = (): void => {
          ctx.beginPath();
          // Top-left
          ctx.moveTo(x - half, y - half + corner);
          ctx.lineTo(x - half, y - half);
          ctx.lineTo(x - half + corner, y - half);
          // Top-right
          ctx.moveTo(x + half - corner, y - half);
          ctx.lineTo(x + half, y - half);
          ctx.lineTo(x + half, y - half + corner);
          // Bottom-right
          ctx.moveTo(x + half, y + half - corner);
          ctx.lineTo(x + half, y + half);
          ctx.lineTo(x + half - corner, y + half);
          // Bottom-left
          ctx.moveTo(x - half + corner, y + half);
          ctx.lineTo(x - half, y + half);
          ctx.lineTo(x - half, y + half - corner);
        };

        drawCorners();
        ctx.strokeStyle = 'rgba(10, 18, 34, 0.85)';
        ctx.lineWidth = 4.2;
        ctx.stroke();

        drawCorners();
        ctx.strokeStyle = color;
        ctx.lineWidth = m.isHardLocked ? 2.4 : 1.8;
        ctx.stroke();

        // Hard-lock inner dashed diamond
        if (m.isHardLocked) {
          ctx.save();
          ctx.setLineDash([4, 4]);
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

        // 3. Top Archetype + Status label pill-free dark plate
        let label = getArchetypeLabel(m.archetype);
        if (m.isHardLocked) label += ' · LOCK';
        if (m.isStunned) label += ' · STUN';
        if (m.isTelegraphing) label += ' !';

        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const textW = ctx.measureText(label).width;
        const plateW = textW + 10;
        const plateH = 15;
        const plateY = y - half - 13;

        ctx.fillStyle = 'rgba(10, 18, 34, 0.82)';
        ctx.fillRect(x - plateW * 0.5, plateY - plateH * 0.5, plateW, plateH);
        ctx.fillStyle = m.isTelegraphing ? '#fca5a5' : color;
        ctx.fillText(label, x, plateY + 0.5);

        // 4. Bottom compact HP bar & distance readout
        const barW = m.archetype === 'BOSS' ? 62 : 48;
        const barH = 4;
        const barY = y + half + 7;
        const hpRatio = m.maxHp > 0 ? Math.max(0, Math.min(1, m.hp / m.maxHp)) : 0;

        ctx.fillStyle = 'rgba(2, 6, 23, 0.9)';
        ctx.fillRect(x - barW * 0.5 - 1, barY - 1, barW + 2, barH + 2);
        ctx.fillStyle = m.archetype === 'BOSS' ? '#e879f9' : '#f87171';
        ctx.fillRect(x - barW * 0.5, barY, barW * hpRatio, barH);

        const distText = `${Math.round(m.distance)}m`;
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = 'rgba(10, 18, 34, 0.9)';
        ctx.strokeText(distText, x, barY + 13);
        ctx.fillStyle = '#f1f5f9';
        ctx.fillText(distText, x, barY + 13);
      } else {
        // Off-screen directional arrow on elliptical perimeter
        const ax = cx + Math.cos(m.offscreenAngleRad) * rx;
        const ay = cy + Math.sin(m.offscreenAngleRad) * ry;
        const arrowSize = m.archetype === 'BOSS' ? 14 : 10;
        const arrowFill =
          m.archetype === 'BOSS'
            ? '#e879f9'
            : m.isHardLocked
              ? '#fbbf24'
              : '#f87171';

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
  }

  public dispose(): void {
    this.clear();
    if (this.canvas.parentElement === this.container) {
      this.container.removeChild(this.canvas);
    }
  }
}
