import { Howl, Howler } from 'howler';
import type { SfxFile } from './SfxLibrary';

export type SfxName =
  | 'swing'
  | 'hit'
  | 'miss'
  | 'hurt'
  | 'jump'
  | 'pickup'
  | 'ui'
  | 'quest'
  | 'levelup'
  | 'death'
  | 'door'
  | 'talk'
  | 'step_grass'
  | 'step_stone'
  | 'step_wood'
  | 'block'
  | 'parry'
  | 'thunder'
  | 'growl'
  | 'death_cry'
  | 'step_wet'
  | 'stinger';

/**
 * Howler-driven audio.
 *
 * The sound set is synthesised into 22 kHz 16-bit WAV data URIs at boot instead
 * of shipping OGG files (no binary assets in this build), which keeps the
 * download tiny and the API identical to file-backed Howls: swap `src` for a URL
 * and nothing else changes.
 */

const SAMPLE_RATE = 22050;

function encodeWav(samples: Float32Array): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

interface ToneOptions {
  duration: number;
  from: number;
  to: number;
  wave: 'sine' | 'square' | 'saw' | 'noise';
  decay?: number;
  gain?: number;
  /** Adds a short noise burst at the start — reads as a transient. */
  transient?: number;
}

function renderTone(options: ToneOptions): Float32Array {
  const length = Math.floor(options.duration * SAMPLE_RATE);
  const out = new Float32Array(length);
  let phase = 0;
  let noiseState = 0;

  for (let i = 0; i < length; i++) {
    const t = i / length;
    const freq = options.from + (options.to - options.from) * t;
    phase += (freq / SAMPLE_RATE) * Math.PI * 2;

    let sample = 0;
    switch (options.wave) {
      case 'sine':
        sample = Math.sin(phase);
        break;
      case 'square':
        sample = Math.sin(phase) > 0 ? 0.7 : -0.7;
        break;
      case 'saw':
        sample = ((phase / (Math.PI * 2)) % 1) * 2 - 1;
        break;
      case 'noise': {
        const white = Math.random() * 2 - 1;
        noiseState = noiseState * 0.72 + white * 0.28;
        sample = noiseState;
        break;
      }
    }

    out[i] = sample * Math.exp(-(options.decay ?? 6) * t) * (options.gain ?? 0.55);
  }

  if (options.transient) {
    const transientLength = Math.min(length, Math.floor(SAMPLE_RATE * 0.02));
    for (let i = 0; i < transientLength; i++) {
      const k = 1 - i / transientLength;
      out[i] = (out[i] ?? 0) + (Math.random() * 2 - 1) * k * options.transient;
    }
  }

  return out;
}

export class AudioManager {
  private readonly sounds = new Map<SfxName, Howl>();
  /**
   * A-06: recorded files, when a manifest supplies them. Anything absent keeps
   * its synthesised Howl, so the game works with or without the audio pack.
   */
  useRecorded(files: Map<string, SfxFile>, base = ''): number {
    let swapped = 0;
    for (const [name, file] of files) {
      const howl = new Howl({ src: [`${base}${file.url}`], volume: 1, preload: true });
      this.sounds.set(name as SfxName, howl);
      swapped++;
    }
    return swapped;
  }

  /** The same recipes the Howls are baked from, kept for positional playback. */
  private recipes: Record<string, ToneOptions> = {};
  private volume = 0.7;
  private muted = false;
  /** Ambience runs on its own context so Howler's pooling stays untouched. */
  private ambienceCtx: AudioContext | null = null;
  private ambienceMaster: GainNode | null = null;
  /** Master limiter, so summed layers cannot clip the output. */
  private limiter: DynamicsCompressorNode | null = null;
  private ambience: { wind: GainNode; river: GainNode; fire: GainNode } | null = null;
  /** A-04: the listener transform, updated from the camera each frame. */
  private listener: { x: number; y: number; z: number; yaw: number } = { x: 0, y: 0, z: 0, yaw: 0 };
  /** A-02: a convolver fed from the master, with a per-zone wet gain. */
  private reverb: { convolver: ConvolverNode; wet: GainNode } | null = null;
  /** A-01: three synthesised music layers, crossfaded by state. */
  private music: { explore: GainNode; combat: GainNode; dungeon: GainNode } | null = null;

