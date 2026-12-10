import type { PawTouchdownEvent } from '../engine/gait';
import { clamp } from '../engine/math';
import { BREATH_PERIOD_SEC } from '../shaders/tigerFur.glsl';

/**
 * Zero-dependency procedural WebAudio synthesizer for BAGH (Sundarbans Tideflat Nocturne):
 *  - Never instantiates active audio output prior to an explicit user gesture
 *  - 42 Hz sub-bass double heartbeat + formant-filtered nasal exhale synced to 1.8s breathing
 *  - Hydraulic 52 Hz wet-silt thud + band-passed Noctiluca tidal water slosh on paw touchdowns
 *    (automatically dilating pitch & envelope duration during Chapter III's 0.28x slow-motion!)
 *  - Stereo low-passed nocturnal Sundarbans tide & mangrove wind bed
 *  - Clean 80 ms gain ramp on tab hide/resume to eliminate click or burst static
 */
export class ProceduralSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private tideFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = false;
  private tabHidden = false;
  private lastHeartbeatCycle = -1;

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContextFromGesture(): boolean {
    if (this.ctx) return true;
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, ctx.currentTime);
    master.connect(ctx.destination);

    // Build reusable 3-second pink-ish organic noise buffer
    const sampleRate = ctx.sampleRate;
    const len = sampleRate * 3;
    const buf = ctx.createBuffer(2, len, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
        b6 = white * 0.115926;
      }
    }

    // Continuous Sundarbans nocturnal tidal lap & mangrove breeze bed
    const bedSource = ctx.createBufferSource();
    bedSource.buffer = buf;
    bedSource.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(280, ctx.currentTime);
    filter.Q.setValueAtTime(0.7, ctx.currentTime);

    const bedGain = ctx.createGain();
    bedGain.gain.setValueAtTime(0.24, ctx.currentTime);

    bedSource.connect(filter);
    filter.connect(bedGain);
    bedGain.connect(master);
    bedSource.start();

    this.ctx = ctx;
    this.masterGain = master;
    this.tideFilter = filter;
    this.noiseBuffer = buf;
    return true;
  }

  async toggle(force?: boolean): Promise<boolean> {
    const next = force !== undefined ? force : !this.enabled;
    if (next) {
      if (!this.ensureContextFromGesture()) return false;
      this.enabled = true;
      await this.resumeSmoothly();
    } else {
      this.enabled = false;
      this.muteSmoothly();
    }
    return this.enabled;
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
    this.masterGain.gain.exponentialRampToValueAtTime(0.55, now + 0.16);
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

  update(simTime: number, cameraHeight: number, speedScale: number): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.masterGain) return;

    // Modulate nocturnal mangrove wind/tide cutoff subtly by camera altitude
    if (this.tideFilter) {
      const targetCutoff = clamp(210 + cameraHeight * 190, 180, 560) * (0.75 + 0.25 * speedScale);
      this.tideFilter.frequency.setTargetAtTime(targetCutoff, this.ctx.currentTime, 0.12);
    }

    // Trigger 1.8s sub-bass double heartbeat + soft nasal breath exhale
    const cyc = Math.floor(simTime / BREATH_PERIOD_SEC);
    if (cyc !== this.lastHeartbeatCycle && simTime > 0.05) {
      this.lastHeartbeatCycle = cyc;
      this.triggerHeartbeatAndBreath();
    }
  }

  private triggerHeartbeatAndBreath(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Double sub-bass lub-dub (42 Hz -> 34 Hz)
    for (const [delay, amp, freq] of [
      [0.0, 0.24, 44],
      [0.21, 0.17, 38],
    ] as const) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      osc.frequency.exponentialRampToValueAtTime(26, now + delay + 0.19);

      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.linearRampToValueAtTime(amp, now + delay + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.22);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + 0.25);
    }

    // Soft formant-filtered nasal exhale / chuff
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(340, now + 0.08);
    bp.frequency.exponentialRampToValueAtTime(210, now + 0.72);
    bp.Q.setValueAtTime(2.2, now + 0.08);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now + 0.08);
    g.gain.linearRampToValueAtTime(0.085, now + 0.24);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now + 0.08, Math.random() * 1.5, 0.75);
  }

  onPawTouchdown(evt: PawTouchdownEvent, speedScale = 1.0): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }

    const now = this.ctx.currentTime;
    const dilation = clamp(1 / Math.max(speedScale, 0.25), 1.0, 2.4);
    const weight = evt.isForepaw ? 1.0 : 0.76;

    // 1. Heavy 250 kg wet-silt hydraulic thud (52 Hz -> 28 Hz)
    const thudOsc = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thudOsc.type = 'sine';
    const startFreq = (evt.isForepaw ? 52 : 58) / Math.pow(dilation, 0.28);
    thudOsc.frequency.setValueAtTime(startFreq, now);
    thudOsc.frequency.exponentialRampToValueAtTime(24, now + 0.18 * dilation);

    thudGain.gain.setValueAtTime(0.0001, now);
    thudGain.gain.linearRampToValueAtTime(0.28 * weight, now + 0.015);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22 * dilation);

    thudOsc.connect(thudGain);
    thudGain.connect(this.masterGain);
    thudOsc.start(now);
    thudOsc.stop(now + 0.25 * dilation);

    // 2. Band-passed shallow tidal water slosh (420 - 1350 Hz)
    const splashSrc = this.ctx.createBufferSource();
    splashSrc.buffer = this.noiseBuffer;
    splashSrc.playbackRate.setValueAtTime(1 / Math.pow(dilation, 0.35), now);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(980 / Math.pow(dilation, 0.3), now);
    bp.frequency.exponentialRampToValueAtTime(430, now + 0.28 * dilation);
    bp.Q.setValueAtTime(1.4, now);

    const splashGain = this.ctx.createGain();
    splashGain.gain.setValueAtTime(0.0001, now);
    splashGain.gain.linearRampToValueAtTime(0.16 * weight, now + 0.02);
    splashGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34 * dilation);

    splashSrc.connect(bp);
    bp.connect(splashGain);
    splashGain.connect(this.masterGain);
    splashSrc.start(now, Math.random() * 1.8, 0.38 * dilation);
  }

  onWaterRippleTap(): void {
    if (!this.enabled || this.tabHidden || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(580, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.09);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }
}
