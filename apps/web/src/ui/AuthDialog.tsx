import { useEffect, useRef, useState, type FormEvent } from "react";
import { useFocusTrap } from "../lib/useFocusTrap";
import { ApiRequestError } from "../lib/api";
import { useAuth } from "../state/useAuth";

const FIELD =
  "mt-1 h-11 w-full rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-white placeholder:text-neutral-500 focus:border-emerald-300/60";

export function AuthDialog() {
  const open = useAuth((state) => state.dialogOpen);
  const close = useAuth((state) => state.closeDialog);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useFocusTrap(open, dialog);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const timer = window.setTimeout(() => firstField.current?.focus(), 30);
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, mode, close]);

  if (!open) return null;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { login, register } = useAuth.getState();
      if (mode === "login") await login(email, password);
      else await register(email, name, password);
      setPassword("");
    } catch (failure) {
      if (failure instanceof ApiRequestError && failure.code === "invalid_request") {
        setError(mode === "register" ? "Enter a valid email, a name, and a password of at least 8 characters." : "Enter your email and password.");
      } else {
        setError(failure instanceof ApiRequestError ? failure.message : "Something went wrong. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        aria-describedby="auth-help"
        className="glass rise w-full max-w-sm rounded-2xl p-6"
      >
        <form onSubmit={submit}>
          <h2 id="auth-title" className="text-xl font-semibold">
            {mode === "login" ? "Sign in to CineView" : "Create your account"}
          </h2>
          <p id="auth-help" className="mt-1 text-sm text-neutral-400">Signed-in guests can hold seats for five minutes while they check out.</p>

          {mode === "register" ? (
            <label className="mt-4 block text-xs font-medium text-neutral-300">
              Name
              <input ref={firstField} className={FIELD} value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required maxLength={80} />
            </label>
          ) : null}
          <label className="mt-4 block text-xs font-medium text-neutral-300">
            Email
            <input
              ref={mode === "login" ? firstField : undefined}
              className={FIELD}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label className="mt-4 block text-xs font-medium text-neutral-300">
            Password
            <input
              className={FIELD}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              minLength={mode === "register" ? 8 : 1}
            />
          </label>

          {error ? (
            <p role="alert" className="mt-3 text-sm text-rose-300">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="mt-5 h-11 w-full rounded-xl bg-emerald-400 text-sm font-semibold text-neutral-950 hover:bg-emerald-300 disabled:opacity-60"
          >
            {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
          </button>
          <div className="mt-4 flex items-center justify-between text-xs text-neutral-400">
            <button
              type="button"
              className="underline underline-offset-2 hover:text-neutral-200"
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setError(null);
              }}
            >
              {mode === "login" ? "New here? Create an account" : "Have an account? Sign in"}
            </button>
            <button type="button" className="hover:text-neutral-200" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
