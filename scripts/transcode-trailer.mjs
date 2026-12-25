#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [input, slug] = process.argv.slice(2);
if (!input || !slug || !/^[a-z0-9-]+$/.test(slug)) {
  console.error("Usage: node scripts/transcode-trailer.mjs <input-video> <movie-slug>");
  console.error("Example: node scripts/transcode-trailer.mjs ./my-trailer.mov starlight-meridian");
  process.exit(1);
}
if (!existsSync(input)) {
  console.error(`Input file not found: ${input}`);
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "apps", "web", "public", "trailers");
const output = join(outDir, `${slug}.mp4`);
mkdirSync(outDir, { recursive: true });

const probe = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
if (probe.error || probe.status !== 0) {
  console.error("ffmpeg was not found on your PATH. Install it from https://ffmpeg.org/download.html and try again.");
  process.exit(1);
}

const args = [
  "-y",
  "-i", input,
  "-vf", "scale='min(1280,iw)':-2",
  "-c:v", "libx264",
  "-profile:v", "high",
  "-pix_fmt", "yuv420p",
  "-crf", "23",
  "-preset", "medium",
  "-c:a", "aac",
  "-b:a", "128k",
  "-movflags", "+faststart",
  output,
];
console.log(`Transcoding to ${output}`);
const result = spawnSync("ffmpeg", args, { stdio: "inherit" });
if (result.status !== 0) {
  console.error("ffmpeg failed.");
  process.exit(result.status ?? 1);
}
console.log(`Done. Re-run \`pnpm db:seed\` to attach /trailers/${slug}.mp4 to the movie.`);
