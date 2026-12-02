import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { matches, type Filter, type Row, type SelectOptions, type Store } from "./types";

const TIMESTAMP_DEFAULTS: Record<string, string[]> = {
  passport_fields: ["updated_at"],
  pipeline_runs: ["started_at"],
  pipeline_steps: ["started_at"],
};

/**
 * File-backed in-memory store. Writes are debounced; call flush() in scripts.
 * Not safe across processes; good enough for mock mode, tests and offline demos.
 */
export class MemoryStore implements Store {
  readonly kind = "memory" as const;
  private tables = new Map<string, Row[]>();
  private loaded: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly dir: string) {}

  private get file() {
    return path.join(this.dir, "store.json");
  }

  private async load() {
    if (!this.loaded) {
      this.loaded = (async () => {
        try {
          const json = JSON.parse(await fs.readFile(this.file, "utf8")) as Record<string, Row[]>;
          for (const [k, v] of Object.entries(json)) this.tables.set(k, v);
        } catch {
          /* first run */
        }
      })();
    }
    return this.loaded;
  }

  private t(table: string): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 150);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await fs.mkdir(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(Object.fromEntries(this.tables)));
    await fs.rename(tmp, this.file);
  }

  private withDefaults(table: string, row: Row): Row {
    const now = new Date().toISOString();
    const out: Row = { id: randomUUID(), created_at: now, ...row };
    for (const col of TIMESTAMP_DEFAULTS[table] ?? []) if (out[col] === undefined) out[col] = now;
    return structuredClone(out);
  }

  async insert<T extends object>(table: string, rows: Partial<T> | Partial<T>[]): Promise<T[]> {
    await this.load();
    const list = (Array.isArray(rows) ? rows : [rows]).map((r) => this.withDefaults(table, r as Row));
    this.t(table).push(...list);
    this.schedule();
    return structuredClone(list) as T[];
  }

  async upsert<T extends object>(table: string, rows: Partial<T> | Partial<T>[], onConflict: string[]): Promise<T[]> {
    await this.load();
    const out: Row[] = [];
    for (const r of Array.isArray(rows) ? rows : [rows]) {
      const key = Object.fromEntries(onConflict.map((c) => [c, (r as Row)[c]])) as Filter;
      const existing = this.t(table).find((x) => matches(x, key));
      if (existing) {
        Object.assign(existing, structuredClone(r));
        if (TIMESTAMP_DEFAULTS[table]?.includes("updated_at")) existing.updated_at = new Date().toISOString();
        out.push(existing);
      } else {
        const row = this.withDefaults(table, r as Row);
        this.t(table).push(row);
        out.push(row);
      }
    }
    this.schedule();
    return structuredClone(out) as T[];
  }

  async update<T extends object>(table: string, filter: Filter, patch: Partial<T>): Promise<T[]> {
    await this.load();
    const hits = this.t(table).filter((r) => matches(r, filter));
    for (const h of hits) Object.assign(h, structuredClone(patch));
    if (hits.length) this.schedule();
    return structuredClone(hits) as T[];
  }

  async select<T extends object>(table: string, filter: Filter = {}, opts: SelectOptions = {}): Promise<T[]> {
    await this.load();
    let rows = this.t(table).filter((r) => matches(r, filter));
    if (opts.orderBy) {
      const { column, ascending = true } = opts.orderBy;
      rows = [...rows].sort((a, b) => {
        const av = a[column] as string | number;
        const bv = b[column] as string | number;
        return (av > bv ? 1 : av < bv ? -1 : 0) * (ascending ? 1 : -1);
      });
    }
    if (opts.limit) rows = rows.slice(0, opts.limit);
    return structuredClone(rows) as T[];
  }

  async one<T extends object>(table: string, filter: Filter): Promise<T | null> {
    return (await this.select<T>(table, filter, { limit: 1 }))[0] ?? null;
  }

  async remove(table: string, filter: Filter): Promise<number> {
    await this.load();
    const before = this.t(table).length;
    this.tables.set(table, this.t(table).filter((r) => !matches(r, filter)));
    const n = before - this.t(table).length;
    if (n) this.schedule();
    return n;
  }

  async putFile(p: string, bytes: Uint8Array): Promise<void> {
    const full = path.join(this.dir, "files", p);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes);
  }

  async getFile(p: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await fs.readFile(path.join(this.dir, "files", p)));
    } catch {
      return null;
    }
  }
}
