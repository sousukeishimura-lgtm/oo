import { memo } from 'react';
import type { RankGrade, ResultSummary } from '../types/game';

interface ResultScreenProps {
  summary: ResultSummary;
  onRetry: () => void;
  onReturnTitle: () => void;
}

function formatDuration(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getRankPalette(rank: RankGrade): {
  text: string;
  border: string;
  bg: string;
} {
  switch (rank) {
    case 'S':
      return {
        text: 'text-amber-300',
        border: 'border-amber-300/80',
        bg: 'rgba(120, 53, 15, 0.45)',
      };
    case 'A':
      return {
        text: 'text-sky-300',
        border: 'border-sky-300/75',
        bg: 'rgba(12, 74, 110, 0.45)',
      };
    case 'B':
      return {
        text: 'text-emerald-300',
        border: 'border-emerald-300/70',
        bg: 'rgba(6, 78, 59, 0.42)',
      };
    default:
      return {
        text: 'text-slate-200',
        border: 'border-slate-400/60',
        bg: 'rgba(30, 41, 59, 0.55)',
      };
  }
}

export const ResultScreen = memo(function ResultScreen({
  summary,
  onRetry,
  onReturnTitle,
}: ResultScreenProps) {
  const palette = getRankPalette(summary.rank);

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-6"
      style={{ backgroundColor: 'rgba(8, 15, 30, 0.74)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="result-heading"
    >
      <div
        className="w-full max-w-lg border border-amber-300/45 p-7 shadow-2xl"
        style={{ backgroundColor: 'rgba(12, 22, 42, 0.96)' }}
      >
        {/* Header & Rank Badge */}
        <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-700/80">
          <div>
            <div
              className={`text-xs font-bold tracking-[0.26em] uppercase ${
                summary.victory ? 'text-amber-300' : 'text-red-400'
              }`}
            >
              {summary.victory ? 'Sky Citadel Secured' : 'Aether Link Severed'}
            </div>
            <h2
              id="result-heading"
              className={`mt-1 text-3xl md:text-4xl font-extrabold tracking-[0.08em] uppercase ${
                summary.victory ? 'text-white' : 'text-red-200'
              }`}
            >
              {summary.victory ? 'VICTORY' : 'DEFEAT'}
            </h2>
            <p className="mt-1.5 text-xs text-slate-300 tracking-wide">
              {summary.victory
                ? '全4ウェーブおよび「大魔女（Arc Witch）」を撃破しました。'
                : `Wave ${Math.min(4, summary.wavesCleared + 1)} で力尽きました。再挑戦して空を制せよ。`}
            </p>
          </div>

          <div
            className={`w-20 h-20 shrink-0 border-2 ${palette.border} flex flex-col items-center justify-center`}
            style={{ backgroundColor: palette.bg }}
            aria-label={`Rank ${summary.rank}`}
          >
            <span className="text-[10px] font-semibold tracking-[0.22em] text-slate-300 uppercase leading-none">
              RANK
            </span>
            <span
              className={`text-4xl font-black leading-none mt-1 ${palette.text}`}
            >
              {summary.rank}
            </span>
          </div>
        </div>

        {/* Score Breakdown Table */}
        <div className="mt-5 space-y-2.5 text-sm tabular-nums">
          <div className="flex items-center justify-between text-slate-200">
            <span className="text-slate-400">Combat Score</span>
            <span className="font-mono font-semibold">
              {summary.combatScore.toLocaleString()}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-200">
            <span className="text-slate-400">
              Just Guard Bonus{' '}
              <span className="text-xs text-amber-300/90">
                (&times;{summary.justGuardCount})
              </span>
            </span>
            <span className="font-mono font-semibold text-amber-200">
              +{summary.justGuardBonus.toLocaleString()}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-200">
            <span className="text-slate-400">
              Remaining HP Bonus{' '}
              <span className="text-xs text-emerald-300/90">
                ({summary.remainingHp} HP)
              </span>
            </span>
            <span className="font-mono font-semibold text-emerald-300">
              +{summary.hpBonus.toLocaleString()}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-200">
            <span className="text-slate-400">
              Clear Time Bonus{' '}
              <span className="text-xs text-sky-300/90">
                ({formatDuration(summary.clearTimeSec)})
              </span>
            </span>
            <span className="font-mono font-semibold text-sky-300">
              +{summary.timeBonus.toLocaleString()}
            </span>
          </div>

          <div className="pt-3 mt-3 border-t border-slate-700/80 flex items-baseline justify-between gap-2">
            <span className="text-xs font-bold tracking-[0.22em] text-amber-300 uppercase flex items-center gap-2">
              <span>Total Score</span>
              {summary.isNewBestScore && (
                <span className="px-1.5 py-0.5 text-[10px] font-extrabold tracking-[0.16em] bg-amber-400 text-slate-950">
                  NEW RECORD
                </span>
              )}
            </span>
            <span className="text-2xl font-extrabold font-mono text-white">
              {summary.totalScore.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Compact Combat Stats Row */}
        <div
          className="mt-5 px-4 py-3 border border-slate-700/70 grid grid-cols-3 gap-3 text-center tabular-nums"
          style={{ backgroundColor: 'rgba(15, 28, 52, 0.72)' }}
        >
          <div>
            <div className="text-[10px] tracking-[0.18em] text-slate-400 uppercase">
              Defeated
            </div>
            <div className="mt-0.5 text-base font-bold text-slate-100">
              {summary.enemiesDefeated}
            </div>
          </div>
          <div className="border-x border-slate-700/60">
            <div className="text-[10px] tracking-[0.18em] text-slate-400 uppercase">
              Waves
            </div>
            <div className="mt-0.5 text-base font-bold text-slate-100">
              {summary.wavesCleared} / 4
            </div>
          </div>
          <div>
            <div className="text-[10px] tracking-[0.18em] text-slate-400 uppercase flex items-center justify-center gap-1.5">
              <span>Time</span>
              {summary.isNewBestTime && (
                <span className="px-1 py-0.5 text-[9px] font-extrabold tracking-[0.12em] bg-emerald-400 text-slate-950">
                  FASTEST
                </span>
              )}
            </div>
            <div className="mt-0.5 text-base font-bold text-slate-100 font-mono">
              {formatDuration(summary.clearTimeSec)}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onRetry();
            }}
            className="py-3 px-4 text-sm font-bold tracking-wider uppercase bg-amber-400 hover:bg-amber-300 text-slate-950 transition-colors cursor-pointer"
          >
            Play Again
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onReturnTitle();
            }}
            className="py-3 px-4 text-sm font-semibold tracking-wider uppercase border border-slate-500/70 hover:border-slate-300 text-slate-200 hover:text-white transition-colors cursor-pointer"
            style={{ backgroundColor: 'rgba(18, 32, 58, 0.85)' }}
          >
            Title Screen
          </button>
        </div>
      </div>
    </div>
  );
});
