/**
 * npm run doctor — proves every configured service works, and says exactly what to fix.
 * Unconfigured services report "mock" (the app still runs). Exit code 1 if a configured
 * service fails, so it can gate a deploy.
 */
import "./_env";
import { promises as fs } from "node:fs";
import path from "node:path";
import { env, modes, providerKey, PROVIDER_ORDER, type ProviderId } from "@/lib/env";
import { listModels, probeModel } from "@/lib/llm/client";
import { modelsFor, PROVIDER_LABEL } from "@/lib/llm/models";
import { SupabaseStore } from "@/lib/store/supabase";
import { renderPdf } from "@/lib/pdf/render";

type Row = { service: string; status: "ok" | "fail" | "mock" | "warn"; detail: string };
const rows: Row[] = [];
const add = (r: Row) => {
  rows.push(r);
  const icon = { ok: "✅", fail: "❌", mock: "⚪", warn: "⚠️ " }[r.status];
  console.log(`${icon} ${r.service.padEnd(26)} ${r.detail}`);
};
const timed = async <T>(fn: () => Promise<T>) => {
  const t = Date.now();
  const v = await fn();
  return { v, ms: Date.now() - t };
};

async function samplePng(): Promise<string | null> {
  try {
    const pdf = await fs.readFile(path.resolve("data/public/prophete-greenway-sds.pdf"));
    const r = await renderPdf(new Uint8Array(pdf), { dpi: 60, maxPages: 1, images: true });
    return r.pages[0]?.png ? Buffer.from(r.pages[0].png).toString("base64") : null;
  } catch {
    return null;
  }
}

