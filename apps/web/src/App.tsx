import { lazy, Suspense, useEffect } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { CatalogPage } from "./pages/CatalogPage";
import { MoviePage } from "./pages/MoviePage";
import { PageShell, Spinner, StatusMessage } from "./pages/chrome";
import { useAuth } from "./state/useAuth";
import { AuthDialog } from "./ui/AuthDialog";

/*
 * Only the catalogue and movie pages ship in the first download. Everything else is fetched when its route opens:
 * the 3D hall (three.js), checkout and bookings (which carry the seat layout engine), and the admin tools.
 */
const HallPage = lazy(() => import("./pages/HallPage"));
const CheckoutPage = lazy(() => import("./pages/CheckoutPage").then((module) => ({ default: module.CheckoutPage })));
const AdminPage = lazy(() => import("./pages/AdminPage").then((module) => ({ default: module.AdminPage })));
const BookingsPage = lazy(() => import("./pages/BookingPages").then((module) => ({ default: module.BookingsPage })));
const BookingPage = lazy(() => import("./pages/BookingPages").then((module) => ({ default: module.BookingPage })));

function RouteFallback() {
  return (
    <div className="flex h-full items-center justify-center bg-[#07080c]">
      <Spinner label="Loading…" />
    </div>
  );
}

function NotFound() {
  return (
    <PageShell>
      <StatusMessage
        title="Page not found"
        body="That address does not match anything here."
        action={
          <Link to="/" className="rounded-lg bg-emerald-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-emerald-300">
            Browse movies
          </Link>
        }
      />
    </PageShell>
  );
}

export function App() {
  useEffect(() => {
    void useAuth.getState().verify();
  }, []);
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <Routes>
        <Route path="/" element={<CatalogPage />} />
        <Route path="/movies/:slug" element={<MoviePage />} />
        <Route
          path="/showtimes/:id"
          element={
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center bg-[#05060a]">
                  <Spinner label="Opening the hall…" />
                </div>
              }
            >
              <HallPage />
            </Suspense>
          }
        />
        <Route path="/checkout/:id" element={<Suspense fallback={<RouteFallback />}><CheckoutPage /></Suspense>} />
        <Route path="/admin" element={<Suspense fallback={<RouteFallback />}><AdminPage /></Suspense>} />
        <Route path="/bookings" element={<Suspense fallback={<RouteFallback />}><BookingsPage /></Suspense>} />
        <Route path="/bookings/:id" element={<Suspense fallback={<RouteFallback />}><BookingPage /></Suspense>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <AuthDialog />
    </>
  );
}