  constructor() {
    const recipes: Record<SfxName, ToneOptions> = {
      swing: { duration: 0.22, from: 900, to: 240, wave: 'noise', decay: 7, gain: 0.35, transient: 0.2 },
      hit: { duration: 0.26, from: 320, to: 90, wave: 'square', decay: 9, gain: 0.5, transient: 0.5 },
      miss: { duration: 0.16, from: 500, to: 300, wave: 'noise', decay: 12, gain: 0.18 },
      hurt: { duration: 0.34, from: 260, to: 110, wave: 'saw', decay: 6, gain: 0.42 },
      jump: { duration: 0.2, from: 420, to: 720, wave: 'sine', decay: 6, gain: 0.3 },
      pickup: { duration: 0.3, from: 660, to: 1180, wave: 'sine', decay: 5, gain: 0.34 },
      ui: { duration: 0.09, from: 780, to: 780, wave: 'sine', decay: 12, gain: 0.24 },
      quest: { duration: 0.55, from: 520, to: 1040, wave: 'sine', decay: 3.2, gain: 0.34 },
      levelup: { duration: 0.7, from: 380, to: 1280, wave: 'sine', decay: 2.6, gain: 0.36 },
      death: { duration: 0.9, from: 300, to: 60, wave: 'saw', decay: 3, gain: 0.4 },
      door: { duration: 0.7, from: 120, to: 70, wave: 'noise', decay: 2.4, gain: 0.35, transient: 0.4 },
      talk: { duration: 0.07, from: 620, to: 640, wave: 'sine', decay: 16, gain: 0.12 },
      // Footsteps: very short, filtered noise with a little body underneath.
      step_grass: { duration: 0.1, from: 420, to: 180, wave: 'noise', decay: 22, gain: 0.1 },
      step_stone: { duration: 0.08, from: 900, to: 380, wave: 'noise', decay: 26, gain: 0.13, transient: 0.25 },
      step_wood: { duration: 0.09, from: 260, to: 150, wave: 'square', decay: 24, gain: 0.09 },
      block: { duration: 0.18, from: 820, to: 380, wave: 'square', decay: 14, gain: 0.28, transient: 0.35 },
      parry: { duration: 0.32, from: 1200, to: 1900, wave: 'sine', decay: 6, gain: 0.34 },
      thunder: { duration: 1.4, from: 90, to: 45, wave: 'noise', decay: 2.2, gain: 0.42, transient: 0.5 },
      growl: { duration: 0.42, from: 130, to: 78, wave: 'saw', decay: 5, gain: 0.16 },
      death_cry: { duration: 0.6, from: 320, to: 70, wave: 'square', decay: 4, gain: 0.2 },
      step_wet: { duration: 0.12, from: 700, to: 220, wave: 'noise', decay: 18, gain: 0.14 },
      // Low stab when a fight starts.
      stinger: { duration: 0.7, from: 150, to: 60, wave: 'saw', decay: 3, gain: 0.5, transient: 0.6 },
    };

    for (const [name, recipe] of Object.entries(recipes) as Array<[SfxName, ToneOptions]>) {
      try {
        this.sounds.set(name, new Howl({ src: [encodeWav(renderTone(recipe))], format: ['wav'], volume: 1 }));
      } catch (err) {
        console.warn(`[Audio] could not build "${name}"`, err);
      }
    }
    Howler.volume(this.volume);
  }

  play(name: SfxName): void {
    if (this.muted) return;
    const sound = this.sounds.get(name);
    if (!sound) return;
    try {
      // Small random pitch and volume per play: the same sample fired twice in
      // a second reads as a machine gun without this.
      const id = sound.play();
      if (typeof id === 'number') {
        sound.rate(0.94 + Math.random() * 0.12, id);
        sound.volume(Math.min(1, 0.88 + Math.random() * 0.24), id);
      }
    } catch {
      // Autoplay policy before the first user gesture — harmless.
    }
  }

