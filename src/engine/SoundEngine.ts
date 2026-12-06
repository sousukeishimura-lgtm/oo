import type { ProjectileKind } from '../types/game';
import { clamp } from './MathUtils';

export interface WindAudioParams {
  cutoffHz: number;
  gain: number;
}

export type BgmMode = 'NONE' | 'NORMAL' | 'BOSS_P1' | 'BOSS_P2';

export interface BgmModeConfig {
  mode: BgmMode;
  bpm: number;
  stepDurationSec: number;
  hasKick: boolean;
  hasPad: boolean;
  hasLead: boolean;
  hasOffbeatHat: boolean;
  filterCutoffHz: number;
}

const BGM_MODE_CONFIGS: Readonly<Record<BgmMode, BgmModeConfig>> = {
  NONE: {
    mode: 'NONE',
    bpm: 0,
    stepDurationSec: 0,
    hasKick: false,
    hasPad: false,
    hasLead: false,
    hasOffbeatHat: false,
    filterCutoffHz: 0,
  },
  NORMAL: {
    mode: 'NORMAL',
    bpm: 132,
    stepDurationSec: 60 / 132 / 4, // 16th-note step
    hasKick: false,
    hasPad: false,
    hasLead: false,
    hasOffbeatHat: false,
    filterCutoffHz: 1150,
  },
  BOSS_P1: {
    mode: 'BOSS_P1',
    bpm: 146,
    stepDurationSec: 60 / 146 / 4,
    hasKick: true,
    hasPad: true,
    hasLead: false,
    hasOffbeatHat: false,
    filterCutoffHz: 1450,
  },
  BOSS_P2: {
    mode: 'BOSS_P2',
    bpm: 158,
    stepDurationSec: 60 / 158 / 4,
    hasKick: true,
    hasPad: true,
    hasLead: true,
    hasOffbeatHat: true,
    filterCutoffHz: 1850,
  },
};

/**
 * Pure helper computing dynamic BGM tempo and arrangement flags per combat mode.
 * Returns pre-allocated immutable config objects (Zero-GC) and is exported for node:test.
 */
export function getBgmModeConfig(mode: BgmMode): BgmModeConfig {
  return BGM_MODE_CONFIGS[mode] ?? BGM_MODE_CONFIGS.NONE;
}

/**
 * Zero-GC procedural wind filter cutoff (200Hz..1800Hz) and gain writer.
 */
export function computeWindAudioParamsInto(
  speed: number,
  isBoosted: boolean,
  active: boolean,
  out: WindAudioParams,
): WindAudioParams {
  if (!active) {
    out.cutoffHz = 200;
    out.gain = 0;
    return out;
  }
  const speedRatio = clamp(speed / 78, 0, 1.2);
  const boostLift = isBoosted ? 280 : 0;
  out.cutoffHz = clamp(200 + speedRatio * 1350 + boostLift, 200, 1800);
  out.gain = clamp(0.012 + speedRatio * 0.11 + (isBoosted ? 0.045 : 0), 0, 0.18);
  return out;
}

/**
 * Pure helper computing procedural wind filter cutoff (200Hz..1800Hz) and gain from flight speed.
 * Exported separately for deterministic node:test verification.
 */
export function computeWindAudioParams(
  speed: number,
  isBoosted: boolean,
  active: boolean,
): WindAudioParams {
  return computeWindAudioParamsInto(speed, isBoosted, active, {
    cutoffHz: 200,
    gain: 0,
  });
}

// D Minor / D Dorian palette (Hz)
const NOTE = {
  D3: 146.83,
  F3: 174.61,
  G3: 196.0,
  A3: 220.0,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  F4: 349.23,
  G4: 392.0,
  A4: 440.0,
  C5: 523.25,
  D5: 587.33,
} as const;

// 16-step arpeggio patterns (4 bars of 16th notes = 64 steps, repeating per bar with chord shift)
const NORMAL_ARP_STEPS: readonly number[] = [
  NOTE.D4, NOTE.F4, NOTE.A4, NOTE.D5, NOTE.C5, NOTE.A4, NOTE.F4, NOTE.A4,
  NOTE.G4, NOTE.A4, NOTE.C5, NOTE.A4, NOTE.F4, NOTE.E4, NOTE.D4, NOTE.A3,
];

