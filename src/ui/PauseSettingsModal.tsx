import { memo } from 'react';
import type { GameSettings, QualityPreset, SkyTheme } from '../types/game';

interface PauseSettingsModalProps {
  settings: GameSettings;
  gamepadConnected: boolean;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
}

const QUALITY_PRESETS: readonly QualityPreset[] = ['HIGH', 'LOW'];

const SKY_OPTIONS: readonly { readonly id: SkyTheme; readonly label: string }[] = [
  { id: 'AZURE_DAY', label: 'DAY' },
  { id: 'CRIMSON_DUSK', label: 'DUSK' },
  { id: 'STARLIT_NIGHT', label: 'NIGHT' },
];

export const PauseSettingsModal = memo(function PauseSettingsModal({
  settings,
  gamepadConnected,
  onResume,
  onRestart,
  onReturnTitle,
  onUpdateSettings,
}: PauseSettingsModalProps) {
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(8, 15, 30, 0.72)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-modal-title"
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto border border-amber-300/40 p-6 text-slate-100 shadow-2xl"
        style={{ backgroundColor: 'rgba(15, 25, 46, 0.96)' }}
      >
        <div className="flex items-baseline justify-between border-b border-slate-700/80 pb-3.5">
          <h2
            id="pause-modal-title"
            className="text-2xl font-bold tracking-[0.12em] text-amber-200 uppercase"
          >
            Paused
          </h2>
          <span className="text-xs tracking-wider text-slate-400">
            Esc / P / Start
          </span>
        </div>

        {/* Settings Controls */}
        <div className="mt-5 space-y-4">
          {/* Mouse Sensitivity */}
          <div>
            <div className="flex items-center justify-between text-sm mb-1.5">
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
            <div className="flex items-center justify-between text-sm mb-1.5">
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
            <div className="flex items-center justify-between text-sm mb-1.5">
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
              className={`px-4 py-1 text-xs font-semibold tracking-wider border transition-colors cursor-pointer whitespace-nowrap ${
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
              {QUALITY_PRESETS.map((preset) => {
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

          {/* Sky Theme (Real-Time) */}
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-200 font-medium">
              Sky Theme
            </span>
            <div
              className="inline-flex border border-slate-600 p-0.5 bg-slate-900"
              role="group"
              aria-label="Sky Theme"
            >
              {SKY_OPTIONS.map((opt) => {
                const active = settings.skyTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-pause-sky-theme={opt.id}
                    onClick={() => onUpdateSettings({ skyTheme: opt.id })}
                    className={`px-2.5 py-1 text-xs font-semibold tracking-wider transition-colors cursor-pointer ${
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

          {/* Controller Section */}
          <div className="pt-3 border-t border-slate-700/80 space-y-3.5">
            <div className="flex items-center justify-between text-xs uppercase tracking-wider">
              <span className="font-bold text-slate-300">Controller</span>
              <span
                className={
                  gamepadConnected
                    ? 'font-semibold text-emerald-300'
                    : 'text-slate-400'
                }
                data-testid="pause-gamepad-status"
              >
                {gamepadConnected ? 'Connected' : 'Not Detected'}
              </span>
            </div>

            {/* Stick Sensitivity */}
            <div>
              <div className="flex items-center justify-between text-sm mb-1">
                <label htmlFor="stick-sens-slider" className="text-slate-200 font-medium">
                  Stick Sensitivity
                </label>
                <span className="font-mono text-amber-300 tabular-nums">
                  {settings.gamepadSensitivity.toFixed(1)}x
                </span>
              </div>
              <input
                id="stick-sens-slider"
                type="range"
                min="0.4"
                max="2.5"
                step="0.1"
                value={settings.gamepadSensitivity}
                onChange={(e) =>
                  onUpdateSettings({ gamepadSensitivity: parseFloat(e.target.value) })
                }
                className="w-full accent-amber-400 cursor-pointer"
              />
            </div>

            {/* Stick Deadzone */}
            <div>
              <div className="flex items-center justify-between text-sm mb-1">
                <label htmlFor="stick-deadzone-slider" className="text-slate-200 font-medium">
                  Stick Deadzone
                </label>
                <span className="font-mono text-sky-300 tabular-nums">
                  {Math.round(settings.gamepadDeadzone * 100)}%
                </span>
              </div>
              <input
                id="stick-deadzone-slider"
                type="range"
                min="0.05"
                max="0.35"
                step="0.01"
                value={settings.gamepadDeadzone}
                onChange={(e) =>
                  onUpdateSettings({ gamepadDeadzone: parseFloat(e.target.value) })
                }
                className="w-full accent-sky-400 cursor-pointer"
              />
            </div>

            {/* Vibration */}
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-200 font-medium">
                Vibration
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.gamepadVibration}
                onClick={() =>
                  onUpdateSettings({ gamepadVibration: !settings.gamepadVibration })
                }
                className={`px-4 py-1 text-xs font-semibold tracking-wider border transition-colors cursor-pointer whitespace-nowrap ${
                  settings.gamepadVibration
                    ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                    : 'bg-slate-800 text-slate-300 border-slate-600 hover:text-white'
                }`}
              >
                {settings.gamepadVibration ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onResume();
            }}
            className="w-full py-2.5 text-sm font-bold tracking-wider uppercase text-slate-950 bg-amber-400 hover:bg-amber-300 transition-colors cursor-pointer"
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
              className="py-2 text-xs font-semibold tracking-wider uppercase text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-600 transition-colors cursor-pointer"
            >
              Restart
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onReturnTitle();
              }}
              className="py-2 text-xs font-semibold tracking-wider uppercase text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 transition-colors cursor-pointer"
            >
              Title Screen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
