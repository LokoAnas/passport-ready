import QRCode from "qrcode";
import { connection, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import * as repo from "@/lib/store/repo";
import { modelView } from "@/lib/views";
import { handle, ok } from "@/lib/http";

/**
 * The landing page's passport book: the most complete Brand A passport, trimmed to what the
 * book shows, plus a QR code (public per-battery page when batteries exist, else the passport).
 */
export const GET = handle(async (req: NextRequest) => {
  await connection();
  const org = await repo.orgBySlug("brand-a");
  if (!org) return ok({ passport: null });
  const models = await repo.batteryModelsForOrg(org.id);
  let best: { id: string; score: number; batteries: number } | null = null;
  for (const m of models.slice(0, 12)) {
    const [fields, batteries] = await Promise.all([repo.passportFor(m.id), repo.batteriesFor(m.id)]);
    const score = fields.filter((f) => f.status === "filled" || f.status === "flagged").length * 10 + (batteries.length ? 5 : 0);
    if (!best || score > best.score) best = { id: m.id, score, batteries: batteries.length };
  }
  if (!best) return ok({ passport: null });
  const v = await modelView(best.id);
  if (!v) return ok({ passport: null });

  const base = env().NEXT_PUBLIC_APP_URL.startsWith("http://localhost") ? new URL(req.url).origin : env().NEXT_PUBLIC_APP_URL;
  const battery = v.batteries.sample[0] ?? null;
  const qrUrl = battery ? `${base}/p/${battery.uid}` : `${base}/brand/${v.org?.slug}/models/${v.model.id}`;
  const qrSvg = await QRCode.toString(qrUrl, { type: "svg", errorCorrectionLevel: "M", margin: 0, color: { dark: "#1b2436", light: "#00000000" } });

  return ok({
    passport: {
      id: v.model.id,
      name: v.model.name,
      operator: v.org?.legal_name ?? v.org?.name ?? null,
      supplier: v.supplier?.name ?? null,
      supplierModel: v.supplierModel?.key ?? null,
      battery: battery ? { uid: battery.uid, serial: battery.serial, productionDate: battery.production_date, batch: battery.batch } : null,
      batteries: v.batteries.count,
      qrUrl,
      qrSvg,
      fields: v.fields.map((f) => ({ id: f.id, row: f.row, name: f.name, category: f.categoryLabel, status: f.status, display: f.display, provenance: f.provenance, owner: f.owner, access: f.access })),
      flags: v.flags.filter((f) => f.resolution === "open").map((f) => ({ rule: f.rule_id, severity: f.severity, title: f.title, source: f.source })),
      documents: v.documents.filter((d) => d.role !== "supplier_wide").map((d) => ({ title: d.title, type: d.docTypeLabel, tier: d.tier, pages: d.pageCount })),
      // Skipped steps count too: a document read once is reused by every later passport.
      steps: (v.run?.steps ?? []).filter((s) => s.status === "done" || s.status === "skipped").map((s) => ({ agent: s.agent, label: s.label, detail: s.status === "skipped" ? `${s.detail ?? "already read"}` : s.detail, at: s.finished_at ?? s.started_at })),
      summary: v.summary,
      costUsd: v.telemetry.costUsd,
      models: [...new Set(v.telemetry.byAgent.map((a) => a.model).filter(Boolean))],
      issuedAt: v.run?.finished_at ?? v.model.created_at,
    },
  });
});
