import { keyFor, keyPosition } from './keys.ts';

export type MachineId = 'pistachio' | 'brick' | 'midnight';

interface Voice {
  /** Pitch of the frame taking the blow. */
  thumpHz: number;
  /** Colour of the type slug meeting paper. */
  snapHz: number;
  snapLevel: number;
  /** Overall softness: everything above this is rolled off. */
  damp: number;
}

export const VOICES: Record<MachineId, Voice> = {
  pistachio: { thumpHz: 128, snapHz: 1500, snapLevel: 0.5, damp: 3400 },
  brick: { thumpHz: 165, snapHz: 2100, snapLevel: 0.62, damp: 4800 },
  midnight: { thumpHz: 92, snapHz: 950, snapLevel: 0.38, damp: 2100 },
};

export interface Strike {
  level: number;
  thumpHz: number;
  thumpLength: number;
  snapHz: number;
  snapQ: number;
  snapLength: number;
  snapLevel: number;
  ringHz: number;
  ringLevel: number;
  /** Seconds between key and type slug: fingers are never exact. */
  lag: number;
  releaseAfter: number;
  releaseLevel: number;
  pan: number;
}

type Random = () => number;

const between = (random: Random, low: number, high: number) => low + (high - low) * random();

/**
 * Describe one strike. A key keeps its own character (its bar is a little longer,
 * its slug a little looser), and each blow then varies around that.
 * Fast typing is played softer, so a flowing paragraph settles into a murmur.
 */
export function describeStrike(
  char: string,
  voice: Voice,
  gapMs: number,
  hand = 0.5,
  random: Random = Math.random,
): Strike {
  const key = keyFor(char);
  const code = key.codePointAt(0) ?? 0;
  const tone = (((code * 37) % 101) / 101) * 2 - 1;
  const pace = Math.min(1, Math.max(0.5, gapMs / 240));
  const space = key === ' ';

  return {
    level: pace * (0.72 + hand * 0.36) * between(random, 0.78, 1.08) * (space ? 0.75 : 1),
    thumpHz: voice.thumpHz * (space ? 0.78 : 1) * (1 + tone * 0.09) * between(random, 0.93, 1.07),
    thumpLength: between(random, 0.045, 0.08),
    snapHz: voice.snapHz * (1 + tone * 0.16) * between(random, 0.84, 1.18),
    snapQ: between(random, 0.7, 1.8),
    snapLength: between(random, 0.014, 0.032),
    snapLevel: voice.snapLevel * (space ? 0.25 : 1) * between(random, 0.7, 1.1),
    ringHz: between(random, 1700, 2900) * (1 + tone * 0.1),
    // Now and then a bar rings a little. Not often enough to wait for it.
    ringLevel: !space && random() < 0.12 ? between(random, 0.008, 0.024) : 0,
    lag: between(random, 0, 0.009),
    releaseAfter: between(random, 0.065, 0.13),
    releaseLevel: between(random, 0.04, 0.13),
    pan: keyPosition(key) * 0.28 + between(random, -0.05, 0.05),
  };
}

export class DaktiloSound {
  private context: AudioContext | null = null;
  private noise!: AudioBuffer;
  private master!: GainNode;
  private damper!: BiquadFilterNode;
  private rainLevel: GainNode | null = null;
  private volume = 0.5;
  private machine: MachineId = 'pistachio';
  private rainOn = false;
  private lastStrike = 0;
  /** How heavy the typist's hand is right now; wanders slowly. */
  private hand = 0.5;

  /** Browsers only allow sound after a gesture, so everything is built on the first one. */
  wake() {
    if (this.context) {
      if (this.context.state === 'suspended') void this.context.resume();
      return;
    }
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;

    this.noise = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

    this.master = context.createGain();
    this.master.gain.value = this.volume ** 2 * 1.6;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.ratio.value = 5;
    this.master.connect(limiter).connect(context.destination);

    this.damper = context.createBiquadFilter();
    this.damper.type = 'lowpass';
    this.damper.frequency.value = VOICES[this.machine].damp;
    this.damper.connect(this.master);

    // A small furnished room.
    const length = Math.floor(context.sampleRate * 0.35);
    const room = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = room.getChannelData(channel);
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 4;
    }
    const reverb = context.createConvolver();
    reverb.buffer = room;
    const wet = context.createGain();
    wet.gain.value = 0.16;
    this.damper.connect(reverb).connect(wet).connect(this.master);

