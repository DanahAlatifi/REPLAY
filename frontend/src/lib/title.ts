import { useEffect } from "react";

/** Browser-tab title for a page, so several open runs can be told apart. */
export function useTitle(title: string | null | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} · REPLAY` : "REPLAY";
  }, [title]);
}
