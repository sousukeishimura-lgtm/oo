import { memo, useEffect } from 'react';
import type {
  DifficultyLevel,
  DifficultyRecord,
  GameSettings,
  HeavySpellId,
  InputDeviceKind,
  MobilitySkillId,
  PlayerLoadout,
  PrimarySpellId,
  QualityPreset,
  SkyTheme,
} from '../types/game';

interface TitleScreenProps {
  settings: GameSettings;
  record: DifficultyRecord;
  activeInputDevice: InputDeviceKind;
  gamepadConnected: boolean;
  onStart: () => void;
  onUpdateQuality: (quality: QualityPreset) => void;
  onUpdateDifficulty: (difficulty: DifficultyLevel) => void;
  onUpdateSkyTheme: (theme: SkyTheme) => void;
  onUpdateLoadout: (partial: Partial<PlayerLoadout>) => void;
}

const DIFFICULTY_LEVELS: readonly DifficultyLevel[] = ['NORMAL', 'HARD'];
const QUALITY_PRESETS: readonly QualityPreset[] = ['HIGH', 'LOW'];
const PRIMARY_OPTIONS: readonly { readonly id: PrimarySpellId; readonly label: string }[] = [
  { id: 'BOLT', label: 'Bolt' },
  { id: 'SPREAD', label: 'Spread' },
];
const HEAVY_OPTIONS: readonly { readonly id: HeavySpellId; readonly label: string }[] = [
  { id: 'LANCE', label: 'Lance' },
  { id: 'METEOR', label: 'Meteor' },
];
const MOBILITY_OPTIONS: readonly { readonly id: MobilitySkillId; readonly label: string }[] = [
  { id: 'ROLL', label: 'Roll' },
  { id: 'BLINK', label: 'Blink' },
];

const SKY_OPTIONS: readonly { readonly id: SkyTheme; readonly label: string }[] = [
  { id: 'AZURE_DAY', label: 'DAY' },
  { id: 'CRIMSON_DUSK', label: 'DUSK' },
  { id: 'STARLIT_NIGHT', label: 'NIGHT' },
];

function formatBestTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--:--';
  const clamped = Math.max(0, Math.floor(sec));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const TitleScreen = memo(function TitleScreen({
  settings,
  record,
  activeInputDevice,
  gamepadConnected,
  onStart,
  onUpdateQuality,
  onUpdateDifficulty,
  onUpdateSkyTheme,
  onUpdateLoadout,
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

  const isPad = activeInputDevice === 'GAMEPAD';
  const primaryLabel = settings.loadout.primary === 'SPREAD' ? 'Spread' : 'Bolt';
  const heavyLabel = settings.loadout.heavy === 'METEOR' ? 'Meteor' : 'Lance';
  const mobilityLabel = settings.loadout.mobility === 'BLINK' ? 'Blink' : 'Roll';

  return (
    <div
      className="fixed inset-0 z-20 flex flex-col justify-between p-8 md:p-11 pointer-events-none"
      style={{
        background:
          'linear-gradient(105deg, rgba(11, 22, 44, 0.8) 0%, rgba(11, 22, 44, 0.44) 44%, rgba(11, 22, 44, 0.04) 76%, rgba(11, 22, 44, 0.0) 100%)',
      }}
    >
      {/* Top left quiet wordmark + optional Controller status */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <span className="text-xs font-medium tracking-[0.22em] text-amber-200/85 uppercase hud-text-shadow">
            Sky Citadel Aerial Combat
          </span>
          {gamepadConnected && (
            <span
              className="px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-emerald-200 border border-emerald-400/50 uppercase"
              style={{ backgroundColor: 'rgba(6, 38, 30, 0.8)' }}
              data-testid="title-gamepad-badge"
            >
              Controller Connected
            </span>
          )}
        </div>
      </div>

      {/* Main Title Lockup in left negative sky space so the orbiting tower stays unobstructed */}
      <div className="max-w-xl pointer-events-auto">
        {/* Custom Arcane Winged Broom SVG Crest */}
        <svg
          viewBox="0 0 360 76"
          className="w-64 md:w-76 h-auto mb-2.5 drop-shadow-[0_4px_14px_rgba(8,15,30,0.65)]"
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

        <p className="mt-3 text-sm md:text-base text-slate-200/95 leading-relaxed max-w-md hud-text-shadow">
          高度360mの浮遊遺跡群で繰り広げる3D空中箒魔法戦。
          魔法ロードアウトを整え、敵魔女編隊と大魔女を撃破せよ。
        </p>

        {/* Primary CTA + Difficulty, Quality & Sky Selectors */}
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="px-7 py-3 text-base font-semibold tracking-wider text-slate-950 bg-amber-400 hover:bg-amber-300 active:bg-amber-500 border border-amber-200 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-[0_6px_24px_rgba(245,158,11,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
          >
            Start Sortie
          </button>

          <div
            className="inline-flex items-center p-1 border border-slate-400/35"
            style={{ backgroundColor: 'rgba(13, 24, 46, 0.82)' }}
            role="group"
            aria-label="Difficulty"
          >
            <span className="px-2 text-[11px] font-medium tracking-wider text-slate-300 uppercase whitespace-nowrap">
              Diff
            </span>
            {DIFFICULTY_LEVELS.map((level) => {
              const active = settings.difficulty === level;
              return (
                <button
                  key={level}
                  type="button"
                  onClick={() => onUpdateDifficulty(level)}
                  className={`px-2.5 py-1.5 text-xs font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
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
            <span className="px-2 text-[11px] font-medium tracking-wider text-slate-300 uppercase whitespace-nowrap">
              Quality
            </span>
            {QUALITY_PRESETS.map((preset) => {
              const active = settings.quality === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onUpdateQuality(preset)}
                  className={`px-2.5 py-1.5 text-xs font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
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

          <div
            className="inline-flex items-center p-1 border border-slate-400/35"
            style={{ backgroundColor: 'rgba(13, 24, 46, 0.82)' }}
            role="group"
            aria-label="Sky Theme"
          >
            <span className="px-2 text-[11px] font-medium tracking-wider text-slate-300 uppercase whitespace-nowrap">
              Sky
            </span>
            {SKY_OPTIONS.map((opt) => {
              const active = settings.skyTheme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-sky-theme={opt.id}
                  onClick={() => onUpdateSkyTheme(opt.id)}
                  className={`px-2.5 py-1.5 text-xs font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? opt.id === 'CRIMSON_DUSK'
                        ? 'bg-orange-400 text-slate-950'
                        : opt.id === 'STARLIT_NIGHT'
                          ? 'bg-indigo-300 text-slate-950'
                          : 'bg-cyan-300 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact Pre-Sortie Magic Loadout Selector */}
        <div
          className="mt-4 p-2.5 border border-slate-400/35 grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-[540px]"
          style={{ backgroundColor: 'rgba(11, 20, 38, 0.82)' }}
          aria-label="Magic Loadout"
        >
          {/* Primary Spell */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold tracking-[0.18em] text-sky-300 uppercase">
              Primary
            </span>
            <div className="grid grid-cols-2 border border-slate-600/70 bg-slate-950/75 p-0.5">
              {PRIMARY_OPTIONS.map((opt) => {
                const active = settings.loadout.primary === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-loadout-primary={opt.id}
                    onClick={() => onUpdateLoadout({ primary: opt.id })}
                    className={`py-1 text-xs font-semibold tracking-wide transition-colors cursor-pointer ${
                      active
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Heavy Spell */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold tracking-[0.18em] text-amber-300 uppercase">
              Heavy
            </span>
            <div className="grid grid-cols-2 border border-slate-600/70 bg-slate-950/75 p-0.5">
              {HEAVY_OPTIONS.map((opt) => {
                const active = settings.loadout.heavy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-loadout-heavy={opt.id}
                    onClick={() => onUpdateLoadout({ heavy: opt.id })}
                    className={`py-1 text-xs font-semibold tracking-wide transition-colors cursor-pointer ${
                      active
                        ? opt.id === 'METEOR'
                          ? 'bg-orange-400 text-slate-950'
                          : 'bg-amber-400 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Mobility Skill */}
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-semibold tracking-[0.18em] text-cyan-300 uppercase">
              Mobility
            </span>
            <div className="grid grid-cols-2 border border-slate-600/70 bg-slate-950/75 p-0.5">
              {MOBILITY_OPTIONS.map((opt) => {
                const active = settings.loadout.mobility === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-loadout-mobility={opt.id}
                    onClick={() => onUpdateLoadout({ mobility: opt.id })}
                    className={`py-1 text-xs font-semibold tracking-wide transition-colors cursor-pointer ${
                      active
                        ? 'bg-cyan-300 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Active Difficulty Personal Best Strip (shown only after at least one recorded run) */}
        {(record.bestScore > 0 || record.bestRank !== null) && (
          <div
            className="mt-3.5 inline-flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5 border border-amber-300/35 text-xs tracking-[0.14em] uppercase tabular-nums"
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

      {/* Bottom safe-margin flat borderless control hint line (KB+M or Gamepad + Loadout aware) */}
      <div
        className="-mx-8 -mb-8 md:-mx-11 md:-mb-11 px-8 py-4 md:px-11 text-xs md:text-sm text-slate-100 tracking-wide hud-text-shadow flex flex-wrap items-center gap-x-3 gap-y-1"
        style={{
          background:
            'linear-gradient(to top, rgba(11, 22, 44, 0.72) 0%, rgba(11, 22, 44, 0.32) 60%, rgba(11, 22, 44, 0.0) 100%)',
        }}
      >
        {isPad ? (
          <>
            <span>L-Stick Move</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>R-Stick Aim</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>RT {primaryLabel}</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>X Homing</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>Y {heavyLabel}</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>LT Barrier</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>R3 Lock</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>LB / RB {mobilityLabel}</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>Start Pause</span>
          </>
        ) : (
          <>
            <span>WASD Move</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>LMB {primaryLabel}</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>F Homing</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>R {heavyLabel}</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>RMB Barrier</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>Tab Lock</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>Q / E {mobilityLabel}</span>
            <span aria-hidden="true" className="text-amber-300/80">·</span>
            <span>Esc / P Pause</span>
          </>
        )}
      </div>
    </div>
  );
});
