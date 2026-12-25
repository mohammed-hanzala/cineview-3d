import { useEffect } from "react";

const BASE = "CineView 3D";

/** Sets the tab title so each page is announced and listed distinctly. Pass nothing while the title is still loading. */
export function useTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · ${BASE}` : BASE;
    return () => {
      document.title = BASE;
    };
  }, [title]);
}