  /** Footstep with a small random pitch shift so a walk cycle does not loop. */
  /**
   * Starts three looping noise beds once, then leaves them at zero gain. Noise
   * is generated into a 4 s buffer and looped, so there is no file to load and
   * the loop point is inaudible.
   */
  private ensureContext(): AudioContext | null {
    if (this.ambienceCtx) return this.ambienceCtx;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    void ctx.resume();
    this.ambienceCtx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;

    // A limiter on the master is a safety net, not the mix: the beds, the music
    // and up to four one-shots can sum past full scale in a fight, and clipping
    // is audible as a tear rather than a loud noise. Threshold -6 dB with a hard
    // ratio only engages on the peaks that would have clipped.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;

    master.connect(limiter).connect(ctx.destination);
    this.ambienceMaster = master;
    this.limiter = limiter;
    return ctx;
  }

  startAmbience(): void {
    if (this.ambience) return;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    void ctx.resume();
    this.ambienceCtx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;

    // A limiter on the master is a safety net, not the mix: the beds, the music
    // and up to four one-shots can sum past full scale in a fight, and clipping
    // is audible as a tear rather than a loud noise. Threshold -6 dB with a hard
    // ratio only engages on the peaks that would have clipped.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;

    master.connect(limiter).connect(ctx.destination);
    this.ambienceMaster = master;
    this.limiter = limiter;

    const seconds = 4;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const bed = (filterType: BiquadFilterType, frequency: number, q: number): GainNode => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(master);
      source.start();
      return gain;
    };

