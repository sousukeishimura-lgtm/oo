import type { EnemyArchetype, FloatingIslandSpec, GameSettings } from '../types/game';

const DEG_TO_RAD = Math.PI / 180;

export const LOOP_CONFIG = {
  MAX_DT: 0.05,
  HUD_EMIT_INTERVAL: 0.04, // 25 Hz (within 20-30 Hz spec)
  COUNTDOWN_DURATION: 3.0,
  FLY_BANNER_DURATION: 0.65,
  WAVE_CLEAR_DURATION: 3.0,
  BOSS_WARNING_DURATION: 2.2,
  BOSS_OUTRO_DURATION: 0.9,
  END_SLOWMO_SCALE: 0.25,
  SOFTWARE_GL_PAUSE_MS: 80,
} as const;

export const FLIGHT_CONFIG = {
  CRUISE_SPEED: 38,
  BOOST_SPEED: 78,
  RING_BOOST_SPEED: 96,
  RING_BOOST_DURATION: 2.2,
  RING_BOOST_IMPULSE: 86,
  RING_TRIGGER_COOLDOWN: 2.5,
  HOVER_DRAG: 3.0,
  BACK_STRAFE_SPEED: 22,
  VERTICAL_SPEED: 24,
  ACCELERATION: 65,
  BOOST_STAMINA_COST_PER_SEC: 24,
  ROLL_SPEED: 62,
  ROLL_DURATION: 0.32,
  ROLL_IFRAME_DURATION: 0.24,
  ROLL_STAMINA_COST: 28,
  ROLL_COOLDOWN: 0.9,
  MAX_PITCH_RAD: 75 * DEG_TO_RAD,
  MAX_BANK_RAD: 38 * DEG_TO_RAD,
  BANK_DAMP_LAMBDA: 10,
  MOUSE_SENSITIVITY_BASE: 0.0022,
  SPEED_LINE_THRESHOLD: 55,
  PLAYER_COLLISION_RADIUS: 1.6,
} as const;

export const CAMERA_CONFIG = {
  OFFSET_BACK: 7.5,
  OFFSET_UP: 2.2,
  OFFSET_RIGHT: 0.9,
  FOLLOW_DAMP_LAMBDA: 12,
  LOOK_AHEAD_DIST: 26,
  FOV_MIN: 65,
  FOV_MAX: 84,
  FOV_DAMP_LAMBDA: 8,
  NEAR: 0.3,
  FAR: 1600,
  SHAKE_DECAY: 4.5,
  TITLE_ORBIT_RADIUS: 190,
  TITLE_ORBIT_HEIGHT: 235,
  TITLE_ORBIT_SPEED: 0.09,
} as const;

export const RESOURCE_CONFIG = {
  MAX_HP: 100,
  WAVE_CLEAR_HEAL: 35,
  MAX_MP: 100,
  MP_REGEN_DELAY: 0.6,
  MP_REGEN_RATE: 18,
  JUST_GUARD_MP_GAIN: 35,
  MAX_STAMINA: 100,
  STAMINA_REGEN_DELAY: 0.4,
  STAMINA_REGEN_RATE: 28,
} as const;

