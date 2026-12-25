import { NEUTRAL_AUDIO, type AudioProfile } from "@cineview/layout-engine";

const RAMP_SECONDS = 0.18;
const MAX_DELAY_SECONDS = 0.1;
const SOUND_CHECK_LEVEL = 0.3;

interface Channel {
  gain: GainNode;
  delay: DelayNode;
  pan: StereoPannerNode;
}

export interface SeatAudioReadout {
  running: boolean;
  left: { gain: number; delayMs: number; pan: number };
  right: { gain: number; delayMs: number; pan: number };
  lowpassHz: number;
}

/**
 * Shapes the trailer's sound for one seat. The left and right channels are treated as two speakers at the
 * screen edges: each gets its own level, delay and stereo position from the seat's audio profile, and a
 * low-pass filter takes the top end off for distant seats. With the neutral profile the mix is untouched.
 *
 * The graph is built on first use, from a user gesture, because browsers only start audio then.
 * A media element can be wired into one graph for its lifetime, so the graph is kept and only retuned.
 */
export class SeatAudio {
  private context: AudioContext | null = null;
  private input: GainNode | null = null;
  private channels: [Channel, Channel] | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private wired: HTMLMediaElement | null = null;
  private profile: AudioProfile = NEUTRAL_AUDIO;
  private checkSource: AudioBufferSourceNode | null = null;

  /** Builds the graph if needed and wires `element` into it. Safe to call again. Returns false when Web Audio is missing. */
  prepare(element: HTMLMediaElement): boolean {
    const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return false;
    if (!this.context) this.build(new AudioContextClass());
    const context = this.context as AudioContext;
    if (context.state === "suspended") void context.resume();
    if (this.wired !== element) {
      // An element cannot be attached to a second source node, so a new element is only wired once.
      context.createMediaElementSource(element).connect(this.input as GainNode);
      this.wired = element;
    }
    this.apply(this.profile, true);
    return true;
  }

  private build(context: AudioContext): void {
    this.context = context;
    const input = context.createGain();
    input.channelCount = 2;
    input.channelCountMode = "explicit";
    input.channelInterpretation = "speakers";
    const splitter = context.createChannelSplitter(2);
    const merger = context.createGain();
    const lowpass = context.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.Q.value = 0.707;

    const channels = [0, 1].map((index): Channel => {
      const gain = context.createGain();
      const delay = context.createDelay(MAX_DELAY_SECONDS);
      const pan = context.createStereoPanner();
      splitter.connect(gain, index);
      gain.connect(delay).connect(pan).connect(merger);
      return { gain, delay, pan };
    }) as [Channel, Channel];

    input.connect(splitter);
    merger.connect(lowpass).connect(context.destination);
    this.input = input;
    this.channels = channels;
    this.lowpass = lowpass;
  }

  /** Retunes the graph for a seat, or back to the plain mix with `NEUTRAL_AUDIO`. Changes glide so seat hops do not click. */
  setProfile(profile: AudioProfile): void {
    this.profile = profile;
    this.apply(profile, false);
  }

  private apply(profile: AudioProfile, immediate: boolean): void {
    const context = this.context;
    if (!context || !this.channels || !this.lowpass) return;
    const now = context.currentTime;
    const set = (param: AudioParam, value: number): void => {
      param.cancelScheduledValues(now);
      if (immediate) param.setValueAtTime(value, now);
      else param.setTargetAtTime(value, now, RAMP_SECONDS / 3);
    };
    const feeds = [profile.left, profile.right] as const;
    this.channels.forEach((channel, index) => {
      const feed = feeds[index as 0 | 1];
      set(channel.gain.gain, feed.gain);
      set(channel.delay.delayTime, Math.min(MAX_DELAY_SECONDS, feed.delayMs / 1000));
      set(channel.pan.pan, feed.pan);
    });
    set(this.lowpass.frequency, profile.lowpassHz);
  }

  /** What the graph is set to right now. Handy for tests and for showing the numbers. */
  readout(): SeatAudioReadout {
    const zero = { gain: 0, delayMs: 0, pan: 0 };
    if (!this.channels || !this.lowpass || !this.context) {
      return { running: false, left: zero, right: zero, lowpassHz: 0 };
    }
    const read = (channel: Channel) => ({ gain: channel.gain.gain.value, delayMs: channel.delay.delayTime.value * 1000, pan: channel.pan.pan.value });
    return {
      running: this.context.state === "running",
      left: read(this.channels[0]),
      right: read(this.channels[1]),
      lowpassHz: this.lowpass.frequency.value,
    };
  }

  /**
   * Plays short noise bursts from the left speaker, the right speaker, then both, through the same graph.
   * It works even when the trailer has no sound, so a guest can hear what their seat does to the stereo image.
   * Resolves when it has finished (or immediately if the graph is not ready).
   */
  soundCheck(): Promise<void> {
    const context = this.context;
    if (!context || !this.input) return Promise.resolve();
    this.stopSoundCheck();
    if (context.state === "suspended") void context.resume();

    const rate = context.sampleRate;
    const burst = 0.38;
    const schedule: { at: number; channels: (0 | 1)[] }[] = [
      { at: 0.0, channels: [0] },
      { at: 0.7, channels: [1] },
      { at: 1.4, channels: [0] },
      { at: 2.1, channels: [1] },
      { at: 2.9, channels: [0, 1] },
    ];
    const total = 3.5;
    const buffer = context.createBuffer(2, Math.ceil(total * rate), rate);
    let seed = 12345;
    const random = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296 - 0.5;
    };
    for (const { at, channels } of schedule) {
      for (const channelIndex of channels) {
        const data = buffer.getChannelData(channelIndex);
        const start = Math.floor(at * rate);
        const length = Math.floor(burst * rate);
        let smooth = 0;
        for (let index = 0; index < length && start + index < data.length; index += 1) {
          smooth += (random() * 2 - smooth) * 0.18;
          const envelope = Math.sin((Math.PI * index) / length) ** 2;
          data[start + index] = smooth * envelope * 2.2;
        }
      }
    }

    const source = context.createBufferSource();
    const level = context.createGain();
    level.gain.value = SOUND_CHECK_LEVEL;
    source.buffer = buffer;
    source.connect(level).connect(this.input);
    this.checkSource = source;
    return new Promise((resolve) => {
      source.onended = () => {
        if (this.checkSource === source) this.checkSource = null;
        resolve();
      };
      source.start();
    });
  }

  stopSoundCheck(): void {
    try {
      this.checkSource?.stop();
    } catch {
      /* already stopped */
    }
    this.checkSource = null;
  }
}

export const seatAudio = new SeatAudio();
