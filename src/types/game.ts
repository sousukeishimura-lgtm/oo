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

export type EnemyArchetype = 'SCOUT' | 'SNIPER' | 'BOSS';

export type EnemyAIState =
  | 'APPROACH'
  | 'ORBIT_STRAFE'
  | 'TELEGRAPH'
  | 'ATTACK'
  | 'EVADE'
  | 'STUNNED'
  | 'DYING';

export type BossAttackKind = 'ARCANE_RING' | 'HOMING_SPEARS' | 'ASTRAL_CANNON';

export type ProjectileOwner = 'PLAYER' | 'ENEMY';

export type ProjectileKind =
  | 'PLAYER_BOLT'
  | 'PLAYER_HOMING'
  | 'PLAYER_REFLECT'
  | 'ENEMY_BOLT'
  | 'ENEMY_SNIPE'
  | 'BOSS_RING_ORB'
  | 'BOSS_HOMING_SPEAR';

export type RankGrade = 'S' | 'A' | 'B' | 'C';

export interface GameSettings {
  mouseSensitivity: number;
  invertY: boolean;
  masterVolume: number;
  bgmVolume: number;
  quality: QualityPreset;
  difficulty: DifficultyLevel;
}

export interface DifficultyRecord {
  bestScore: number;
  bestRank: RankGrade | null;
  bestTimeSec: number | null;
  clearCount: number;
}

export type GameRecords = Record<DifficultyLevel, DifficultyRecord>;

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
  primaryFireHeld: boolean; // LMB held
  primaryFirePressed: boolean; // LMB edge
  homingPressed: boolean; // F or 1 edge
  lancePressed: boolean; // R or 2 edge
  barrierHeld: boolean; // RMB held
  barrierPressed: boolean; // RMB edge
  hardLockPressed: boolean; // Tab or MMB edge
  mouseDeltaX: number;
  mouseDeltaY: number;
  pausePressed: boolean; // P or Escape
}

export interface ProjectedEnemyMarker {
  id: number;
  archetype: EnemyArchetype;
  screenX: number; // 0..1 normalized viewport X
  screenY: number; // 0..1 normalized viewport Y
  inFront: boolean;
  onScreen: boolean;
  offscreenAngleRad: number;
  distance: number;
  hp: number;
  maxHp: number;
  isSoftLocked: boolean;
  isHardLocked: boolean;
  isTelegraphing: boolean;
  isStunned: boolean;
  leadScreenX: number | null;
  leadScreenY: number | null;
}

export interface BossHudInfo {
  name: string;
  hp: number;
  maxHp: number;
  phase: 1 | 2;
  isStunned: boolean;
  isTelegraphing: boolean;
}

export interface ResultSummary {
  victory: boolean;
  difficulty: DifficultyLevel;
  rank: RankGrade;
  totalScore: number;
  combatScore: number;
  justGuardBonus: number;
  hpBonus: number;
  timeBonus: number;
  justGuardCount: number;
  enemiesDefeated: number;
  clearTimeSec: number;
  wavesCleared: number;
  remainingHp: number;
  isNewBestScore: boolean;
  isNewBestTime: boolean;
}

export interface HudSnapshot {
  gameState: GameState;
  countdownValue: number; // 3, 2, 1, 0 (FLY!)
  countdownText: string;
  wave: number;
  maxWaves: number;
  enemiesRemaining: number;
  score: number;
  combo: number;
  justGuardCount: number;
  waveClearTimer: number;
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
  // Combat & Spell HUD
  boltCooldown: number;
  homingCooldown: number;
  homingCooldownMax: number;
  lanceCooldown: number;
  lanceCooldownMax: number;
  lanceChargeProgress: number; // 0..1 while charging Starlight Lance
  barrierActive: boolean;
  barrierCooldown: number;
  barrierJustGuardWindow: boolean;
  hitMarkerTimer: number;
  justGuardBannerTimer: number;
  damageFlashTimer: number;
  bossWarningTimer: number;
  reticleSpread: number;
  hardLockEnemyId: number | null;
  softLockEnemyId: number | null;
  bossInfo: BossHudInfo | null;
  resultSummary: ResultSummary | null;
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