export const MAGIC_CONFIG = {
  // Magic 1: Magic Bolt
  BOLT_MP_COST: 4,
  BOLT_COOLDOWN: 0.14,
  BOLT_SPEED: 175,
  BOLT_RANGE: 280,
  BOLT_DAMAGE: 12,
  BOLT_RADIUS: 0.45,
  BOLT_SOFT_LOCK_MAX_ANGLE_RAD: 6 * DEG_TO_RAD,

  // Magic 2: Homing Missiles
  HOMING_MP_COST: 24,
  HOMING_COOLDOWN: 3.5,
  HOMING_SPEED: 95,
  HOMING_RANGE: 320,
  HOMING_DAMAGE: 16,
  HOMING_COUNT: 4,
  HOMING_TURN_RATE: 4.2, // rad/s
  HOMING_RADIUS: 0.55,
  HOMING_SPREAD_DELAY: 0.16,

  // Magic 3: Starlight Lance
  LANCE_MP_COST: 38,
  LANCE_COOLDOWN: 6.0,
  LANCE_CHARGE_TIME: 0.55,
  LANCE_RANGE: 350,
  LANCE_DAMAGE: 55,
  LANCE_RADIUS: 1.8,
  LANCE_BEAM_DURATION: 0.38,

  // Magic 4: Aegis Barrier
  BARRIER_ACTIVATE_MP_COST: 8,
  BARRIER_DRAIN_MP_PER_SEC: 14,
  BARRIER_COOLDOWN: 0.5,
  BARRIER_RADIUS: 3.2,
  BARRIER_DAMAGE_REDUCTION: 0.8, // 80% cut
  BARRIER_JUST_GUARD_WINDOW: 0.22,
  BARRIER_REFLECT_DAMAGE: 30,
  BARRIER_BOSS_SPEAR_REFLECT_DAMAGE: 70,
  BARRIER_BOSS_SPEAR_STUN_SEC: 1.5,
  BARRIER_REFLECT_SPEED: 210,
  JUST_GUARD_HITSTOP: 0.08,

  // Lock-on
  SOFT_LOCK_RADIUS_PX: 120,
  SOFT_LOCK_MAX_DIST: 280,
  HARD_LOCK_MAX_DIST: 440,
  HIT_MARKER_DURATION: 0.12,
  JUST_GUARD_BANNER_DURATION: 0.9,
} as const;

export const POOL_LIMITS = {
  PLAYER_BOLTS: 120,
  ENEMY_PROJECTILES: 150,
  HOMING_PROJECTILES: 32,
  PARTICLES: 400,
  MAGIC_CIRCLES: 30,
  BEAMS: 8,
  WARNING_LASERS: 12,
} as const;

export interface EnemyArchetypeConfig {
  archetype: EnemyArchetype;
  maxHp: number;
  speed: number;
  hitRadius: number;
  minRange: number;
  maxRange: number;
  telegraphDuration: number;
  attackCooldown: number;
  projectileSpeed: number;
  projectileDamage: number;
  projectileRadius: number;
  scoreValue: number;
}

export const ENEMY_CONFIGS: Record<EnemyArchetype, EnemyArchetypeConfig> = {
  SCOUT: {
    archetype: 'SCOUT',
    maxHp: 55,
    speed: 32,
    hitRadius: 2.4,
    minRange: 60,
    maxRange: 110,
    telegraphDuration: 0.72,
    attackCooldown: 2.4,
    projectileSpeed: 85,
    projectileDamage: 10,
    projectileRadius: 0.55,
    scoreValue: 500,
  },
  SNIPER: {
    archetype: 'SNIPER',
    maxHp: 85,
    speed: 22,
    hitRadius: 2.6,
    minRange: 140,
    maxRange: 220,
    telegraphDuration: 1.1,
    attackCooldown: 3.6,
    projectileSpeed: 180,
    projectileDamage: 22,
    projectileRadius: 0.5,
    scoreValue: 800,
  },
  BOSS: {
    archetype: 'BOSS',
    maxHp: 420,
    speed: 40,
    hitRadius: 3.8,
    minRange: 85,
    maxRange: 160,
    telegraphDuration: 1.0,
    attackCooldown: 3.2,
    projectileSpeed: 72,
    projectileDamage: 16,
    projectileRadius: 0.95,
    scoreValue: 3000,
  },
};

export const BOSS_ATTACK_CONFIG = {
  PHASE2_HP_RATIO: 0.5,
  PHASE2_COOLDOWN_MULT: 0.72,
  RING_COUNT_P1: 8,
  RING_COUNT_P2: 12,
  RING_ORB_SPEED: 64,
  RING_ORB_DAMAGE: 14,
  RING_ORB_RADIUS: 1.15,
  SPEAR_COUNT: 3,
  SPEAR_SPEED: 78,
  SPEAR_DAMAGE: 18,
  SPEAR_TURN_RATE: 2.4,
  SPEAR_RADIUS: 0.75,
  CANNON_TELEGRAPH: 1.3,
  CANNON_DAMAGE: 28,
  CANNON_RADIUS: 3.2,
  CANNON_RANGE: 380,
  CANNON_DURATION: 0.65,
} as const;

export interface WaveDefinition {
  wave: number;
  spawns: readonly { archetype: EnemyArchetype; count: number }[];
}

