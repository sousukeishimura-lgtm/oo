import { clamp } from './MathUtils';

export interface WindAudioParams {
  cutoffHz: number;
  gain: number;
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
  if (!active) {
    return { cutoffHz: 200, gain: 0 };
  }
  const speedRatio = clamp(speed / 78, 0, 1.2);
  const boostLift = isBoosted ? 280 : 0;
  const cutoffHz = clamp(200 + speedRatio * 1350 + boostLift, 200, 1800);
  const gain = clamp(0.012 + speedRatio * 0.11 + (isBoosted ? 0.045 : 0), 0, 0.18);
  return { cutoffHz, gain };
}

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
 * 100% Procedural Web Audio API Sound Engine (Zero external audio files).
 * Signal chain: [SFX / Wind] -> MasterGain -> DynamicsCompressor -> destination.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Looped wind ambience nodes
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Active Starlight Lance charge oscillator (so we can stop cleanly on cancel/dispose)
  private activeChargeOsc: OscillatorNode | null = null;
  private activeChargeGain: GainNode | null = null;

  // State & concurrency throttles
  private masterVolume = 0.8;
  private isMuted = false;
  private isDisposed = false;
  private lastHitSfxTime = -1;
  private lastTelegraphSfxTime = -1;
  private activeTelegraphCount = 0;

  public constructor(initialVolume = 0.8) {
    this.masterVolume = clamp(initialVolume, 0, 1);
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

        // Master -> DynamicsCompressor -> destination
        const masterGain = ctx.createGain();
        masterGain.gain.value = this.isMuted ? 0 : this.masterVolume;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 8;
        compressor.attack.value = 0.003;
        compressor.release.value = 0.15;

        masterGain.connect(compressor);
        compressor.connect(ctx.destination);

        this.masterGain = masterGain;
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

        // Start continuous wind loop through lowpass filter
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
        windGain.connect(masterGain);
        windSource.start();

        this.windSource = windSource;
        this.windFilter = windFilter;
        this.windGain = windGain;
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
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = clamp(volume, 0, 1);
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.isMuted ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(target, now, 0.03);
  }

  public setMuted(muted: boolean): void {
    if (this.isMuted === muted) return;
    this.isMuted = muted;
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    if (muted) {
      this.stopLanceCharge();
      this.masterGain.gain.setTargetAtTime(0, now, 0.025);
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
    }
  }

  /**
   * 1. Continuous wind ambience driven by player speed (Zero-GC per frame).
   */
  public updateWind(speed: number, isBoosted: boolean, active: boolean): void {
    if (!this.ctx || !this.windFilter || !this.windGain) return;
    const now = this.ctx.currentTime;
    const params = computeWindAudioParams(speed, isBoosted, active && !this.isMuted);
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
    const out = this.masterGain!;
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
    const out = this.masterGain!;
    const now = ctx.currentTime;

    // Bandpass noise jet propulsion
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

    // 4 staggered ascending chimes (0.05s apart)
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
    const out = this.masterGain!;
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
    const out = this.masterGain!;
    const now = ctx.currentTime;

    // Sub-bass impact drop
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

    // High crystalline beam shimmer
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

    // Lowpass noise burst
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
    const out = this.masterGain!;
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
    const out = this.masterGain!;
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

    // Crisp reflected projectile ricochet sweep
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
    const out = this.masterGain!;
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
   * 8. Enemy heavy/sniper attack telegraph warning tone (capped concurrency so waves stay clean).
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

    const out = this.masterGain!;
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
   * 9a. Projectile hit confirmation click + bright ping.
   */
  public playHit(): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (now - this.lastHitSfxTime < 0.04) return;
    this.lastHitSfxTime = now;

    const out = this.masterGain!;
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
    const out = this.masterGain!;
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
    const out = this.masterGain!;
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
    const out = this.masterGain!;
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
   */
  public playCountdownTick(isGo: boolean): void {
    if (!this.canPlaySfx()) return;
    const ctx = this.ctx!;
    const out = this.masterGain!;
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
    if (!this.ctx || !this.masterGain) return false;
    if (this.ctx.state !== 'running') return false;
    return true;
  }
}
