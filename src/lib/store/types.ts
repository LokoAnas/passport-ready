/**
 * Minimal persistence contract. Two implementations:
 *  - MemoryStore: JSON file under .data/ (mock mode, tests, offline demo)
 *  - SupabaseStore: Postgres + Storage (live mode)
 * Repositories in repo.ts are written once against this interface.
 */

export type Row = Record<string, unknown>;

export type FilterValue = string | number | boolean | null | { in: readonly unknown[] } | { contains: readonly unknown[] };
export type Filter = Record<string, FilterValue>;

export interface SelectOptions {
  orderBy?: { column: string; ascending?: boolean };
  limit?: number;
}

export interface Store {
  readonly kind: "memory" | "supabase";
  insert<T extends object>(table: string, rows: Partial<T> | Partial<T>[]): Promise<T[]>;
  upsert<T extends object>(table: string, rows: Partial<T> | Partial<T>[], onConflict: string[]): Promise<T[]>;
  update<T extends object>(table: string, filter: Filter, patch: Partial<T>): Promise<T[]>;
  select<T extends object>(table: string, filter?: Filter, opts?: SelectOptions): Promise<T[]>;
  one<T extends object>(table: string, filter: Filter): Promise<T | null>;
  remove(table: string, filter: Filter): Promise<number>;
  putFile(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getFile(path: string): Promise<Uint8Array | null>;
  flush(): Promise<void>;
}

export function matches(row: Row, filter: Filter): boolean {
  for (const [k, cond] of Object.entries(filter)) {
    const v = row[k];
    if (cond !== null && typeof cond === "object" && "in" in cond) {
      if (!cond.in.includes(v)) return false;
    } else if (cond !== null && typeof cond === "object" && "contains" in cond) {
      if (!Array.isArray(v) || !cond.contains.every((c) => v.includes(c))) return false;
    } else if (cond === null) {
      if (v !== null && v !== undefined) return false;
    } else if (v !== cond) return false;
  }
  return true;
}
