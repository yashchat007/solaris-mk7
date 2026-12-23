const DEFAULT_MASTER_VOLUME = 0.45;
const DEFAULT_SFX_VOLUME = 0.85;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private jetSource: AudioBufferSourceNode | null = null;
  private jetGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private turbineOscA: OscillatorNode | null = null;
  private turbineOscB: OscillatorNode | null = null;
  private turbineFilter: BiquadFilterNode | null = null;
  private turbineGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private masterVolume = DEFAULT_MASTER_VOLUME;
  private sfxVolume = DEFAULT_SFX_VOLUME;
  private muted = false;
  private paused = false;
  private initialized = false;
  private captureDest: MediaStreamAudioDestinationNode | null = null;

  public isRunning(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /** Taps the post-limiter mix for recording; null until the context is running. */
  public getCaptureStream(): MediaStream | null {
    if (!this.ctx || !this.compressor || this.ctx.state !== 'running') return null;
    try {
      if (!this.captureDest) {
        this.captureDest = this.ctx.createMediaStreamDestination();
        this.compressor.connect(this.captureDest);
      }
      return this.captureDest.stream;
    } catch {
      return null;
    }
  }

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        try {
          void this.ctx.resume().catch(() => {});
        } catch {
          // Audio resume blocked by browser policy
        }
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
    } catch {
      this.ctx = null;
      return;
    }

    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {});
      } catch {
        // Ignore resume rejection until next user gesture
      }
    }

    // Gentle master limiter so overlapping explosions, missiles, and jet audio never clip
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 8;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.14;
    this.compressor.connect(this.ctx.destination);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
    this.masterGain.connect(this.compressor);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.sfxVolume;
    this.sfxGain.connect(this.masterGain);

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = this.paused ? 0 : 1;
    this.engineGain.connect(this.masterGain);

    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.1848) * 0.2));
    }

    this.jetSource = this.ctx.createBufferSource();
    this.jetSource.buffer = this.noiseBuffer;
    this.jetSource.loop = true;

    this.jetFilter = this.ctx.createBiquadFilter();
    this.jetFilter.type = 'bandpass';
    this.jetFilter.frequency.value = 260;
    this.jetFilter.Q.value = 0.65;

    this.jetGain = this.ctx.createGain();
    this.jetGain.gain.value = 0.0;

    this.jetSource.connect(this.jetFilter);
    this.jetFilter.connect(this.jetGain);
    this.jetGain.connect(this.engineGain);
    this.jetSource.start();

    this.turbineGain = this.ctx.createGain();
    this.turbineGain.gain.value = 0.0;

    this.turbineFilter = this.ctx.createBiquadFilter();
    this.turbineFilter.type = 'lowpass';
    this.turbineFilter.frequency.value = 620;

    this.turbineOscA = this.ctx.createOscillator();
    this.turbineOscA.type = 'sawtooth';
    this.turbineOscA.frequency.value = 74;

    this.turbineOscB = this.ctx.createOscillator();
    this.turbineOscB.type = 'triangle';
    this.turbineOscB.frequency.value = 148.5;

    this.turbineOscA.connect(this.turbineFilter);
    this.turbineOscB.connect(this.turbineFilter);
    this.turbineFilter.connect(this.turbineGain);
    this.turbineGain.connect(this.engineGain);

    this.turbineOscA.start();
    this.turbineOscB.start();

    this.initialized = true;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public setMasterVolume(v: number): void {
    this.masterVolume = clamp01(v);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.04);
    }
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public setSfxVolume(v: number): void {
    this.sfxVolume = clamp01(v);
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.04);
    }
  }

  public getSfxVolume(): number {
    return this.sfxVolume;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(paused ? 0 : 1, this.ctx.currentTime, 0.06);
    }
  }

  public updateEngine(speedNorm: number, afterburner: boolean, active: boolean): void {
    if (
      !this.ctx ||
      !this.engineGain ||
      !this.jetGain ||
      !this.jetFilter ||
      !this.turbineGain ||
      !this.turbineOscA ||
      !this.turbineOscB
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.paused) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }
    this.engineGain.gain.setTargetAtTime(1, now, 0.06);

    if (!active) {
      this.jetGain.gain.setTargetAtTime(0.03, now, 0.12);
      this.jetFilter.frequency.setTargetAtTime(180, now, 0.12);
      this.turbineGain.gain.setTargetAtTime(0.015, now, 0.12);
      this.turbineOscA.frequency.setTargetAtTime(58, now, 0.12);
      this.turbineOscB.frequency.setTargetAtTime(116, now, 0.12);
      return;
    }

    const boost = afterburner ? 1.0 : 0.0;
    const targetJet = 0.1 + speedNorm * 0.19 + boost * 0.24;
    const targetFreq = 260 + speedNorm * 440 + boost * 720;
    const targetTurbine = 0.04 + speedNorm * 0.035 + boost * 0.065;
    const basePitch = 78 + speedNorm * 52 + boost * 82;

    this.jetGain.gain.setTargetAtTime(targetJet, now, 0.07);
    this.jetFilter.frequency.setTargetAtTime(targetFreq, now, 0.07);
    this.turbineGain.gain.setTargetAtTime(targetTurbine, now, 0.07);
    this.turbineOscA.frequency.setTargetAtTime(basePitch, now, 0.07);
    this.turbineOscB.frequency.setTargetAtTime(basePitch * 2.01, now, 0.07);
  }

  public playSonicBoom(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.34);
    sGain.gain.setValueAtTime(0.65, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    sub.connect(sGain);
    sGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.4);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1850, now);
    bp.frequency.exponentialRampToValueAtTime(260, now + 0.28);
    bp.Q.value = 0.9;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.45, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.34);
  }

  public playLaunchIgnition(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const chargeGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc2.type = 'sine';
    osc.frequency.setValueAtTime(90, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.68);
    osc.frequency.exponentialRampToValueAtTime(220, now + 1.9);

    osc2.frequency.setValueAtTime(180, now);
    osc2.frequency.exponentialRampToValueAtTime(980, now + 0.66);
    osc2.frequency.exponentialRampToValueAtTime(340, now + 1.8);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(300, now);
    filter.frequency.exponentialRampToValueAtTime(2200, now + 0.68);
    filter.Q.value = 1.6;

    chargeGain.gain.setValueAtTime(0.001, now);
    chargeGain.gain.linearRampToValueAtTime(0.28, now + 0.62);
    chargeGain.gain.exponentialRampToValueAtTime(0.001, now + 1.9);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(chargeGain);
    chargeGain.connect(this.sfxGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 1.95);
    osc2.stop(now + 1.95);

    const boomTime = now + 0.65;
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(150, boomTime);
    sub.frequency.exponentialRampToValueAtTime(32, boomTime + 0.55);
    subGain.gain.setValueAtTime(0.58, boomTime);
    subGain.gain.exponentialRampToValueAtTime(0.001, boomTime + 0.6);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(boomTime);
    sub.stop(boomTime + 0.65);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const nFilter = this.ctx.createBiquadFilter();
    nFilter.type = 'lowpass';
    nFilter.frequency.setValueAtTime(2800, boomTime);
    nFilter.frequency.exponentialRampToValueAtTime(280, boomTime + 0.85);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.5, boomTime);
    nGain.gain.exponentialRampToValueAtTime(0.001, boomTime + 0.9);
    noise.connect(nFilter);
    nFilter.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(boomTime);
    noise.stop(boomTime + 0.95);
  }

  public playRepulsor(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const jitter = 0.96 + Math.random() * 0.08;
    osc.frequency.setValueAtTime(1950 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(290 * jitter, now + 0.11);
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.13);

    const punch = this.ctx.createOscillator();
    const pGain = this.ctx.createGain();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(230, now);
    punch.frequency.exponentialRampToValueAtTime(64, now + 0.085);
    pGain.gain.setValueAtTime(0.24, now);
    pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    punch.connect(pGain);
    pGain.connect(this.sfxGain);
    punch.start(now);
    punch.stop(now + 0.1);
  }

  public playMissileLock(slotIndex: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const baseFreq = 920 + slotIndex * 220;

    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.045;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq * (i === 0 ? 1 : 1.25), t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.048);
    }
  }

  public playMissileLaunch(count: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const n = Math.min(4, Math.max(1, count));

    for (let i = 0; i < n; i++) {
      const t = now + i * 0.055;
      const pop = this.ctx.createOscillator();
      const popGain = this.ctx.createGain();
      pop.type = 'triangle';
      pop.frequency.setValueAtTime(480, t);
      pop.frequency.exponentialRampToValueAtTime(110, t + 0.07);
      popGain.gain.setValueAtTime(0.22, t);
      popGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      pop.connect(popGain);
      popGain.connect(this.sfxGain);
      pop.start(t);
      pop.stop(t + 0.085);

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2400, t);
      hp.frequency.exponentialRampToValueAtTime(780, t + 0.28);
      hp.Q.value = 1.4;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.22, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      noise.connect(hp);
      hp.connect(nGain);
      nGain.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.32);
    }
  }

  public playUltimateSweep(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.45);
    sGain.gain.setValueAtTime(0.55, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
    sub.connect(sGain);
    sGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 1.5);

    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'square';
    oscA.frequency.setValueAtTime(220, now);
    oscA.frequency.exponentialRampToValueAtTime(640, now + 0.25);
    oscA.frequency.linearRampToValueAtTime(480, now + 1.35);
    oscA.frequency.exponentialRampToValueAtTime(140, now + 1.5);

    oscB.frequency.setValueAtTime(330, now);
    oscB.frequency.exponentialRampToValueAtTime(960, now + 0.28);
    oscB.frequency.linearRampToValueAtTime(710, now + 1.35);
    oscB.frequency.exponentialRampToValueAtTime(190, now + 1.5);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(800, now);
    bp.frequency.linearRampToValueAtTime(2600, now + 0.75);
    bp.frequency.linearRampToValueAtTime(900, now + 1.5);
    bp.Q.value = 1.2;

    const bGain = this.ctx.createGain();
    bGain.gain.setValueAtTime(0.001, now);
    bGain.gain.linearRampToValueAtTime(0.28, now + 0.14);
    bGain.gain.setValueAtTime(0.28, now + 1.25);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 1.52);

    oscA.connect(bp);
    oscB.connect(bp);
    bp.connect(bGain);
    bGain.connect(this.sfxGain);
    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 1.55);
    oscB.stop(now + 1.55);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const nFilter = this.ctx.createBiquadFilter();
    nFilter.type = 'highpass';
    nFilter.frequency.value = 1200;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.24, now + 0.18);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 1.48);
    noise.connect(nFilter);
    nFilter.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 1.52);
  }

  public playBossAlert(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.52;
      const osc = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc2.type = 'sawtooth';
      osc.frequency.setValueAtTime(110, t);
      osc2.frequency.setValueAtTime(111.4, t);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, t);
      filter.frequency.linearRampToValueAtTime(760, t + 0.16);
      filter.frequency.linearRampToValueAtTime(300, t + 0.44);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.28, t + 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.46);

      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc2.start(t);
      osc.stop(t + 0.48);
      osc2.stop(t + 0.48);
    }
  }

  public playEnemyLaser(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(210, now + 0.09);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1100;
    filter.Q.value = 1.4;
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playHit(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1420, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.045);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playExplosion(distanceScale = 1): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const vol = Math.max(0.18, Math.min(1.35, distanceScale));

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1700 * Math.min(1.2, vol) + 420, now);
    filter.frequency.exponentialRampToValueAtTime(120, now + 0.52);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.46 * Math.min(1.2, vol), now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.58);

    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1200, now);
    bp.Q.value = 1.2;
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.28 * Math.min(1.1, vol), now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    crack.connect(bp);
    bp.connect(cGain);
    cGain.connect(this.sfxGain);
    crack.start(now);
    crack.stop(now + 0.18);

    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(122, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.42);
    sGain.gain.setValueAtTime(0.44 * Math.min(1.2, vol), now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    sub.connect(sGain);
    sGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.48);
  }

  public playDamage(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.18);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.22);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 620;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.28, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.18);
  }

  public playUnderpass(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.045;
      osc.frequency.setValueAtTime(notes[i], t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.3);
    }
  }

  public playBarrelRoll(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(340, now);
    bp.frequency.exponentialRampToValueAtTime(1650, now + 0.16);
    bp.frequency.exponentialRampToValueAtTime(280, now + 0.36);
    bp.Q.value = 1.4;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.32, now + 0.07);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.4);
  }

  public playPickup(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const notes = [659.25, 880, 1318.5];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.05;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.24);
    }
  }

  public playLowHullBeep(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.14;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, t);
      osc.frequency.exponentialRampToValueAtTime(620, t + 0.08);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.1, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.1);
    }
  }

  public playBossBeam(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc2.type = 'triangle';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.linearRampToValueAtTime(148, now + 0.85);
    osc.frequency.exponentialRampToValueAtTime(70, now + 1.45);
    osc2.frequency.setValueAtTime(184, now);
    osc2.frequency.linearRampToValueAtTime(296, now + 0.85);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.linearRampToValueAtTime(1150, now + 0.9);
    filter.Q.value = 1.6;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.16);
    gain.gain.setValueAtTime(0.24, now + 1.18);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.48);

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 1.5);
    osc2.stop(now + 1.5);
  }

  public playSuitEvolution(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    const arpNotes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < arpNotes.length; i++) {
      const t = now + i * 0.065;
      const osc = this.ctx.createOscillator();
      const harm = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      harm.type = 'sawtooth';
      osc.frequency.setValueAtTime(arpNotes[i], t);
      harm.frequency.setValueAtTime(arpNotes[i] * 2, t);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600 + i * 550, t);
      filter.Q.value = 1.2;

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);

      osc.connect(filter);
      harm.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);

      osc.start(t);
      harm.start(t);
      osc.stop(t + 0.36);
      harm.stop(t + 0.36);
    }

    const chordTime = now + 0.25;
    const chordNotes = [523.25, 783.99, 1046.5, 1318.5, 1567.98];
    for (let i = 0; i < chordNotes.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(chordNotes[i], chordTime);
      osc.detune.setValueAtTime((i % 2 === 0 ? 1 : -1) * 4, chordTime);

      const peak = i < 3 ? 0.11 : 0.075;
      gain.gain.setValueAtTime(0.001, chordTime);
      gain.gain.linearRampToValueAtTime(peak, chordTime + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, chordTime + 0.88);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(chordTime);
      osc.stop(chordTime + 0.92);
    }

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(130.81, chordTime);
    sub.frequency.exponentialRampToValueAtTime(65.41, chordTime + 0.42);
    subGain.gain.setValueAtTime(0.28, chordTime);
    subGain.gain.exponentialRampToValueAtTime(0.001, chordTime + 0.46);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(chordTime);
    sub.stop(chordTime + 0.48);
  }

  public playEmpNova(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pulseTime = now + 0.35;

    const whineA = this.ctx.createOscillator();
    const whineB = this.ctx.createOscillator();
    const whineFilter = this.ctx.createBiquadFilter();
    const whineGain = this.ctx.createGain();

    whineA.type = 'sawtooth';
    whineB.type = 'sine';
    whineA.frequency.setValueAtTime(190, now);
    whineA.frequency.exponentialRampToValueAtTime(1480, pulseTime);
    whineB.frequency.setValueAtTime(380, now);
    whineB.frequency.exponentialRampToValueAtTime(2960, pulseTime);

    whineFilter.type = 'bandpass';
    whineFilter.frequency.setValueAtTime(460, now);
    whineFilter.frequency.exponentialRampToValueAtTime(2800, pulseTime);
    whineFilter.Q.value = 3.0;

    whineGain.gain.setValueAtTime(0.001, now);
    whineGain.gain.linearRampToValueAtTime(0.22, now + 0.32);
    whineGain.gain.exponentialRampToValueAtTime(0.001, pulseTime + 0.04);

    whineA.connect(whineFilter);
    whineB.connect(whineFilter);
    whineFilter.connect(whineGain);
    whineGain.connect(this.sfxGain);
    whineA.start(now);
    whineB.start(now);
    whineA.stop(pulseTime + 0.05);
    whineB.stop(pulseTime + 0.05);

    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(140, pulseTime);
    sub.frequency.exponentialRampToValueAtTime(24, pulseTime + 0.65);
    subGain.gain.setValueAtTime(0.65, pulseTime);
    subGain.gain.exponentialRampToValueAtTime(0.001, pulseTime + 0.7);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(pulseTime);
    sub.stop(pulseTime + 0.72);

    const dome = this.ctx.createOscillator();
    const domeGain = this.ctx.createGain();
    dome.type = 'triangle';
    dome.frequency.setValueAtTime(240, pulseTime);
    dome.frequency.exponentialRampToValueAtTime(48, pulseTime + 0.48);
    domeGain.gain.setValueAtTime(0.28, pulseTime);
    domeGain.gain.exponentialRampToValueAtTime(0.001, pulseTime + 0.52);
    dome.connect(domeGain);
    domeGain.connect(this.sfxGain);
    dome.start(pulseTime);
    dome.stop(pulseTime + 0.55);

    const crackle = this.ctx.createBufferSource();
    crackle.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3400, pulseTime);
    bp.frequency.exponentialRampToValueAtTime(620, pulseTime + 0.52);
    bp.Q.value = 1.6;
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.38, pulseTime);
    cGain.gain.exponentialRampToValueAtTime(0.001, pulseTime + 0.56);
    crackle.connect(bp);
    bp.connect(cGain);
    cGain.connect(this.sfxGain);
    crackle.start(pulseTime);
    crackle.stop(pulseTime + 0.58);
  }

  public playUnibeam(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const end = now + 2.05;

    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(180, now);
    thump.frequency.exponentialRampToValueAtTime(30, now + 0.34);
    thumpGain.gain.setValueAtTime(0.64, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    thump.connect(thumpGain);
    thumpGain.connect(this.sfxGain);
    thump.start(now);
    thump.stop(now + 0.4);

    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    const oscC = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'triangle';
    oscC.type = 'sine';

    oscA.frequency.setValueAtTime(110, now);
    oscA.frequency.exponentialRampToValueAtTime(152, now + 0.18);
    oscA.frequency.linearRampToValueAtTime(134, now + 1.75);
    oscA.frequency.exponentialRampToValueAtTime(76, end);

    oscB.frequency.setValueAtTime(220, now);
    oscB.frequency.exponentialRampToValueAtTime(304, now + 0.18);
    oscB.frequency.linearRampToValueAtTime(268, now + 1.75);
    oscB.frequency.exponentialRampToValueAtTime(152, end);

    oscC.frequency.setValueAtTime(440, now);
    oscC.frequency.exponentialRampToValueAtTime(608, now + 0.18);
    oscC.frequency.linearRampToValueAtTime(536, now + 1.75);
    oscC.frequency.exponentialRampToValueAtTime(304, end);

    const beamFilter = this.ctx.createBiquadFilter();
    beamFilter.type = 'bandpass';
    beamFilter.frequency.setValueAtTime(640, now);
    beamFilter.frequency.exponentialRampToValueAtTime(1880, now + 0.22);
    beamFilter.frequency.linearRampToValueAtTime(1420, now + 1.75);
    beamFilter.frequency.exponentialRampToValueAtTime(480, end);
    beamFilter.Q.value = 1.35;

    const beamGain = this.ctx.createGain();
    beamGain.gain.setValueAtTime(0.001, now);
    beamGain.gain.linearRampToValueAtTime(0.32, now + 0.08);
    beamGain.gain.setValueAtTime(0.3, now + 1.75);
    beamGain.gain.exponentialRampToValueAtTime(0.001, end);

    oscA.connect(beamFilter);
    oscB.connect(beamFilter);
    oscC.connect(beamFilter);
    beamFilter.connect(beamGain);
    beamGain.connect(this.sfxGain);

    oscA.start(now);
    oscB.start(now);
    oscC.start(now);
    oscA.stop(end + 0.04);
    oscB.stop(end + 0.04);
    oscC.stop(end + 0.04);

    const roar = this.ctx.createBufferSource();
    roar.buffer = this.noiseBuffer;
    roar.loop = true;
    const roarFilter = this.ctx.createBiquadFilter();
    roarFilter.type = 'bandpass';
    roarFilter.frequency.setValueAtTime(1550, now);
    roarFilter.frequency.linearRampToValueAtTime(980, now + 1.8);
    roarFilter.Q.value = 0.85;

    const roarGain = this.ctx.createGain();
    roarGain.gain.setValueAtTime(0.001, now);
    roarGain.gain.linearRampToValueAtTime(0.24, now + 0.09);
    roarGain.gain.setValueAtTime(0.22, now + 1.75);
    roarGain.gain.exponentialRampToValueAtTime(0.001, end);

    roar.connect(roarFilter);
    roarFilter.connect(roarGain);
    roarGain.connect(this.sfxGain);
    roar.start(now);
    roar.stop(end + 0.04);
  }

  public dispose(): void {
    const safeStop = (node: AudioScheduledSourceNode | null): void => {
      if (!node) return;
      try {
        node.stop();
      } catch {
        // Node may already be stopped or never started
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors on torn-down nodes
      }
    };

    const safeDisconnect = (node: AudioNode | null): void => {
      if (!node) return;
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors on torn-down nodes
      }
    };

    safeStop(this.jetSource);
    safeStop(this.turbineOscA);
    safeStop(this.turbineOscB);
    safeDisconnect(this.jetFilter);
    safeDisconnect(this.jetGain);
    safeDisconnect(this.turbineFilter);
    safeDisconnect(this.turbineGain);
    safeDisconnect(this.engineGain);
    safeDisconnect(this.sfxGain);
    safeDisconnect(this.masterGain);
    safeDisconnect(this.compressor);
    safeDisconnect(this.captureDest);
    this.captureDest = null;

    this.jetSource = null;
    this.turbineOscA = null;
    this.turbineOscB = null;
    this.jetFilter = null;
    this.jetGain = null;
    this.turbineFilter = null;
    this.turbineGain = null;
    this.engineGain = null;
    this.sfxGain = null;
    this.masterGain = null;
    this.compressor = null;
    this.noiseBuffer = null;

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      try {
        void ctx.close().catch(() => {});
      } catch {
        // Ignore close errors
      }
    }
    this.initialized = false;
  }
}
