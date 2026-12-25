import { CanvasTexture, LinearFilter, SRGBColorSpace, VideoTexture, type Texture } from "three";

export type PlayerSource = "canvas" | "video";

export interface PlayerSnapshot {
  source: PlayerSource;
  playing: boolean;
  muted: boolean;
  /** The browser refused autoplay; a user gesture is needed. */
  blocked: boolean;
  /** Bumped whenever the underlying texture is replaced. */
  version: number;
  label: string;
}

export interface GlowSample {
  left: [number, number, number];
  centre: [number, number, number];
  right: [number, number, number];
  luma: number;
}

const CANVAS_WIDTH = 1280;
const CANVAS_HEIGHT = 536;
const STAR_COUNT = 260;
const TITLES = ["CINEVIEW 3D", "EVERY SEAT. EVERY VIEW.", "PICK YOUR PERFECT SEAT"];

interface Star {
  x: number;
  y: number;
  z: number;
  hue: number;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One shared screen source. `setTrailer(url)` plays that file through a VideoTexture when it is
 * reachable; with no URL, or if loading fails, an animated canvas keeps the screen alive.
 */
export class ScreenPlayer {
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sampler: HTMLCanvasElement;
  private readonly samplerCtx: CanvasRenderingContext2D | null;
  private readonly canvasTexture: CanvasTexture;
  private videoTexture: VideoTexture | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly stars: Star[];
  private rafId = 0;
  private lastDraw = 0;
  private clock = 0;
  private lastTick = 0;
  private wantPlaying = true;
  private pausedByVisibility = false;
  private volumeRamp = 0;
  private trailerUrl: string | null = null;
  private loadToken = 0;

  texture: Texture;
  private snapshot: PlayerSnapshot = {
    source: "canvas",
    playing: false,
    muted: true,
    blocked: false,
    version: 0,
    label: "Demo trailer",
  };

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas is not available");
    this.ctx = ctx;

    this.sampler = document.createElement("canvas");
    this.sampler.width = 24;
    this.sampler.height = 9;
    this.samplerCtx = this.sampler.getContext("2d", { willReadFrequently: true });

    this.canvasTexture = new CanvasTexture(this.canvas);
    this.canvasTexture.colorSpace = SRGBColorSpace;
    this.canvasTexture.minFilter = LinearFilter;
    this.canvasTexture.magFilter = LinearFilter;
    this.canvasTexture.generateMipmaps = false;
    this.texture = this.canvasTexture;

    const random = mulberry32(7);
    this.stars = Array.from({ length: STAR_COUNT }, () => ({
      x: random() * 2 - 1,
      y: random() * 2 - 1,
      z: random() * 0.98 + 0.02,
      hue: random(),
    }));

    this.video = document.createElement("video");
    this.video.muted = true;
    this.video.loop = true;
    this.video.playsInline = true;
    this.video.crossOrigin = "anonymous";
    this.video.preload = "auto";
    this.video.disablePictureInPicture = true;
    this.video.addEventListener("play", this.syncVideoState);
    this.video.addEventListener("pause", this.syncVideoState);
    this.video.addEventListener("volumechange", this.syncVideoState);

    document.addEventListener("visibilitychange", this.onVisibility);
    this.drawCanvas(0);
    this.startCanvasLoop();
  }

  /** The element that plays the trailer, for routing its sound through Web Audio. */
  get mediaElement(): HTMLVideoElement {
    return this.video;
  }

  /** Switches the screen to a trailer file, or back to the animated demo when `url` is null. */
  setTrailer = async (url: string | null): Promise<void> => {
    if (url === this.trailerUrl) return;
    this.trailerUrl = url;
    const token = ++this.loadToken;
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    if (this.snapshot.source === "video") this.useCanvas();
    if (!url) return;
    if (!(await this.isPlayableVideo(url)) || token !== this.loadToken) return;
    const onReady = (): void => {
      this.video.removeEventListener("loadeddata", onReady);
      if (token === this.loadToken) this.useVideo();
    };
    this.video.addEventListener("loadeddata", onReady);
    this.video.src = url;
    this.video.load();
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): PlayerSnapshot => this.snapshot;

  /** Width / height of the current source. */
  get aspect(): number {
    if (this.snapshot.source === "video" && this.video.videoWidth > 0) {
      return this.video.videoWidth / this.video.videoHeight;
    }
    return CANVAS_WIDTH / CANVAS_HEIGHT;
  }

  play = (): void => {
    this.wantPlaying = true;
    if (this.snapshot.source === "video") {
      this.video.play().then(
        () => this.patch({ blocked: false }),
        () => this.patch({ blocked: true, playing: false }),
      );
    } else {
      this.startCanvasLoop();
      this.patch({ playing: true });
    }
  };

  pause = (): void => {
    this.wantPlaying = false;
    if (this.snapshot.source === "video") this.video.pause();
    else this.stopCanvasLoop();
    this.patch({ playing: false });
  };

