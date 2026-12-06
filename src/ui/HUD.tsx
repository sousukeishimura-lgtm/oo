import { memo } from 'react';
import { FLIGHT_CONFIG, MAGIC_CONFIG } from '../config/constants';
import type { HudSnapshot } from '../types/game';

interface HUDProps {
  hud: HudSnapshot;
  onPause: () => void;
  onRequestPointerLock: () => void;
}

const CARDINAL_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const CHARGE_CIRC = 2 * Math.PI * 26;

const SPEED_LINE_GEOMETRY = Array.from({ length: 24 }, (_, idx) => {
  const angle = idx * 15;
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    angle,
    cos,
    sin,
    baseInnerR: 340 + (idx % 3) * 32,
    x2: 500 + cos * 710,
    y2: 500 + sin * 710,
    strokeWidth: idx % 2 === 0 ? 2.2 : 1.2,
    opacity: idx % 2 === 0 ? 0.85 : 0.45,
  };
});

function getCardinalLabel(deg: number): string {
  const idx = Math.round((deg % 360) / 45) % 8;
  return CARDINAL_DIRS[idx];
}

export const HUD = memo(function HUD({
  hud,
  onPause,
  onRequestPointerLock,
}: HUDProps) {
  const speedInt = Math.round(hud.speed);
  const altInt = Math.round(hud.altitude);
  const hdgInt = Math.round(hud.headingDeg) % 360;
  const pitchInt = Math.round(hud.pitchDeg);

  const isPad = hud.activeInputDevice === 'GAMEPAD';
  const isSpread = hud.loadout.primary === 'SPREAD';
  const isMeteor = hud.loadout.heavy === 'METEOR';
  const isBlink = hud.loadout.mobility === 'BLINK';

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const mpPct = Math.max(0, Math.min(100, (hud.mp / hud.maxMp) * 100));
  const stPct = Math.max(0, Math.min(100, (hud.stamina / hud.maxStamina) * 100));
  const speedBarPct = Math.max(
    0,
    Math.min(100, (hud.speed / FLIGHT_CONFIG.BOOST_SPEED) * 100),
  );

  const reticleSpread =
    (hud.isRolling ? 12 : hud.isBoosting ? 7 : 0) + hud.reticleSpread * 9;

  const primaryMpCost = isSpread
    ? MAGIC_CONFIG.SPREAD_MP_COST
    : MAGIC_CONFIG.BOLT_MP_COST;
  const heavyMpCost = isMeteor
    ? MAGIC_CONFIG.METEOR_MP_COST
    : MAGIC_CONFIG.LANCE_MP_COST;
  const mobilityStCost = isBlink
    ? FLIGHT_CONFIG.BLINK_STAMINA_COST
    : FLIGHT_CONFIG.ROLL_STAMINA_COST;

  const rollReady =
    hud.rollCooldownRemaining <= 0.01 && hud.stamina >= mobilityStCost;
  const primaryReady = hud.boltCooldown <= 0.01 && hud.mp >= primaryMpCost;
  const homingReady =
    hud.homingCooldown <= 0.01 && hud.mp >= MAGIC_CONFIG.HOMING_MP_COST;
  const heavyReady = hud.lanceCooldown <= 0.01 && hud.mp >= heavyMpCost;
  const barrierReady =
    hud.barrierActive ||
    (hud.barrierCooldown <= 0.01 &&
      hud.mp >= MAGIC_CONFIG.BARRIER_ACTIVATE_MP_COST);

  const chargeDashOffset = CHARGE_CIRC * (1 - hud.lanceChargeProgress);

  const isSolarisBoss = hud.bossInfo?.archetype === 'BOSS_SOLARIS';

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
          <g
            stroke={hud.ringBoostTimer > 0 ? '#fde68a' : '#f0f9ff'}
            strokeLinecap="round"
          >
            {SPEED_LINE_GEOMETRY.map((line) => {
              const innerR = line.baseInnerR - hud.speedLineIntensity * 42;
              return (
                <line
                  key={line.angle}
                  x1={500 + line.cos * innerR}
                  y1={500 + line.sin * innerR}
                  x2={line.x2}
                  y2={line.y2}
                  strokeWidth={line.strokeWidth}
                  opacity={line.opacity}
                />
              );
            })}
          </g>
        </svg>
      )}

      {/* Damage Vignette Flash (0.25s smooth decay) */}
      {hud.damageFlashTimer > 0 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            boxShadow: `inset 0 0 96px rgba(239, 68, 68, ${Math.min(1, hud.damageFlashTimer / 0.25) * 0.72})`,
            border: `3px solid rgba(248, 113, 113, ${Math.min(1, hud.damageFlashTimer / 0.25) * 0.8})`,
          }}
        />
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
          <div
            className="absolute top-16 left-1/2 -translate-x-1/2 px-5 py-1.5 border border-red-400/80 text-red-100 text-xs font-bold tracking-[0.28em] uppercase"
            style={{ backgroundColor: 'rgba(127, 29, 29, 0.85)' }}
          >
            AREA BOUNDARY
          </div>
        </div>
      )}

      {/* Top-Center: Compact Compass Strip + Optional Wave 4 Boss HP Bar */}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
        <div
          className="px-4 py-1.5 border border-amber-200/30 flex items-center gap-3 text-xs tracking-[0.18em] text-slate-100 tabular-nums"
          style={{ backgroundColor: 'rgba(11, 20, 38, 0.78)' }}
        >
          <span className="text-amber-300 font-bold">
            {getCardinalLabel(hdgInt)}
          </span>
          <span className="font-mono text-sm font-semibold">
            {String(hdgInt).padStart(3, '0')}&deg;
          </span>
          <span aria-hidden="true" className="text-slate-500">
            /
          </span>
          <span className="text-slate-200 font-mono">
            PITCH {pitchInt >= 0 ? `+${pitchInt}` : pitchInt}&deg;
          </span>
        </div>

        {/* Boss HP Bar (Wave 4 — Arc Witch in NORMAL / Solaris in HARD) */}
        {hud.bossInfo && (
          <div
            className={`w-[380px] max-w-[82vw] px-4 py-2 border ${
              isSolarisBoss ? 'border-amber-300/75' : 'border-fuchsia-300/55'
            }`}
            style={{
              backgroundColor: isSolarisBoss
                ? 'rgba(34, 18, 10, 0.88)'
                : 'rgba(18, 12, 36, 0.86)',
            }}
          >
            <div className="flex items-center justify-between text-[11px] font-bold tracking-[0.2em] uppercase">
              <span
                className={`flex items-center gap-2 ${
                  isSolarisBoss ? 'text-amber-200' : 'text-fuchsia-200'
                }`}
              >
                <span>{hud.bossInfo.name}</span>
                {hud.bossInfo.phase === 2 && (
                  <span
                    className={`px-1.5 py-0.5 text-[9px] border ${
                      isSolarisBoss
                        ? 'bg-orange-500/30 border-amber-300/75 text-amber-100'
                        : 'bg-fuchsia-500/30 border-fuchsia-300/60 text-fuchsia-100'
                    }`}
                  >
                    PHASE II
                  </span>
                )}
                {hud.bossInfo.isStunned && (
                  <span className="px-1.5 py-0.5 text-[9px] bg-amber-400/25 border border-amber-300/70 text-amber-200">
                    STUNNED
                  </span>
                )}
              </span>
              <span className="font-mono text-slate-200 tabular-nums">
                {Math.round(hud.bossInfo.hp)} / {hud.bossInfo.maxHp}
              </span>
            </div>
            <div
              className={`mt-1.5 h-2.5 bg-slate-950/95 border overflow-hidden ${
                isSolarisBoss ? 'border-amber-400/45' : 'border-fuchsia-400/35'
              }`}
            >
              <div
                className="h-full origin-left"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, hud.bossInfo.hp / hud.bossInfo.maxHp))})`,
                  background: isSolarisBoss
                    ? hud.bossInfo.phase === 2
                      ? 'linear-gradient(90deg, #f59e0b 0%, #ef4444 100%)'
                      : 'linear-gradient(90deg, #fbbf24 0%, #f97316 100%)'
                    : hud.bossInfo.phase === 2
                      ? 'linear-gradient(90deg, #c026d3 0%, #f43f5e 100%)'
                      : 'linear-gradient(90deg, #a855f7 0%, #e879f9 100%)',
                }}
              />
            </div>
          </div>
        )}

        {/* Wave 4 Boss Approaching WARNING Banner */}
        {hud.bossWarningTimer > 0 && (
          <div
            className="mt-1 w-[440px] max-w-[88vw] border-y-2 border-red-400/90 overflow-hidden shadow-[0_0_24px_rgba(239,68,68,0.45)]"
            style={{ backgroundColor: 'rgba(69, 10, 18, 0.9)' }}
            role="status"
          >
            <div
              className="h-1.5 w-full"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(-45deg, #f87171 0 10px, rgba(69, 10, 18, 0.9) 10px 20px)',
              }}
            />
            <div className="px-5 py-2 text-center">
              <div className="text-[10px] font-bold tracking-[0.34em] text-red-300 uppercase">
                HIGH-ENERGY ARCANE SIGNATURE DETECTED
              </div>
              <div className="mt-0.5 text-sm md:text-base font-extrabold tracking-[0.18em] text-white uppercase">
                WARNING &mdash; {hud.bossWarningName} APPROACHING
              </div>
            </div>
            <div
              className="h-1.5 w-full"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(-45deg, #f87171 0 10px, rgba(69, 10, 18, 0.9) 10px 20px)',
              }}
            />
          </div>
        )}
      </div>

      {/* Top-Right Combat Cluster: Wave, Remaining Enemies, Score, Combo, Pause */}
      <div className="fixed top-4 right-5 flex items-start gap-2.5 pointer-events-auto">
        <div
          className="px-3.5 py-1.5 border border-amber-200/35 text-right pointer-events-none tabular-nums"
          style={{ backgroundColor: 'rgba(11, 20, 38, 0.82)' }}
        >
          <div className="flex items-center justify-end gap-3 text-[11px] font-bold tracking-[0.18em] uppercase">
            <span className="text-amber-300">
              WAVE {hud.wave} / {hud.maxWaves}
            </span>
            <span className="text-slate-400">|</span>
            <span className="text-sky-200">HOSTILES {hud.enemiesRemaining}</span>
          </div>
          <div className="mt-0.5 flex items-baseline justify-end gap-2.5">
            {hud.combo >= 2 && (
              <span className="text-xs font-extrabold tracking-wider text-amber-300">
                {hud.combo}x COMBO
              </span>
            )}
            <span className="text-base font-mono font-bold text-white">
              {hud.score.toLocaleString()}
            </span>
          </div>
        </div>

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
          <svg
            viewBox="0 0 24 24"
            className="w-4 h-4"
            fill="currentColor"
            aria-hidden="true"
          >
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
        </button>
      </div>

      {/* Exact Center Astrolabe Reticle + Hit Marker + Heavy Charge Arc + Barrier Halo */}
      <div
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      >
        <svg viewBox="0 0 80 80" className="w-20 h-20 overflow-visible">
          {/* Barrier active outer halo */}
          {hud.barrierActive && (
            <circle
              cx="40"
              cy="40"
              r="32"
              fill="none"
              stroke={hud.barrierJustGuardWindow ? '#fde047' : '#38e4ff'}
              strokeWidth={hud.barrierJustGuardWindow ? '2.8' : '1.8'}
              strokeDasharray="8 5"
            />
          )}

          {/* Heavy Spell Charge Progress Ring (Gold for Lance, Flame Orange for Meteor) */}
          {hud.lanceChargeProgress > 0.01 && (
            <>
              <circle
                cx="40"
                cy="40"
                r="26"
                fill="none"
                stroke="rgba(10, 18, 34, 0.78)"
                strokeWidth="4.5"
              />
              <circle
                cx="40"
                cy="40"
                r="26"
                fill="none"
                stroke={isMeteor ? '#fb923c' : '#fde047'}
                strokeWidth="2.6"
                strokeDasharray={CHARGE_CIRC}
                strokeDashoffset={chargeDashOffset}
                transform="rotate(-90 40 40)"
              />
            </>
          )}

          {/* Dark contrast outer strokes */}
          <circle
            cx="40"
            cy="40"
            r={16 + reticleSpread * 0.45}
            fill="none"
            stroke="rgba(10, 18, 34, 0.78)"
            strokeWidth="3.2"
          />
          <line
            x1="40"
            y1={14 - reticleSpread}
            x2="40"
            y2={22 - reticleSpread * 0.4}
            stroke="rgba(10, 18, 34, 0.82)"
            strokeWidth="3.6"
          />
          <line
            x1="40"
            y1={58 + reticleSpread * 0.4}
            x2="40"
            y2={66 + reticleSpread}
            stroke="rgba(10, 18, 34, 0.82)"
            strokeWidth="3.6"
          />
          <line
            x1={14 - reticleSpread}
            y1="40"
            x2={22 - reticleSpread * 0.4}
            y2="40"
            stroke="rgba(10, 18, 34, 0.82)"
            strokeWidth="3.6"
          />
          <line
            x1={58 + reticleSpread * 0.4}
            y1="40"
            x2={66 + reticleSpread}
            y2="40"
            stroke="rgba(10, 18, 34, 0.82)"
            strokeWidth="3.6"
          />

          {/* Crisp luminous inner lines */}
          <circle
            cx="40"
            cy="40"
            r={16 + reticleSpread * 0.45}
            fill="none"
            stroke={
              hud.hardLockEnemyId !== null
                ? '#fbbf24'
                : hud.softLockEnemyId !== null
                  ? '#38e4ff'
                  : hud.ringBoostTimer > 0
                    ? '#fbbf24'
                    : '#e0f2fe'
            }
            strokeWidth="1.35"
          />
          <line
            x1="40"
            y1={14 - reticleSpread}
            x2="40"
            y2={22 - reticleSpread * 0.4}
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          <line
            x1="40"
            y1={58 + reticleSpread * 0.4}
            x2="40"
            y2={66 + reticleSpread}
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          <line
            x1={14 - reticleSpread}
            y1="40"
            x2={22 - reticleSpread * 0.4}
            y2="40"
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          <line
            x1={58 + reticleSpread * 0.4}
            y1="40"
            x2={66 + reticleSpread}
            y2="40"
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          <circle
            cx="40"
            cy="40"
            r="2.2"
            fill="#38e4ff"
            stroke="#0f172a"
            strokeWidth="1.2"
          />

          {/* Hit Marker X-ticks */}
          {hud.hitMarkerTimer > 0 && (
            <g stroke="#fde047" strokeWidth="2.2" strokeLinecap="round">
              <line x1="27" y1="27" x2="33" y2="33" />
              <line x1="53" y1="27" x2="47" y2="33" />
              <line x1="27" y1="53" x2="33" y2="47" />
              <line x1="53" y1="53" x2="47" y2="47" />
            </g>
          )}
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
                Wave {hud.wave} Engaging
              </div>
            )}
          </div>
        </div>
      )}

      {/* Wave Clear Banner */}
      {hud.gameState === 'WAVE_CLEAR' && (
        <div className="fixed inset-0 flex items-center justify-center pointer-events-none">
          <div
            className="px-8 py-5 border border-amber-300/70 text-center"
            style={{ backgroundColor: 'rgba(11, 20, 38, 0.88)' }}
          >
            <div className="text-xs font-bold tracking-[0.26em] text-emerald-300 uppercase">
              HP RESTORED +35
            </div>
            <div className="mt-1 text-3xl md:text-4xl font-extrabold tracking-[0.12em] text-amber-300 uppercase">
              WAVE {hud.wave} CLEAR
            </div>
            <div className="mt-2 text-xs font-mono tracking-[0.2em] text-slate-200 uppercase tabular-nums">
              NEXT WAVE IN {Math.max(1, Math.ceil(hud.waveClearTimer))}s
            </div>
          </div>
        </div>
      )}

      {/* Just Guard Banner */}
      {hud.justGuardBannerTimer > 0 && hud.gameState === 'PLAYING' && (
        <div className="fixed top-[28%] left-1/2 -translate-x-1/2 text-center pointer-events-none">
          <div
            className="px-5 py-1.5 border border-amber-300 text-xs font-extrabold tracking-[0.26em] text-amber-200 uppercase shadow-lg"
            style={{ backgroundColor: 'rgba(120, 53, 15, 0.86)' }}
          >
            JUST GUARD! +35 MP · REFLECT
          </div>
        </div>
      )}

      {/* Ring Boost Notification Banner */}
      {hud.ringBoostTimer > 0 &&
        hud.justGuardBannerTimer <= 0 &&
        hud.gameState === 'PLAYING' && (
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

      {/* Bottom Center Vital Gauges (HP / MP / ST) + 4-Spell Ability Deck */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 w-[420px] max-w-[94vw] flex flex-col gap-1.5">
        {hud.gameState === 'PLAYING' && !hud.pointerLocked && !isPad && (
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
          className="px-4 py-2.5 border border-amber-200/35 flex flex-col gap-1.5"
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

          {/* 4-Spell Ability Deck (Loadout- & Device-Reactive) */}
          <div className="pt-2 mt-0.5 border-t border-slate-600/45 grid grid-cols-4 gap-1.5 text-[10px] tabular-nums">
            {/* 1. Primary: Magic Bolt or Stardust Spread */}
            <div
              className={`px-2 py-1.5 border flex flex-col justify-between ${
                primaryReady
                  ? isSpread
                    ? 'border-cyan-300/65 text-slate-100'
                    : 'border-sky-300/55 text-slate-100'
                  : 'border-slate-700/70 text-slate-500'
              }`}
              style={{ backgroundColor: 'rgba(15, 28, 52, 0.72)' }}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-sky-300">
                  {isPad ? 'RT' : 'LMB'}
                </span>
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  {isSpread ? (
                    <path d="M2 14 L14 2 M2 14 L14 8 M2 14 L8 2" />
                  ) : (
                    <path d="M2 14 L14 2 M9 2 L14 2 L14 7" />
                  )}
                </svg>
              </div>
              <div className="mt-1 font-semibold tracking-wide truncate">
                {isSpread ? 'Spread' : 'Bolt'}
              </div>
              <div className="text-[9px] text-slate-400">{primaryMpCost} MP</div>
            </div>

            {/* 2. Homing Missiles */}
            <div
              className={`px-2 py-1.5 border flex flex-col justify-between ${
                homingReady
                  ? 'border-violet-300/60 text-slate-100'
                  : 'border-slate-700/70 text-slate-500'
              }`}
              style={{ backgroundColor: 'rgba(15, 28, 52, 0.72)' }}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-violet-300">
                  {isPad ? 'X' : 'F/1'}
                </span>
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <circle cx="8" cy="8" r="5" />
                  <circle cx="8" cy="8" r="1.5" fill="currentColor" />
                </svg>
              </div>
              <div className="mt-1 font-semibold tracking-wide truncate">Homing</div>
              <div className="text-[9px] font-mono text-violet-200/90">
                {hud.homingCooldown > 0.05
                  ? `${hud.homingCooldown.toFixed(1)}s`
                  : `${MAGIC_CONFIG.HOMING_MP_COST} MP`}
              </div>
            </div>

            {/* 3. Heavy: Starlight Lance or Meteor Flare */}
            <div
              className={`px-2 py-1.5 border flex flex-col justify-between ${
                hud.lanceChargeProgress > 0
                  ? isMeteor
                    ? 'border-orange-400 text-orange-100'
                    : 'border-amber-300 text-amber-100'
                  : heavyReady
                    ? isMeteor
                      ? 'border-orange-300/60 text-slate-100'
                      : 'border-amber-300/55 text-slate-100'
                    : 'border-slate-700/70 text-slate-500'
              }`}
              style={{ backgroundColor: 'rgba(15, 28, 52, 0.72)' }}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`font-mono font-bold ${
                    isMeteor ? 'text-orange-300' : 'text-amber-300'
                  }`}
                >
                  {isPad ? 'Y' : 'R/2'}
                </span>
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  {isMeteor ? (
                    <>
                      <circle cx="8" cy="8" r="4" />
                      <path d="M8 1 L8 3 M8 13 L8 15 M1 8 L3 8 M13 8 L15 8" />
                    </>
                  ) : (
                    <path d="M1 8 L15 8 M11 4 L15 8 L11 12" />
                  )}
                </svg>
              </div>
              <div className="mt-1 font-semibold tracking-wide truncate">
                {isMeteor ? 'Meteor' : 'Lance'}
              </div>
              <div
                className={`text-[9px] font-mono ${
                  isMeteor ? 'text-orange-200/90' : 'text-amber-200/90'
                }`}
              >
                {hud.lanceChargeProgress > 0
                  ? `${Math.round(hud.lanceChargeProgress * 100)}%`
                  : hud.lanceCooldown > 0.05
                    ? `${hud.lanceCooldown.toFixed(1)}s`
                    : `${heavyMpCost} MP`}
              </div>
            </div>

            {/* 4. Aegis Barrier */}
            <div
              className={`px-2 py-1.5 border flex flex-col justify-between ${
                hud.barrierActive
                  ? 'border-cyan-300 text-cyan-100'
                  : barrierReady
                    ? 'border-cyan-300/55 text-slate-100'
                    : 'border-slate-700/70 text-slate-500'
              }`}
              style={{ backgroundColor: 'rgba(15, 28, 52, 0.72)' }}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-cyan-300">
                  {isPad ? 'LT' : 'RMB'}
                </span>
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d="M8 2 L13 4.5 L12 10.5 L8 14 L4 10.5 L3 4.5 Z" />
                </svg>
              </div>
              <div className="mt-1 font-semibold tracking-wide truncate">
                {hud.barrierActive ? 'GUARD' : 'Barrier'}
              </div>
              <div className="text-[9px] font-mono text-cyan-200/90">
                {hud.barrierActive
                  ? hud.barrierJustGuardWindow
                    ? 'JUST!'
                    : 'ACTIVE'
                  : hud.barrierCooldown > 0.05
                    ? `${hud.barrierCooldown.toFixed(1)}s`
                    : '8 MP'}
              </div>
            </div>
          </div>

          {/* Compact Maneuver & Lock Strip */}
          <div className="pt-1.5 border-t border-slate-700/60 flex items-center justify-between text-[10px] tracking-wider text-slate-300 tabular-nums">
            <span>
              [{isPad ? 'L3' : 'Shift'}]{' '}
              <strong className={hud.isBoosting ? 'text-amber-300' : 'text-slate-100'}>
                {hud.isBoosting ? 'BOOST' : 'Ready'}
              </strong>
            </span>
            <span>
              [{isPad ? 'LB/RB' : 'Q/E'}]{' '}
              <strong className={rollReady ? 'text-sky-300' : 'text-amber-300'}>
                {hud.isInvulnerable
                  ? isBlink
                    ? 'BLINK'
                    : 'EVADE'
                  : hud.rollCooldownRemaining > 0.01
                    ? `${hud.rollCooldownRemaining.toFixed(1)}s`
                    : isBlink
                      ? 'Blink'
                      : 'Roll'}
              </strong>
            </span>
            <span>
              [{isPad ? 'R3' : 'Tab'}]{' '}
              <strong
                className={
                  hud.hardLockEnemyId !== null ? 'text-amber-300' : 'text-slate-200'
                }
              >
                {hud.hardLockEnemyId !== null ? 'LOCKED' : 'Lock'}
              </strong>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});
