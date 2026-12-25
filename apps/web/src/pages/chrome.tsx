import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../state/useAuth";

function AccountMenu() {
  const user = useAuth((state) => state.user);
  const openDialog = useAuth((state) => state.openDialog);
  const logout = useAuth((state) => state.logout);
  return (
    <div className="ml-auto flex items-center gap-3 text-sm">
      {user ? (
        <>
          {user.role === "admin" ? (
            <Link to="/admin" className="text-amber-200 hover:text-white">
              Admin
            </Link>
          ) : null}
          <Link to="/bookings" className="text-neutral-300 hover:text-white">
            My bookings
          </Link>
          <span className="hidden text-neutral-500 sm:inline">{user.name}</span>
          <button type="button" onClick={logout} className="text-neutral-400 hover:text-white">
            Sign out
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => openDialog()}
          className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 font-medium hover:bg-white/10"
        >
          Sign in
        </button>
      )}
    </div>
  );
}

export function SiteHeader({ trail }: { trail?: ReactNode }) {
  return (
    <header className="sticky top-0 z-10 border-b border-white/5 bg-[#07080c]/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link to="/" className="inline-flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_10px_2px_rgba(45,212,167,0.7)]" />
          <span className="text-sm font-bold tracking-[0.18em]">CINEVIEW 3D</span>
        </Link>
        {trail ? <div className="min-w-0 truncate text-sm text-neutral-400">{trail}</div> : null}
        <AccountMenu />
      </div>
    </header>
  );
}

export function PageShell({ children, trail }: { children: ReactNode; trail?: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto bg-[#07080c]">
      <SiteHeader trail={trail} />
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 pb-16 pt-8 outline-none sm:px-6">{children}</main>
    </div>
  );
}

export function StatusMessage({
  title,
  body,
  action,
  nested = false,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
  /** Set when the page already has its own h1, so this message is a subsection. */
  nested?: boolean;
}) {
  const Heading = nested ? "h2" : "h1";
  return (
    <div role="alert" className="mx-auto mt-16 max-w-md rounded-2xl border border-white/10 bg-white/5 p-6 text-center">
      <Heading className="text-lg font-semibold">{title}</Heading>
      {body ? <p className="mt-2 text-sm text-neutral-400">{body}</p> : null}
      {action ? <div className="mt-4 flex justify-center gap-2">{action}</div> : null}
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 text-sm text-neutral-400">
      <span className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-emerald-300" />
      {label}
    </div>
  );
}

export function PosterArt({ title, gradient, rating, large }: { title: string; gradient: string; rating: string; large?: boolean }) {
  return (
    <div
      className="relative flex aspect-[2/3] flex-col justify-between overflow-hidden rounded-xl p-4 shadow-[0_18px_40px_rgba(0,0,0,0.45)] ring-1 ring-white/10"
      style={{ background: gradient }}
      role="img"
      aria-label={`Poster for ${title}`}
    >
      <span className="w-fit rounded-md bg-black/40 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-white/90">{rating}</span>
      <span
        className={`font-black uppercase leading-[0.95] tracking-tight text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.55)] ${
          large ? "text-3xl sm:text-4xl" : "text-xl"
        }`}
      >
        {title}
      </span>
    </div>
  );
}
