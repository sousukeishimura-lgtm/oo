import { FLIGHT_CONFIG } from '../config/constants';
import type { HudSnapshot } from '../types/game';

interface HUDProps {
  hud: HudSnapshot;
  onPause: () => void;
  onRequestPointerLock: () => void;
}

const SPEED_LINE_ANGLES = [
  0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, 195, 210, 225, 240,
  255, 270, 285, 300, 315, 330, 345,
];

function getCardinalLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((deg % 360) / 45)) % 8;
  return dirs[idx];
}

export function HUD({ hud, onPause, onRequestPointerLock }: HUDProps) {
  const speedInt = Math.round(hud.speed);
  const altInt = Math.round(hud.altitude);
  const hdgInt = Math.round(hud.headingDeg) % 360;
  const pitchInt = Math.round(hud.pitchDeg);

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const mpPct = Math.max(0, Math.min(100, (hud.mp / hud.maxMp) * 100));
  const stPct = Math.max(0, Math.min(100, (hud.stamina / hud.maxStamina) * 100));
  const speedBarPct = Math.max(
    0,
    Math.min(100, (hud.speed / FLIGHT_CONFIG.BOOST_SPEED) * 100),
  );

  const reticleSpread = hud.isRolling ? 12 : hud.isBoosting ? 7 : 0;
  const rollReady = hud.rollCooldownRemaining <= 0.01 && hud.stamina >= FLIGHT_CONFIG.ROLL_STAMINA_COST;

  return (
    <div className="fixed inset-0 z-10 pointer-events-none select-none overflow-hidden">
      {/* Radial Speed Lines when velocity > 55 m/s */}
      {hud.speedLineIntensity > 0.02 && (
        <svg
          viewBox="0 0 1000 1000"
          preserveAspectRatio="none"
          className="fixed inset-0 w-full h-full pointer-events-none"
          style={{ opacity: hud.speedLineIntensity * 0.52 }}
          aria-hidden="true"
        >
          <g stroke={hud.ringBoostTimer > 0 ? '#fde68a' : '#f0f9ff'} strokeLinecap="round">
            {SPEED_LINE_ANGLES.map((angle, idx) => {
              const rad = (angle * Math.PI) / 180;
              const innerR = 340 + (idx % 3) * 32 - hud.speedLineIntensity * 42;
              const outerR = 710;
              const x1 = 500 + Math.cos(rad) * innerR;
              const y1 = 500 + Math.sin(rad) * innerR;
              const x2 = 500 + Math.cos(rad) * outerR;
              const y2 = 500 + Math.sin(rad) * outerR;
              return (
                <line
                  key={angle}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  strokeWidth={idx % 2 === 0 ? 2.2 : 1.2}
                  opacity={idx % 2 === 0 ? 0.85 : 0.45}
                />
              );
            })}
          </g>
        </svg>
      )}

      {/* Arena Boundary Warning Frame */}
      {hud.boundaryWarning && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-150"
          style={{
            boxShadow: `inset 0 0 ${Math.round(36 + hud.boundaryProximity * 58)}px rgba(239, 68, 68, ${0.45 + hud.boundaryProximity * 0.4})`,
            border: '3px solid rgba(248, 113, 113, 0.85)',
          }}
        >
          <div className="absolute top-16 left-1/2 -translate-x-1/2 px-5 py-1.5 border border-red-400/80 text-red-100 text-xs font-bold tracking-[0.28em] uppercase"
            style={{ backgroundColor: 'rgba(127, 29, 29, 0.85)' }}
          >
            AREA BOUNDARY
          </div>
        </div>
      )}

      {/* Top Bar: Compact Compass Strip (top-center) & Pause Button (top-right) */}
      <div
        className="fixed top-4 left-1/2 -translate-x-1/2 px-4 py-1.5 border border-amber-200/30 flex items-center gap-3 text-xs tracking-[0.18em] text-slate-100 tabular-nums"
        style={{ backgroundColor: 'rgba(11, 20, 38, 0.78)' }}
      >
        <span className="text-amber-300 font-bold">{getCardinalLabel(hdgInt)}</span>
        <span className="font-mono text-sm font-semibold">{String(hdgInt).padStart(3, '0')}&deg;</span>
        <span aria-hidden="true" className="text-slate-500">/</span>
        <span className="text-slate-200 font-mono">PITCH {pitchInt >= 0 ? `+${pitchInt}` : pitchInt}&deg;</span>
      </div>

      <div className="fixed top-4 right-5 flex items-center gap-3 pointer-events-auto">
        {hud.ringsPassed > 0 && (
          <div
            className="px-3 py-1.5 border border-amber-300/40 text-right pointer-events-none"
            style={{ backgroundColor: 'rgba(11, 20, 38, 0.78)' }}
          >
            <div className="text-[10px] tracking-[0.2em] text-amber-200/90 uppercase leading-none">
              Rings
            </div>
            <div className="text-lg font-bold text-amber-300 tabular-nums leading-tight">
              {hud.ringsPassed}
            </div>
          </div>
        )}

        <button
          type="button"
          tabIndex={-1}
          aria-label="Pause Game"
          onClick={(e) => {
            e.currentTarget.blur();
            onPause();
          }}
          className="w-10 h-10 flex items-center justify-center border border-amber-300/45 text-slate-100 hover:text-amber-200 hover:border-amber-300 transition-colors cursor-pointer"
          style={{ backgroundColor: 'rgba(12, 22, 42, 0.84)' }}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor" aria-hidden="true">
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
        </button>
      </div>

      {/* Exact Center Astrolabe Reticle with dark contrast halo */}
      <div
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      >
        <svg viewBox="0 0 80 80" className="w-16 h-16 overflow-visible">
          {/* Dark contrast outer strokes */}
          <circle
            cx="40"
            cy="40"
            r={16 + reticleSpread * 0.45}
            fill="none"
            stroke="rgba(10, 18, 34, 0.78)"
            strokeWidth="3.2"
          />
          <line x1="40" y1={14 - reticleSpread} x2="40" y2={22 - reticleSpread * 0.4} stroke="rgba(10, 18, 34, 0.82)" strokeWidth="3.6" />
          <line x1="40" y1={58 + reticleSpread * 0.4} x2="40" y2={66 + reticleSpread} stroke="rgba(10, 18, 34, 0.82)" strokeWidth="3.6" />
          <line x1={14 - reticleSpread} y1="40" x2={22 - reticleSpread * 0.4} y2="40" stroke="rgba(10, 18, 34, 0.82)" strokeWidth="3.6" />
          <line x1={58 + reticleSpread * 0.4} y1="40" x2={66 + reticleSpread} y2="40" stroke="rgba(10, 18, 34, 0.82)" strokeWidth="3.6" />

          {/* Crisp luminous inner lines */}
          <circle
            cx="40"
            cy="40"
            r={16 + reticleSpread * 0.45}
            fill="none"
            stroke={hud.ringBoostTimer > 0 ? '#fbbf24' : '#e0f2fe'}
            strokeWidth="1.35"
          />
          <line x1="40" y1={14 - reticleSpread} x2="40" y2={22 - reticleSpread * 0.4} stroke="#ffffff" strokeWidth="1.6" />
          <line x1="40" y1={58 + reticleSpread * 0.4} x2="40" y2={66 + reticleSpread} stroke="#ffffff" strokeWidth="1.6" />
          <line x1={14 - reticleSpread} y1="40" x2={22 - reticleSpread * 0.4} y2="40" stroke="#ffffff" strokeWidth="1.6" />
          <line x1={58 + reticleSpread * 0.4} y1="40" x2={66 + reticleSpread} y2="40" stroke="#ffffff" strokeWidth="1.6" />
          <circle cx="40" cy="40" r="2.2" fill="#38e4ff" stroke="#0f172a" strokeWidth="1.2" />
        </svg>
      </div>

      {/* Countdown / FLY! Banner */}
      {hud.countdownText && (
        <div className="fixed inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <div
              className={`font-extrabold tracking-[0.14em] tabular-nums hud-stroke ${
                hud.countdownText === 'FLY!'
                  ? 'text-6xl md:text-7xl text-amber-300'
                  : 'text-7xl md:text-8xl text-white'
              }`}
            >
              {hud.countdownText}
            </div>
            {hud.gameState === 'COUNTDOWN' && (
              <div
                className="mt-3 inline-block px-4 py-1 border border-amber-200/35 text-xs font-semibold tracking-[0.26em] text-sky-100 uppercase"
                style={{ backgroundColor: 'rgba(11, 20, 38, 0.82)' }}
              >
                Preparing Aether Broom
              </div>
            )}
          </div>
        </div>
      )}

      {/* Ring Boost Notification Banner */}
      {hud.ringBoostTimer > 0 && hud.gameState === 'PLAYING' && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 text-center pointer-events-none">
          <div
            className="px-4 py-1 border border-amber-300/60 text-xs font-bold tracking-[0.26em] text-amber-200 uppercase"
            style={{ backgroundColor: 'rgba(11, 20, 38, 0.85)' }}
          >
            RING BOOST · STAMINA FULL
          </div>
        </div>
      )}

      {/* Left Flight Instrument: SPD */}
      <div
        className="fixed left-6 top-1/2 -translate-y-1/2 px-3 py-3 border border-amber-200/25 flex items-center gap-3"
        style={{ backgroundColor: 'rgba(11, 20, 38, 0.72)' }}
      >
        <div className="w-1.5 h-32 bg-slate-950/90 border border-slate-500/35 relative overflow-hidden">
          <div
            className="absolute bottom-0 left-0 right-0 origin-bottom"
            style={{
              height: '100%',
              transform: `scaleY(${speedBarPct / 100})`,
              backgroundColor:
                hud.ringBoostTimer > 0
                  ? '#fbbf24'
                  : hud.isBoosting
                    ? '#38e4ff'
                    : '#7dd3fc',
            }}
          />
        </div>
        <div className="min-w-[54px]">
          <div className="text-[10px] font-semibold tracking-[0.24em] text-sky-300 uppercase">
            SPD
          </div>
          <div className="text-3xl font-bold text-white tabular-nums leading-none mt-1">
            {speedInt}
          </div>
          <div className="text-[11px] font-mono text-slate-300 mt-1">m/s</div>
        </div>
      </div>

      {/* Right Flight Instrument: ALT */}
      <div
        className="fixed right-6 top-1/2 -translate-y-1/2 px-3 py-3 border border-amber-200/25 flex items-center gap-3"
        style={{ backgroundColor: 'rgba(11, 20, 38, 0.72)' }}
      >
        <div className="text-right min-w-[54px]">
          <div className="text-[10px] font-semibold tracking-[0.24em] text-amber-300 uppercase">
            ALT
          </div>
          <div className="text-3xl font-bold text-white tabular-nums leading-none mt-1">
            {altInt}
          </div>
          <div className="text-[11px] font-mono text-slate-300 mt-1">m</div>
        </div>
        <div className="w-1.5 h-32 bg-slate-950/90 border border-slate-500/35 relative overflow-hidden">
          <div
            className="absolute bottom-0 left-0 right-0 origin-bottom"
            style={{
              height: '100%',
              transform: `scaleY(${Math.max(0, Math.min(1, (hud.altitude - 25) / 335))})`,
              backgroundColor: '#e6bc5c',
            }}
          />
        </div>
      </div>

      {/* Bottom Center Vital Gauges (HP / MP / ST) & Maneuver Status */}
      <div className="fixed bottom-5 left-1/2 -translate-x-1/2 w-[356px] max-w-[92vw] flex flex-col gap-1.5">
        {hud.gameState === 'PLAYING' && !hud.pointerLocked && (
          <div className="flex justify-center pointer-events-auto">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onRequestPointerLock();
              }}
              className="px-3.5 py-1 text-xs font-medium tracking-wider text-amber-100 border border-amber-300/50 hover:border-amber-300 cursor-pointer transition-colors"
              style={{ backgroundColor: 'rgba(11, 20, 38, 0.86)' }}
            >
              Click Sky to Lock Mouse Aim
            </button>
          </div>
        )}

        <div
          className="px-4 py-3 border border-amber-200/35 flex flex-col gap-2"
          style={{ backgroundColor: 'rgba(11, 20, 38, 0.84)' }}
        >
          {/* HP Bar */}
          <div className="flex items-center gap-3">
            <span className="w-7 text-[11px] font-bold tracking-wider text-emerald-300">
              HP
            </span>
            <div className="flex-1 h-2 bg-slate-950/95 border border-slate-600/40 overflow-hidden">
              <div
                className="h-full origin-left"
                style={{
                  transform: `scaleX(${hpPct / 100})`,
                  backgroundColor: hpPct > 35 ? '#34d399' : '#f87171',
                }}
              />
            </div>
            <span className="w-8 text-right text-xs font-mono font-semibold text-slate-100 tabular-nums">
              {Math.round(hud.hp)}
            </span>
          </div>

          {/* MP Bar */}
          <div className="flex items-center gap-3">
            <span className="w-7 text-[11px] font-bold tracking-wider text-sky-300">
              MP
            </span>
            <div className="flex-1 h-2 bg-slate-950/95 border border-slate-600/40 overflow-hidden">
              <div
                className="h-full origin-left"
                style={{
                  transform: `scaleX(${mpPct / 100})`,
                  backgroundColor: '#38bdf8',
                }}
              />
            </div>
            <span className="w-8 text-right text-xs font-mono font-semibold text-slate-100 tabular-nums">
              {Math.round(hud.mp)}
            </span>
          </div>

          {/* Stamina Bar */}
          <div className="flex items-center gap-3">
            <span className="w-7 text-[11px] font-bold tracking-wider text-amber-300">
              ST
            </span>
            <div className="flex-1 h-2 bg-slate-950/95 border border-slate-600/40 overflow-hidden">
              <div
                className="h-full origin-left"
                style={{
                  transform: `scaleX(${stPct / 100})`,
                  backgroundColor: hud.isBoosting ? '#fde047' : '#f59e0b',
                }}
              />
            </div>
            <span className="w-8 text-right text-xs font-mono font-semibold text-slate-100 tabular-nums">
              {Math.round(hud.stamina)}
            </span>
          </div>

          {/* Integrated Live Flight Maneuver Status Row */}
          <div className="pt-2 mt-0.5 border-t border-slate-600/45 flex items-center justify-between text-[11px] tracking-wider text-slate-300 tabular-nums">
            <span>
              [Shift] Boost{' '}
              <strong className={hud.isBoosting ? 'text-amber-300' : 'text-slate-100'}>
                {hud.isBoosting ? 'ACTIVE' : 'READY'}
              </strong>
            </span>
            <span>
              [Q/E] Barrel Roll{' '}
              <strong className={rollReady ? 'text-sky-300' : 'text-amber-300'}>
                {hud.isRolling
                  ? 'EVADE'
                  : hud.rollCooldownRemaining > 0.01
                    ? `${hud.rollCooldownRemaining.toFixed(1)}s`
                    : 'READY'}
              </strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
