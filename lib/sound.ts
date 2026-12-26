import { keyFor, keyPosition } from './keys.ts';
import { SAMPLES } from './samples.ts';
import { TEA_SAMPLES } from './tea-samples.ts';

export type MachineId = 'pistachio' | 'brick' | 'midnight';

interface Voice {
  /** Playback speed: a bigger frame speaks lower. */
  rate: number;
  /** How much of the metal gets through, 1 being the recording as it is. */
  bright: number;
}

export const VOICES: Record<MachineId, Voice> = {
  pistachio: { rate: 0.97, bright: 0.62 },
  brick: { rate: 1.05, bright: 1 },
  midnight: { rate: 0.84, bright: 0.36 },
};

type Random = () => number;

function bell(random: Random) {
  // Box-Muller: fingers cluster around a habit, they don't pick evenly from a range.
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

export interface Strike {
  /** How hard the key was hit, 0 to 1. Loudness, colour and typebar speed all follow from it. */
  velocity: number;
  gain: number;
  cutoff: number;
  rate: number;
  pan: number;
}

/**
 * Decide how one key is hit. Little fingers are weaker than forefingers, speed makes the
 * hand lighter, `hand` (0 to 1) is the typist's mood, and the rest is chance.
 */
export function describeStrike(
  char: string,
  voice: Voice,
  gapMs: number,
  hand = 0.5,
  random: Random = Math.random,
): Strike {
  const key = keyFor(char);
  const reach = keyPosition(key);
  const pace = Math.min(1, Math.max(0, gapMs / 260));
  const accent = random() < 0.05 ? 0.18 : 0;
  const capital = char !== char.toLocaleLowerCase('tr') ? 0.06 : 0;
  const velocity = Math.min(
    1,
    Math.max(
      0.1,
      0.24 + 0.2 * pace + 0.24 * hand - 0.13 * reach * reach + accent + capital + bell(random) * 0.11,
    ),
  );
  // A key keeps its own slight pitch: each typebar is a different length.
  const own = ((((key.codePointAt(0) ?? 0) * 37) % 101) / 101 - 0.5) * 0.07;
  return {
    velocity,
    gain: 10 ** (((velocity - 1) * 17) / 20),
    // A soft blow is dull, not just quiet.
    cutoff: Math.min(18000, voice.bright * 1700 * 2 ** (velocity * 3.6)),
    rate: voice.rate * (1 + own + (random() - 0.5) * 0.05),
    pan: Math.max(-0.35, Math.min(0.35, reach * 0.26 + (random() - 0.5) * 0.08)),
  };
}

/** Pick a take that hasn't been heard lately. `recent` is updated in place. */
export function pickTake(count: number, recent: number[], random: Random = Math.random): number {
  const fresh = Array.from({ length: count }, (_, i) => i).filter((i) => !recent.includes(i));
  const take = fresh[Math.floor(random() * fresh.length)] ?? 0;
  recent.push(take);
  if (recent.length > Math.floor(count * 0.45)) recent.shift();
  return take;
}

interface PlayOptions {
  gain: number;
  rate?: number;
  cutoff?: number;
  pan?: number;
  /** Seconds from now. */
  delay?: number;
  /** Seconds to let it run; the rest is faded out. */
  length?: number;
}

interface Swell {
  at: number;
  length: number;
  from: number;
  to: number;
  gain: number;
  q?: number;
}

const FILES = ['/sounds/erika-5.flac', '/sounds/tea.flac'];

export class DaktiloSound {
  private context: AudioContext | null = null;
  private files: Promise<ArrayBuffer | null>[] | null = null;
  /** The machine, then the tea. */
  private banks: (AudioBuffer | undefined)[] = [];
  private noise!: AudioBuffer;
  private master!: GainNode;
  private room!: GainNode;
  private rainLevel: GainNode | null = null;
  private volume = 0.5;
  private machine: MachineId = 'pistachio';
  private rainOn = false;
  private lastStrike = 0;
  private hand = 0.5;
  private recent: Record<string, number[]> = {};
  private held = new Map<string, Strike>();

  /** Fetch the recordings early, so the first key already has its sound. */
  load() {
    this.files ??= FILES.map((file) =>
      fetch(file)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null),
    );
  }

  /** Browsers only allow sound after a gesture, so everything is built on the first one. */
  wake() {
    if (this.context) {
      if (this.context.state === 'suspended') void this.context.resume();
      return;
    }
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    this.load();
    this.files!.forEach((file, i) => {
      void file.then(async (data) => {
        if (!data || this.context !== context) return;
        this.banks[i] = await context.decodeAudioData(data.slice(0));
      });
    });

    this.master = context.createGain();
    this.master.gain.value = this.level();
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 14;
    limiter.ratio.value = 4;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    this.master.connect(limiter).connect(context.destination);

    // The recording is close and dry; this is the furnished room around it.
    const length = Math.floor(context.sampleRate * 0.42);
    const impulse = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      let soft = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // Books and curtains take the treble first.
        soft += (Math.random() * 2 - 1 - soft) * (0.55 - 0.45 * t);
        data[i] = soft * (1 - t) ** 5;
      }
    }
    const reverb = context.createConvolver();
    reverb.buffer = impulse;
    this.room = context.createGain();
    this.room.gain.value = 0.2;
    this.room.connect(reverb).connect(this.master);

    this.noise = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    if (this.rainOn) this.startRain();
  }

  setVolume(volume: number) {
    this.volume = volume;
    if (this.context) this.master.gain.setTargetAtTime(this.level(), this.context.currentTime, 0.03);
  }

  setMachine(machine: MachineId) {
    this.machine = machine;
  }

  setRain(on: boolean) {
    this.rainOn = on;
    if (!this.context) return;
    if (on && !this.rainLevel) this.startRain();
    this.rainLevel?.gain.setTargetAtTime(on ? 0.05 : 0, this.context.currentTime, 0.8);
  }

  /** Hit a key. Returns the velocity, so the typebar can move the way it sounds. */
  strike(char: string): number {
    const now = performance.now();
    this.hand += (0.5 - this.hand) * 0.04 + (Math.random() - 0.5) * 0.2;
    this.hand = Math.min(1, Math.max(0, this.hand));
    const s = describeStrike(char, VOICES[this.machine], now - this.lastStrike, this.hand);
    this.lastStrike = now;
    const key = keyFor(char);
    this.held.set(key, s);
    // The clack is the type meeting the paper, a moment after the finger.
    if (key === ' ') this.play('space', { ...s, gain: s.gain * 0.55 });
    else this.play('down', { ...s, delay: impactSeconds(s.velocity) });
    return s.velocity;
  }

  /** The key comes back up, about as briskly as it went down. */
  release(key: string) {
    const s = this.held.get(key);
    if (!s) return;
    this.held.delete(key);
    this.play(key === ' ' ? 'spaceUp' : 'up', {
      ...s,
      gain: s.gain * (0.26 + Math.random() * 0.16),
      cutoff: s.cutoff * 0.8,
      rate: s.rate * (0.97 + Math.random() * 0.06),
    });
  }

  /** Backspace: only the escapement. */
  back() {
    const { rate, bright } = VOICES[this.machine];
    this.play('spaceUp', {
      gain: 0.28 + Math.random() * 0.12,
      rate: rate * (1.12 + Math.random() * 0.1),
      cutoff: 6000 * bright,
      pan: 0.15,
    });
  }

  /** The bell before the margin. */
  bell() {
    this.play('bell', { gain: 0.13 + Math.random() * 0.06, rate: 0.93 + Math.random() * 0.015, pan: -0.2, delay: 0.03 });
  }

  /** Lever, slide, stop. `travel` (0 to 1) is how far the carriage has to go. */
  carriageReturn(travel: number, byHand: boolean) {
    const { rate, bright } = VOICES[this.machine];
    const weight = byHand ? 1 : 0.6;
    const wobble = () => 0.94 + Math.random() * 0.12;
    // The lever winds the roller over its ratchet.
    let at = 0;
    for (let i = 0; i < (byHand ? 2 : 1); i++) {
      this.play('spaceUp', { gain: 0.34 * weight * wobble(), rate: rate * 1.25 * wobble(), cutoff: 7000 * bright, pan: -0.25, delay: at });
      at += 0.04 + Math.random() * 0.015;
    }
    at = LEVER_SECONDS;
    const slide = returnSeconds(travel);
    if (travel > 0.06) {
      this.play('slide', {
        gain: 0.2 * weight * wobble(),
        rate: rate * (0.9 + travel * 0.12) * wobble(),
        cutoff: 5200 * bright,
        delay: at,
        length: slide,
      });
    }
    this.play('stop', { gain: (0.45 + travel * 0.45) * weight * wobble(), rate: rate * wobble(), cutoff: 5000 * bright, pan: 0.15, delay: at + slide - 0.02 });
  }

  /** Shift: the basket dropping onto its stop, or coming back. */
  shift(down: boolean) {
    const { rate, bright } = VOICES[this.machine];
    this.play('stop', { gain: down ? 0.2 : 0.12, rate: rate * (1.15 + Math.random() * 0.08), cutoff: 2600 * bright, pan: -0.2 });
  }

  /** A key pressed against the margin lock: it gives a little and goes nowhere. */
  locked() {
    const { rate, bright } = VOICES[this.machine];
    this.play('stop', { gain: 0.26, rate: rate * (1.3 + Math.random() * 0.08), cutoff: 1800 * bright });
  }

  /** The roller turned by hand, one click of its ratchet. */
  roll() {
    const { rate, bright } = VOICES[this.machine];
    this.play('spaceUp', { gain: 0.24 + Math.random() * 0.08, rate: rate * (1.2 + Math.random() * 0.12), cutoff: 5000 * bright, pan: -0.2 });
  }

  /** A sheet wound in: the roller turning, slowly. */
  paper() {
    const { rate, bright } = VOICES[this.machine];
    for (let i = 0; i < 6; i++) {
      this.play('spaceUp', {
        gain: 0.1 + Math.random() * 0.1,
        rate: rate * (1.25 + Math.random() * 0.2),
        cutoff: 4500 * bright,
        delay: i * 0.055 + Math.random() * 0.018,
      });
    }
  }

  /**
   * A sip of tea, a swallow, and the glass set back on the china: somebody really drinking tea.
   * Times are seconds from now, taken from the hand's own movement.
   */
  drink(sip: number, swallow: number, down: number) {
    const rate = 0.97 + Math.random() * 0.06;
    this.play('sip', { gain: 0.8 + Math.random() * 0.25, rate, delay: sip });
    this.play('swallow', { gain: 0.85 + Math.random() * 0.25, rate, delay: swallow });
    this.clink(down);
  }

  pour(length: number) {
    this.hiss({ at: 0, length, from: 900, to: 2100, gain: 0.05, q: 0.9 });
    // The note of a glass rises as it fills.
    for (let at = 0.08; at < length; at += 0.045 + Math.random() * 0.07) {
      const pitch = 420 + 620 * (at / length) + Math.random() * 160;
      this.tone({ at, length: 0.05, from: pitch, to: pitch * 1.35, gain: 0.02 + Math.random() * 0.02 });
    }
  }

  clink(at = 0) {
    [2310, 3870, 5640].forEach((hz, i) => this.tone({ at: at + i * 0.004, length: 0.16 - i * 0.04, from: hz, to: hz * 0.995, gain: 0.03 / (i + 1) }));
  }

  /** The machine being put down on wood. */
  thud() {
    this.play('stop', { gain: 0.5, rate: 0.5, cutoff: 420 });
  }

  private ready() {
    if (this.volume === 0) return null;
    this.wake();
    return this.context;
  }

  private swell(at: number, length: number, gain: number) {
    const level = this.context!.createGain();
    level.gain.setValueAtTime(0.0001, at);
    level.gain.exponentialRampToValueAtTime(gain, at + Math.min(0.12, length * 0.2));
    level.gain.exponentialRampToValueAtTime(0.0001, at + length);
    level.connect(this.master);
    level.connect(this.room);
    return level;
  }

  private tone({ at, length, from, to, gain }: Swell) {
    const context = this.ready();
    if (!context) return;
    const start = context.currentTime + at;
    const voice = context.createOscillator();
    voice.frequency.setValueAtTime(from, start);
    voice.frequency.exponentialRampToValueAtTime(to, start + length);
    voice.connect(this.swell(start, length, gain));
    voice.start(start);
    voice.stop(start + length);
  }

  private hiss({ at, length, from, to, gain, q = 1 }: Swell) {
    const context = this.ready();
    if (!context) return;
    const start = context.currentTime + at;
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = q;
    band.frequency.setValueAtTime(from, start);
    band.frequency.exponentialRampToValueAtTime(to, start + length);
    source.connect(band).connect(this.swell(start, length, gain));
    source.start(start, Math.random() * 2, length);
  }

  dispose() {
    void this.context?.close();
    this.context = null;
    this.banks = [];
    this.rainLevel = null;
  }

  private level() {
    return this.volume ** 2 * 2.6;
  }

  private play(name: string, { gain, rate = 1, cutoff = 18000, pan = 0, delay = 0, length }: PlayOptions) {
    if (this.volume === 0) return;
    this.wake();
    const { context } = this;
    const bank = this.banks[name in TEA_SAMPLES ? 1 : 0];
    if (!context || !bank) return;
    const takes = TEA_SAMPLES[name] ?? SAMPLES[name];
    const [start, full] = takes[takes.length > 1 ? pickTake(takes.length, (this.recent[name] ??= [])) : 0];
    const at = context.currentTime + delay;
    const run = Math.min(full, (length ?? Infinity) * rate);

    const source = context.createBufferSource();
    source.buffer = bank;
    source.playbackRate.value = rate;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 0.4;
    const level = context.createGain();
    level.gain.setValueAtTime(gain, at);
    if (length) {
      const end = at + run / rate;
      level.gain.setValueAtTime(gain, Math.max(at, end - 0.05));
      level.gain.linearRampToValueAtTime(0, end);
    }
    const panner = context.createStereoPanner();
    panner.pan.value = pan;
    source.connect(filter).connect(level).connect(panner);
    panner.connect(this.master);
    panner.connect(this.room);
    source.start(at, start, run);
  }

  private startRain() {
    const context = this.context!;
    this.rainLevel = context.createGain();
    this.rainLevel.gain.value = 0;
    this.rainLevel.gain.setTargetAtTime(0.05, context.currentTime, 0.8);
    const source = context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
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

/** From finger to paper: a hard blow throws the typebar faster. */
export function impactSeconds(velocity: number) {
  return 0.046 - velocity * 0.02;
}

/** The lever turns the roller by a line before it starts to move the carriage. */
export const LEVER_SECONDS = 0.09;

/** Shared with the 3D carriage, so what you see stops when you hear it stop. */
export function returnSeconds(travel: number) {
  return 0.09 + travel * 0.36;
}
