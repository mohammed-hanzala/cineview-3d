import { generateLayout, grandHall1, layoutFingerprint } from "@cineview/layout-engine";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { hashPassword } from "../lib/password";
import type { Db } from "./client";
import {
  bookingSeats,
  bookings,
  hallLayouts,
  halls,
  movies,
  seats,
  showtimePrices,
  showtimeSeats,
  showtimes,
  theatres,
  users,
} from "./schema";

export const DEMO_EMAIL = "demo@cineview.test";
export const DEMO_PASSWORD = "demo-password-123";
export const CROWD_EMAIL = "crowd@cineview.test";
export const ADMIN_EMAIL = "admin@cineview.test";
export const ADMIN_PASSWORD = "admin-password-123";

const MOVIES = [
  {
    slug: "starlight-meridian",
    title: "Starlight Meridian",
    tagline: "The edge of the map is just the beginning.",
    synopsis:
      "A navigator on the last deep-space survey ship discovers that the stars she charted yesterday are not where they were. Following the drift pulls the crew toward something that has been waiting for them.",
    runtimeMinutes: 128,
    rating: "PG-13",
    genres: ["Sci-Fi", "Adventure"],
    posterGradient: "linear-gradient(160deg,#1b1464 0%,#6a2bd9 55%,#ff8bd1 100%)",
    releaseDate: "2026-11-27",
  },
  {
    slug: "the-last-lighthouse",
    title: "The Last Lighthouse",
    tagline: "Some lights are meant to be left off.",
    synopsis:
      "A retired keeper takes one final winter shift on a remote island and finds the logbook already filled in, in his own handwriting, for nights that have not happened yet.",
    runtimeMinutes: 112,
    rating: "PG-13",
    genres: ["Thriller", "Mystery"],
    posterGradient: "linear-gradient(160deg,#04151f 0%,#0b5d73 55%,#e8d9a8 100%)",
    releaseDate: "2026-12-05",
  },
  {
    slug: "paper-cranes",
    title: "Paper Cranes",
    tagline: "A thousand folds. One wish.",
    synopsis:
      "When a lonely girl folds her thousandth paper crane, the whole flock comes to life and carries her across a hand-drawn world to find the grandmother who taught her.",
    runtimeMinutes: 96,
    rating: "PG",
    genres: ["Animation", "Family"],
    posterGradient: "linear-gradient(160deg,#ff9a76 0%,#ffd166 50%,#06d6a0 100%)",
    releaseDate: "2026-12-12",
  },
  {
    slug: "neon-harbor",
    title: "Neon Harbor",
    tagline: "The city never sleeps. Neither does she.",
    synopsis:
      "A night-shift harbour pilot is the only witness to a container that was never on the manifest. By dawn she has until the tide turns to decide who to trust.",
    runtimeMinutes: 121,
    rating: "R",
    genres: ["Action", "Crime"],
    posterGradient: "linear-gradient(160deg,#12002b 0%,#d1006f 50%,#00e5ff 100%)",
    releaseDate: "2026-12-19",
  },
  {
    slug: "quiet-orchard",
    title: "Quiet Orchard",
    tagline: "Every season leaves something behind.",
    synopsis:
      "Three generations return to a failing apple orchard for one last harvest. Between the ladders and the long dinners, the family finally says what the trees have always known.",
    runtimeMinutes: 104,
    rating: "PG-13",
    genres: ["Drama"],
    posterGradient: "linear-gradient(160deg,#2d4a22 0%,#b5651d 55%,#f4e3b2 100%)",
    releaseDate: "2026-11-14",
  },
  {
    slug: "gravity-garden",
    title: "Gravity Garden",
    tagline: "Grow something impossible.",
    synopsis:
      "A rooftop gardener finds seeds that only sprout upside down. Soon her building, her neighbours and half the skyline are reaching for the clouds.",
    runtimeMinutes: 99,
    rating: "PG",
    genres: ["Fantasy", "Family"],
    posterGradient: "linear-gradient(160deg,#0f3d3e 0%,#3fbf7f 50%,#fff3b0 100%)",
    releaseDate: "2026-12-24",
  },
] as const;

const TRAILERS_DIR = fileURLToPath(new URL("../../../web/public/trailers/", import.meta.url));

/** A movie gets a trailer when `apps/web/public/trailers/<slug>.mp4` exists at seed time. */
function trailerFor(slug: string): string | null {
  return existsSync(`${TRAILERS_DIR}${slug}.mp4`) ? `/trailers/${slug}.mp4` : null;
}

