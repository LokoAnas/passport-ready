import { NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";

export const ok = (data: unknown, init?: ResponseInit) => NextResponse.json(data, init);

export function fail(status: number, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Wrap a handler: typed errors → JSON responses, never an HTML 500 page. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      unstable_rethrow(e); // let Next.js internals (connection() during prerender, redirects) pass through
      if (e instanceof ZodError) return fail(400, "invalid request", { issues: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
      console.error(e);
      return fail(500, (e as Error).message ?? "internal error");
    }
  };
}

const MAX_PDF = 25 * 1024 * 1024;

/** Download a public PDF over https (no private hosts), verifying it really is a PDF. */
export async function fetchPublicPdf(url: string): Promise<Uint8Array> {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new Error("only https URLs are accepted");
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|0\.0\.0\.0)/i.test(u.hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) {
    throw new Error("private or IP-literal hosts are not allowed");
  }
  const res = await fetch(u, { redirect: "follow", headers: { "user-agent": "PassReady/1.0 (+public document reader)" }, signal: AbortSignal.timeout(45_000) });
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_PDF) throw new Error("PDF larger than 25 MB");
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_PDF) throw new Error("PDF larger than 25 MB");
  if (Buffer.from(buf.slice(0, 5)).toString() !== "%PDF-") throw new Error("URL did not return a PDF");
  return buf;
}
