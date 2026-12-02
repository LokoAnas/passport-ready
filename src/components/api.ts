"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
    super(message);
  }
}

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const b = body as { error?: string; issues?: string[] } | null;
    throw new ApiError(res.status, [b?.error ?? `HTTP ${res.status}`, ...(b?.issues ?? [])].join(" — "), body);
  }
  return body as T;
}

export const getJson = <T,>(url: string) => fetch(url, { cache: "no-store" }).then((r) => parse<T>(r));
export const postJson = <T,>(url: string, body?: unknown) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => parse<T>(r));
export const postForm = <T,>(url: string, form: FormData) => fetch(url, { method: "POST", body: form }).then((r) => parse<T>(r));
export const postText = <T,>(url: string, text: string, type = "text/plain") => fetch(url, { method: "POST", headers: { "content-type": type }, body: text }).then((r) => parse<T>(r));

/**
 * Fetch + poll. `fast(data)` decides whether to poll quickly (a run is in flight).
 * `reload()` restarts the loop immediately (call it after starting a run).
 * Hidden tabs skip fetches; stale responses never overwrite newer ones.
 */
export function usePoll<T>(url: string | null, opts: { fast?: (d: T) => boolean; fastMs?: number; slowMs?: number | null } = {}) {
  const { fast, fastMs = 900, slowMs = 6000 } = opts;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  const fastRef = useRef(fast);
  const lastRef = useRef<T | null>(null);
  useEffect(() => {
    fastRef.current = fast;
  });

  useEffect(() => {
    if (!url) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        const my = ++seq.current;
        try {
          const d = await getJson<T>(url);
          if (alive && my === seq.current) {
            lastRef.current = d;
            setData(d);
            setError(null);
          }
        } catch (e) {
          if (alive && my === seq.current) setError((e as Error).message);
        }
      }
      if (!alive) return;
      const quick = lastRef.current !== null && fastRef.current?.(lastRef.current);
      const wait = quick ? fastMs : slowMs;
      if (wait) timer = setTimeout(tick, wait);
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [url, fastMs, slowMs, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, reload };
}
