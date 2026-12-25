import { clamp } from "./math";
import { screenPoint } from "./screen";
import type { ScreenGeometry, Vec3 } from "./types";

/** What one loudspeaker sounds like from a given seat. */
export interface SpeakerFeed {
  /** Level relative to the reference listening point: above 1 is louder (closer), below 1 quieter. */
  gain: number;
  /** Extra travel time relative to the nearest speaker, in milliseconds. */
  delayMs: number;
  /** Stereo position from -1 (hard left) to 1 (hard right). */
  pan: number;
}

export interface AudioProfile {
  left: SpeakerFeed;
  right: SpeakerFeed;
  /** Low-pass cutoff for air absorption: rear seats hear slightly less top end. */
  lowpassHz: number;
}

/** A profile that leaves the soundtrack as mixed: left speaker hard left, right hard right. */
export const NEUTRAL_AUDIO: AudioProfile = {
  left: { gain: 1, delayMs: 0, pan: -1 },
  right: { gain: 1, delayMs: 0, pan: 1 },
  lowpassHz: 20000,
};

const SPEED_OF_SOUND = 343;
/** Extra pan gain: real speakers sit within about 50 degrees of each other, which would sound nearly mono. */
const PAN_SPREAD = 1.6;
const GAIN_RANGE: [number, number] = [0.5, 1.6];

function planDistance(a: Vec3, b: { x: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/**
 * Models the front left and right speakers as sitting at the two screen edges and a listener
 * who faces the screen centre. Each speaker's level follows inverse distance (against the
 * reference listening point), its delay follows the path difference, and its pan follows the
 * angle between the listener's heading and the speaker.
 */
export function audioProfile(eye: Vec3, screen: ScreenGeometry, reference: { x: number; z: number }): AudioProfile {
  const speakers = [screenPoint(screen, 0, 0.5), screenPoint(screen, 1, 0.5)] as const;
  const heading = { x: screen.center.x - eye.x, z: screen.center.z - eye.z };
  const headingLength = Math.hypot(heading.x, heading.z) || 1;

  const distances = speakers.map((speaker) => planDistance(eye, speaker));
  const referenceDistances = speakers.map((speaker) => planDistance({ ...eye, x: reference.x, z: reference.z }, speaker));
  const nearest = Math.min(...distances);

  const feed = (index: 0 | 1): SpeakerFeed => {
    const speaker = speakers[index];
    const toSpeaker = { x: speaker.x - eye.x, z: speaker.z - eye.z };
    const length = Math.hypot(toSpeaker.x, toSpeaker.z) || 1;
    // Signed sine of the angle from heading to the speaker, positive towards the listener's right.
    // The listener looks down -z with +x on their right, so a speaker at +x relative to the heading is on the right.
    const cross = (toSpeaker.x * -heading.z - toSpeaker.z * -heading.x) / (headingLength * length);
    return {
      gain: clamp((referenceDistances[index] as number) / Math.max(distances[index] as number, 1), GAIN_RANGE[0], GAIN_RANGE[1]),
      delayMs: (((distances[index] as number) - nearest) / SPEED_OF_SOUND) * 1000,
      pan: clamp(cross * PAN_SPREAD, -1, 1),
    };
  };

  const meanDistance = ((distances[0] as number) + (distances[1] as number)) / 2;
  return {
    left: feed(0),
    right: feed(1),
    lowpassHz: clamp(20000 - meanDistance * 350, 9000, 20000),
  };
}
