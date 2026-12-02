/**
 * Agent 9 — Curator (Loop 2: the network).
 *  publish: decides whether a read document may enter the shared supplier graph
 *           (public URL, public document type, known supplier) and which facts go with it.
 *  prefill: given only "Greenway" + one invoice line, finds the supplier pack model
 *           whose public facts can pre-fill a new customer's passport.
 * Private uploads can never be published: the tier check is deterministic.
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { DocTypeSchema } from "../_kit/schemas";
import { fingerprintMatch, modelKey, parseInvoiceLine, supplierKey } from "@/domain/identity";
import { getField } from "@/domain/fields/lmt-v4";

const PUBLIC_DOC_TYPES = ["sds", "un38_3", "cell_datasheet", "doc", "pack_spec"] as const;
const PUBLIC_AUX = new Set(["rated_energy", "cell_model", "un_number", "cited_legislation", "disposal_advice", "composition_entry", "cell_nominal_voltage", "cell_capacity", "cell_cycle_life", "battery_model"]);
const Fingerprint = z.object({ voltage_v: z.number().optional(), capacity_ah: z.number().optional(), energy_wh: z.number().optional(), chemistry: z.string().optional() });

const SupplierIn = z.object({ id: z.string(), key: z.string(), name: z.string(), aliases: z.array(z.string()) });

const PublishIn = z.object({
  op: z.literal("publish"),
  document: z.object({ id: z.string(), tier: z.enum(["network", "private", "supplier_claimed"]), sourceUrl: z.string().nullable(), docType: DocTypeSchema.nullable(), title: z.string() }),
  supplierName: z.string().nullable(),
  modelKey: z.string().nullable(),
  facts: z.array(z.object({ id: z.string(), fieldId: z.string() })),
  suppliers: z.array(SupplierIn),
});
const PublishOut = z.object({
  op: z.literal("publish"),
  admitted: z.boolean(),
  reason: z.string(),
  supplier: z.object({ existingId: z.string().nullable(), key: z.string(), name: z.string() }).nullable(),
  modelKey: z.string().nullable(),
  publicFactIds: z.array(z.string()),
});

const PrefillIn = z.object({
  op: z.literal("prefill"),
  supplierQuery: z.string().min(2),
  invoiceLine: z.string().default(""),
  suppliers: z.array(SupplierIn),
  models: z.array(z.object({ id: z.string(), supplierId: z.string(), key: z.string(), codes: z.array(z.string()), fingerprint: Fingerprint })),
});
const PrefillOut = z.object({
  op: z.literal("prefill"),
  supplierId: z.string().nullable(),
  supplierModelId: z.string().nullable(),
  matchType: z.enum(["code", "spec", "llm", "single_model", "none"]),
  needsConfirmation: z.boolean(),
  candidates: z.array(z.object({ id: z.string(), key: z.string(), detail: z.string() })),
  reason: z.string(),
});

const Input = z.discriminatedUnion("op", [PublishIn, PrefillIn]);
const Output = z.discriminatedUnion("op", [PublishOut, PrefillOut]);

const tokens = (k: string) => new Set(k.split("-").filter((t) => t.length > 2));
function similarSupplier(key: string, s: z.infer<typeof SupplierIn>): number {
  if (s.key === key) return 1;
  const keys = [s.key, ...s.aliases.map(supplierKey)];
  if (keys.includes(key)) return 1;
  const a = tokens(key);
  return Math.max(...keys.map((k) => {
    const b = tokens(k);
    const inter = [...a].filter((t) => b.has(t)).length;
    return inter ? inter / Math.max(a.size, b.size) : 0;
  }));
}

const PickSupplier = z.object({ existingIndex: z.number().int().min(-1), reason: z.string() });
const PickModel = z.object({ index: z.number().int().min(-1), confidence: z.number().min(0).max(1), reason: z.string() });

export const curatorAgent = defineAgent({
  name: "curator",
  version: "1.0.0",
  description: "Admit public documents to the shared supplier graph and find network pre-fills for new customers.",
  input: Input,
  output: Output,
  async run(input, ctx) {
    if (input.op === "publish") {
      const d = input.document;
      const reject = (reason: string) => ({ op: "publish" as const, admitted: false, reason, supplier: null, modelKey: input.modelKey, publicFactIds: [] });
      if (d.tier !== "network") return reject(`tier is "${d.tier}": private and supplier-claimed documents never pre-fill other customers`);
      if (!d.sourceUrl || !/^https:\/\//.test(d.sourceUrl)) return reject("no public https source URL");
      if (!d.docType || !(PUBLIC_DOC_TYPES as readonly string[]).includes(d.docType)) return reject(`document type "${d.docType}" is not a public compliance document`);
      if (!input.supplierName) return reject("supplier unknown");

      const key = supplierKey(input.supplierName);
      const scored = input.suppliers.map((s) => ({ s, score: similarSupplier(key, s) })).sort((a, b) => b.score - a.score);
      let existing = scored[0]?.score === 1 ? scored[0].s : null;
      const ambiguous = !existing && scored.filter((x) => x.score > 0).slice(0, 4);
      if (ambiguous && ambiguous.length) {
        const llm = await ctx.llm({
          role: "fast",
          system: "Decide whether a battery company name refers to one of the existing suppliers (same legal entity or obvious short form). Answer the index, or -1 if it is a different company. Be conservative.",
          user: JSON.stringify({ name: input.supplierName, existing: ambiguous.map((x, i) => ({ index: i, name: x.s.name, aliases: x.s.aliases })) }),
          schema: PickSupplier,
          schemaName: "supplier_pick",
          maxTokens: 512,
        });
        if (llm && llm.data.existingIndex >= 0 && llm.data.existingIndex < ambiguous.length) {
          existing = ambiguous[llm.data.existingIndex].s;
          ctx.note(`merged: supplier "${input.supplierName}" → ${existing.name} (${llm.data.reason})`);
        }
      }
      const publicFactIds = input.facts.filter((f) => getField(f.fieldId)?.access === "public" || PUBLIC_AUX.has(f.fieldId)).map((f) => f.id);
      return {
        op: "publish" as const,
        admitted: true,
        reason: `public ${d.docType} from ${new URL(d.sourceUrl).hostname}`,
        supplier: { existingId: existing?.id ?? null, key: existing?.key ?? key, name: existing?.name ?? input.supplierName },
        modelKey: input.modelKey,
        publicFactIds,
      };
    }

    // ── prefill ──
    const qKey = supplierKey(input.supplierQuery);
    let sup = input.suppliers.map((s) => ({ s, score: Math.max(similarSupplier(qKey, s), s.name.toLowerCase().includes(input.supplierQuery.toLowerCase()) ? 1 : 0) })).sort((a, b) => b.score - a.score)[0];
    const none = (reason: string, supplierId: string | null = null) => ({ op: "prefill" as const, supplierId, supplierModelId: null, matchType: "none" as const, needsConfirmation: true, candidates: [], reason });
    // Names come abbreviated or translated ("Dongguan GW Battery" = Greenway). When the deterministic
    // match is weak, the LLM may propose a supplier; it only counts if the invoice's code or specs then
    // match one of that supplier's packs (below), so a wrong guess still ends in "none".
    let supplierByLlm = false;
    if ((!sup || sup.score < 0.5) && input.suppliers.length) {
      const pick = await ctx.llm({
        role: "fast",
        system: "A customer typed a battery supplier's name. Which supplier in the list do they mean? Names may be abbreviated (initials), translated, or carry city and legal-form noise. Answer -1 unless you are confident it is the same company.",
        user: JSON.stringify({ typed: input.supplierQuery, invoiceLine: input.invoiceLine, suppliers: input.suppliers.map((s, i) => ({ index: i, name: s.name, aliases: s.aliases })) }),
        schema: PickSupplier,
        schemaName: "supplier_pick",
        maxTokens: 512,
      });
      if (pick && pick.data.existingIndex >= 0 && pick.data.existingIndex < input.suppliers.length) {
        sup = { s: input.suppliers[pick.data.existingIndex], score: 0.5 };
        supplierByLlm = true;
        ctx.note(`supplier proposed by LLM: ${sup.s.name} (${pick.data.reason})`);
      }
    }
    if (!sup || sup.score < 0.5) return none(`"${input.supplierQuery}" is not in the network yet`);

    const models = input.models.filter((m) => m.supplierId === sup.s.id);
    if (!models.length) return none(`${sup.s.name} has no pack models in the network yet`, sup.s.id);
    const inv = parseInvoiceLine(input.invoiceLine);
    const invKeys = inv.codes.map(modelKey);
    const code = models.find((m) => invKeys.includes(m.key) || m.codes.map(modelKey).some((k) => invKeys.includes(k)));
    const candidates = models.map((m) => ({ id: m.id, key: m.key, detail: [m.fingerprint.voltage_v && `${m.fingerprint.voltage_v} V`, m.fingerprint.capacity_ah && `${m.fingerprint.capacity_ah} Ah`, m.fingerprint.energy_wh && `${m.fingerprint.energy_wh} Wh`, m.fingerprint.chemistry].filter(Boolean).join(" · ") }));
    if (code) return { op: "prefill" as const, supplierId: sup.s.id, supplierModelId: code.id, matchType: "code" as const, needsConfirmation: supplierByLlm, candidates, reason: `${supplierByLlm ? `"${input.supplierQuery}" read as ${sup.s.name}; ` : ""}invoice code matches ${code.key}` };

    const invFp = { voltage_v: inv.voltage, capacity_ah: inv.capacity, energy_wh: inv.energy };
    const spec = models.map((m) => ({ m, r: fingerprintMatch(invFp, m.fingerprint) })).filter((x) => x.r.match);
    if (spec.length === 1) return { op: "prefill" as const, supplierId: sup.s.id, supplierModelId: spec[0].m.id, matchType: supplierByLlm ? ("llm" as const) : ("spec" as const), needsConfirmation: true, candidates, reason: `${supplierByLlm ? `"${input.supplierQuery}" read as ${sup.s.name}; ` : ""}invoice specs match ${spec[0].m.key} (${spec[0].r.detail}); confirm it is the same pack` };
    if (supplierByLlm) return none(`"${input.supplierQuery}" might be ${sup.s.name}, but no pack matches the invoice; check the supplier`, null);
    if (models.length === 1 && !inv.voltage && !inv.capacity && !inv.codes.length) return { op: "prefill" as const, supplierId: sup.s.id, supplierModelId: models[0].id, matchType: "single_model" as const, needsConfirmation: true, candidates, reason: `only one ${sup.s.name} pack in the network; confirm it is yours` };

    const llm = await ctx.llm({
      role: "fast",
      system: "Pick which supplier pack model an invoice line refers to, or -1 if unclear. Never guess between packs with different voltage or capacity.",
      user: JSON.stringify({ invoiceLine: input.invoiceLine, candidates: candidates.map((c, i) => ({ index: i, ...c })) }),
      schema: PickModel,
      schemaName: "model_pick",
      maxTokens: 512,
    });
    if (llm && llm.data.index >= 0 && llm.data.index < models.length && llm.data.confidence >= 0.6) {
      return { op: "prefill" as const, supplierId: sup.s.id, supplierModelId: models[llm.data.index].id, matchType: "llm" as const, needsConfirmation: true, candidates, reason: `proposed: ${llm.data.reason}` };
    }
    return { ...none(`several ${sup.s.name} packs could match; pick one`, sup.s.id), candidates };
  },
});
