import type { FloatingIslandSpec, GameSettings } from '../types/game';

const DEG_TO_RAD = Math.PI / 180;

export const LOOP_CONFIG = {
  MAX_DT: 0.05,
  HUD_EMIT_INTERVAL: 0.04, // 25 Hz (within 20-30 Hz spec)
  COUNTDOWN_DURATION: 3.0,
  FLY_BANNER_DURATION: 0.65,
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
  PLAYER_COLLISION_RADIUS: 1.4,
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
  SPAWN_YAW: 0, // Faces -Z directly toward central tower and starter ring
  SPAWN_PITCH: -0.04,
} as const;

export const DEFAULT_SETTINGS: GameSettings = {
  mouseSensitivity: 1.0,
  invertY: false,
  masterVolume: 0.8,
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
} as const;

/**
 * Deterministic layout of 14 floating islands surrounding the central ancient arcane tower.
 * Keeps the central spawn corridor (x ~ 0, z ~ 140..230, y ~ 170..200) completely clear.
 */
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

/**
 * 6 monumental floating stone arcane rings (35m diameter).
 * Ring 0 sits directly ahead of the player spawn vista so the player can fly right through it.
 */
export const STONE_RING_SPECS: readonly StoneRingSpec[] = [
  { id: 0, x: 0, y: 184, z: 122, yaw: 0, pitch: 0 },
  { id: 1, x: -128, y: 212, z: 32, yaw: 0.62, pitch: -0.1 },
  { id: 2, x: 134, y: 218, z: 18, yaw: -0.58, pitch: 0.08 },
  { id: 3, x: -118, y: 164, z: -112, yaw: 2.35, pitch: -0.06 },
  { id: 4, x: 122, y: 196, z: -124, yaw: -2.28, pitch: 0.12 },
  { id: 5, x: 0, y: 256, z: -202, yaw: 0, pitch: -0.16 },
] as const;
