export type GameState =
  | 'TITLE'
  | 'COUNTDOWN'
  | 'PLAYING'
  | 'PAUSED'
  | 'WAVE_CLEAR'
  | 'VICTORY'
  | 'GAME_OVER';

export type QualityPreset = 'HIGH' | 'LOW';

export type DifficultyLevel = 'NORMAL' | 'HARD';

export interface GameSettings {
  mouseSensitivity: number;
  invertY: boolean;
  masterVolume: number;
  quality: QualityPreset;
  difficulty: DifficultyLevel;
}

export interface StoneRingData {
  id: number;
  x: number;
  y: number;
  z: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  radius: number;
  cooldown: number;
}

export interface FloatingIslandSpec {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  bobAmplitude: number;
  bobSpeed: number;
  bobPhase: number;
  hasCrystal: boolean;
  crystalColor: number;
}

export interface PlayerInputFrame {
  forward: number; // +1 W, -1 S
  strafe: number; // +1 D, -1 A
  vertical: number; // +1 Space, -1 C/Ctrl
  boost: boolean; // Shift
  rollLeftPressed: boolean; // Q edge
  rollRightPressed: boolean; // E edge
  mouseDeltaX: number;
  mouseDeltaY: number;
  pausePressed: boolean; // P or Escape
}

export interface HudSnapshot {
  gameState: GameState;
  countdownValue: number; // 3, 2, 1, 0 (FLY!)
  countdownText: string;
  speed: number; // m/s
  altitude: number; // m
  headingDeg: number; // 0..359
  pitchDeg: number; // -75..75
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  stamina: number;
  maxStamina: number;
  isBoosting: boolean;
  isRolling: boolean;
  isInvulnerable: boolean;
  rollCooldownRemaining: number;
  rollCooldownMax: number;
  ringBoostTimer: number;
  ringsPassed: number;
  boundaryWarning: boolean;
  boundaryProximity: number; // 0 (safe) .. 1 (at boundary)
  pointerLocked: boolean;
  speedLineIntensity: number; // 0..1
  webglContextLost: boolean;
}

export interface FlightBoundaryResult {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  warning: boolean;
  proximity: number;
}
