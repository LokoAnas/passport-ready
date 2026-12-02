import path from "node:path";
import { env, modes } from "../env";
import { MemoryStore } from "./memory";
import { SupabaseStore } from "./supabase";
import type { Store } from "./types";

export type { Store } from "./types";

const g = globalThis as unknown as { __passreadyStore?: Store };

export function dataDir(): string {
  const e = env();
  if (e.PASSREADY_DATA_DIR) return path.resolve(e.PASSREADY_DATA_DIR);
  return process.env.VERCEL ? "/tmp/passready" : path.resolve(".data");
}

/** Process-wide store singleton (survives Next.js dev HMR). */
export function store(): Store {
  if (!g.__passreadyStore) {
    const e = env();
    g.__passreadyStore =
      modes().db === "live"
        ? new SupabaseStore(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, e.SUPABASE_STORAGE_BUCKET)
        : new MemoryStore(dataDir());
  }
  return g.__passreadyStore;
}

/** Test hook. */
export function setStore(s: Store | undefined) {
  g.__passreadyStore = s;
}
