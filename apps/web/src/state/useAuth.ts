import type { UserDto } from "@cineview/shared";
import { create } from "zustand";
import { ApiRequestError, api, configureAuth } from "../lib/api";

const STORAGE_KEY = "cineview.session";

interface Stored {
  token: string;
  user: UserDto;
}

function readStored(): Stored | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Stored>;
    return parsed.token && parsed.user ? (parsed as Stored) : null;
  } catch {
    return null;
  }
}

function writeStored(value: Stored | null): void {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Private mode or a full quota: the session simply will not survive a reload. */
  }
}

interface AuthState {
  token: string | null;
  user: UserDto | null;
  dialogOpen: boolean;
  /** Runs once after a successful sign-in from the dialog, then is cleared. */
  afterSignIn: (() => void) | null;
  openDialog: (afterSignIn?: () => void) => void;
  closeDialog: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, name: string, password: string) => Promise<void>;
  logout: () => void;
  verify: () => Promise<void>;
}

const stored = readStored();

export const useAuth = create<AuthState>((set, get) => {
  const finish = (token: string, user: UserDto): void => {
    writeStored({ token, user });
    const callback = get().afterSignIn;
    set({ token, user, dialogOpen: false, afterSignIn: null });
    callback?.();
  };
  return {
    token: stored?.token ?? null,
    user: stored?.user ?? null,
    dialogOpen: false,
    afterSignIn: null,
    openDialog: (afterSignIn) => set({ dialogOpen: true, afterSignIn: afterSignIn ?? null }),
    closeDialog: () => set({ dialogOpen: false, afterSignIn: null }),
    login: async (email, password) => {
      const result = await api.login(email, password);
      finish(result.token, result.user);
    },
    register: async (email, name, password) => {
      const result = await api.register(email, name, password);
      finish(result.token, result.user);
    },
    logout: () => {
      writeStored(null);
      set({ token: null, user: null });
    },
    verify: async () => {
      if (!get().token) return;
      try {
        const user = await api.me();
        set({ user });
        writeStored({ token: get().token!, user });
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 401) get().logout();
      }
    },
  };
});

configureAuth(
  () => useAuth.getState().token,
  () => useAuth.getState().logout(),
);
