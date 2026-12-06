import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ARENA_CONFIG,
  DEFAULT_LOADOUT,
  FLIGHT_CONFIG,
  MAGIC_CONFIG,
  RESOURCE_CONFIG,
  WAVE_DEFINITIONS,
} from './config/constants';
import { loadSavedRecords } from './config/recordsStorage';
import { loadSavedSettings, saveSettings } from './config/settingsStorage';
import { GameEngine } from './engine/GameEngine';
import type {
  DifficultyLevel,
  GameRecords,
  GameSettings,
  HudSnapshot,
  PlayerLoadout,
  QualityPreset,
  SkyTheme,
} from './types/game';
import { HUD } from './ui/HUD';
import { PauseSettingsModal } from './ui/PauseSettingsModal';
import { ResultScreen } from './ui/ResultScreen';
import { TitleScreen } from './ui/TitleScreen';

const INITIAL_HUD: HudSnapshot = {
  gameState: 'TITLE',
  countdownValue: 0,
  countdownText: '',
  wave: 1,
  maxWaves: WAVE_DEFINITIONS.length,
  enemiesRemaining: 0,
  score: 0,
  combo: 0,
  justGuardCount: 0,
  waveClearTimer: 0,
  speed: 0,
  altitude: ARENA_CONFIG.SPAWN_Y,
  headingDeg: 0,
  pitchDeg: 0,
  hp: RESOURCE_CONFIG.MAX_HP,
  maxHp: RESOURCE_CONFIG.MAX_HP,
  mp: RESOURCE_CONFIG.MAX_MP,
  maxMp: RESOURCE_CONFIG.MAX_MP,
  stamina: RESOURCE_CONFIG.MAX_STAMINA,
  maxStamina: RESOURCE_CONFIG.MAX_STAMINA,
  isBoosting: false,
  isRolling: false,
  isInvulnerable: false,
  rollCooldownRemaining: 0,
  rollCooldownMax: FLIGHT_CONFIG.ROLL_COOLDOWN,
  ringBoostTimer: 0,
  ringsPassed: 0,
  boundaryWarning: false,
  boundaryProximity: 0,
  pointerLocked: false,
  activeInputDevice: 'KEYBOARD_MOUSE',
  gamepadConnected: false,
  loadout: { ...DEFAULT_LOADOUT },
  speedLineIntensity: 0,
  webglContextLost: false,
  boltCooldown: 0,
  homingCooldown: 0,
  homingCooldownMax: MAGIC_CONFIG.HOMING_COOLDOWN,
  lanceCooldown: 0,
  lanceCooldownMax: MAGIC_CONFIG.LANCE_COOLDOWN,
  lanceChargeProgress: 0,
  barrierActive: false,
  barrierCooldown: 0,
  barrierJustGuardWindow: false,
  hitMarkerTimer: 0,
  justGuardBannerTimer: 0,
  damageFlashTimer: 0,
  bossWarningTimer: 0,
  bossWarningName: 'ARC WITCH',
  reticleSpread: 0,
  hardLockEnemyId: null,
  softLockEnemyId: null,
  bossInfo: null,
  resultSummary: null,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const initialSettingsRef = useRef<GameSettings | null>(null);
  if (initialSettingsRef.current === null) {
    initialSettingsRef.current = loadSavedSettings();
  }
  const [settings, setSettings] = useState<GameSettings>(initialSettingsRef.current);
  const [records, setRecords] = useState<GameRecords>(() => loadSavedRecords());
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);

  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    const engine = new GameEngine(
      mountEl,
      (snapshot) => {
        setHud(snapshot);
      },
      initialSettingsRef.current ?? loadSavedSettings(),
      autostart,
      (updatedRecords) => {
        setRecords(updatedRecords);
      },
    );
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = useCallback(() => {
    engineRef.current?.startFlight();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.pauseGame();
  }, []);

  const handleResume = useCallback(() => {
    engineRef.current?.resumeGame();
  }, []);

  const handleRestart = useCallback(() => {
    engineRef.current?.startFlight();
  }, []);

  const handleReturnTitle = useCallback(() => {
    engineRef.current?.returnToTitle();
  }, []);

  const handleRequestPointerLock = useCallback(() => {
    engineRef.current?.requestPointerLock();
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<GameSettings>) => {
    setSettings((prev) => {
      const next: GameSettings = {
        ...prev,
        ...partial,
        loadout: partial.loadout
          ? { ...prev.loadout, ...partial.loadout }
          : prev.loadout,
      };
      saveSettings(next);
      engineRef.current?.updateSettings(partial);
      return next;
    });
  }, []);

  const handleUpdateQuality = useCallback(
    (quality: QualityPreset) => {
      handleUpdateSettings({ quality });
    },
    [handleUpdateSettings],
  );

  const handleUpdateDifficulty = useCallback(
    (difficulty: DifficultyLevel) => {
      handleUpdateSettings({ difficulty });
    },
    [handleUpdateSettings],
  );

  const handleUpdateSkyTheme = useCallback(
    (skyTheme: SkyTheme) => {
      handleUpdateSettings({ skyTheme });
    },
    [handleUpdateSettings],
  );

  const handleUpdateLoadout = useCallback((partial: Partial<PlayerLoadout>) => {
    setSettings((prev) => {
      const nextLoadout: PlayerLoadout = { ...prev.loadout, ...partial };
      const next: GameSettings = { ...prev, loadout: nextLoadout };
      saveSettings(next);
      engineRef.current?.updateSettings({ loadout: nextLoadout });
      return next;
    });
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-slate-950">
      {/* Isolated WebGL Canvas Host (never re-mounted on HUD state changes) */}
      <div
        ref={canvasMountRef}
        className="absolute inset-0 w-full h-full"
        data-testid="webgl-host"
      />

      {/* Title Screen */}
      {hud.gameState === 'TITLE' && (
        <TitleScreen
          settings={settings}
          record={records[settings.difficulty]}
          activeInputDevice={hud.activeInputDevice}
          gamepadConnected={hud.gamepadConnected}
          onStart={handleStart}
          onUpdateQuality={handleUpdateQuality}
          onUpdateDifficulty={handleUpdateDifficulty}
          onUpdateSkyTheme={handleUpdateSkyTheme}
          onUpdateLoadout={handleUpdateLoadout}
        />
      )}

      {/* In-Game Combat HUD (shown during COUNTDOWN, PLAYING, WAVE_CLEAR, and behind PAUSED) */}
      {(hud.gameState === 'COUNTDOWN' ||
        hud.gameState === 'PLAYING' ||
        hud.gameState === 'WAVE_CLEAR' ||
        hud.gameState === 'PAUSED') && (
        <HUD
          hud={hud}
          onPause={handlePause}
          onRequestPointerLock={handleRequestPointerLock}
        />
      )}

      {/* Pause & Settings Modal */}
      {hud.gameState === 'PAUSED' && (
        <PauseSettingsModal
          settings={settings}
          gamepadConnected={hud.gamepadConnected}
          onResume={handleResume}
          onRestart={handleRestart}
          onReturnTitle={handleReturnTitle}
          onUpdateSettings={handleUpdateSettings}
        />
      )}

      {/* Victory / Game Over Result Screen */}
      {(hud.gameState === 'VICTORY' || hud.gameState === 'GAME_OVER') &&
        hud.resultSummary && (
          <ResultScreen
            summary={hud.resultSummary}
            onRetry={handleRestart}
            onReturnTitle={handleReturnTitle}
          />
        )}

      {/* WebGL Context Lost Recovery Overlay */}
      {hud.webglContextLost && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
          style={{ backgroundColor: 'rgba(10, 18, 34, 0.92)' }}
          role="alert"
        >
          <div className="max-w-sm border border-red-400/50 p-6 text-center bg-slate-900">
            <h2 className="text-lg font-bold text-red-300 tracking-wider uppercase">
              WebGL Context Interrupted
            </h2>
            <p className="mt-2 text-sm text-slate-300">
              グラフィックスコンテキストが一時停止しました。自動的に復帰しない場合はページを再読み込みしてください。
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-5 py-2 text-xs font-semibold tracking-wider uppercase bg-amber-400 text-slate-950 hover:bg-amber-300 cursor-pointer"
            >
              Reload Page
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