  toggle = (): void => {
    if (this.snapshot.playing) this.pause();
    else this.play();
  };

  setMuted = (muted: boolean): void => {
    this.video.muted = muted;
    this.patch({ muted });
  };

  toggleMuted = (): void => {
    this.setMuted(!this.snapshot.muted);
  };

  /** Call from a user gesture: resumes blocked autoplay and fades the audio in. */
  unlockAudio = (): void => {
    if (this.snapshot.blocked && this.wantPlaying) this.play();
    if (this.snapshot.source !== "video" || !this.snapshot.muted) return;
    this.video.volume = 0;
    this.video.muted = false;
    const started = performance.now();
    cancelAnimationFrame(this.volumeRamp);
    const step = (now: number): void => {
      const t = Math.min(1, (now - started) / 900);
      this.video.volume = 0.85 * t;
      if (t < 1) this.volumeRamp = requestAnimationFrame(step);
    };
    this.volumeRamp = requestAnimationFrame(step);
    this.patch({ muted: false });
  };

  /** Average colour of the left, centre and right thirds of the current frame. */
  sampleGlow(): GlowSample | null {
    const ctx = this.samplerCtx;
    if (!ctx) return null;
    const source: CanvasImageSource =
      this.snapshot.source === "video" && this.video.readyState >= 2 ? this.video : this.canvas;
    try {
      ctx.drawImage(source, 0, 0, this.sampler.width, this.sampler.height);
      const { data } = ctx.getImageData(0, 0, this.sampler.width, this.sampler.height);
      const zones = [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ];
      for (let y = 0; y < this.sampler.height; y += 1) {
        for (let x = 0; x < this.sampler.width; x += 1) {
          const zone = zones[Math.min(2, Math.floor((x / this.sampler.width) * 3))] as number[];
          const i = (y * this.sampler.width + x) * 4;
          zone[0] = (zone[0] as number) + (data[i] as number);
          zone[1] = (zone[1] as number) + (data[i + 1] as number);
          zone[2] = (zone[2] as number) + (data[i + 2] as number);
          zone[3] = (zone[3] as number) + 1;
        }
      }
      const average = (zone: number[]): [number, number, number] => {
        const n = (zone[3] as number) * 255;
        return [(zone[0] as number) / n, (zone[1] as number) / n, (zone[2] as number) / n];
      };
      const left = average(zones[0] as number[]);
      const centre = average(zones[1] as number[]);
      const right = average(zones[2] as number[]);
      const luma = (0.2126 * (left[0] + centre[0] + right[0]) +
        0.7152 * (left[1] + centre[1] + right[1]) +
        0.0722 * (left[2] + centre[2] + right[2])) / 3;
      return { left, centre, right, luma };
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.stopCanvasLoop();
    cancelAnimationFrame(this.volumeRamp);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.video.pause();
    this.video.removeAttribute("src");
    this.video.load();
    this.videoTexture?.dispose();
    this.canvasTexture.dispose();
    this.listeners.clear();
  }

  private patch(partial: Partial<PlayerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach((listener) => listener());
  }

  private readonly syncVideoState = (): void => {
    if (this.snapshot.source !== "video") return;
    this.patch({ playing: !this.video.paused, muted: this.video.muted });
  };

  private readonly onVisibility = (): void => {
    if (document.hidden) {
      if (this.snapshot.playing) {
        this.pausedByVisibility = true;
        if (this.snapshot.source === "video") this.video.pause();
        else this.stopCanvasLoop();
      }
    } else if (this.pausedByVisibility) {
      this.pausedByVisibility = false;
      if (this.snapshot.source === "video") void this.video.play().catch(() => this.patch({ blocked: true }));
      else this.startCanvasLoop();
    }
  };

  /** A dev server's SPA fallback answers any path with HTML and status 200, so the content type matters. */
  private async isPlayableVideo(url: string): Promise<boolean> {
    try {
      const response = await fetch(url, { method: "HEAD" });
      return response.ok && (response.headers.get("content-type") ?? "").startsWith("video/");
    } catch {
      return false;
    }
  }

  private useCanvas(): void {
    const previous = this.videoTexture;
    this.videoTexture = null;
    this.texture = this.canvasTexture;
    this.patch({ source: "canvas", version: this.snapshot.version + 1, label: "Demo trailer", playing: false, blocked: false });
    previous?.dispose();
    this.startCanvasLoop();
  }

  private useVideo(): void {
    const previous = this.videoTexture;
    const texture = new VideoTexture(this.video);
    texture.colorSpace = SRGBColorSpace;
    texture.minFilter = LinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = false;
    this.videoTexture = texture;
    this.texture = texture;
    previous?.dispose();
    this.stopCanvasLoop();
    this.patch({
      source: "video",
      version: this.snapshot.version + 1,
      label: "Trailer",
      muted: this.video.muted,
      playing: false,
    });
    if (this.wantPlaying) {
      this.video.play().then(
        () => this.patch({ blocked: false }),
        () => this.patch({ blocked: true, playing: false }),
      );
    }
  }

  private startCanvasLoop(): void {
    if (this.rafId !== 0 || this.snapshot.source !== "canvas") return;
    this.lastTick = performance.now();
    const frame = (now: number): void => {
      this.rafId = requestAnimationFrame(frame);
      if (now - this.lastDraw < 33) return;
      this.clock += (now - this.lastTick) / 1000;
      this.lastTick = now;
      this.lastDraw = now;
      this.drawCanvas(this.clock);
      this.canvasTexture.needsUpdate = true;
    };
    this.rafId = requestAnimationFrame(frame);
    if (!this.snapshot.playing && this.wantPlaying) this.patch({ playing: true });
  }

  private stopCanvasLoop(): void {
    if (this.rafId !== 0) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private drawCanvas(t: number): void {
    const { ctx } = this;
    const w = CANVAS_WIDTH;
    const h = CANVAS_HEIGHT;
    const cx = w / 2;
    const cy = h / 2;
    const dt = 1 / 30;

    const hue = (210 + 70 * Math.sin(t * 0.18) + 40 * Math.sin(t * 0.07)) % 360;
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, `hsl(${hue}, 70%, 9%)`);
    gradient.addColorStop(0.5, `hsl(${(hue + 40) % 360}, 65%, 14%)`);
    gradient.addColorStop(1, `hsl(${(hue + 90) % 360}, 70%, 8%)`);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i += 1) {
      const bx = cx + Math.sin(t * (0.35 + i * 0.17) + i * 2.1) * w * 0.38;
      const by = cy + Math.cos(t * (0.28 + i * 0.13) + i) * h * 0.3;
      const radius = 180 + 60 * Math.sin(t * 0.5 + i);
      const beam = ctx.createRadialGradient(bx, by, 0, bx, by, radius);
      beam.addColorStop(0, `hsla(${(hue + i * 55) % 360}, 90%, 60%, 0.28)`);
      beam.addColorStop(1, "hsla(0, 0%, 0%, 0)");
      ctx.fillStyle = beam;
      ctx.fillRect(bx - radius, by - radius, radius * 2, radius * 2);
    }

    const speed = 0.32 + 0.12 * Math.sin(t * 0.4);
    for (const star of this.stars) {
      const prevZ = star.z + speed * dt * 1.8;
      star.z -= speed * dt;
      if (star.z <= 0.02) {
        star.z = 1;
        star.x = Math.sin(star.hue * 91.7 + t) * 0.9;
        star.y = Math.cos(star.hue * 53.3 + t) * 0.9;
      }
      const focal = h * 0.55;
      const sx = cx + (star.x / star.z) * focal;
      const sy = cy + (star.y / star.z) * focal;
      const px = cx + (star.x / prevZ) * focal;
      const py = cy + (star.y / prevZ) * focal;
      if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) {
        star.z = 1;
        continue;
      }
      const brightness = Math.min(1, (1 - star.z) * 1.4);
      ctx.strokeStyle = `hsla(${(star.hue * 80 + hue + 20) % 360}, 80%, ${60 + brightness * 30}%, ${0.15 + brightness * 0.85})`;
      ctx.lineWidth = 0.6 + brightness * 2.2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(sx, sy);
      ctx.stroke();
    }

