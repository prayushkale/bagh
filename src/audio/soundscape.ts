import type { PawTouchdownEvent } from '../engine/gait';
import { ROAR_LEAD, type RoarTake } from '../engine/roar';
import { clamp } from '../engine/math';

interface RealAudioBank {
  roars: AudioBuffer[];
  growl: AudioBuffer | null;
  creek: AudioBuffer | null;
  waterSteps: AudioBuffer[];
}

/**
 * Multi-bus natural WebAudio engine for BAGH — Sundarbans Tideflat Nocturne:
 *  - Strictly inert prior to an explicit user gesture (browser autoplay & test safe)
 *  - Uses verified CC0 field recordings bundled in public/audio/:
 *      * Real Bengal tiger roars & territorial growl blended with restrained 28-48 Hz infrasonic chest weight
 *        and Sundarbans mangrove canyon convolution reverb + lead-timed ambience ducking
 *      * Real seamless nocturnal tidal creek lapping ambience (felix.blume CC0)
 *      * 5 real soft-padded shallow-water wading footsteps strictly locked to exact paw-water contact
 *        (zero cartoon sine-chirp droplets, zero asynchronous heartbeat thumps)
 *  - Clean organic fallback synthesis if offline or while buffers decode
 */
export class ProceduralSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private ambienceDuck: GainNode | null = null;
  private foleyBus: GainNode | null = null;
  private vocalBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private tideFilter: BiquadFilterNode | null = null;
  private fallbackAmbGain: GainNode | null = null;
  private realCreekGain: GainNode | null = null;
  private realCreekStarted = false;
  private analyser: AnalyserNode | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;

  private pinkBuffer: AudioBuffer | null = null;
  private bank: RealAudioBank = { roars: [], growl: null, creek: null, waterSteps: [] };
  private bankLoadPromise: Promise<void> | null = null;

  private enabled = false;
  private userExplicitlyMuted = false;
  private tabHidden = false;
  private nextOwlSimTime = 12.0;
  private lastStepIdx = -1;
  private lastPawAudioCtxTime = [-1, -1, -1, -1];
  private lastGlobalStepCtxTime = -1;

  isEnabled(): boolean {
    return this.enabled;
  }

  hasExplicitlyMuted(): boolean {
    return this.userExplicitlyMuted;
  }

  private buildSoftClipCurve(drive = 1.2): Float32Array<ArrayBuffer> {
    const n = 2048;
    const curve = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * drive);
    }
    return curve;
  }

  private buildPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let peak = 0.001;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
        b6 = white * 0.115926;
        data[i] = sample;
        const a = Math.abs(sample);
        if (a > peak) peak = a;
      }
      const norm = 0.72 / peak;
      for (let i = 0; i < len; i++) data[i] *= norm;
      const fadeSamples = Math.min(Math.floor(sr * 0.12), len >> 3);
      for (let i = 0; i < fadeSamples; i++) {
        const t = i / fadeSamples;
        const endIdx = len - fadeSamples + i;
        data[endIdx] = data[endIdx] * (1 - t) + data[i] * t;
      }
    }
    return buf;
  }

  private buildMangroveReverbIR(ctx: AudioContext, seconds = 2.4): AudioBuffer {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const ir = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const early = t < 0.08 ? 0.38 * Math.exp(-t * 20) : 0;
        const tail = Math.exp(-t * 2.15);
        const raw = (Math.random() * 2 - 1) * (early + tail);
        const alpha = 0.12 + 0.26 * Math.exp(-t * 1.8);
        lp += alpha * (raw - lp);
        d[i] = lp * 0.58;
      }
    }
    return ir;
  }

  private async fetchAudioBuffer(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
    if (typeof fetch !== 'function') return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return await ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private startRealAudioBankLoad(ctx: AudioContext): void {
    if (this.bankLoadPromise) return;
    this.bankLoadPromise = (async () => {
      const [r1, r2, growl, creek, s1, s2, s3, s4, s5] = await Promise.all([
        this.fetchAudioBuffer(ctx, '/audio/tiger-roar-1.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/tiger-roar-2.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/tiger-growl.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/creek-ambience.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/water-step-1.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/water-step-2.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/water-step-3.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/water-step-4.mp3'),
        this.fetchAudioBuffer(ctx, '/audio/water-step-5.mp3'),
      ]);

      this.bank.roars = [r1, r2].filter((b): b is AudioBuffer => b !== null);
      this.bank.growl = growl;
      this.bank.creek = creek;
      this.bank.waterSteps = [s1, s2, s3, s4, s5].filter((b): b is AudioBuffer => b !== null);

      if (creek && this.ctx === ctx) {
        this.startRealCreekLoop();
      }
    })();
  }

  private startRealCreekLoop(): void {
    if (
      this.realCreekStarted ||
      !this.ctx ||
      !this.tideFilter ||
      !this.realCreekGain ||
      !this.fallbackAmbGain ||
      !this.bank.creek
    ) {
      return;
    }
    this.realCreekStarted = true;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.bank.creek;
    src.loop = true;
    src.connect(this.realCreekGain);
    src.start(now);

    // Crossfade cleanly from soft fallback water bed into real CC0 nocturnal creek field recording
    this.realCreekGain.gain.cancelScheduledValues(now);
    this.realCreekGain.gain.setValueAtTime(0.0001, now);
    this.realCreekGain.gain.linearRampToValueAtTime(0.46, now + 0.65);

    this.fallbackAmbGain.gain.cancelScheduledValues(now);
    this.fallbackAmbGain.gain.setValueAtTime(Math.max(this.fallbackAmbGain.gain.value, 0.0001), now);
    this.fallbackAmbGain.gain.linearRampToValueAtTime(0.0001, now + 0.65);
  }

  private ensureContextFromGesture(): boolean {
    if (this.ctx) return true;
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    // Master mastering chain: glue compressor -> gentle soft clip -> brickwall limiter -> master gain -> analyser
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.setValueAtTime(-16, now);
    glue.knee.setValueAtTime(14, now);
    glue.ratio.setValueAtTime(2.6, now);
    glue.attack.setValueAtTime(0.008, now);
    glue.release.setValueAtTime(0.20, now);

    const softClip = ctx.createWaveShaper();
    softClip.curve = this.buildSoftClipCurve(1.12);
    softClip.oversample = '2x';

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.setValueAtTime(-1.5, now);
    limiter.knee.setValueAtTime(0, now);
    limiter.ratio.setValueAtTime(20, now);
    limiter.attack.setValueAtTime(0.001, now);
    limiter.release.setValueAtTime(0.06, now);

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.72;

    glue.connect(softClip);
    softClip.connect(limiter);
    limiter.connect(master);
    master.connect(analyser);
    analyser.connect(ctx.destination);

    // Buses
    const ambienceBus = ctx.createGain();
    ambienceBus.gain.setValueAtTime(0.76, now);
    const ambienceDuck = ctx.createGain();
    ambienceDuck.gain.setValueAtTime(1.0, now);
    ambienceBus.connect(ambienceDuck);
    ambienceDuck.connect(glue);

    const foleyBus = ctx.createGain();
    foleyBus.gain.setValueAtTime(0.92, now);
    foleyBus.connect(glue);

    const vocalBus = ctx.createGain();
    vocalBus.gain.setValueAtTime(1.18, now);
    vocalBus.connect(glue);

    const uiBus = ctx.createGain();
    uiBus.gain.setValueAtTime(0.55, now);
    uiBus.connect(glue);

    // Stereo Sundarbans mangrove canopy reverb bus
    const convolver = ctx.createConvolver();
    convolver.buffer = this.buildMangroveReverbIR(ctx, 2.4);
    const reverbSend = ctx.createGain();
    reverbSend.gain.setValueAtTime(0.52, now);
    const reverbLp = ctx.createBiquadFilter();
    reverbLp.type = 'lowpass';
    reverbLp.frequency.setValueAtTime(2400, now);
    reverbSend.connect(convolver);
    convolver.connect(reverbLp);
    reverbLp.connect(glue);

    // Shared tidal creek tone filter (warm & intimate low over water, gently more open from above)
    const tideFilter = ctx.createBiquadFilter();
    tideFilter.type = 'lowpass';
    tideFilter.frequency.setValueAtTime(2100, now);
    tideFilter.Q.setValueAtTime(0.65, now);
    tideFilter.connect(ambienceBus);

    const realCreekGain = ctx.createGain();
    realCreekGain.gain.setValueAtTime(0.0001, now);
    realCreekGain.connect(tideFilter);

    // Whisper-soft fallback tidal bed until real CC0 creek-ambience.mp3 finishes decoding (~100 ms)
    const pink = this.buildPinkNoiseBuffer(ctx, 5.7);
    const fallbackSrc = ctx.createBufferSource();
    fallbackSrc.buffer = pink;
    fallbackSrc.loop = true;
    const fallbackLp = ctx.createBiquadFilter();
    fallbackLp.type = 'lowpass';
    fallbackLp.frequency.setValueAtTime(420, now);
    const fallbackAmbGain = ctx.createGain();
    fallbackAmbGain.gain.setValueAtTime(0.09, now);
    fallbackSrc.connect(fallbackLp);
    fallbackLp.connect(fallbackAmbGain);
    fallbackAmbGain.connect(tideFilter);
    fallbackSrc.start(now);

    this.ctx = ctx;
    this.masterGain = master;
    this.ambienceBus = ambienceBus;
    this.ambienceDuck = ambienceDuck;
    this.foleyBus = foleyBus;
    this.vocalBus = vocalBus;
    this.uiBus = uiBus;
    this.reverbSend = reverbSend;
    this.tideFilter = tideFilter;
    this.fallbackAmbGain = fallbackAmbGain;
    this.realCreekGain = realCreekGain;
    this.analyser = analyser;
    this.freqBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    this.pinkBuffer = pink;

    this.startRealAudioBankLoad(ctx);
    return true;
  }

  async toggle(force?: boolean): Promise<boolean> {
    const next = force !== undefined ? force : !this.enabled;
    if (next) {
      this.userExplicitlyMuted = false;
      if (!this.ensureContextFromGesture()) return false;
      this.enabled = true;
      await this.resumeSmoothly();
    } else {
      this.userExplicitlyMuted = true;
      this.enabled = false;
      this.muteSmoothly();
    }
    return this.enabled;
  }

  async unlockIfNotMuted(): Promise<boolean> {
    if (this.userExplicitlyMuted) return false;
    if (!this.enabled) {
      return this.toggle(true);
    }
    await this.resumeSmoothly();
    return true;
  }

  private async resumeSmoothly(): Promise<void> {
    if (!this.ctx || !this.masterGain || this.tabHidden || !this.enabled) return;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return;
      }
    }
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(this.masterGain.gain.value, 0.0001), now);
    this.masterGain.gain.exponentialRampToValueAtTime(0.90, now + 0.14);
  }

  private muteSmoothly(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(Math.max(this.masterGain.gain.value, 0.0001), now);
    this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
  }

  setTabHidden(hidden: boolean): void {
    this.tabHidden = hidden;
    if (!this.ctx) return;
    if (hidden) {
      this.muteSmoothly();
    } else if (this.enabled) {
      void this.resumeSmoothly();
    }
  }

  getSpectrumLevels(): [number, number, number, number] {
    if (!this.enabled || !this.analyser || !this.freqBins) {
      return [0.22, 0.32, 0.28, 0.18];
    }
    this.analyser.getByteFrequencyData(this.freqBins);
    const d = this.freqBins;
    const b0 = Math.min(1, ((d[1] + d[2] + d[3]) / 3) / 210);
    const b1 = Math.min(1, ((d[4] + d[5] + d[6] + d[7]) / 4) / 190);
    const b2 = Math.min(1, ((d[8] + d[10] + d[12]) / 3) / 170);
    const b3 = Math.min(1, ((d[14] + d[18] + d[22]) / 3) / 150);
    return [
      clamp(0.18 + b0 * 0.82, 0.18, 1.0),
      clamp(0.18 + b1 * 0.82, 0.18, 1.0),
      clamp(0.18 + b2 * 0.82, 0.18, 1.0),
      clamp(0.18 + b3 * 0.82, 0.18, 1.0),
    ];
  }

  update(simTime: number, cameraHeight: number, speedScale: number, _worldReveal = 1.0): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    if (this.tideFilter) {
      // Gentle perspective warmth on the real nocturnal creek recording
      const targetCutoff = clamp(1500 + cameraHeight * 1100, 1300, 3400) * (0.88 + 0.12 * speedScale);
      this.tideFilter.frequency.setTargetAtTime(targetCutoff, now, 0.18);
    }

    // Sparse, distant mangrove swamp fish-owl call echoing softly across the creek (no synthetic cricket chirps or detached heartbeat thumps!)
    if (simTime >= this.nextOwlSimTime) {
      this.nextOwlSimTime = simTime + 18.0 + Math.random() * 14.0;
      this.triggerDistantNightBird();
    }
  }

  private triggerDistantNightBird(): void {
    if (!this.ctx || !this.ambienceBus || !this.reverbSend) return;
    const now = this.ctx.currentTime;
    const pan = this.ctx.createStereoPanner();
    pan.pan.setValueAtTime((Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.35), now);
    pan.connect(this.ambienceBus);
    pan.connect(this.reverbSend);

    for (const [offset, fStart, fEnd, dur] of [
      [0.0, 470, 405, 0.38],
      [0.54, 415, 360, 0.56],
    ] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fStart, now + offset);
      osc.frequency.exponentialRampToValueAtTime(fEnd, now + offset + dur);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + offset);
      g.gain.linearRampToValueAtTime(0.022, now + offset + 0.10);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);

      osc.connect(g);
      g.connect(pan);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.04);
    }
  }

  /**
   * Strictly paw-synced natural shallow-water wading footstep:
   *  - Zero cartoon sine-chirp droplets
   *  - Anti-double-trigger guard per paw (min 160 ms per paw, 75 ms globally)
   *  - Real CC0 soft-padded shallow-water wading sample + subtle 250 kg mud-pad sub weight
   */
  onPawTouchdown(evt: PawTouchdownEvent, speedScale = 1.0): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.foleyBus) return;

    const now = this.ctx.currentTime;
    const pawIdx = clamp(evt.pawIndex, 0, 3);
    if (now - this.lastPawAudioCtxTime[pawIdx] < 0.16) return;
    if (now - this.lastGlobalStepCtxTime < 0.075) return;
    this.lastPawAudioCtxTime[pawIdx] = now;
    this.lastGlobalStepCtxTime = now;

    const weight = evt.isForepaw ? 1.0 : 0.78;
    const pan = this.ctx.createStereoPanner();
    const isLeft = pawIdx === 0 || pawIdx === 2;
    pan.pan.setValueAtTime(isLeft ? -0.24 : 0.24, now);
    pan.connect(this.foleyBus);

    // Subtle spatial glue into mangrove reverb so footsteps sit inside the creek environment
    if (this.reverbSend) {
      const revTap = this.ctx.createGain();
      revTap.gain.setValueAtTime(0.14, now);
      pan.connect(revTap);
      revTap.connect(this.reverbSend);
    }

    // 1. Subtle 250 kg soft-padded mud-silt weight impulse (locked to t = 0.000s, never booming/synthetic)
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    const fStart = evt.isForepaw ? 72 : 80;
    subOsc.frequency.setValueAtTime(fStart, now);
    subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.10);
    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.18 * weight, now + 0.010);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.125);
    subOsc.connect(subGain);
    subGain.connect(pan);
    subOsc.start(now);
    subOsc.stop(now + 0.14);

    // 2. Real CC0 shallow-water wading step recording (non-repeating round-robin + subtle rate variation)
    const steps = this.bank.waterSteps;
    if (steps.length > 0) {
      let pick = Math.floor(Math.random() * steps.length);
      if (pick === this.lastStepIdx && steps.length > 1) {
        pick = (pick + 1 + Math.floor(Math.random() * (steps.length - 1))) % steps.length;
      }
      this.lastStepIdx = pick;

      const src = this.ctx.createBufferSource();
      src.buffer = steps[pick];
      // Natural slight pitch/time variation + gentle slow-mo weight scaling
      const slowMul = Math.pow(clamp(speedScale, 0.25, 1.35), 0.22);
      const rateJitter = 0.94 + Math.random() * 0.11;
      src.playbackRate.setValueAtTime(slowMul * rateJitter, now);

      const stepGain = this.ctx.createGain();
      stepGain.gain.setValueAtTime(0.60 * weight, now);

      src.connect(stepGain);
      stepGain.connect(pan);
      src.start(now);
      return;
    }

    // Fallback organic shallow-water splash impulse (filtered pink noise only, ZERO sine droplets)
    if (!this.pinkBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(920 + Math.random() * 240, now);
    bp.frequency.exponentialRampToValueAtTime(360, now + 0.24);
    bp.Q.setValueAtTime(0.95, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28 * weight, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    src.start(now, Math.random() * 2.5, 0.30);
  }

  /**
   * Real, visceral CC0 Royal Bengal Tiger Roar with lead-timed ambience ducking,
   * mangrove canyon reverb carry, and restrained infrasonic chest reinforcement.
   */
  triggerRoar(start = performance.now() / 1000, take: RoarTake = 0): void {
    const play = () => {
      if (!this.enabled || this.tabHidden || !this.ctx) return;
      // A first gesture can also be decoding the MP3. Skip elapsed samples
      // so the call still matches the jaw, and discard stale requests.
      const delay = start + ROAR_LEAD - performance.now() / 1000;
      if (delay < -2.3) return;
      const now = this.ctx.currentTime + Math.max(0, delay);
      const buf = this.bank.roars[take] ?? this.bank.roars[0];
      if (buf) this.playRealRoarBuffer(buf, now, Math.max(0, -delay));
      else this.playFallbackOrganicRoar(now, delay);
    };
    if (this.bankLoadPromise && !this.bank.roars.length) void this.bankLoadPromise.then(play);
    else play();
  }

  private playRealRoarBuffer(buf: AudioBuffer, now: number, offset: number): void {
    if (!this.ctx || !this.vocalBus || !this.ambienceDuck) return;
    const ctx = this.ctx;
    const dur = buf.duration - offset;
    if (dur < 0.35) return;

    // Duck creek ambience cleanly after a 35 ms transient lead so the roar commands the room
    this.ambienceDuck.gain.cancelScheduledValues(now);
    this.ambienceDuck.gain.setValueAtTime(this.ambienceDuck.gain.value, now);
    this.ambienceDuck.gain.setValueAtTime(this.ambienceDuck.gain.value, now + 0.035);
    this.ambienceDuck.gain.linearRampToValueAtTime(0.24, now + 0.16);
    this.ambienceDuck.gain.setValueAtTime(0.24, now + Math.max(0.4, dur - 0.85));
    this.ambienceDuck.gain.linearRampToValueAtTime(1.0, now + dur + 0.85);

    const src = ctx.createBufferSource();
    src.buffer = buf;

    // Subtle chest warmth boost at 110 Hz + smooth rolloff above 5.5 kHz
    const warmth = ctx.createBiquadFilter();
    warmth.type = 'lowshelf';
    warmth.frequency.setValueAtTime(140, now);
    warmth.gain.setValueAtTime(2.8, now);

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(0, now);
    voiceGain.gain.linearRampToValueAtTime(1.02, now + 0.025);

    src.connect(warmth);
    warmth.connect(voiceGain);
    voiceGain.connect(this.vocalBus);

    // Mangrove canyon echo send for iconic 3 km delta carry
    if (this.reverbSend) {
      const revTap = ctx.createGain();
      revTap.gain.setValueAtTime(0.62, now);
      voiceGain.connect(revTap);
      revTap.connect(this.reverbSend);
    }

    src.start(now, offset);

    // Restrained infrasonic chest weight (28 -> 46 -> 24 Hz pure sine, strictly sub-bass)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(34, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + 0.25);
    sub.frequency.exponentialRampToValueAtTime(24, now + dur * 0.85);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.0001, now);
    subG.gain.linearRampToValueAtTime(0.22, now + 0.14);
    subG.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.92);
    sub.connect(subG);
    subG.connect(this.vocalBus);
    sub.start(now);
    sub.stop(now + dur);
  }

  private playFallbackOrganicRoar(now: number, delay: number): void {
    if (!this.ctx || !this.vocalBus || !this.pinkBuffer) return;
    const ctx = this.ctx;
    const dur = Math.max(0.3, 2.4 + Math.min(delay, 0));

    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(320, now);
    bp.frequency.exponentialRampToValueAtTime(520, now + 0.24);
    bp.frequency.exponentialRampToValueAtTime(190, now + dur);
    bp.Q.setValueAtTime(2.4, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.75, now + 0.16);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.vocalBus);
    if (this.reverbSend) g.connect(this.reverbSend);
    src.start(now, Math.random() * 2.0, dur + 0.05);
  }

  /**
   * Real CC0 territorial tiger chest growl when clicking/touching the flank or engaging Eye Contact.
   */
  triggerGrowl(): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.vocalBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (this.bank.growl) {
      const src = ctx.createBufferSource();
      src.buffer = this.bank.growl;
      src.playbackRate.setValueAtTime(0.95 + Math.random() * 0.08, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.74, now);
      src.connect(g);
      g.connect(this.vocalBus);
      if (this.reverbSend) {
        const rt = ctx.createGain();
        rt.gain.setValueAtTime(0.38, now);
        g.connect(rt);
        rt.connect(this.reverbSend);
      }
      src.start(now);
      return;
    }

    if (!this.pinkBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(210, now);
    bp.frequency.exponentialRampToValueAtTime(135, now + 0.9);
    bp.Q.setValueAtTime(2.8, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.45, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.vocalBus);
    src.start(now, Math.random() * 2.0, 1.0);
  }

  /**
   * Natural soft water-ripple splash when clicking/tapping on the tidal creek (NO cartoon sine bloop!).
   */
  onWaterRippleTap(): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.foleyBus) return;
    const now = this.ctx.currentTime;

    if (this.bank.waterSteps.length > 0) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.bank.waterSteps[Math.floor(Math.random() * this.bank.waterSteps.length)];
      src.playbackRate.setValueAtTime(1.18 + Math.random() * 0.14, now);
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(260, now);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.foleyBus);
      src.start(now, 0, 0.32);
      return;
    }

    if (!this.pinkBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(840, now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.18);
    bp.Q.setValueAtTime(1.2, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.foleyBus);
    src.start(now, Math.random() * 2.0, 0.24);
  }

  onUiTick(): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.uiBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.06, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
    osc.connect(g);
    g.connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.065);
  }
}