async function llm(p: ProviderId) {
  const e = env();
  const label = `${PROVIDER_LABEL[p]} (${p})`;
  const keyName = { nebius: "NEBIUS_API_KEY", anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" }[p];
  if (!providerKey(e, p)) return add({ service: label, status: "mock", detail: `${keyName} not set` });
  let available: string[] = [];
  try {
    const { v, ms } = await timed(() => listModels(p));
    available = v;
    add({ service: `${label} /models`, status: "ok", detail: `${v.length} models listed in ${ms} ms` });
  } catch (err) {
    return add({ service: `${label} /models`, status: "fail", detail: `${(err as Error).message} — check ${keyName}` });
  }
  const models = modelsFor(p);
  const schemaSupport: boolean[] = [];
  for (const role of ["fast", "vision", "judge", "fallback"] as const) {
    const id = models[role];
    if (available.length && !available.includes(id)) {
      add({ service: `  ${role}`, status: "fail", detail: `"${id}" not in /models — set the ${role} model env var` });
      continue;
    }
    const { v, ms } = await timed(() => probeModel(id));
    schemaSupport.push(v.jsonSchema);
    add({ service: `  ${role}`, status: v.ok ? "ok" : "fail", detail: v.ok ? `${id} · JSON ok · json_schema ${v.jsonSchema ? "supported" : "rejected → prompt mode"} · ${ms} ms` : `${id}: ${v.error ?? `unparseable reply: ${v.text.slice(0, 120)}`}` });
  }
  const png = await samplePng();
  if (!png) add({ service: "  vision (page image)", status: "warn", detail: "no sample page (run npm run dataset:fetch) — image input untested" });
  else {
    const { v, ms } = await timed(() => probeModel(models.vision, { image: png }));
    add({ service: "  vision (page image)", status: v.ok ? "ok" : "fail", detail: v.ok ? `image accepted by ${models.vision} · ${ms} ms` : `${v.error ?? v.text.slice(0, 120)} — Reader falls back to the text layer` });
  }
  if (p === "nebius" && schemaSupport.length) {
    const all = schemaSupport.every(Boolean);
    const none = schemaSupport.every((x) => !x);
    add({ service: "  LLM_JSON_MODE", status: "ok", detail: `currently "${e.LLM_JSON_MODE}"; recommended "${all ? "json_schema" : none ? "json_object" : "auto"}" (auto learns per model at runtime)` });
  }
}

async function supabase() {
  const e = env();
  if (modes().db === "mock") return add({ service: "Supabase", status: "mock", detail: "no NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — local JSON store in .data/" });
  if (!e.NEXT_PUBLIC_SUPABASE_ANON_KEY) add({ service: "Supabase anon key", status: "warn", detail: "NEXT_PUBLIC_SUPABASE_ANON_KEY missing (needed only for browser auth/Realtime)" });
  try {
    const s = new SupabaseStore(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, e.SUPABASE_STORAGE_BUCKET);
    const { v, ms } = await timed(() => s.ping());
    add({ service: "Supabase", status: "ok", detail: `${v} · ${ms} ms` });
  } catch (err) {
    const m = (err as Error).message;
    add({ service: "Supabase", status: "fail", detail: `${m}${/relation|does not exist|schema cache/i.test(m) ? " — run: npx supabase link --project-ref <ref> && npm run db:push" : ""}` });
  }
}

async function tavily() {
  const e = env();
  if (modes().search === "mock") return add({ service: "Tavily", status: "mock", detail: "TAVILY_API_KEY not set — Scout uses data/manifest.json" });
  try {
    const { v, ms } = await timed(async () => {
      const res = await fetch("https://api.tavily.com/search", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${e.TAVILY_API_KEY}` }, body: JSON.stringify({ query: "lithium ion e-bike battery safety data sheet pdf", max_results: 3 }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 120)}`);
      return ((await res.json()) as { results: unknown[] }).results.length;
    });
    add({ service: "Tavily", status: "ok", detail: `${v} results · ${ms} ms` });
  } catch (err) {
    add({ service: "Tavily", status: "fail", detail: (err as Error).message });
  }
}

function edges() {
  const e = env();
  add({ service: "n8n email edge", status: e.N8N_WEBHOOK_URL ? "ok" : "mock", detail: e.N8N_WEBHOOK_URL ? `configured (${new URL(e.N8N_WEBHOOK_URL).host}); not called by doctor` : "N8N_WEBHOOK_URL not set — 'send' marks requests sent (mock)" });
  add({ service: "Webhook secret", status: e.WEBHOOK_SECRET ? (e.WEBHOOK_SECRET.length >= 24 ? "ok" : "warn") : "mock", detail: e.WEBHOOK_SECRET ? (e.WEBHOOK_SECRET.length >= 24 ? "set" : "set but short — use ≥ 24 random chars") : "WEBHOOK_SECRET not set — /api/webhooks/supplier-reply rejects everything" });
  add({ service: "App URL", status: e.NEXT_PUBLIC_APP_URL.startsWith("http://localhost") ? "warn" : "ok", detail: `${e.NEXT_PUBLIC_APP_URL}${e.NEXT_PUBLIC_APP_URL.startsWith("http://localhost") ? " — set to the Vercel URL so QR codes scan from a phone" : ""}` });
  if (e.DEMO_REPLAY === "1") add({ service: "DEMO_REPLAY", status: "warn", detail: "on: LLM calls replay cassettes only (no network)" });
}

async function dataset() {
  try {
    const m = JSON.parse(await fs.readFile("data/manifest.json", "utf8")) as { documents: { id: string }[] };
    const have = await Promise.all(m.documents.map((d) => fs.access(`data/public/${d.id}.pdf`).then(() => 1, () => 0)));
    const n = have.reduce<number>((a, b) => a + b, 0);
    add({ service: "Dataset PDFs", status: n === m.documents.length ? "ok" : "warn", detail: `${n}/${m.documents.length} in data/public${n < m.documents.length ? " — run npm run dataset:fetch" : ""}` });
    const cassettes = await fs.readdir("data/cassettes").catch(() => []);
    add({ service: "Cassettes", status: cassettes.length ? "ok" : "mock", detail: `${cassettes.length} recorded LLM responses${cassettes.length ? "" : " — npm run record once keys work"}` });
  } catch (err) {
    add({ service: "Dataset", status: "fail", detail: (err as Error).message });
  }
}

async function main() {
  console.log("PassReady doctor\n");
  for (const p of PROVIDER_ORDER) await llm(p);
  add({ service: "Agents run on", status: modes().llmProvider ? "ok" : "mock", detail: modes().llmProvider ? `${PROVIDER_LABEL[modes().llmProvider!]} (LLM_PROVIDER=${env().LLM_PROVIDER})` : "heuristics only" });
  await supabase();
  await tavily();
  edges();
  await dataset();
  const failed = rows.filter((r) => r.status === "fail");
  const live = Object.entries(modes()).filter(([, v]) => v === "live").map(([k]) => k);
  console.log(`\n${failed.length ? `❌ ${failed.length} check(s) failing` : "All configured services OK"} · live: ${live.join(", ") || "none (full mock mode)"}`);
  process.exit(failed.length ? 1 : 0);
}

main();