export const WAVE_DEFINITIONS: readonly WaveDefinition[] = [
  { wave: 1, spawns: [{ archetype: 'SCOUT', count: 3 }] },
  {
    wave: 2,
    spawns: [
      { archetype: 'SCOUT', count: 3 },
      { archetype: 'SNIPER', count: 2 },
    ],
  },
  {
    wave: 3,
    spawns: [
      { archetype: 'SCOUT', count: 4 },
      { archetype: 'SNIPER', count: 3 },
    ],
  },
  {
    wave: 4,
    spawns: [
      { archetype: 'BOSS', count: 1 },
      { archetype: 'SCOUT', count: 2 },
    ],
  },
] as const;

export const SCORE_CONFIG = {
  JUST_GUARD_BONUS: 400,
  REMAINING_HP_MULT: 20,
  TIME_PAR_SEC: 240,
  TIME_BONUS_PER_SEC: 18,
  COMBO_WINDOW_SEC: 6.0,
  RANK_S: 12000,
  RANK_A: 9000,
  RANK_B: 6000,
} as const;

export const ARENA_CONFIG = {
  CENTER_X: 0,
  CENTER_Y: 180,
  CENTER_Z: 0,
  HORIZONTAL_RADIUS: 450,
  MIN_Y: 25,
  MAX_Y: 360,
  WARNING_MARGIN: 30,
  PUSHBACK_STRENGTH: 42,
  TOWER_HEIGHT: 160,
  TOWER_BASE_Y: 100,
  TOWER_COLLISION_RADIUS: 17,
  CLOUD_FLOOR_Y: 0,
  CLOUD_CEILING_Y: 390,
  RING_DIAMETER: 35,
  RING_RADIUS: 17.5,
  SPAWN_X: 0,
  SPAWN_Y: 185,
  SPAWN_Z: 215,
  SPAWN_YAW: 0,
  SPAWN_PITCH: -0.04,
} as const;

export const DEFAULT_SETTINGS: GameSettings = {
  mouseSensitivity: 1.0,
  invertY: false,
  masterVolume: 0.8,
  bgmVolume: 0.55,
  quality: 'HIGH',
  difficulty: 'NORMAL',
};

export const WORLD_COLORS = {
  SKY_ZENITH: 0x2663a8,
  SKY_MID: 0x67a9e0,
  SKY_HORIZON: 0xdcebf8,
  FOG_COLOR: 0xdcebf8,
  FOG_DENSITY: 0.00108,
  SUN_COLOR: 0xfff1d6,
  HEMI_SKY: 0x9cd3ff,
  HEMI_GROUND: 0x5d6e87,
  TOWER_STONE: 0xd8d3c8,
  TOWER_TRIM: 0xb7995e,
  TOWER_CRYSTAL: 0x38bdf8,
  RING_STONE: 0xc9c5bc,
  RING_RUNE: 0x5eead4,
  RING_ACTIVE: 0xfbbf24,
  ISLAND_ROCK: 0x767d8a,
  ISLAND_GRASS: 0x4f8c5c,
  BROOM_WOOD: 0x6b3e23,
  BROOM_STRAW: 0xd6b066,
  BROOM_GOLD: 0xe6bc5c,
  BROOM_RUNE: 0x38e4ff,
  WITCH_CLOAK: 0x232946,
  WITCH_LINING: 0x3b82f6,
  WITCH_HAT: 0x1c213a,
  WITCH_TRIM: 0xeab308,
  STAFF_ORB: 0x67e8f9,
  // Combat VFX & Enemy palettes
  PLAYER_BOLT: 0x38e4ff,
  PLAYER_HOMING: 0xfbbf24,
  PLAYER_LANCE: 0x7dd3fc,
  BARRIER_COLOR: 0x38bdf8,
  BARRIER_JUST_GUARD: 0xfef08a,
  SCOUT_ROBE: 0x7f1d1d,
  SCOUT_ACCENT: 0xf97316,
  SNIPER_ROBE: 0x312e81,
  SNIPER_ACCENT: 0xf43f5e,
  BOSS_ROBE: 0x3b0764,
  BOSS_GOLD: 0xf59e0b,
  BOSS_AURA: 0xc084fc,
  ENEMY_BOLT: 0xf97316,
  ENEMY_SNIPE: 0xf43f5e,
  BOSS_ORB: 0xc026d3,
  BOSS_SPEAR: 0xe879f9,
} as const;