    ctx.globalCompositeOperation = "source-over";
    const vignette = ctx.createRadialGradient(cx, cy, h * 0.25, cx, cy, w * 0.62);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.62)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    const cycle = 5;
    const phase = (t % (cycle * TITLES.length)) / cycle;
    const index = Math.floor(phase);
    const local = phase - index;
    const alpha = Math.min(1, local * 5, (1 - local) * 5);
    const drift = (local - 0.5) * 26;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#f4f6ff";
    ctx.shadowColor = `hsla(${(hue + 40) % 360}, 90%, 60%, 0.8)`;
    ctx.shadowBlur = 28;
    ctx.font = "700 74px Inter, 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(TITLES[index] ?? "", cx + drift, cy - 6);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(220, 228, 255, 0.72)";
    ctx.font = "500 22px Inter, 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("DEMO TRAILER  ·  ADD public/trailer.mp4 TO REPLACE", cx + drift * 0.5, cy + 58);
    ctx.restore();

    const progress = (t % 30) / 30;
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(48, h - 36, w - 96, 3);
    ctx.fillStyle = `hsl(${(hue + 40) % 360}, 85%, 65%)`;
    ctx.fillRect(48, h - 36, (w - 96) * progress, 3);
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.font = "500 18px ui-monospace, Consolas, monospace";
    ctx.textAlign = "right";
    const total = Math.floor(t);
    ctx.fillText(
      `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`,
      w - 48,
      h - 52,
    );
    ctx.textAlign = "left";
    ctx.fillText("LIVE DEMO", 48, h - 52);
  }
}

export const screenPlayer = new ScreenPlayer();
