import type { GameSettings, QualityPreset } from '../types/game';

interface PauseSettingsModalProps {
  settings: GameSettings;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
}

export function PauseSettingsModal({
  settings,
  onResume,
  onRestart,
  onReturnTitle,
  onUpdateSettings,
}: PauseSettingsModalProps) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-6"
      style={{ backgroundColor: 'rgba(8, 15, 30, 0.72)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-modal-title"
    >
      <div
        className="w-full max-w-md border border-amber-300/40 p-7 text-slate-100 shadow-2xl"
        style={{ backgroundColor: 'rgba(15, 25, 46, 0.96)' }}
      >
        <div className="flex items-baseline justify-between border-b border-slate-700/80 pb-4">
          <h2
            id="pause-modal-title"
            className="text-2xl font-bold tracking-[0.12em] text-amber-200 uppercase"
          >
            Paused
          </h2>
          <span className="text-xs tracking-wider text-slate-400">
            Esc / P to Resume
          </span>
        </div>

        {/* Settings Controls */}
        <div className="mt-6 space-y-5">
          {/* Mouse Sensitivity */}
          <div>
            <div className="flex items-center justify-between text-sm mb-2">
              <label htmlFor="mouse-sens-slider" className="text-slate-200 font-medium">
                Mouse Sensitivity
              </label>
              <span className="font-mono text-amber-300 tabular-nums">
                {settings.mouseSensitivity.toFixed(1)}x
              </span>
            </div>
            <input
              id="mouse-sens-slider"
              type="range"
              min="0.3"
              max="2.5"
              step="0.1"
              value={settings.mouseSensitivity}
              onChange={(e) =>
                onUpdateSettings({ mouseSensitivity: parseFloat(e.target.value) })
              }
              className="w-full accent-amber-400 cursor-pointer"
            />
          </div>

          {/* Master Volume (0% - 100%) */}
          <div>
            <div className="flex items-center justify-between text-sm mb-2">
              <label htmlFor="master-volume-slider" className="text-slate-200 font-medium">
                Master Volume
              </label>
              <span className="font-mono text-sky-300 tabular-nums">
                {Math.round(settings.masterVolume * 100)}%
              </span>
            </div>
            <input
              id="master-volume-slider"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={settings.masterVolume}
              onChange={(e) =>
                onUpdateSettings({ masterVolume: parseFloat(e.target.value) })
              }
              className="w-full accent-sky-400 cursor-pointer"
            />
          </div>

          {/* BGM Volume (0% - 100%) */}
          <div>
            <div className="flex items-center justify-between text-sm mb-2">
              <label htmlFor="bgm-volume-slider" className="text-slate-200 font-medium">
                BGM Volume
              </label>
              <span className="font-mono text-fuchsia-300 tabular-nums">
                {Math.round(settings.bgmVolume * 100)}%
              </span>
            </div>
            <input
              id="bgm-volume-slider"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={settings.bgmVolume}
              onChange={(e) =>
                onUpdateSettings({ bgmVolume: parseFloat(e.target.value) })
              }
              className="w-full accent-fuchsia-400 cursor-pointer"
            />
          </div>

          {/* Invert Y-Axis */}
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-200 font-medium">
              Invert Pitch (Y-Axis)
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={settings.invertY}
              onClick={() => onUpdateSettings({ invertY: !settings.invertY })}
              className={`px-4 py-1.5 text-xs font-semibold tracking-wider border transition-colors cursor-pointer whitespace-nowrap ${
                settings.invertY
                  ? 'bg-amber-400 text-slate-950 border-amber-200'
                  : 'bg-slate-800 text-slate-300 border-slate-600 hover:text-white'
              }`}
            >
              {settings.invertY ? 'Inverted' : 'Normal'}
            </button>
          </div>

          {/* Quality Preset */}
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-200 font-medium">
              Graphics Quality
            </span>
            <div
              className="inline-flex border border-slate-600 p-0.5 bg-slate-900"
              role="group"
              aria-label="Graphics Quality"
            >
              {(['HIGH', 'LOW'] as readonly QualityPreset[]).map((preset) => {
                const active = settings.quality === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onUpdateSettings({ quality: preset })}
                    className={`px-3.5 py-1 text-xs font-semibold tracking-wider transition-colors cursor-pointer ${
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
        </div>

        {/* Actions */}
        <div className="mt-8 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onResume();
            }}
            className="w-full py-3 text-sm font-bold tracking-wider uppercase text-slate-950 bg-amber-400 hover:bg-amber-300 transition-colors cursor-pointer"
          >
            Resume Flight
          </button>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onRestart();
              }}
              className="py-2.5 text-xs font-semibold tracking-wider uppercase text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-600 transition-colors cursor-pointer"
            >
              Restart
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onReturnTitle();
              }}
              className="py-2.5 text-xs font-semibold tracking-wider uppercase text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 transition-colors cursor-pointer"
            >
              Title Screen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
