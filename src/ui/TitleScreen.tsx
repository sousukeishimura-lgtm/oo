import { useEffect } from 'react';
import type {
  DifficultyLevel,
  DifficultyRecord,
  GameSettings,
  QualityPreset,
} from '../types/game';

interface TitleScreenProps {
  settings: GameSettings;
  record: DifficultyRecord;
  onStart: () => void;
  onUpdateQuality: (quality: QualityPreset) => void;
  onUpdateDifficulty: (difficulty: DifficultyLevel) => void;
}

function formatBestTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--:--';
  const clamped = Math.max(0, Math.floor(sec));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function TitleScreen({
  settings,
  record,
  onStart,
  onUpdateQuality,
  onUpdateDifficulty,
}: TitleScreenProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        onStart();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onStart]);

  return (
    <div
      className="fixed inset-0 z-20 flex flex-col justify-between p-8 md:p-12 pointer-events-none"
      style={{
        background:
          'linear-gradient(105deg, rgba(11, 22, 44, 0.78) 0%, rgba(11, 22, 44, 0.42) 42%, rgba(11, 22, 44, 0.04) 74%, rgba(11, 22, 44, 0.0) 100%)',
      }}
    >
      {/* Top left quiet wordmark spacer */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium tracking-[0.22em] text-amber-200/85 uppercase hud-text-shadow">
          Sky Citadel Aerial Combat
        </span>
      </div>

      {/* Main Title Lockup in left negative sky space so the orbiting tower stays unobstructed */}
      <div className="max-w-xl pointer-events-auto">
        {/* Custom Arcane Winged Broom SVG Crest */}
        <svg
          viewBox="0 0 360 76"
          className="w-72 md:w-80 h-auto mb-3 drop-shadow-[0_4px_14px_rgba(8,15,30,0.65)]"
          aria-hidden="true"
        >
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="38" cy="38" r="26" stroke="#e6bc5c" strokeWidth="1.75" opacity="0.9" />
            <circle cx="38" cy="38" r="18" stroke="#38e4ff" strokeWidth="1.25" strokeDasharray="4 4" opacity="0.85" />
            <path d="M12 52 L64 24" stroke="#f8fafc" strokeWidth="2.4" />
            <path d="M56 20 L68 22 L62 32" stroke="#e6bc5c" strokeWidth="2" />
            <path d="M10 54 L20 45 L18 57 Z" fill="#e6bc5c" stroke="#e6bc5c" strokeWidth="1" />
            <polygon points="38,24 41,35 52,38 41,41 38,52 35,41 24,38 35,35" fill="#38e4ff" opacity="0.9" />
            <path d="M78 38 L344 38" stroke="#e6bc5c" strokeWidth="1.25" opacity="0.65" />
            <path d="M78 38 L94 28 L128 28" stroke="#e6bc5c" strokeWidth="1.25" opacity="0.85" />
            <path d="M78 38 L94 48 L118 48" stroke="#38e4ff" strokeWidth="1.25" opacity="0.7" />
            <circle cx="348" cy="38" r="3" fill="#e6bc5c" />
          </g>
        </svg>

        <h1 className="text-5xl md:text-6xl font-bold tracking-[0.06em] text-slate-50 leading-none hud-stroke">
          AETHER BROOM
        </h1>

        <p className="mt-4 text-sm md:text-base text-slate-200/95 leading-relaxed max-w-md hud-text-shadow">
          高度360mの浮遊遺跡群で繰り広げる3D空中箒魔法戦。
          ロックオン射撃とジャストガードで敵魔女編隊と大魔女を撃破せよ。
        </p>

        {/* Primary CTA + Difficulty & Quality Selectors */}
        <div className="mt-8 flex flex-wrap items-center gap-3.5">
          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="px-8 py-3.5 text-base font-semibold tracking-wider text-slate-950 bg-amber-400 hover:bg-amber-300 active:bg-amber-500 border border-amber-200 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-[0_6px_24px_rgba(245,158,11,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
          >
            Start Sortie
          </button>

          <div
            className="inline-flex items-center p-1 border border-slate-400/35"
            style={{ backgroundColor: 'rgba(13, 24, 46, 0.82)' }}
            role="group"
            aria-label="Difficulty"
          >
            <span className="px-2.5 text-xs font-medium tracking-wider text-slate-300 uppercase whitespace-nowrap">
              Difficulty
            </span>
            {(['NORMAL', 'HARD'] as const).map((level) => {
              const active = settings.difficulty === level;
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => onUpdateDifficulty(level)}
                  className={`px-3 py-1.5 text-xs font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? level === 'HARD'
                        ? 'bg-rose-400 text-slate-950'
                        : 'bg-amber-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {level}
                </button>
              );
            })}
          </div>

          <div
            className="inline-flex items-center p-1 border border-slate-400/35"
            style={{ backgroundColor: 'rgba(13, 24, 46, 0.82)' }}
            role="group"
            aria-label="Graphics Quality"
          >
            <span className="px-2.5 text-xs font-medium tracking-wider text-slate-300 uppercase whitespace-nowrap">
              Quality
            </span>
            {(['HIGH', 'LOW'] as const).map((preset) => {
              const active = settings.quality === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onUpdateQuality(preset)}
                  className={`px-3 py-1.5 text-xs font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Difficulty Personal Best Strip (shown only after at least one recorded run) */}
        {(record.bestScore > 0 || record.bestRank !== null) && (
          <div
            className="mt-5 inline-flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 border border-amber-300/35 text-xs tracking-[0.14em] uppercase tabular-nums"
            style={{ backgroundColor: 'rgba(11, 20, 38, 0.8)' }}
            data-testid="title-best-record"
          >
            <span className="text-slate-400 font-semibold">
              {settings.difficulty} BEST
            </span>
            <span className="text-slate-200">
              SCORE{' '}
              <strong className="font-mono text-amber-300">
                {record.bestScore.toLocaleString()}
              </strong>
            </span>
            {record.bestRank && (
              <span className="text-slate-200">
                RANK{' '}
                <strong className="font-mono text-sky-300">
                  {record.bestRank}
                </strong>
              </span>
            )}
            <span className="text-slate-200">
              TIME{' '}
              <strong className="font-mono text-emerald-300">
                {formatBestTime(record.bestTimeSec)}
              </strong>
            </span>
          </div>
        )}
      </div>

      {/* Bottom safe-margin flat borderless control hint line */}
      <div
        className="-mx-8 -mb-8 md:-mx-12 md:-mb-12 px-8 py-5 md:px-12 text-xs md:text-sm text-slate-100 tracking-wide hud-text-shadow flex flex-wrap items-center gap-x-3 gap-y-1"
        style={{
          background:
            'linear-gradient(to top, rgba(11, 22, 44, 0.72) 0%, rgba(11, 22, 44, 0.32) 60%, rgba(11, 22, 44, 0.0) 100%)',
        }}
      >
        <span>WASD Move</span>
        <span aria-hidden="true" className="text-amber-300/80">·</span>
        <span>LMB Bolt</span>
        <span aria-hidden="true" className="text-amber-300/80">·</span>
        <span>F Homing</span>
        <span aria-hidden="true" className="text-amber-300/80">·</span>
        <span>R Lance</span>
        <span aria-hidden="true" className="text-amber-300/80">·</span>
        <span>RMB Barrier</span>
        <span aria-hidden="true" className="text-amber-300/80">·</span>
        <span>Tab Lock</span>
        <span aria-hidden="true" className="text-amber-300/80">·</span>
        <span>Q / E Roll</span>
        <span aria-hidden="true" className="text-amber-300/80">·</span>
        <span>Esc / P Pause</span>
      </div>
    </div>
  );
}
