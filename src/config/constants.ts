import type {
  EnemyArchetype,
  FloatingIslandSpec,
  GameSettings,
  PlayerLoadout,
  SkyTheme,
} from '../types/game';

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
  // Mobility 2: Astral Blink
  BLINK_DISTANCE: 30,
  BLINK_IFRAME_DURATION: 0.28,
  BLINK_STAMINA_COST: 34,
  BLINK_COOLDOWN: 1.35,
  MAX_PITCH_RAD: 75 * DEG_TO_RAD,
  MAX_BANK_RAD: 38 * DEG_TO_RAD,
  BANK_DAMP_LAMBDA: 10,
  MOUSE_SENSITIVITY_BASE: 0.0022,
  GAMEPAD_YAW_RATE_BASE: 2.35, // rad/s at full stick deflection (1.0x sensitivity)
  GAMEPAD_PITCH_RATE_BASE: 1.75, // rad/s at full stick deflection (1.0x sensitivity)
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
  // Primary 1: Magic Bolt
  BOLT_MP_COST: 4,
  BOLT_COOLDOWN: 0.14,
  BOLT_SPEED: 175,
  BOLT_RANGE: 280,
  BOLT_DAMAGE: 12,
  BOLT_RADIUS: 0.45,
  BOLT_SOFT_LOCK_MAX_ANGLE_RAD: 6 * DEG_TO_RAD,

  // Primary 2: Stardust Spread (3-way fan)
  SPREAD_MP_COST: 7,
  SPREAD_COOLDOWN: 0.26,
  SPREAD_SPEED: 145,
  SPREAD_RANGE: 210,
  SPREAD_DAMAGE: 7,
  SPREAD_RADIUS: 0.42,
  SPREAD_ANGLE_RAD: 5.5 * DEG_TO_RAD,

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

  // Heavy 1: Starlight Lance
  LANCE_MP_COST: 38,
  LANCE_COOLDOWN: 6.0,
  LANCE_CHARGE_TIME: 0.55,
  LANCE_RANGE: 350,
  LANCE_DAMAGE: 55,
  LANCE_RADIUS: 1.8,
  LANCE_BEAM_DURATION: 0.38,

  // Heavy 2: Meteor Flare
  METEOR_MP_COST: 36,
  METEOR_COOLDOWN: 5.5,
  METEOR_CHARGE_TIME: 0.45,
  METEOR_SPEED: 105,
  METEOR_RANGE: 300,
  METEOR_RADIUS: 1.6,
  METEOR_SPLASH_RADIUS: 22,
  METEOR_MAX_DAMAGE: 68,
  METEOR_MIN_DAMAGE: 34,
  METEOR_STUN_SEC: 0.6,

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
  BARRIER_SOLARIS_CORE_REFLECT_DAMAGE: 90,
  BARRIER_SOLARIS_CORE_STUN_SEC: 2.0,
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
  PLAYER_METEORS: 4,
  ENEMY_PROJECTILES: 180,
  HOMING_PROJECTILES: 40,
  PARTICLES: 460,
  MAGIC_CIRCLES: 36,
  BEAMS: 10,
  WARNING_LASERS: 14,
  SHOCKWAVES: 12,
} as const;

