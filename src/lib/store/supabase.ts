import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Filter, SelectOptions, Store } from "./types";

/** Live store: service-role client, server only. Tier rules are enforced in repo.ts. */
export class SupabaseStore implements Store {
  readonly kind = "supabase" as const;
  private db: SupabaseClient;

  constructor(url: string, serviceRoleKey: string, private readonly bucket: string) {
    this.db = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private applyFilter(q: any, filter: Filter) {
    for (const [k, cond] of Object.entries(filter)) {
      if (cond !== null && typeof cond === "object" && "in" in cond) q = q.in(k, cond.in as unknown[]);
      else if (cond !== null && typeof cond === "object" && "contains" in cond) q = q.contains(k, cond.contains as unknown[]);
      else if (cond === null) q = q.is(k, null);
      else q = q.eq(k, cond);
    }
    return q;
  }

  private check<T>(res: { data: T | null; error: { message: string } | null }, op: string): T {
    if (res.error) throw new Error(`Supabase ${op}: ${res.error.message}`);
    return res.data as T;
  }

  async insert<T extends object>(table: string, rows: Partial<T> | Partial<T>[]): Promise<T[]> {
    return this.check(await this.db.from(table).insert(rows as never).select(), `insert ${table}`) as T[];
  }

  async upsert<T extends object>(table: string, rows: Partial<T> | Partial<T>[], onConflict: string[]): Promise<T[]> {
    return this.check(await this.db.from(table).upsert(rows as never, { onConflict: onConflict.join(",") }).select(), `upsert ${table}`) as T[];
  }

  async update<T extends object>(table: string, filter: Filter, patch: Partial<T>): Promise<T[]> {
    const q = this.applyFilter(this.db.from(table).update(patch as never), filter);
    return this.check(await q.select(), `update ${table}`) as T[];
  }

  async select<T extends object>(table: string, filter: Filter = {}, opts: SelectOptions = {}): Promise<T[]> {
    let q = this.applyFilter(this.db.from(table).select("*"), filter);
    if (opts.orderBy) q = q.order(opts.orderBy.column, { ascending: opts.orderBy.ascending ?? true });
    if (opts.limit) q = q.limit(opts.limit);
    return this.check(await q, `select ${table}`) as T[];
  }

  async one<T extends object>(table: string, filter: Filter): Promise<T | null> {
    return (await this.select<T>(table, filter, { limit: 1 }))[0] ?? null;
  }

  async remove(table: string, filter: Filter): Promise<number> {
    const q = this.applyFilter(this.db.from(table).delete(), filter);
    const data = this.check(await q.select("id"), `delete ${table}`) as unknown[];
    return data.length;
  }

  async putFile(path: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const { error } = await this.db.storage.from(this.bucket).upload(path, bytes, { contentType, upsert: true });
    if (error) throw new Error(`Storage upload ${path}: ${error.message}`);
  }

  async getFile(path: string): Promise<Uint8Array | null> {
    const { data, error } = await this.db.storage.from(this.bucket).download(path);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  }

  async flush() {}

  /** Used by `npm run doctor`. */
  async ping(): Promise<string> {
    const { error, count } = await this.db.from("orgs").select("id", { count: "exact", head: true });
    if (error) throw new Error(error.message);
    const { error: be } = await this.db.storage.getBucket(this.bucket);
    if (be) throw new Error(`bucket "${this.bucket}": ${be.message}`);
    return `${count ?? 0} orgs, bucket ok`;
  }
}
