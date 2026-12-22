import { useCallback, useEffect, useRef, useState } from "react";

/** Load data once and, while `active(data)` is true, refresh it every `interval` ms. */
export function usePoll<T>(load: () => Promise<T>, deps: unknown[], opts: { interval?: number; active?: (d: T) => boolean } = {}) {
  const { interval = 1500, active } = opts;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;
  const activeRef = useRef(active);
  activeRef.current = active;

  const refresh = useCallback(async () => {
    try {
      const result = await loadRef.current();
      setData(result);
      setError(null);
      return result;
    } catch (e) {
      setError(e ?? new Error("unknown"));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    const tick = async () => {
      const result = await refresh();
      if (cancelled) return;
      // Keep polling while active; after a failed request keep retrying so a recovered service shows up again.
      const keepGoing = result === null ? !!activeRef.current : !!activeRef.current?.(result);
      if (keepGoing) timer = setTimeout(tick, interval);
    };
    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, refresh, setData };
}
