import type { GeneratedLayout } from "./types";

/**
 * Stable 32-bit FNV-1a fingerprint of the bookable structure of a layout:
 * every seat id with its tier and blocked flag, in generation order.
 * The API stores it with each persisted layout and the client compares it with
 * the layout it generated locally, so seat ids can never silently drift apart.
 */
export function layoutFingerprint(layout: GeneratedLayout): string {
  let hash = 0x811c9dc5;
  const feed = (text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  };
  for (const seat of layout.seats) {
    feed(`${seat.id}:${seat.tierId}:${seat.blocked ? 1 : 0};`);
  }
  return hash.toString(16).padStart(8, "0");
}