    this.ambience = {
      wind: bed('lowpass', 420, 0.7),
      river: bed('bandpass', 900, 0.9),
      fire: bed('highpass', 2400, 0.6),
    };
  }

  /** Called every frame so positional sounds pan against the camera. */
  setListener(x: number, y: number, z: number, yaw: number): void {
    this.listener.x = x;
    this.listener.y = y;
    this.listener.z = z;
    this.listener.yaw = yaw;
  }

  /**
   * Plays a synthesised effect from a world position through a panner, so an
   * enemy growl comes from the enemy. Falls back to the plain mix when there is
   * no audio context yet.
   */
  playAt(name: SfxName, x: number, y: number, z: number): void {
    const ctx = this.ambienceCtx ?? this.ensureContext();
    if (!ctx || !this.ambienceMaster) {
      this.play(name);
      return;
    }
    const recipe = this.recipes[name];
    if (!recipe) {
      this.play(name);
      return;
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = (recipe.wave === 'noise' ? 'sawtooth' : recipe.wave === 'saw' ? 'sawtooth' : recipe.wave) as OscillatorType;
    osc.frequency.setValueAtTime(recipe.from, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, recipe.to), now + recipe.duration);

    const gain = ctx.createGain();
    const peak = (recipe.gain ?? 0.3) * 0.7;
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + recipe.duration * (recipe.decay ?? 4) * 0.25);

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 4;
    panner.maxDistance = 40;
    panner.rolloffFactor = 1.2;
    panner.positionX.value = x;
    panner.positionY.value = y;
    panner.positionZ.value = z;

    osc.connect(gain).connect(panner).connect(this.ambienceMaster);
    osc.start(now);
    osc.stop(now + recipe.duration + 0.05);
    osc.onended = () => {
      panner.disconnect();
      gain.disconnect();
    };
  }

  /**
   * Builds a reverb from a synthesised impulse — decaying noise — and routes the
   * master through it. `setReverb` then decides how much of it you hear.
   */
  startReverb(): void {
    if (this.reverb) return;
    const ctx = this.ambienceCtx ?? this.ensureContext();
    if (!ctx || !this.ambienceMaster) return;

    const seconds = 2.2;
    const length = Math.floor(ctx.sampleRate * seconds);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        // Exponential tail; the room gets longer as it decays.
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.6);
      }
    }

    const convolver = ctx.createConvolver();
    convolver.buffer = impulse;
    const wet = ctx.createGain();
    wet.gain.value = 0;
    this.ambienceMaster.connect(convolver).connect(wet).connect(ctx.destination);
    this.reverb = { convolver, wet };
  }

  /**
   * A-05: pulls music and ambience down while someone is speaking.
   *
   * The duck is its own factor multiplied into the player's volume, never written
   * over it — restoring to "0 dB" would otherwise discard the slider setting the
   * player chose. Expressed in decibels because that is how a mix is talked about:
   * -12 dB is about a quarter of the amplitude and reads as "under", not "gone".
   */
  private duckGain = 1;

  setDucking(active: boolean, decibels = -12): void {
    this.duckGain = active ? Math.pow(10, decibels / 20) : 1;
    if (!this.ambienceMaster || !this.ambienceCtx) return;
    const target = this.muted ? 0 : this.sliderToGain(this.volume) * this.duckGain;
    // 250 ms attack and release: fast enough to clear the first word, slow
    // enough not to pump between lines.
    this.ambienceMaster.gain.setTargetAtTime(target, this.ambienceCtx.currentTime, 0.25);
  }

  /** 0 = open field, 1 = stone corridor. */
  setReverb(amount: number): void {
    if (!this.reverb || !this.ambienceCtx) return;
    this.reverb.wet.gain.setTargetAtTime(
      Math.max(0, Math.min(0.6, amount * 0.6)),
      this.ambienceCtx.currentTime,
      0.6,
    );
  }

  /**
   * Three drones on the ambience context: a wide fifth for exploring, a faster
   * pulse for combat, a low minor third for the dungeon. Crossfaded by gain, so
   * there is never a seam.
   */
  startMusic(): void {
    if (this.music) return;
    const ctx = this.ambienceCtx ?? this.ensureContext();
    if (!ctx) return;
    const master = this.ambienceMaster ?? ctx.destination;

    const layer = (frequencies: number[], type: OscillatorType, gainValue: number): GainNode => {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(master);
      for (const [index, frequency] of frequencies.entries()) {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = frequency;
        // A slow detune keeps the pair from phase-locking into a dead tone.
        osc.detune.value = index * 6;
        osc.connect(gain);
        osc.start();
      }
      return gain;
    };

    this.music = {
      explore: layer([110, 164.8], 'sine', 0),
      combat: layer([146.8, 220, 293.7], 'triangle', 0),
      dungeon: layer([73.4, 87.3], 'sine', 0),
    };
  }

  /** 0..1 per layer; the three are normalised so the total never clips. */
  setMusic(levels: { explore: number; combat: number; dungeon: number }): void {
    if (!this.music) return;
    const ctx = this.ambienceCtx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const total = Math.max(1, levels.explore + levels.combat + levels.dungeon);
    const set = (node: GainNode, value: number): void => {
      node.gain.setTargetAtTime((value / total) * 0.045, now, 1.2);
    };
    set(this.music.explore, levels.explore);
    set(this.music.combat, levels.combat);
    set(this.music.dungeon, levels.dungeon);
  }

  /** 0..1 per bed; called every frame with distance-scaled values. */
  setAmbience(levels: { wind: number; river: number; fire: number }): void {
    if (!this.ambience || !this.ambienceCtx) return;
    const now = this.ambienceCtx.currentTime;
    const set = (node: GainNode, value: number): void => {
      node.gain.setTargetAtTime(Math.max(0, Math.min(1, value)), now, 0.4);
    };
    set(this.ambience.wind, levels.wind * 0.05);
    set(this.ambience.river, levels.river * 0.07);
    set(this.ambience.fire, levels.fire * 0.035);
  }

  playFootstep(surface: 'grass' | 'stone' | 'wood' | 'wet'): void {
    if (this.muted) return;
    const sound = this.sounds.get(`step_${surface}` as SfxName);
    if (!sound) return;
    try {
      const id = sound.play();
      sound.rate(0.9 + Math.random() * 0.2, id);
    } catch {
      /* audio locked before a gesture */
    }
  }

  /**
   * The settings slider is 0..1 but gain is not linear in perception: a raw
   * linear slider spends most of its travel doing nothing and then drops off a
   * cliff at the bottom. Squaring spreads the audible change across the whole
   * range, which is the standard fix and what every game does.
   */
  private sliderToGain(slider: number): number {
    const clamped = Math.max(0, Math.min(1, slider));
    return clamped * clamped;
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.muted = this.volume <= 0.001;
    Howler.volume(this.sliderToGain(this.volume));
    if (this.ambienceMaster) {
      this.ambienceMaster.gain.value = this.muted ? 0 : this.sliderToGain(this.volume) * this.duckGain;
    }
  }

  getVolume(): number {
    return this.volume;
  }

  dispose(): void {
    this.music = null;
    void this.ambienceCtx?.close();
    this.ambienceCtx = null;
    this.ambienceMaster = null;
    this.ambience = null;
    for (const sound of this.sounds.values()) sound.unload();
    this.sounds.clear();
  }
}