    if (this.rainOn) this.startRain();
  }

  setVolume(volume: number) {
    this.volume = volume;
    if (this.context) this.master.gain.setTargetAtTime(volume ** 2 * 1.6, this.context.currentTime, 0.03);
  }

  setMachine(machine: MachineId) {
    this.machine = machine;
    if (this.context) this.damper.frequency.value = VOICES[machine].damp;
  }

  setRain(on: boolean) {
    this.rainOn = on;
    if (!this.context) return;
    if (on && !this.rainLevel) this.startRain();
    this.rainLevel?.gain.setTargetAtTime(on ? 0.05 : 0, this.context.currentTime, 0.8);
  }

  strike(char: string) {
    if (!this.ready()) return;
    const now = performance.now();
    this.hand = Math.min(1, Math.max(0, this.hand + (Math.random() - 0.5) * 0.22));
    const s = describeStrike(char, VOICES[this.machine], now - this.lastStrike, this.hand);
    this.lastStrike = now;

    const at = this.context!.currentTime + s.lag;
    const out = this.panned(s.pan);
    this.tone(out, at, s.thumpHz, s.thumpLength, s.level * 0.5, 0.6);
    this.burst(out, at, s.snapHz, s.snapQ, s.snapLength, s.level * s.snapLevel);
    if (s.ringLevel) this.tone(out, at, s.ringHz, 0.14, s.ringLevel, 1);
    this.burst(out, at + s.releaseAfter, s.snapHz * 0.7, 1.2, 0.012, s.level * s.releaseLevel);
  }

  /** Backspace: only the escapement. */
  back() {
    if (!this.ready()) return;
    const at = this.context!.currentTime;
    const out = this.panned(0.2);
    this.burst(out, at, 900 + Math.random() * 500, 1.4, 0.016, 0.16 + Math.random() * 0.07);
    this.tone(out, at, 100 + Math.random() * 25, 0.04, 0.12, 0.7);
  }

  /** The bell before the margin: small, and never struck twice the same. */
  bell() {
    if (!this.ready()) return;
    const at = this.context!.currentTime + 0.03;
    const pitch = 1980 * (0.985 + Math.random() * 0.03);
    const level = 0.035 + Math.random() * 0.015;
    const out = this.panned(-0.25, this.master);
    this.tone(out, at, pitch, 1.1, level, 1);
    this.tone(out, at, pitch * 2.41, 0.45, level * 0.3, 1);
  }

  /** Lever, slide, stop. `travel` (0 to 1) is how far the carriage has to go. */
  carriageReturn(travel: number, byHand: boolean) {
    if (!this.ready()) return;
    const context = this.context!;
    const start = context.currentTime;
    const out = this.panned(0);
    const weight = byHand ? 1 : 0.55;

    let at = start;
    const teeth = byHand ? 2 + Math.floor(Math.random() * 2) : 1;
    for (let i = 0; i < teeth; i++) {
      this.burst(out, at, 1100 + Math.random() * 600, 2, 0.014, (0.13 + Math.random() * 0.08) * weight);
      at += 0.028 + Math.random() * 0.018;
    }
    const slide = 0.1 + travel * 0.28;
    if (travel > 0.08) {
      const source = this.noiseSource();
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 0.8;
      filter.frequency.setValueAtTime(500 + Math.random() * 150, at);
      filter.frequency.linearRampToValueAtTime(950 + Math.random() * 250, at + slide);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(0.055 * weight, at + slide * 0.6);
      gain.gain.linearRampToValueAtTime(0.0001, at + slide);
      source.connect(filter).connect(gain).connect(out);
      source.start(at, Math.random() * 2);
      source.stop(at + slide);
    }
    this.tone(out, at + slide, 84 + Math.random() * 18, 0.09, 0.3 * weight, 0.6);
    this.burst(out, at + slide, 700 + Math.random() * 300, 1, 0.025, 0.16 * weight);
  }

  /** A sheet wound in or pulled out. */
  paper() {
    if (!this.ready()) return;
    const out = this.panned(0);
    let at = this.context!.currentTime;
    for (let i = 0; i < 9; i++) {
      this.burst(out, at, 1300 + Math.random() * 900, 0.8, 0.03, 0.035 + Math.random() * 0.045);
      at += 0.03 + Math.random() * 0.025;
    }
  }

  dispose() {
    void this.context?.close();
    this.context = null;
    this.rainLevel = null;
  }

  private ready() {
    if (this.volume === 0) return false;
    this.wake();
    return true;
  }

  private panned(pan: number, into: AudioNode = this.damper) {
    const panner = this.context!.createStereoPanner();
    panner.pan.value = Math.min(1, Math.max(-1, pan));
    panner.connect(into);
    return panner;
  }

  private noiseSource() {
    const source = this.context!.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    return source;
  }

  private tone(out: AudioNode, at: number, hz: number, length: number, level: number, fall: number) {
    const osc = this.context!.createOscillator();
    osc.frequency.setValueAtTime(hz, at);
    if (fall !== 1) osc.frequency.exponentialRampToValueAtTime(hz * fall, at + length);
    this.envelope(osc, out, at, length, level);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  private burst(out: AudioNode, at: number, hz: number, q: number, length: number, level: number) {
    const source = this.noiseSource();
    const filter = this.context!.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = q;
    source.connect(filter);
    this.envelope(filter, out, at, length, level);
    source.start(at, Math.random() * 2.5);
    source.stop(at + length + 0.02);
  }

  private envelope(from: AudioNode, out: AudioNode, at: number, length: number, level: number) {
    const gain = this.context!.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    from.connect(gain).connect(out);
  }

  private startRain() {
    const context = this.context!;
    this.rainLevel = context.createGain();
    this.rainLevel.gain.value = 0;
    this.rainLevel.gain.setTargetAtTime(0.05, context.currentTime, 0.8);
    const source = this.noiseSource();
    const low = context.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 1100;
    const high = context.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 180;
    // Two slow, unrelated swells keep it from sounding like a loop.
    const swell = context.createGain();
    swell.gain.value = 0.8;
    for (const hz of [0.07, 0.113]) {
      const lfo = context.createOscillator();
      lfo.frequency.value = hz;
      const depth = context.createGain();
      depth.gain.value = 0.14;
      lfo.connect(depth).connect(swell.gain);
      lfo.start();
    }
    source.connect(low).connect(high).connect(swell).connect(this.rainLevel).connect(this.master);
    source.start();
  }
}