export interface EnemyArchetypeConfig {
  archetype: EnemyArchetype;
  maxHp: number;
  shieldHp: number;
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
    shieldHp: 0,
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
    shieldHp: 0,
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
  BLADE: {
    archetype: 'BLADE',
    maxHp: 70,
    shieldHp: 0,
    speed: 52,
    hitRadius: 2.4,
    minRange: 35,
    maxRange: 75,
    telegraphDuration: 0.8,
    attackCooldown: 2.7,
    projectileSpeed: 115,
    projectileDamage: 18,
    projectileRadius: 1.25,
    scoreValue: 750,
  },
  WARDEN: {
    archetype: 'WARDEN',
    maxHp: 110,
    shieldHp: 60,
    speed: 20,
    hitRadius: 2.8,
    minRange: 65,
    maxRange: 125,
    telegraphDuration: 0.85,
    attackCooldown: 3.1,
    projectileSpeed: 68,
    projectileDamage: 10,
    projectileRadius: 0.72,
    scoreValue: 950,
  },
  BOSS: {
    archetype: 'BOSS',
    maxHp: 420,
    shieldHp: 0,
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
  BOSS_SOLARIS: {
    archetype: 'BOSS_SOLARIS',
    maxHp: 520,
    shieldHp: 0,
    speed: 38,
    hitRadius: 4.2,
    minRange: 95,
    maxRange: 175,
    telegraphDuration: 1.0,
    attackCooldown: 3.0,
    projectileSpeed: 84,
    projectileDamage: 16,
    projectileRadius: 1.0,
    scoreValue: 4000,
  },
};

export const BLADE_ATTACK_CONFIG = {
  DASH_SPEED: 115,
  DASH_DURATION: 0.42,
  SLASH_RANGE: 95,
  COUNTER_STUN_SEC: 2.0,
  BREAK_DAMAGE_MULT: 1.5,
} as const;

export const WARDEN_DEFENSE_CONFIG = {
  FRONT_HALF_ANGLE_DEG: 70, // 140 degree frontal coverage
  FRONT_DAMAGE_REDUCTION: 0.75,
  SHIELD_BREAK_STUN_SEC: 1.8,
  BURST_COUNT: 3,
  BURST_INTERVAL_SEC: 0.22,
} as const;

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

export const SOLARIS_ATTACK_CONFIG = {
  FLARE_COUNT_P1: 12,
  FLARE_COUNT_P2: 18,
  FLARE_SPEED: 72,
  FLARE_DAMAGE: 14,
  FLARE_RADIUS: 1.05,
  JUDGEMENT_TELEGRAPH: 1.1,
  JUDGEMENT_BEAM_COUNT: 3,
  JUDGEMENT_BEAM_INTERVAL: 0.28,
  JUDGEMENT_FOLLOWUP_TELEGRAPH: 0.38,
  JUDGEMENT_FOLLOWUP_LOCK_WINDOW: 0.15,
  JUDGEMENT_DAMAGE: 20,
  JUDGEMENT_RADIUS: 2.2,
  JUDGEMENT_RANGE: 380,
  JUDGEMENT_DURATION: 0.34,
  NOVA_TELEGRAPH: 1.4,
  NOVA_RING_SPEARS: 8,
  NOVA_SPEAR_SPEED: 112,
  NOVA_SPEAR_DAMAGE: 16,
  NOVA_CORE_SPEED: 88,
  NOVA_CORE_DAMAGE: 22,
  NOVA_CORE_RADIUS: 1.25,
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
      { archetype: 'SCOUT', count: 2 },
      { archetype: 'SNIPER', count: 2 },
      { archetype: 'BLADE', count: 1 },
    ],
  },
  {
    wave: 3,
    spawns: [
      { archetype: 'SCOUT', count: 2 },
      { archetype: 'SNIPER', count: 2 },
      { archetype: 'BLADE', count: 2 },
      { archetype: 'WARDEN', count: 1 },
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

export const WAVE_4_HARD_SPAWNS: readonly { archetype: EnemyArchetype; count: number }[] = [
  { archetype: 'BOSS_SOLARIS', count: 1 },
  { archetype: 'BLADE', count: 1 },
  { archetype: 'WARDEN', count: 1 },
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

export const DEFAULT_LOADOUT: PlayerLoadout = {
  primary: 'BOLT',
  heavy: 'LANCE',
  mobility: 'ROLL',
};

export const DEFAULT_SETTINGS: GameSettings = {
  mouseSensitivity: 1.0,
  invertY: false,
  masterVolume: 0.8,
  bgmVolume: 0.55,
  quality: 'HIGH',
  difficulty: 'NORMAL',
  skyTheme: 'AZURE_DAY',
  loadout: { ...DEFAULT_LOADOUT },
  gamepadSensitivity: 1.1,
  gamepadDeadzone: 0.15,
  gamepadVibration: true,
};

export interface SkyThemePalette {
  id: SkyTheme;
  label: string;
  // Sky gradient stops (zenith -> upper -> mid -> horizon -> cloudSea -> lower)
  skyZenith: string;
  skyUpper: string;
  skyMid: string;
  skyHorizon: string;
  skyCloudHaze: string;
  skyLower: string;
  backgroundHex: number;
  // Fog
  fogHex: number;
  fogDensity: number;
  // Primary celestial body (Sun or Full Moon)
  celestialPos: readonly [number, number, number];
  celestialDiscHex: number;
  celestialHaloHex: number;
  celestialDiscRadius: number;
  celestialHaloRadius: number;
  isMoon: boolean;
  // Lights
  sunLightHex: number;
  sunLightIntensity: number;
  sunLightPos: readonly [number, number, number];
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  rimLightHex: number;
  rimLightIntensity: number;
  // Clouds & Atmospheric accents
  cloudFloorHex: number;
  cloudFloorEmissiveHex: number;
  cloudFloorEmissiveIntensity: number;
  cloudCeilingHex: number;
  cloudCeilingOpacity: number;
  cumulusHex: number;
  cumulusEmissiveHex: number;
  cumulusEmissiveIntensity: number;
  // Emissive landmark boosts & stars
  crystalEmissiveBoost: number;
  beaconEmissiveBoost: number;
  ringSealOpacity: number;
  showStars: boolean;
  aetherParticleHex: number;
}

export const SKY_THEME_PALETTES: Record<SkyTheme, SkyThemePalette> = {
  AZURE_DAY: {
    id: 'AZURE_DAY',
    label: 'DAY',
    skyZenith: '#17427d',
    skyUpper: '#2e72bd',
    skyMid: '#79bae9',
    skyHorizon: '#d9eefc',
    skyCloudHaze: '#d2e6f7',
    skyLower: '#b5d0e8',
    backgroundHex: 0x67a9e0,
    fogHex: 0xdcebf8,
    fogDensity: 0.00108,
    celestialPos: [480, 740, 420],
    celestialDiscHex: 0xfff8e1,
    celestialHaloHex: 0xffe8a3,
    celestialDiscRadius: 68,
    celestialHaloRadius: 145,
    isMoon: false,
    sunLightHex: 0xfff1d6,
    sunLightIntensity: 1.9,
    sunLightPos: [240, 380, 210],
    hemiSkyHex: 0x9cd3ff,
    hemiGroundHex: 0x5d6e87,
    hemiIntensity: 0.95,
    rimLightHex: 0x7dd3fc,
    rimLightIntensity: 0.45,
    cloudFloorHex: 0xe6f2fc,
    cloudFloorEmissiveHex: 0x5a7390,
    cloudFloorEmissiveIntensity: 0.22,
    cloudCeilingHex: 0xf4faff,
    cloudCeilingOpacity: 0.24,
    cumulusHex: 0xffffff,
    cumulusEmissiveHex: 0x8bb4db,
    cumulusEmissiveIntensity: 0.28,
    crystalEmissiveBoost: 1.0,
    beaconEmissiveBoost: 1.0,
    ringSealOpacity: 0.55,
    showStars: false,
    aetherParticleHex: 0xe0f2fe,
  },
  CRIMSON_DUSK: {
    id: 'CRIMSON_DUSK',
    label: 'DUSK',
    skyZenith: '#1e1b4b',
    skyUpper: '#7c2d62',
    skyMid: '#e06353',
    skyHorizon: '#fdba74',
    skyCloudHaze: '#f4a678',
    skyLower: '#783c4c',
    backgroundHex: 0xe06353,
    fogHex: 0xf4a678,
    fogDensity: 0.00118,
    celestialPos: [-620, 220, -480],
    celestialDiscHex: 0xffd58a,
    celestialHaloHex: 0xff7b47,
    celestialDiscRadius: 96,
    celestialHaloRadius: 210,
    isMoon: false,
    sunLightHex: 0xff9e5e,
    sunLightIntensity: 2.05,
    sunLightPos: [-320, 140, -260],
    hemiSkyHex: 0xf9a8d4,
    hemiGroundHex: 0x3b2f4a,
    hemiIntensity: 0.92,
    rimLightHex: 0xfdba74,
    rimLightIntensity: 0.55,
    cloudFloorHex: 0xfcd5b5,
    cloudFloorEmissiveHex: 0x9a3d4d,
    cloudFloorEmissiveIntensity: 0.36,
    cloudCeilingHex: 0xfecdd3,
    cloudCeilingOpacity: 0.26,
    cumulusHex: 0xffe4c4,
    cumulusEmissiveHex: 0xd96b6b,
    cumulusEmissiveIntensity: 0.42,
    crystalEmissiveBoost: 1.25,
    beaconEmissiveBoost: 1.25,
    ringSealOpacity: 0.66,
    showStars: false,
    aetherParticleHex: 0xfde68a,
  },
  STARLIT_NIGHT: {
    id: 'STARLIT_NIGHT',
    label: 'NIGHT',
    skyZenith: '#050b1c',
    skyUpper: '#0c1b3d',
    skyMid: '#172e5c',
    skyHorizon: '#264170',
    skyCloudHaze: '#1c3259',
    skyLower: '#0b162e',
    backgroundHex: 0x172e5c,
    fogHex: 0x1a3058,
    fogDensity: 0.00095,
    celestialPos: [420, 620, -520],
    celestialDiscHex: 0xe2f1ff,
    celestialHaloHex: 0x7dd3fc,
    celestialDiscRadius: 84,
    celestialHaloRadius: 195,
    isMoon: true,
    sunLightHex: 0xa5c8ff,
    sunLightIntensity: 1.25,
    sunLightPos: [220, 340, -280],
    hemiSkyHex: 0x476fa8,
    hemiGroundHex: 0x1a2540,
    hemiIntensity: 0.85,
    rimLightHex: 0x38bdf8,
    rimLightIntensity: 0.8,
    cloudFloorHex: 0x4b6a9b,
    cloudFloorEmissiveHex: 0x182b4c,
    cloudFloorEmissiveIntensity: 0.34,
    cloudCeilingHex: 0x6085ba,
    cloudCeilingOpacity: 0.16,
    cumulusHex: 0x7a99c4,
    cumulusEmissiveHex: 0x1e3a5f,
    cumulusEmissiveIntensity: 0.38,
    crystalEmissiveBoost: 1.7,
    beaconEmissiveBoost: 1.7,
    ringSealOpacity: 0.8,
    showStars: true,
    aetherParticleHex: 0x7dd3fc,
  },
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
  PLAYER_SPREAD: 0x67e8f9,
  PLAYER_HOMING: 0xfbbf24,
  PLAYER_LANCE: 0x7dd3fc,
  PLAYER_METEOR: 0xff6b2b,
  BLINK_TRAIL: 0x22d3ee,
  BARRIER_COLOR: 0x38bdf8,
  BARRIER_JUST_GUARD: 0xfef08a,
  SCOUT_ROBE: 0x7f1d1d,
  SCOUT_ACCENT: 0xf97316,
  SNIPER_ROBE: 0x312e81,
  SNIPER_ACCENT: 0xf43f5e,
  BLADE_ROBE: 0x111827,
  BLADE_ACCENT: 0x34d399,
  WARDEN_ROBE: 0xe2e8f0,
  WARDEN_SHIELD: 0x60a5fa,
  BOSS_ROBE: 0x3b0764,
  BOSS_GOLD: 0xf59e0b,
  BOSS_AURA: 0xc084fc,
  SOLARIS_ROBE: 0xf8fafc,
  SOLARIS_GOLD: 0xfbbf24,
  SOLARIS_FLARE: 0xff7b2e,
  ENEMY_BOLT: 0xf97316,
  ENEMY_SNIPE: 0xf43f5e,
  ENEMY_SLASH: 0x34d399,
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
