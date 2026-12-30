import type { RarityTier } from '../core/types';

/**
 * Procedural cozy Web Audio foley & chime synthesizer.
 * Unlocks cleanly on first user gesture and never throws when muted or headless.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private muted = false;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.32;
      this.masterGain.connect(this.ctx.destination);
      this.setupRainAmbience();
    } catch {
      // Ignore audio init errors in restricted environments
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.32, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  setRainLevel(intensity: number): void {
    if (!this.rainGain || !this.ctx) return;
    const target = this.muted ? 0 : intensity * 0.14;
    this.rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  private setupRainAmbience(): void {
    if (!this.ctx || !this.masterGain) return;
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * 2.5;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    filter.Q.value = 0.7;

    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0;
    src.connect(filter).connect(this.rainGain).connect(this.masterGain);
    src.start();
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType = 'sine',
    vol = 0.25,
    slideTo?: number,
    delay = 0
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.masterGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  playStep(surface: 'grass' | 'sand' | 'water' | 'stone'): void {
    const jitter = 0.9 + Math.random() * 0.2;
    if (surface === 'water') {
      this.tone(240 * jitter, 0.08, 'triangle', 0.12, 130);
    } else if (surface === 'stone') {
      this.tone(420 * jitter, 0.04, 'triangle', 0.09, 260);
    } else if (surface === 'sand') {
      this.tone(180 * jitter, 0.05, 'sine', 0.08, 120);
    } else {
      this.tone(210 * jitter, 0.045, 'sine', 0.07, 145);
    }
  }

  playPickup(rarity: RarityTier): void {
    const base =
      rarity === 'mythic' ? 660 : rarity === 'epic' ? 587 : rarity === 'rare' ? 523 : 440;
    this.tone(base, 0.11, 'sine', 0.22, base * 1.12, 0);
    this.tone(base * 1.25, 0.14, 'triangle', 0.2, undefined, 0.06);
    if (rarity === 'rare' || rarity === 'epic' || rarity === 'mythic') {
      this.tone(base * 1.5, 0.22, 'sine', 0.22, undefined, 0.12);
    }
  }

  playBounce(): void {
    this.tone(260, 0.09, 'sine', 0.18, 460);
  }

  playCast(): void {
    this.tone(220, 0.18, 'triangle', 0.16, 540);
  }

  playSplash(intensity = 1): void {
    this.tone(320, 0.12, 'sine', 0.2 * intensity, 120);
    this.tone(520, 0.09, 'triangle', 0.12 * intensity, 240, 0.04);
  }

  playBite(): void {
    this.tone(587.3, 0.1, 'triangle', 0.3, 880, 0);
    this.tone(880, 0.18, 'sine', 0.28, undefined, 0.08);
  }

  playReelTick(tension: number): void {
    const freq = 340 + tension * 320;
    this.tone(freq, 0.035, 'square', 0.06);
  }

  playCatchFanfare(rarity: RarityTier): void {
    const notes =
      rarity === 'mythic' || rarity === 'epic'
        ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
        : [440, 554.37, 659.25, 880];
    notes.forEach((n, idx) => {
      this.tone(n, 0.26, 'triangle', 0.22, undefined, idx * 0.085);
    });
  }

  playEscape(): void {
    this.tone(320, 0.18, 'sine', 0.18, 170);
  }

  playLanternToggle(on: boolean): void {
    this.tone(on ? 480 : 340, 0.1, 'sine', 0.16, on ? 660 : 240);
  }

  playTill(): void {
    this.tone(170, 0.08, 'triangle', 0.18, 95);
    this.tone(240, 0.05, 'sine', 0.1, 130, 0.03);
  }

  playWater(): void {
    this.tone(380, 0.12, 'sine', 0.14, 540);
    this.tone(520, 0.1, 'sine', 0.11, 310, 0.05);
  }

  playPlant(): void {
    this.tone(320, 0.08, 'sine', 0.14, 460);
  }

  playHarvest(): void {
    this.tone(440, 0.09, 'triangle', 0.18, 587);
    this.tone(659, 0.13, 'sine', 0.18, undefined, 0.06);
  }

  playSpell(spellId: string): void {
    if (spellId === 'raincloud') {
      this.tone(320, 0.25, 'sine', 0.18, 520);
      this.tone(640, 0.3, 'triangle', 0.12, 420, 0.08);
    } else if (spellId === 'blink') {
      this.tone(520, 0.12, 'sine', 0.2, 1080);
    } else if (spellId === 'fireball') {
      this.tone(220, 0.2, 'sawtooth', 0.14, 110);
      this.tone(480, 0.14, 'triangle', 0.14, 240, 0.04);
    } else if (spellId === 'lantern_wisp') {
      this.tone(660, 0.16, 'sine', 0.18, 990);
      this.tone(880, 0.22, 'triangle', 0.14, 1320, 0.08);
    } else if (spellId === 'rapid_bloom') {
      [440, 554, 659, 880].forEach((f, i) => this.tone(f, 0.22, 'sine', 0.15, undefined, i * 0.05));
    } else if (spellId === 'frost_nova') {
      this.tone(920, 0.18, 'triangle', 0.18, 420);
      this.tone(1280, 0.24, 'sine', 0.15, 760, 0.06);
    }
  }

  playEnchant(): void {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
      this.tone(f, 0.32, 'triangle', 0.2, undefined, i * 0.07)
    );
  }

  playAlchemy(): void {
    this.tone(280, 0.14, 'sine', 0.18, 420);
    this.tone(420, 0.16, 'sine', 0.18, 620, 0.07);
    this.tone(660, 0.24, 'triangle', 0.2, 880, 0.14);
  }

  playTeleport(): void {
    this.tone(360, 0.22, 'sine', 0.18, 980);
    this.tone(720, 0.28, 'triangle', 0.16, 1320, 0.08);
  }

  playCoin(): void {
    this.tone(987.77, 0.08, 'triangle', 0.18);
    this.tone(1318.5, 0.16, 'sine', 0.2, undefined, 0.06);
  }

  /** Quantized cozy pentatonic lute/ocarina note for proximity co-op jamming! */
  playMusicNote(noteIndex: number): void {
    const pentatonic = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    const freq = pentatonic[((noteIndex % pentatonic.length) + pentatonic.length) % pentatonic.length];
    this.tone(freq, 0.42, 'triangle', 0.22);
    this.tone(freq * 2, 0.24, 'sine', 0.08, undefined, 0.015);
  }

  playLevelUp(): void {
    [440, 554.37, 659.25, 880, 1108.73].forEach((f, i) =>
      this.tone(f, 0.34, 'triangle', 0.22, undefined, i * 0.075)
    );
  }

  playBuild(): void {
    this.tone(240, 0.1, 'triangle', 0.2, 360);
    this.tone(480, 0.14, 'sine', 0.16, 620, 0.05);
  }

  playBossDefeat(): void {
    [329.63, 392.0, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      this.tone(f, 0.42, 'triangle', 0.24, undefined, i * 0.08)
    );
  }

  playUltimate(): void {
    this.tone(140, 0.45, 'sawtooth', 0.16, 65);
    [523.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
      this.tone(f, 0.5, 'sine', 0.2, undefined, 0.06 + i * 0.07)
    );
  }
}