export const FLOATING_ISLANDS: readonly FloatingIslandSpec[] = [
  { id: 0, x: -95, y: 168, z: 120, radius: 24, height: 42, bobAmplitude: 1.8, bobSpeed: 0.55, bobPhase: 0.0, hasCrystal: true, crystalColor: 0x38bdf8 },
  { id: 1, x: 105, y: 196, z: 105, radius: 28, height: 50, bobAmplitude: 1.4, bobSpeed: 0.42, bobPhase: 1.1, hasCrystal: true, crystalColor: 0x5eead4 },
  { id: 2, x: -165, y: 225, z: -25, radius: 34, height: 62, bobAmplitude: 2.1, bobSpeed: 0.36, bobPhase: 2.2, hasCrystal: true, crystalColor: 0x60a5fa },
  { id: 3, x: 175, y: 158, z: -45, radius: 30, height: 54, bobAmplitude: 1.6, bobSpeed: 0.48, bobPhase: 3.1, hasCrystal: true, crystalColor: 0x38bdf8 },
  { id: 4, x: -72, y: 128, z: -138, radius: 26, height: 48, bobAmplitude: 1.9, bobSpeed: 0.52, bobPhase: 4.0, hasCrystal: true, crystalColor: 0x5eead4 },
  { id: 5, x: 92, y: 248, z: -155, radius: 32, height: 58, bobAmplitude: 1.5, bobSpeed: 0.4, bobPhase: 5.2, hasCrystal: true, crystalColor: 0xfbbf24 },
  { id: 6, x: -245, y: 172, z: 165, radius: 22, height: 40, bobAmplitude: 2.4, bobSpeed: 0.62, bobPhase: 0.7, hasCrystal: false, crystalColor: 0x38bdf8 },
  { id: 7, x: 250, y: 235, z: 150, radius: 20, height: 36, bobAmplitude: 2.2, bobSpeed: 0.58, bobPhase: 1.9, hasCrystal: true, crystalColor: 0x60a5fa },
  { id: 8, x: -290, y: 278, z: -140, radius: 29, height: 52, bobAmplitude: 1.3, bobSpeed: 0.35, bobPhase: 2.8, hasCrystal: true, crystalColor: 0x5eead4 },
  { id: 9, x: 285, y: 132, z: -185, radius: 25, height: 46, bobAmplitude: 1.7, bobSpeed: 0.46, bobPhase: 3.7, hasCrystal: false, crystalColor: 0x38bdf8 },
  { id: 10, x: -18, y: 282, z: -275, radius: 36, height: 64, bobAmplitude: 1.2, bobSpeed: 0.31, bobPhase: 4.9, hasCrystal: true, crystalColor: 0x38bdf8 },
  { id: 11, x: -160, y: 108, z: 260, radius: 19, height: 34, bobAmplitude: 2.0, bobSpeed: 0.6, bobPhase: 5.8, hasCrystal: false, crystalColor: 0x60a5fa },
  { id: 12, x: 165, y: 288, z: 255, radius: 21, height: 38, bobAmplitude: 1.8, bobSpeed: 0.5, bobPhase: 0.4, hasCrystal: true, crystalColor: 0xfbbf24 },
  { id: 13, x: 14, y: 98, z: -255, radius: 23, height: 40, bobAmplitude: 1.6, bobSpeed: 0.45, bobPhase: 2.4, hasCrystal: true, crystalColor: 0x5eead4 },
] as const;

export interface StoneRingSpec {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export const STONE_RING_SPECS: readonly StoneRingSpec[] = [
  { id: 0, x: 0, y: 184, z: 122, yaw: 0, pitch: 0 },
  { id: 1, x: -128, y: 212, z: 32, yaw: 0.62, pitch: -0.1 },
  { id: 2, x: 134, y: 218, z: 18, yaw: -0.58, pitch: 0.08 },
  { id: 3, x: -118, y: 164, z: -112, yaw: 2.35, pitch: -0.06 },
  { id: 4, x: 122, y: 196, z: -124, yaw: -2.28, pitch: 0.12 },
  { id: 5, x: 0, y: 256, z: -202, yaw: 0, pitch: -0.16 },
] as const;