const SLOT_STARTS = [
  { hour: 12, minute: 0 },
  { hour: 15, minute: 15 },
  { hour: 18, minute: 30 },
  { hour: 21, minute: 30 },
];
const DAYS_AHEAD = 6;
const PRIME_TIME_SURCHARGE_CENTS = 200;
const CLEANING_BUFFER_MINUTES = 20;

export interface SeedSummary {
  movies: number;
  showtimes: number;
  seats: number;
  bookedSeats: number;
  heldSeats: number;
  demoEmail: string;
  demoPassword: string;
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

async function insertChunked<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>, size = 1500): Promise<void> {
  for (let index = 0; index < rows.length; index += size) {
    await insert(rows.slice(index, index + size));
  }
}

/** Wipes and repopulates the database with a deterministic demo catalogue. Development and tests only. */
export async function seedDatabase(db: Db, now: Date = new Date()): Promise<SeedSummary> {
  await db.execute(
    sql`TRUNCATE booking_seats, showtime_seats, bookings, showtime_prices, showtimes, seats, hall_layouts, halls, theatres, movies, users RESTART IDENTITY CASCADE`,
  );

  const layout = generateLayout(grandHall1);
  const fingerprint = layoutFingerprint(layout);

  const [demoUser] = await db
    .insert(users)
    .values({ email: DEMO_EMAIL, name: "Demo Guest", passwordHash: await hashPassword(DEMO_PASSWORD) })
    .returning();
  if (!demoUser) throw new Error("Failed to create the demo user");
  await db
    .insert(users)
    .values({ email: ADMIN_EMAIL, name: "Demo Admin", passwordHash: await hashPassword(ADMIN_PASSWORD), role: "admin" });
  /* Background bookings and holds belong to a separate account nobody signs in with, so the demo login starts clean. */
  const [crowdUser] = await db
    .insert(users)
    .values({ email: CROWD_EMAIL, name: "Seeded Crowd", passwordHash: await hashPassword(randomUUID()) })
    .returning();
  if (!crowdUser) throw new Error("Failed to create the crowd user");

  const movieRows = await db
    .insert(movies)
    .values(MOVIES.map((movie) => ({ ...movie, genres: [...movie.genres], trailerUrl: trailerFor(movie.slug) })))
    .returning();

  const [theatre] = await db
    .insert(theatres)
    .values({
      slug: "cineview-central",
      name: "CineView Central",
      city: "Riverton",
      address: "1 Lantern Plaza",
      timezone: "UTC",
    })
    .returning();
  if (!theatre) throw new Error("Failed to create the theatre");

  const hallRows = await db
    .insert(halls)
    .values([
      { theatreId: theatre.id, name: "Grand Hall 1" },
      { theatreId: theatre.id, name: "Grand Hall 2" },
    ])
    .returning();

  const seatIdsByLayout = new Map<string, Map<string, string>>();
  const layoutByHall = new Map<string, string>();
  for (const hall of hallRows) {
    const [layoutRow] = await db
      .insert(hallLayouts)
      .values({
        hallId: hall.id,
        version: 1,
        spec: grandHall1,
        fingerprint,
        seatCount: layout.seats.length,
      })
      .returning();
    if (!layoutRow) throw new Error("Failed to create a hall layout");
    layoutByHall.set(hall.id, layoutRow.id);
    const seatRows = layout.seats.map((seat) => ({
      id: randomUUID(),
      hallLayoutId: layoutRow.id,
      seatKey: seat.id,
      rowLabel: seat.row,
      number: seat.number,
      tierId: seat.tierId,
      accessible: seat.accessible,
      blocked: seat.blocked,
    }));
    await insertChunked(seatRows, (chunk) => db.insert(seats).values(chunk));
    seatIdsByLayout.set(layoutRow.id, new Map(seatRows.map((row) => [row.seatKey, row.id])));
  }

  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const showtimeRows: (typeof showtimes.$inferInsert)[] = [];
  let movieCursor = 0;
  for (let day = 0; day < DAYS_AHEAD; day += 1) {
    for (const hall of hallRows) {
      SLOT_STARTS.forEach((slot, slotIndex) => {
        const startsAt = new Date(dayStart + day * 86_400_000 + (slot.hour * 60 + slot.minute) * 60_000);
        if (startsAt.getTime() <= now.getTime()) return;
        const movie = movieRows[(movieCursor + slotIndex + (hall === hallRows[0] ? 0 : 2)) % movieRows.length];
        if (!movie) return;
        const endsAt = new Date(startsAt.getTime() + (movie.runtimeMinutes + CLEANING_BUFFER_MINUTES) * 60_000);
        showtimeRows.push({
          id: randomUUID(),
          movieId: movie.id,
          hallId: hall.id,
          hallLayoutId: layoutByHall.get(hall.id)!,
          startsAt,
          endsAt,
          currency: grandHall1.currency,
        });
      });
    }
    movieCursor += 1;
  }
  await insertChunked(showtimeRows, (chunk) => db.insert(showtimes).values(chunk));

  const priceRows: (typeof showtimePrices.$inferInsert)[] = [];
  for (const showtime of showtimeRows) {
    const prime = (showtime.startsAt as Date).getUTCHours() >= 18;
    for (const tier of Object.values(layout.tiers)) {
      priceRows.push({
        showtimeId: showtime.id!,
        tierId: tier.id,
        priceCents: Math.round(tier.price * 100) + (prime ? PRIME_TIME_SURCHARGE_CENTS : 0),
      });
    }
  }
  await insertChunked(priceRows, (chunk) => db.insert(showtimePrices).values(chunk));

  const bookingRows: (typeof bookings.$inferInsert)[] = [];
  const bookingSeatRows: (typeof bookingSeats.$inferInsert)[] = [];
  const stateRows: (typeof showtimeSeats.$inferInsert)[] = [];
  let bookedSeats = 0;
  let heldSeats = 0;
  const holdExpiry = new Date(now.getTime() + 2 * 60 * 60_000);
  const middleRow = layout.rows.length * 0.62;

  showtimeRows.forEach((showtime, showtimeIndex) => {
    const random = mulberry32(1337 + showtimeIndex * 97);
    const seatIds = seatIdsByLayout.get(showtime.hallLayoutId)!;
    const priceByTier = new Map(
      priceRows.filter((row) => row.showtimeId === showtime.id).map((row) => [row.tierId, row.priceCents]),
    );
    const popularity = 0.55 + random() * 0.9;
    let openBooking: { id: string; count: number; total: number } | null = null;

    for (const seat of layout.seats) {
      const seatId = seatIds.get(seat.id)!;
      if (seat.blocked) {
        stateRows.push({ showtimeId: showtime.id!, seatId, status: "blocked" });
        continue;
      }
      const closeness = Math.exp(-(((seat.rowIndex - middleRow) / 3.2) ** 2));
      const roll = random();
      const bookedChance = Math.min(0.85, (0.1 + 0.4 * closeness) * popularity);
      if (roll < bookedChance) {
        const price = priceByTier.get(seat.tierId) ?? 0;
        if (!openBooking || openBooking.count >= 1 + Math.floor(random() * 4)) {
          openBooking = { id: randomUUID(), count: 0, total: 0 };
          bookingRows.push({
            id: openBooking.id,
            userId: crowdUser.id,
            showtimeId: showtime.id!,
            totalCents: 0,
          });
        }
        openBooking.count += 1;
        openBooking.total += price;
        const bookingRow = bookingRows[bookingRows.length - 1]!;
        bookingRow.totalCents = openBooking.total;
        bookingSeatRows.push({
          bookingId: openBooking.id,
          showtimeId: showtime.id!,
          seatId,
          priceCents: price,
        });
        stateRows.push({ showtimeId: showtime.id!, seatId, status: "booked", bookingId: openBooking.id });
        bookedSeats += 1;
      } else if (roll < bookedChance + 0.03) {
        stateRows.push({
          showtimeId: showtime.id!,
          seatId,
          status: "held",
          holdUserId: crowdUser.id,
          holdExpiresAt: holdExpiry,
        });
        heldSeats += 1;
        openBooking = null;
      } else {
        stateRows.push({ showtimeId: showtime.id!, seatId, status: "available" });
        openBooking = null;
      }
    }
  });

  await insertChunked(bookingRows, (chunk) => db.insert(bookings).values(chunk));
  await insertChunked(bookingSeatRows, (chunk) => db.insert(bookingSeats).values(chunk));
  await insertChunked(stateRows, (chunk) => db.insert(showtimeSeats).values(chunk), 3000);

  return {
    movies: movieRows.length,
    showtimes: showtimeRows.length,
    seats: layout.seats.length,
    bookedSeats,
    heldSeats,
    demoEmail: DEMO_EMAIL,
    demoPassword: DEMO_PASSWORD,
  };
}
