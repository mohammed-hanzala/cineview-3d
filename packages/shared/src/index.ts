export const SEAT_STATUSES = ["available", "held", "booked", "blocked"] as const;

export type SeatStatus = (typeof SEAT_STATUSES)[number];

export const HOLD_TTL_SECONDS = 300;
export const CHECKOUT_EXTENSION_SECONDS = 90;
export const MAX_SEATS_PER_BOOKING = 8;
export const SALES_CLOSE_MINUTES_BEFORE_START = 15;

export const CANCEL_CLOSE_MINUTES_BEFORE_START = 60;

export const SOCKET_EVENTS = {
  join: "showtime:join",
  leave: "showtime:leave",
  delta: "seats:delta",
  holdExpired: "hold:expired",
} as const;

export interface SeatChange {
  key: string;
  status: SeatStatus;
}

/** Pushed to everyone viewing a showtime whenever seats change state. */
export interface SeatDelta {
  showtimeId: string;
  changes: SeatChange[];
  serverTime: string;
}

/** Pushed only to the user whose hold ran out. */
export interface HoldExpiredEvent {
  showtimeId: string;
  seatKeys: string[];
}

export interface JoinAck {
  ok: boolean;
}

export interface HealthResponse {
  status: "ok";
  service: string;
  time: string;
}

export interface ApiError {
  error: string;
  message: string;
  details?: unknown;
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: "customer" | "admin";
}

export interface AuthResponse {
  token: string;
  user: UserDto;
}

export interface MovieDto {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  synopsis: string;
  runtimeMinutes: number;
  rating: string;
  genres: string[];
  posterGradient: string;
  trailerUrl: string | null;
  releaseDate: string;
}

export interface MovieListItem extends MovieDto {
  nextStartsAt: string | null;
  upcomingShowtimes: number;
}

export interface ShowtimeListItem {
  id: string;
  startsAt: string;
  endsAt: string;
  theatreName: string;
  timezone: string;
  hallName: string;
  fromPriceCents: number;
  currency: string;
  availableSeats: number;
  totalSeats: number;
}

export interface MovieDetail {
  movie: MovieDto;
  showtimes: ShowtimeListItem[];
}

export interface TierPriceDto {
  tierId: string;
  priceCents: number;
}

export interface ShowtimeDetail {
  id: string;
  startsAt: string;
  endsAt: string;
  currency: string;
  movie: MovieDto;
  theatre: { id: string; name: string; city: string; timezone: string };
  hall: { id: string; name: string };
  layout: { id: string; version: number; fingerprint: string; seatCount: number };
  prices: TierPriceDto[];
}

export interface SeatStateResponse {
  showtimeId: string;
  layoutFingerprint: string;
  /** Seat keys that are not available, grouped by status. Everything else is available. */
  held: string[];
  booked: string[];
  blocked: string[];
  /** Seat keys the signed-in caller currently holds. Empty for guests. */
  mine: string[];
  counts: { available: number; held: number; booked: number; blocked: number };
  serverTime: string;
}

export interface HoldRequestBody {
  seatKeys: string[];
}

export interface HoldDto {
  showtimeId: string;
  seatKeys: string[];
  expiresAt: string;
  serverTime: string;
}

export interface MyHoldResponse {
  hold: HoldDto | null;
}

export type PaymentMethod = "demo" | "demo-decline";

export interface CheckoutRequestBody {
  paymentMethod: PaymentMethod;
}

export interface BookingSeatDto {
  seatKey: string;
  rowLabel: string;
  number: number;
  tierId: string;
  priceCents: number;
}

export interface BookingDto {
  id: string;
  status: "confirmed" | "cancelled";
  totalCents: number;
  currency: string;
  createdAt: string;
  cancelledAt: string | null;
  canCancel: boolean;
  showtime: {
    id: string;
    startsAt: string;
    endsAt: string;
    hallName: string;
    theatreName: string;
    timezone: string;
  };
  movie: { slug: string; title: string; posterGradient: string; rating: string };
  seats: BookingSeatDto[];
}

/* ---- Admin ---- */

export interface AdminMovieBody {
  slug: string;
  title: string;
  tagline: string;
  synopsis: string;
  runtimeMinutes: number;
  rating: string;
  genres: string[];
  /** A `linear-gradient(...)` of hex colours; anything else is rejected because the client renders it as CSS. */
  posterGradient: string;
  trailerUrl: string | null;
  releaseDate: string;
}

export interface AdminHallDto {
  id: string;
  name: string;
  theatreName: string;
  timezone: string;
  seatCount: number;
  tierIds: string[];
}

export interface AdminShowtimeDto {
  id: string;
  movieId: string;
  movieTitle: string;
  hallId: string;
  hallName: string;
  startsAt: string;
  endsAt: string;
  status: "scheduled" | "cancelled";
  seatCount: number;
  seatsBooked: number;
  seatsBlocked: number;
  seatsHeld: number;
}

export interface AdminShowtimeCreateBody {
  movieId: string;
  hallId: string;
  startsAt: string;
  /** Price per tier id, in cents. Every tier of the hall's layout must be present. */
  prices: Record<string, number>;
}

export interface AdminBlockBody {
  seatKeys: string[];
  blocked: boolean;
}

export interface AdminBlockResponse {
  changed: string[];
}