const BOSS_ARP_STEPS: readonly number[] = [
  NOTE.D4, NOTE.A4, NOTE.F4, NOTE.D5, NOTE.A4, NOTE.G4, NOTE.F4, NOTE.E4,
  NOTE.D4, NOTE.F4, NOTE.C5, NOTE.A4, NOTE.G4, NOTE.F4, NOTE.E4, NOTE.A4,
];

const NORMAL_BASS_BARS: readonly number[] = [NOTE.D3, NOTE.C4 * 0.5, NOTE.G3, NOTE.A3];
const BOSS_BASS_BARS: readonly number[] = [NOTE.D3, NOTE.F3, NOTE.G3, NOTE.A3];

// Boss Phase 2 soaring octave lead (0 = rest)
const BOSS_P2_LEAD_STEPS: readonly number[] = [
  NOTE.D5, 0, NOTE.C5, NOTE.A4, 0, NOTE.G4, NOTE.A4, 0,
  NOTE.D5, 0, NOTE.C5, NOTE.D5, NOTE.A4, 0, NOTE.F4, NOTE.G4,
];

const PAD_DETUNES: readonly number[] = [-7, 7];
const BGM_LOOKAHEAD_INTERVAL_MS = 25;
const BGM_SCHEDULE_AHEAD_SEC = 0.12;
const BGM_MAX_STEPS_PER_TICK = 4;

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * 100% Procedural Web Audio API Sound & Dynamic BGM Engine (Zero external audio files).
 * Signal chain:
 *   [SFX / Wind] -> sfxGain --\
 *                              +-> masterGain -> DynamicsCompressor -> destination
 *   [Lookahead BGM] -> bgmGain /
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Looped wind ambience nodes
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Active Starlight Lance charge oscillator (cleanly stopped on cancel/dispose)
  private activeChargeOsc: OscillatorNode | null = null;
  private activeChargeGain: GainNode | null = null;

  // Lookahead BGM scheduler state
  private bgmMode: BgmMode = 'NONE';
  private bgmTimerId: number | null = null;
  private nextNoteTime = 0;
  private currentStep = 0;

  // Volume & throttle state
  private masterVolume = 0.8;
  private bgmVolume = 0.55;
  private isMuted = false;
  private isDisposed = false;
  private lastHitSfxTime = -1;
  private lastTelegraphSfxTime = -1;
  private lastEnemyFireSfxTime = -1;
  private activeTelegraphCount = 0;
  private readonly windParamsScratch: WindAudioParams = { cutoffHz: 200, gain: 0 };

  public constructor(initialMasterVolume = 0.8, initialBgmVolume = 0.55) {
    this.masterVolume = clamp(initialMasterVolume, 0, 1);
    this.bgmVolume = clamp(initialBgmVolume, 0, 1);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.handleFirstGesture, { passive: true });
      window.addEventListener('keydown', this.handleFirstGesture, { passive: true });
    }
  }

  private readonly handleFirstGesture = (): void => {
    this.unlock();
  };

  /**
   * Initializes and resumes AudioContext safely on first user gesture.
   */
  public unlock(): void {
    if (this.isDisposed) return;

    if (!this.ctx) {
      const Ctor = getAudioContextCtor();
      if (!Ctor) return;
      try {
        const ctx = new Ctor();
        this.ctx = ctx;

        // Bus graph: (sfxGain + bgmGain) -> masterGain -> DynamicsCompressor -> destination
        const masterGain = ctx.createGain();
        masterGain.gain.value = this.isMuted ? 0 : this.masterVolume;

        const sfxGain = ctx.createGain();
        sfxGain.gain.value = 1.0;

        const bgmGain = ctx.createGain();
        bgmGain.gain.value =
          this.isMuted || this.bgmMode === 'NONE' ? 0 : this.bgmVolume;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 8;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.15;

        sfxGain.connect(masterGain);
        bgmGain.connect(masterGain);
        masterGain.connect(compressor);
        compressor.connect(ctx.destination);

        this.masterGain = masterGain;
        this.sfxGain = sfxGain;
        this.bgmGain = bgmGain;
        this.compressor = compressor;

        // Pre-generate 2-second white noise buffer once
        const sampleRate = ctx.sampleRate;
        const length = Math.max(1, Math.floor(sampleRate * 2));
        const buffer = ctx.createBuffer(1, length, sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        this.noiseBuffer = buffer;

        // Start continuous wind loop through lowpass filter into sfxGain
        const windSource = ctx.createBufferSource();
        windSource.buffer = buffer;
        windSource.loop = true;

        const windFilter = ctx.createBiquadFilter();
        windFilter.type = 'lowpass';
        windFilter.frequency.value = 200;
        windFilter.Q.value = 0.85;

        const windGain = ctx.createGain();
        windGain.gain.value = 0;

        windSource.connect(windFilter);
        windFilter.connect(windGain);
        windGain.connect(sfxGain);
        windSource.start();

        this.windSource = windSource;
        this.windFilter = windFilter;
        this.windGain = windGain;

        if (this.bgmMode !== 'NONE' && !this.isMuted) {
          this.nextNoteTime = ctx.currentTime + 0.06;
          this.startBgmScheduler();
        }
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended' && !this.isMuted) {
      this.ctx.resume().catch(() => {
        // Ignore browser autoplay rejection until next gesture
      });
    }

    if (this.ctx && this.bgmMode !== 'NONE' && !this.isMuted) {
      if (this.nextNoteTime < this.ctx.currentTime) {
        this.nextNoteTime = this.ctx.currentTime + 0.05;
      }
      this.startBgmScheduler();
    }
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 1);
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.isMuted ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(target, now, 0.03);
  }

  public setBgmVolume(volume: number): void {
    this.bgmVolume = clamp(volume, 0, 1);
    if (!this.ctx || !this.bgmGain) return;
    const now = this.ctx.currentTime;
    const target = this.isMuted || this.bgmMode === 'NONE' ? 0 : this.bgmVolume;
    this.bgmGain.gain.setTargetAtTime(target, now, 0.03);
  }

  public setMuted(muted: boolean): void {
    if (this.isMuted === muted) return;
    this.isMuted = muted;
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    if (muted) {
      this.stopLanceCharge();
      this.stopBgmScheduler();
      this.masterGain.gain.setTargetAtTime(0, now, 0.025);
      if (this.bgmGain) {
        this.bgmGain.gain.setTargetAtTime(0, now, 0.025);
      }
      if (this.windGain) {
        this.windGain.gain.setTargetAtTime(0, now, 0.025);
      }
    } else {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {
          // Ignore resume error
        });
      }
      this.masterGain.gain.setTargetAtTime(this.masterVolume, now, 0.04);
      if (this.bgmGain) {
        const bgmTarget = this.bgmMode === 'NONE' ? 0 : this.bgmVolume;
        this.bgmGain.gain.setTargetAtTime(bgmTarget, now, 0.05);
      }
      if (this.bgmMode !== 'NONE') {
        // Reset nextNoteTime strictly ahead of now to guarantee zero catch-up burst on resume
        this.nextNoteTime = now + 0.05;
        this.startBgmScheduler();
      }
    }
  }

  /**
   * Switches dynamic BGM mode seamlessly with fade out on NONE and single-timer lifecycle.
   */
  public setBgmMode(mode: BgmMode): void {
    if (this.isDisposed) return;
    const prevMode = this.bgmMode;
    this.bgmMode = mode;

    if (mode === 'NONE') {
      this.stopBgmScheduler();
      if (this.ctx && this.bgmGain) {
        this.bgmGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
      return;
    }

    if (this.ctx && this.bgmGain) {
      const now = this.ctx.currentTime;
      const targetGain = this.isMuted ? 0 : this.bgmVolume;
      this.bgmGain.gain.setTargetAtTime(targetGain, now, 0.06);

      if (prevMode === 'NONE') {
        this.currentStep = 0;
        this.nextNoteTime = now + 0.06;
      } else if (this.nextNoteTime < now) {
        this.nextNoteTime = now + 0.05;
      }

      if (!this.isMuted) {
        this.startBgmScheduler();
      }
    }
  }

  public getBgmMode(): BgmMode {
    return this.bgmMode;
  }

  private startBgmScheduler(): void {
    if (this.isDisposed || this.bgmTimerId !== null) return;
    if (typeof window === 'undefined') return;
    this.bgmTimerId = window.setInterval(
      this.scheduleBgmLookahead,
      BGM_LOOKAHEAD_INTERVAL_MS,
    );
  }

  private stopBgmScheduler(): void {
    if (this.bgmTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.bgmTimerId);
      this.bgmTimerId = null;
    }
  }

  private readonly scheduleBgmLookahead = (): void => {
    if (
      this.isDisposed ||
      this.isMuted ||
      this.bgmMode === 'NONE' ||
      !this.ctx ||
      !this.bgmGain
    ) {
      return;
    }
    if (this.ctx.state !== 'running') return;
    if (this.masterVolume <= 0.001 || this.bgmVolume <= 0.001) return;

    const cfg = getBgmModeConfig(this.bgmMode);
    if (cfg.stepDurationSec <= 0) return;

    const now = this.ctx.currentTime;
    // Catch-up burst prevention: never schedule backlog steps after tab switch or pause
    if (this.nextNoteTime < now) {
      this.nextNoteTime = now + 0.05;
    }

    let scheduled = 0;
    while (
      this.nextNoteTime < now + BGM_SCHEDULE_AHEAD_SEC &&
      scheduled < BGM_MAX_STEPS_PER_TICK
    ) {
      this.scheduleBgmStep(this.currentStep, this.nextNoteTime, cfg);
      this.nextNoteTime += cfg.stepDurationSec;
      this.currentStep = (this.currentStep + 1) % 64;
      scheduled++;
    }
  };

  private scheduleBgmStep(step: number, time: number, cfg: BgmModeConfig): void {
    const ctx = this.ctx;
    const out = this.bgmGain;
    if (!ctx || !out) return;

    const stepInBar = step % 16;
    const barIndex = Math.floor(step / 16) % 4;
    const dur = cfg.stepDurationSec;

    // 1. 16th-note triangle arpeggio (airy, filtered fantasy sky motion)
    const arpTable = cfg.mode === 'NORMAL' ? NORMAL_ARP_STEPS : BOSS_ARP_STEPS;
    const arpFreq = arpTable[stepInBar];
    {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(arpFreq, time);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(cfg.filterCutoffHz, time);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0008, time);
      g.gain.linearRampToValueAtTime(0.075, time + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, time + dur * 0.92);

      osc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }

    // 2. 8th-note driving root bass (filtered sawtooth)
    if (stepInBar % 2 === 0) {
      const bassTable = cfg.mode === 'NORMAL' ? NORMAL_BASS_BARS : BOSS_BASS_BARS;
      const bassFreq = bassTable[barIndex];
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(bassFreq, time);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 1.6;
      lp.frequency.setValueAtTime(cfg.hasKick ? 560 : 420, time);
      lp.frequency.exponentialRampToValueAtTime(190, time + dur * 1.8);

      const g = ctx.createGain();
      const peak = cfg.hasKick ? 0.115 : 0.095;
      g.gain.setValueAtTime(0.0008, time);
      g.gain.linearRampToValueAtTime(peak, time + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, time + dur * 1.85);

      osc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(time);
      osc.stop(time + dur * 1.95);
    }

    // 3. Subtle filtered noise hi-hat (quarter/8th in Normal/Boss P1, extra offbeats in Boss P2)
    const playHat =
      stepInBar % 4 === 2 || (cfg.hasOffbeatHat && stepInBar % 2 === 1);
    if (playHat && this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(6800, time);

      const g = ctx.createGain();
      const hatPeak = stepInBar % 4 === 2 ? 0.036 : 0.024;
      g.gain.setValueAtTime(0.0008, time);
      g.gain.linearRampToValueAtTime(hatPeak, time + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0008, time + 0.045);

      noise.connect(hp);
      hp.connect(g);
      g.connect(out);
      noise.start(time);
      noise.stop(time + 0.055);
    }

    // 4. Boss heavy four-on-the-floor kick (120Hz -> 42Hz pitch drop)
    if (cfg.hasKick && stepInBar % 4 === 0) {
      const kick = ctx.createOscillator();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(120, time);
      kick.frequency.exponentialRampToValueAtTime(42, time + 0.12);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, time);
      g.gain.linearRampToValueAtTime(0.24, time + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, time + 0.16);

      kick.connect(g);
      g.connect(out);
      kick.start(time);
      kick.stop(time + 0.18);
    }

    // 5. Boss detuned ethereal dark minor pad on bar downbeat
    if (cfg.hasPad && stepInBar === 0) {
      const root = BOSS_BASS_BARS[barIndex] * 2;
      const padDur = dur * 15.5;
      for (let d = 0; d < PAD_DETUNES.length; d++) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(root, time);
        osc.detune.setValueAtTime(PAD_DETUNES[d], time);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(780, time);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0008, time);
        g.gain.linearRampToValueAtTime(0.042, time + 0.18);
        g.gain.setValueAtTime(0.04, time + padDur * 0.72);
        g.gain.exponentialRampToValueAtTime(0.0008, time + padDur);

        osc.connect(lp);
        lp.connect(g);
        g.connect(out);
        osc.start(time);
        osc.stop(time + padDur + 0.03);
      }
    }

    // 6. Boss Phase 2 soaring octave climax lead
    if (cfg.hasLead) {
      const leadFreq = BOSS_P2_LEAD_STEPS[stepInBar];
      if (leadFreq > 0) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(leadFreq, time);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2400, time);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0008, time);
        g.gain.linearRampToValueAtTime(0.095, time + 0.014);
        g.gain.exponentialRampToValueAtTime(0.0008, time + dur * 1.7);

        osc.connect(lp);
        lp.connect(g);
        g.connect(out);
        osc.start(time);
        osc.stop(time + dur * 1.8);
      }
    }
  }

  /**
   * Wave 4 Boss Approaching warning siren: two heavy low-frequency resonant pulses.
   */
  public playBossWarning(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    for (let pulse = 0; pulse < 2; pulse++) {
      const start = now + pulse * 0.44;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(175, start);
      osc.frequency.exponentialRampToValueAtTime(125, start + 0.34);

      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(87.5, start);
      sub.frequency.exponentialRampToValueAtTime(62.5, start + 0.34);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(640, start);
      lp.frequency.exponentialRampToValueAtTime(240, start + 0.34);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.24, start + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.36);

      osc.connect(lp);
      sub.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(start);
      sub.start(start);
      osc.stop(start + 0.38);
      sub.stop(start + 0.38);
    }
  }

  /**
   * 1. Continuous wind ambience driven by player speed (Zero-GC per frame).
   */
  public updateWind(speed: number, isBoosted: boolean, active: boolean): void {
    if (!this.ctx || !this.windFilter || !this.windGain) return;
    const now = this.ctx.currentTime;
    const params = computeWindAudioParamsInto(
      speed,
      isBoosted,
      active && !this.isMuted,
      this.windParamsScratch,
    );
    this.windFilter.frequency.setTargetAtTime(params.cutoffHz, now, 0.06);
    this.windGain.gain.setTargetAtTime(params.gain, now, 0.06);
  }

  /**
   * 2. Magic Bolt fire: triangle + square rapid downward pitch sweep (900Hz -> 220Hz, 0.09s)
   * with +-5% random pitch variation to avoid rapid-fire ear fatigue.
   */
  public playBolt(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;
    const jitter = 1 + (Math.random() * 2 - 1) * 0.05;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.092);
    gain.connect(out);

    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.setValueAtTime(900 * jitter, now);
    tri.frequency.exponentialRampToValueAtTime(220 * jitter, now + 0.09);

    const sq = ctx.createOscillator();
    sq.type = 'square';
    sq.frequency.setValueAtTime(900 * 0.5 * jitter, now);
    sq.frequency.exponentialRampToValueAtTime(220 * 0.5 * jitter, now + 0.09);

    const sqGain = ctx.createGain();
    sqGain.gain.value = 0.25;

    tri.connect(gain);
    sq.connect(sqGain);
    sqGain.connect(gain);

    tri.start(now);
    sq.start(now);
    tri.stop(now + 0.096);
    sq.stop(now + 0.096);
  }

  /**
   * 3. Homing Missiles salvo: bandpass noise thruster + 4 ascending chimes spaced 0.05s apart.
   */
  public playHomingSalvo(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(1450, now);
    bp.frequency.exponentialRampToValueAtTime(520, now + 0.28);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.22, now + 0.03);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.29);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.3);

    const freqs = [660, 825, 990, 1320];
    for (let i = 0; i < freqs.length; i++) {
      const start = now + i * 0.05;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], start);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 1.12, start + 0.09);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.11, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.13);

      osc.connect(g);
      g.connect(out);
      osc.start(start);
      osc.stop(start + 0.14);
    }
  }

  /**
   * 4a. Starlight Lance 0.55s rising charge sine tone.
   */
  public playLanceCharge(duration = 0.55): void {
    if (!this.canPlaySfx()) return;
    this.stopLanceCharge();
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + duration);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + duration * 0.85);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration + 0.04);

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + duration + 0.05);

    this.activeChargeOsc = osc;
    this.activeChargeGain = g;
    osc.onended = () => {
      if (this.activeChargeOsc === osc) {
        this.activeChargeOsc = null;
        this.activeChargeGain = null;
      }
    };
  }

  public stopLanceCharge(): void {
    if (this.activeChargeOsc && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        this.activeChargeGain?.gain.cancelScheduledValues(now);
        this.activeChargeGain?.gain.setTargetAtTime(0.0001, now, 0.015);
        this.activeChargeOsc.stop(now + 0.04);
      } catch {
        // Ignore already-stopped oscillator
      }
    }
    this.activeChargeOsc = null;
    this.activeChargeGain = null;
  }

  /**
   * 4b. Starlight Lance fire: sub-bass punch (110Hz -> 38Hz) + lowpass noise blast.
   */
  public playLanceFire(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    this.stopLanceCharge();
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.34);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.36, now + 0.015);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    sub.connect(subGain);
    subGain.connect(out);
    sub.start(now);
    sub.stop(now + 0.4);

    const beamOsc = ctx.createOscillator();
    beamOsc.type = 'sawtooth';
    beamOsc.frequency.setValueAtTime(760, now);
    beamOsc.frequency.exponentialRampToValueAtTime(190, now + 0.28);

    const beamFilter = ctx.createBiquadFilter();
    beamFilter.type = 'lowpass';
    beamFilter.frequency.setValueAtTime(2600, now);
    beamFilter.frequency.exponentialRampToValueAtTime(420, now + 0.3);

    const beamGain = ctx.createGain();
    beamGain.gain.setValueAtTime(0.14, now);
    beamGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    beamOsc.connect(beamFilter);
    beamFilter.connect(beamGain);
    beamGain.connect(out);
    beamOsc.start(now);
    beamOsc.stop(now + 0.34);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1800, now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.34);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.28, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.38);
  }

  /**
   * 5. Aegis Barrier deployment: crisp crystalline high shimmer (played on open only).
   */
  public playBarrierOpen(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const partials = [1318.5, 1975.5, 2637.0];
    for (let i = 0; i < partials.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(partials[i] * 0.96, now);
      osc.frequency.exponentialRampToValueAtTime(partials[i], now + 0.08);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.08 / (i + 1), now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.28);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.3);
    }
  }

  /**
   * 6. Just Guard success: bright metallic bell triad (880 + 1320 + 1760Hz) + sharp reflect zap.
   */
  public playJustGuard(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const bellFreqs = [880, 1320, 1760];
    for (let i = 0; i < bellFreqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(bellFreqs[i], now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.16 / (1 + i * 0.35), now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.56);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.58);
    }

    const ricochet = ctx.createOscillator();
    ricochet.type = 'triangle';
    ricochet.frequency.setValueAtTime(1400, now);
    ricochet.frequency.exponentialRampToValueAtTime(2800, now + 0.045);
    ricochet.frequency.exponentialRampToValueAtTime(920, now + 0.14);

    const rGain = ctx.createGain();
    rGain.gain.setValueAtTime(0.001, now);
    rGain.gain.linearRampToValueAtTime(0.16, now + 0.01);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    ricochet.connect(rGain);
    rGain.connect(out);
    ricochet.start(now);
    ricochet.stop(now + 0.17);
  }

  /**
   * 7. Barrel Roll: short sharp bandpass wind swish (0.25s).
   */
  public playBarrelRoll(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.6;
    bp.frequency.setValueAtTime(480, now);
    bp.frequency.exponentialRampToValueAtTime(1650, now + 0.1);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.25);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    noise.connect(bp);
    bp.connect(g);
    g.connect(out);
    noise.start(now);
    noise.stop(now + 0.26);
  }

  /**
   * 8a. Enemy heavy/sniper attack telegraph warning tone (capped concurrency).
   */
  public playEnemyTelegraph(isBoss: boolean): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (this.activeTelegraphCount >= 2 || now - this.lastTelegraphSfxTime < 0.22) {
      return;
    }
    this.lastTelegraphSfxTime = now;
    this.activeTelegraphCount++;

    const out = this.sfxGain!;
    const dur = isBoss ? 0.34 : 0.22;
    const osc = ctx.createOscillator();
    osc.type = isBoss ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isBoss ? 340 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(isBoss ? 780 : 940, now + dur);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = isBoss ? 700 : 1000;
    filter.Q.value = 1.5;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(isBoss ? 0.13 : 0.085, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    osc.connect(filter);
    filter.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + dur + 0.02);
    osc.onended = () => {
      this.activeTelegraphCount = Math.max(0, this.activeTelegraphCount - 1);
    };
  }

  /**
   * 8b. Enemy projectile fire SFX (throttled >= 0.09s so multi-orb rings never clip or clutter).
   */
  public playEnemyFire(kind: ProjectileKind): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (now - this.lastEnemyFireSfxTime < 0.09) return;
    this.lastEnemyFireSfxTime = now;

    const out = this.sfxGain!;
    const jitter = 1 + (Math.random() * 2 - 1) * 0.04;

    if (kind === 'ENEMY_SNIPE' || kind === 'SOLARIS_SPEAR') {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1460 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(290 * jitter, now + 0.14);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1150;
      bp.Q.value = 1.6;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.15);

      osc.connect(bp);
      bp.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.16);
      return;
    }

    if (kind === 'BOSS_HOMING_SPEAR' || kind === 'SOLARIS_CORE_SPEAR') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(
        (kind === 'SOLARIS_CORE_SPEAR' ? 1240 : 980) * jitter,
        now,
      );
      osc.frequency.exponentialRampToValueAtTime(410 * jitter, now + 0.18);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.12, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.2);
      return;
    }

    if (kind === 'BOSS_RING_ORB' || kind === 'SOLARIS_FLARE') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(
        (kind === 'SOLARIS_FLARE' ? 540 : 430) * jitter,
        now,
      );
      osc.frequency.exponentialRampToValueAtTime(185 * jitter, now + 0.11);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.095, now + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.13);
      return;
    }

    if (kind === 'ENEMY_SLASH') {
      this.playBladeDash();
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(240 * jitter, now + 0.085);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.092);

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /**
   * 8c. Stardust Spread: crisp 3-bolt fanned arcane shimmer.
   */
  public playSpread(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;
    const baseFreqs = [960, 1140, 1320];

    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.016;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreqs[i], t);
      osc.frequency.exponentialRampToValueAtTime(290, t + 0.08);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.1, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.088);

      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.095);
    }
  }

  /**
   * 8d. Meteor Flare launch: heavy fiery whoosh + descending solar resonance.
   */
  public playMeteorFire(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    this.stopLanceCharge();
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.28);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1100, now);
    lp.frequency.exponentialRampToValueAtTime(240, now + 0.28);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    osc.connect(lp);
    lp.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.32);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const nLp = ctx.createBiquadFilter();
    nLp.type = 'bandpass';
    nLp.frequency.setValueAtTime(920, now);
    nLp.frequency.exponentialRampToValueAtTime(260, now + 0.28);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.22, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    noise.connect(nLp);
    nLp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.31);
  }

  /**
   * 8e. Meteor Flare detonation: colossal sub-bass boom + fiery shockwave rumble.
   */
  public playMeteorExplode(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.58);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.42, now + 0.015);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);

    sub.connect(subGain);
    subGain.connect(out);
    sub.start(now);
    sub.stop(now + 0.65);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + 0.62);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.34, now + 0.018);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.64);

    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.66);
  }

  /**
   * 8f. Astral Blink: crisp spatial phase-shift chime + upward crystalline sweep.
   */
  public playBlink(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(2240, now + 0.14);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.21);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2400, now);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.14, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.15);
  }

  /**
   * 8g. Warden Shield metallic clang when blocking frontal normal fire.
   */
  public playShieldHit(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const partials = [920, 1480];
    for (let i = 0; i < partials.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(partials[i], now);
      osc.frequency.exponentialRampToValueAtTime(partials[i] * 0.82, now + 0.12);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(i === 0 ? 0.14 : 0.05, now + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.13);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.14);
    }
  }

  /**
   * 8h. Warden Shield Break crystalline shatter burst.
   */
  public playShieldBreak(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const shards = [1760, 1318, 987, 659];
    for (let i = 0; i < shards.length; i++) {
      const t = now + i * 0.025;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(shards[i], t);
      osc.frequency.exponentialRampToValueAtTime(shards[i] * 0.65, t + 0.16);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.18);

      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.19);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3200, now);
    bp.Q.value = 1.4;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.24, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.3);
  }

  /**
   * 8i. Blade Witch high-speed emerald dash & wind-slash SFX.
   */
  public playBladeDash(): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.2;
    bp.frequency.setValueAtTime(850, now);
    bp.frequency.exponentialRampToValueAtTime(2900, now + 0.08);
    bp.frequency.exponentialRampToValueAtTime(520, now + 0.24);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.26, now + 0.02);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.26);

    const slash = ctx.createOscillator();
    slash.type = 'sawtooth';
    slash.frequency.setValueAtTime(1680, now);
    slash.frequency.exponentialRampToValueAtTime(420, now + 0.14);

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.09, now);
    sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.15);

    slash.connect(sGain);
    sGain.connect(out);
    slash.start(now);
    slash.stop(now + 0.16);
  }

  /**
   * 9a. Projectile hit confirmation click + bright ping.
   */
  public playHit(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (now - this.lastHitSfxTime < 0.04) return;
    this.lastHitSfxTime = now;

    const out = this.sfxGain!;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1750, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.055);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  /**
   * 9b. Enemy defeat low explosion noise + sub-bass thump.
   */
  public playEnemyDefeat(isBoss: boolean): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;
    const dur = isBoss ? 0.78 : 0.42;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isBoss ? 680 : 540, now);
    lp.frequency.exponentialRampToValueAtTime(65, now + dur);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(isBoss ? 0.36 : 0.25, now + 0.015);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + dur + 0.02);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(isBoss ? 92 : 108, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + dur * 0.85);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(isBoss ? 0.36 : 0.24, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.9);

    sub.connect(subGain);
    subGain.connect(out);
    sub.start(now);
    sub.stop(now + dur);
  }

  /**
   * 9c. Player hit dull thud (or crystalline damped shield impact if guarded).
   */
  public playPlayerDamage(guarded: boolean): void {
    if (!this.canPlaySfx() || !this.noiseBuffer) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    if (guarded) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(310, now + 0.14);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.15, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.16);
      return;
    }

    const thud = ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(145, now);
    thud.frequency.exponentialRampToValueAtTime(44, now + 0.22);

    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.32, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    thud.connect(tGain);
    tGain.connect(out);
    thud.start(now);
    thud.stop(now + 0.25);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.18, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.2);
  }

  /**
   * 10a. Stone arcane ring pass-through ascending arpeggio.
   */
  public playRingBoost(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], t);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.26);

      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.28);
    }
  }

  /**
   * 10b. Countdown tick (3, 2, 1) and launch fanfare (FLY!).
   * Safely resumes a freshly-created suspended AudioContext so the very first "3" tick never drops.
   */
  public playCountdownTick(isGo: boolean): void {
    if (this.isDisposed || this.isMuted || this.masterVolume <= 0.001) return;
    if (!this.ctx) {
      this.unlock();
    }
    const ctx = this.ctx;
    if (!ctx || !this.sfxGain) return;

    if (ctx.state === 'running') {
      this.triggerCountdownTickNow(isGo);
      return;
    }

    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (this.ctx === ctx && this.canPlaySfx()) {
            this.triggerCountdownTickNow(isGo);
          }
        })
        .catch(() => {
          // Ignore browser autoplay rejection
        });
    }
  }

  private triggerCountdownTickNow(isGo: boolean): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.sfxGain!;
    const now = ctx.currentTime;

    if (!isGo) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.14, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.2);
      return;
    }

    const chord = [880, 1108.73, 1318.51];
    for (let i = 0; i < chord.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(chord[i], now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.14 / (1 + i * 0.25), now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.42);

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.45);
    }
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;

    this.stopBgmScheduler();
    this.bgmMode = 'NONE';

    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.handleFirstGesture);
      window.removeEventListener('keydown', this.handleFirstGesture);
    }

    this.stopLanceCharge();
    if (this.windSource) {
      try {
        this.windSource.stop();
        this.windSource.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      this.windSource = null;
    }

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      this.sfxGain = null;
      this.bgmGain = null;
      this.compressor = null;
      this.windFilter = null;
      this.windGain = null;
      this.noiseBuffer = null;
      if (ctx.state !== 'closed') {
        ctx.close().catch(() => {
          // Ignore close error on strict unmount
        });
      }
    }
  }

  private canPlaySfx(): boolean {
    if (this.isDisposed || this.isMuted || this.masterVolume <= 0.001) return false;
    if (!this.ctx || !this.sfxGain) return false;
    if (this.ctx.state !== 'running') return false;
    return true;
  }
}
