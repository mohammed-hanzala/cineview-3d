import type {
  AdminBlockResponse,
  AdminHallDto,
  AdminMovieBody,
  AdminShowtimeCreateBody,
  AdminShowtimeDto,
  ApiError,
  AuthResponse,
  BookingDto,
  MovieDetail,
  MovieDto,
  MovieListItem,
  MyHoldResponse,
  PaymentMethod,
  SeatStateResponse,
  ShowtimeDetail,
  UserDto,
} from "@cineview/shared";

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "/api";

let tokenProvider: () => string | null = () => null;
let unauthorizedHandler: () => void = () => undefined;

/** Wired up by the auth store, which keeps this module free of any dependency on app state. */
export function configureAuth(provider: () => string | null, onUnauthorized: () => void): void {
  tokenProvider = provider;
  unauthorizedHandler = onUnauthorized;
}

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

async function request<T>(path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  let response: Response;
  const token = tokenProvider();
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      signal,
      headers: {
        accept: "application/json",
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiRequestError(0, "network", "Cannot reach the CineView server. Is the API running?");
  }
  if (!response.ok) {
    let body: Partial<ApiError> = {};
    try {
      body = (await response.json()) as Partial<ApiError>;
    } catch {
      body = {};
    }
    if (response.status === 401 && token) unauthorizedHandler();
    throw new ApiRequestError(response.status, body.error ?? "http_error", body.message ?? `Request failed (${response.status}).`, body.details);
  }
  return (await response.json()) as T;
}

export const api = {
  movies: (signal?: AbortSignal) => request<MovieListItem[]>("/movies", undefined, signal),
  movie: (slug: string, signal?: AbortSignal) => request<MovieDetail>(`/movies/${encodeURIComponent(slug)}`, undefined, signal),
  showtime: (id: string, signal?: AbortSignal) => request<ShowtimeDetail>(`/showtimes/${id}`, undefined, signal),
  seatState: (id: string, signal?: AbortSignal) => request<SeatStateResponse>(`/showtimes/${id}/seats`, undefined, signal),
  me: (signal?: AbortSignal) => request<UserDto>("/auth/me", undefined, signal),
  myHold: (showtimeId: string, signal?: AbortSignal) =>
    request<MyHoldResponse>(`/showtimes/${showtimeId}/holds/mine`, undefined, signal),
  setHold: (showtimeId: string, seatKeys: string[]) =>
    request<MyHoldResponse>(`/showtimes/${showtimeId}/holds`, { method: "PUT", body: JSON.stringify({ seatKeys }) }),
  releaseHold: (showtimeId: string) => request<MyHoldResponse>(`/showtimes/${showtimeId}/holds`, { method: "DELETE" }),
  startCheckout: (showtimeId: string) => request<MyHoldResponse>(`/showtimes/${showtimeId}/holds/checkout`, { method: "POST" }),
  pay: (showtimeId: string, paymentMethod: PaymentMethod, idempotencyKey: string) =>
    request<BookingDto>(`/showtimes/${showtimeId}/bookings`, {
      method: "POST",
      body: JSON.stringify({ paymentMethod }),
      headers: { "idempotency-key": idempotencyKey },
    }),
  bookings: (page: { limit: number; offset: number }, signal?: AbortSignal) =>
    request<BookingDto[]>(`/bookings?limit=${page.limit}&offset=${page.offset}`, undefined, signal),
  booking: (id: string, signal?: AbortSignal) => request<BookingDto>(`/bookings/${id}`, undefined, signal),
  cancelBooking: (id: string) => request<BookingDto>(`/bookings/${id}/cancel`, { method: "POST" }),
  adminMovies: (signal?: AbortSignal) => request<MovieDto[]>("/admin/movies", undefined, signal),
  adminCreateMovie: (body: AdminMovieBody) => request<MovieDto>("/admin/movies", { method: "POST", body: JSON.stringify(body) }),
  adminUpdateMovie: (id: string, patch: Partial<Omit<AdminMovieBody, "slug">>) =>
    request<MovieDto>(`/admin/movies/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  adminHalls: (signal?: AbortSignal) => request<AdminHallDto[]>("/admin/halls", undefined, signal),
  adminShowtimes: (signal?: AbortSignal) => request<AdminShowtimeDto[]>("/admin/showtimes", undefined, signal),
  adminCreateShowtime: (body: AdminShowtimeCreateBody) =>
    request<AdminShowtimeDto>("/admin/showtimes", { method: "POST", body: JSON.stringify(body) }),
  adminCancelShowtime: (id: string) => request<{ cancelled: true }>(`/admin/showtimes/${id}/cancel`, { method: "POST" }),
  adminBlockSeats: (id: string, seatKeys: string[], blocked: boolean) =>
    request<AdminBlockResponse>(`/admin/showtimes/${id}/seats/block`, { method: "POST", body: JSON.stringify({ seatKeys, blocked }) }),
  login: (email: string, password: string) =>
    request<AuthResponse>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  register: (email: string, name: string, password: string) =>
    request<AuthResponse>("/auth/register", { method: "POST", body: JSON.stringify({ email, name, password }) }),
};
