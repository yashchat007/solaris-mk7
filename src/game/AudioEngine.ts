export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private jetGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private turbineOscA: OscillatorNode | null = null;
  private turbineOscB: OscillatorNode | null = null;
  private turbineGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.44;
    this.masterGain.connect(this.ctx.destination);

    // Pre-generate 2s pink-ish noise buffer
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

    // Continuous jet engine bed
    const jetSource = this.ctx.createBufferSource();
    jetSource.buffer = this.noiseBuffer;
    jetSource.loop = true;

    this.jetFilter = this.ctx.createBiquadFilter();
    this.jetFilter.type = 'bandpass';
    this.jetFilter.frequency.value = 260;
    this.jetFilter.Q.value = 0.65;

    this.jetGain = this.ctx.createGain();
    this.jetGain.gain.value = 0.0;

    jetSource.connect(this.jetFilter);
    this.jetFilter.connect(this.jetGain);
    this.jetGain.connect(this.masterGain);
    jetSource.start();

    // Dual-oscillator turbine hum that pitches up smoothly during Shift boost
    this.turbineGain = this.ctx.createGain();
    this.turbineGain.gain.value = 0.0;

    const turbineFilter = this.ctx.createBiquadFilter();
    turbineFilter.type = 'lowpass';
    turbineFilter.frequency.value = 620;

    this.turbineOscA = this.ctx.createOscillator();
    this.turbineOscA.type = 'sawtooth';
    this.turbineOscA.frequency.value = 74;

    this.turbineOscB = this.ctx.createOscillator();
    this.turbineOscB.type = 'triangle';
    this.turbineOscB.frequency.value = 148.5;

    this.turbineOscA.connect(turbineFilter);
    this.turbineOscB.connect(turbineFilter);
    turbineFilter.connect(this.turbineGain);
    this.turbineGain.connect(this.masterGain);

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
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.44, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public updateEngine(speedNorm: number, afterburner: boolean, active: boolean): void {
    if (!this.ctx || !this.jetGain || !this.jetFilter || !this.turbineGain || !this.turbineOscA || !this.turbineOscB) {
      return;
    }
    const now = this.ctx.currentTime;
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
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Deep chest-thump sub drop
    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.34);
    sGain.gain.setValueAtTime(0.65, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    sub.connect(sGain);
    sGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.4);

    // Sharp pressure-wave crack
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
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.34);
  }

  public playLaunchIgnition(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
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
    chargeGain.connect(this.masterGain);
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
    subGain.connect(this.masterGain);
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
    nGain.connect(this.masterGain);
    noise.start(boomTime);
    noise.stop(boomTime + 0.95);
  }

  public playRepulsor(): void {
    if (!this.ctx || !this.masterGain) return;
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
    gain.connect(this.masterGain);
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
    pGain.connect(this.masterGain);
    punch.start(now);
    punch.stop(now + 0.1);
  }

  public playMissileLock(slotIndex: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const baseFreq = 920 + slotIndex * 220;

    // Crisp double-chirp target lock beep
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
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.048);
    }
  }

  public playMissileLaunch(count: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const n = Math.min(4, Math.max(1, count));

    for (let i = 0; i < n; i++) {
      const t = now + i * 0.055;
      // Pneumatic pod pop
      const pop = this.ctx.createOscillator();
      const popGain = this.ctx.createGain();
      pop.type = 'triangle';
      pop.frequency.setValueAtTime(480, t);
      pop.frequency.exponentialRampToValueAtTime(110, t + 0.07);
      popGain.gain.setValueAtTime(0.22, t);
      popGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      pop.connect(popGain);
      popGain.connect(this.masterGain);
      pop.start(t);
      pop.stop(t + 0.085);

      // Rocket sizzle whoosh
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
      nGain.connect(this.masterGain);
      noise.start(t);
      noise.stop(t + 0.32);
    }
  }

  public playUltimateSweep(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Cinematic slow-mo bass drop
    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.45);
    sGain.gain.setValueAtTime(0.55, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
    sub.connect(sGain);
    sGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 1.5);

    // Screaming dual red-cyan high-energy plasma beams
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
    bGain.connect(this.masterGain);
    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 1.55);
    oscB.stop(now + 1.55);

    // Sizzling plasma air-tear noise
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
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 1.52);
  }

  public playBossAlert(): void {
    if (!this.ctx || !this.masterGain) return;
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
      gain.connect(this.masterGain);
      osc.start(t);
      osc2.start(t);
      osc.stop(t + 0.48);
      osc2.stop(t + 0.48);
    }
  }

  public playEnemyLaser(): void {
    if (!this.ctx || !this.masterGain) return;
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
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playHit(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1420, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.045);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public playExplosion(distanceScale = 1): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const vol = Math.max(0.18, Math.min(1.35, distanceScale));

    // Layer 1: Low-pass roaring blast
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
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.58);

    // Layer 2: Mid-range metallic crackle transient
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
    cGain.connect(this.masterGain);
    crack.start(now);
    crack.stop(now + 0.18);

    // Layer 3: Sub-bass punch
    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(122, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.42);
    sGain.gain.setValueAtTime(0.44 * Math.min(1.2, vol), now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    sub.connect(sGain);
    sGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.48);
  }

  public playDamage(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.18);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.masterGain);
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
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.18);
  }

  public playUnderpass(): void {
    if (!this.ctx || !this.masterGain) return;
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
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.3);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
  }
}
