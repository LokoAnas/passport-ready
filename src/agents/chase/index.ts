/**
 * Agent 8 — Chase Writer. Turns gaps into a precise supplier request in English
 * and Chinese (plus German for EU importers). Template-anchored: field names,
 * units and dates are inserted by code from the catalog; the LLM only writes the
 * framing paragraphs, which are checked for stray numbers and back-translated.
 */
import { z } from "zod";
import { defineAgent } from "../_kit/defineAgent";
import { getField } from "@/domain/fields/lmt-v4";

const Lang = z.enum(["en", "zh", "de"]);
type Lang = z.infer<typeof Lang>;

const Input = z.object({
  supplierName: z.string(),
  brandName: z.string(),
  modelLabel: z.string(),
  modelCodes: z.array(z.string()),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  languages: z.array(Lang).min(1).default(["en", "zh"]),
  gaps: z.array(z.object({ fieldId: z.string(), askFor: z.string(), evidenceDoc: z.string() })).min(1),
});

const Output = z.object({
  subject: z.record(z.string(), z.string()),
  body: z.record(z.string(), z.string()),
  rows: z.array(z.object({ n: z.number(), fieldId: z.string(), en: z.string(), zh: z.string(), de: z.string(), unit: z.string(), askFor: z.string(), evidenceDoc: z.string() })),
  checks: z.object({ framingFromLlm: z.boolean(), strayNumbers: z.array(z.string()), backTranslation: z.object({ faithful: z.boolean(), english: z.string(), issues: z.array(z.string()) }).nullable() }),
});

const Framing = z.object({
  en: z.object({ subject: z.string().max(140), intro: z.string().max(900), closing: z.string().max(500) }),
  zh: z.object({ subject: z.string().max(140), intro: z.string().max(900), closing: z.string().max(500) }),
  de: z.object({ subject: z.string().max(140), intro: z.string().max(900), closing: z.string().max(500) }).optional(),
});
const BackTranslation = z.object({ english: z.string(), faithful: z.boolean(), issues: z.array(z.string()) });

function templateFraming(i: z.infer<typeof Input>) {
  const codes = i.modelCodes.length ? ` (${i.modelCodes.join(", ")})` : "";
  return {
    en: {
      subject: `EU Battery Passport data request – ${i.modelLabel}${codes}`,
      intro: `Dear ${i.supplierName} team,\n\nFrom 18 February 2027 every LMT battery we place on the EU market needs a digital battery passport under Regulation (EU) 2023/1542. We have prepared the passport for ${i.modelLabel}${codes} from the documents you already provided. The items below are still missing or need a corrected source. Please send the values with the supporting document by ${i.deadline}.`,
      closing: `Thank you. Please reply to this email with the documents attached; values can also be entered directly in the table.\n\nKind regards,\n${i.brandName}`,
    },
    zh: {
      subject: `欧盟电池护照数据请求 – ${i.modelLabel}${codes}`,
      intro: `${i.supplierName} 团队，您好：\n\n根据欧盟法规 (EU) 2023/1542，自2027年2月18日起，我们在欧盟市场投放的每一块轻型交通工具（LMT）电池都需要数字电池护照。我们已根据贵司提供的文件为 ${i.modelLabel}${codes} 准备了电池护照。下表所列项目仍然缺失或需要更正的来源文件。请于 ${i.deadline} 前提供数值及相应证明文件。`,
      closing: `谢谢！请直接回复此邮件并附上文件，也可以直接在表格中填写数值。\n\n此致\n敬礼\n${i.brandName}`,
    },
    de: {
      subject: `Datenanfrage EU-Batteriepass – ${i.modelLabel}${codes}`,
      intro: `Sehr geehrtes ${i.supplierName}-Team,\n\nab dem 18. Februar 2027 benötigt jede LMT-Batterie, die wir in der EU in Verkehr bringen, einen digitalen Batteriepass nach Verordnung (EU) 2023/1542. Den Pass für ${i.modelLabel}${codes} haben wir aus Ihren vorhandenen Unterlagen vorbereitet. Die folgenden Angaben fehlen noch oder benötigen eine korrigierte Quelle. Bitte senden Sie uns die Werte mit Nachweis bis ${i.deadline}.`,
      closing: `Vielen Dank. Bitte antworten Sie auf diese E-Mail mit den Dokumenten im Anhang.\n\nMit freundlichen Grüßen\n${i.brandName}`,
    },
  };
}

/** Numbers allowed in LLM framing: dates, regulation numbers, model codes. */
const MONTHS_EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTHS_DE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];

/** The exact deadline, in ISO or a correct local format (EN "15 January 2027", ZH "2027年1月15日", DE "15. Januar 2027"). */
export function mentionsDate(text: string, iso: string): boolean {
  const [y, m, d] = iso.split("-").map(Number);
  const t = text.toLowerCase().replace(/\s+/g, " ");
  const forms = [
    iso,
    `${y}年${m}月${d}日`,
    `${d} ${MONTHS_EN[m - 1]} ${y}`,
    `${MONTHS_EN[m - 1]} ${d}, ${y}`,
    `${MONTHS_EN[m - 1]} ${d} ${y}`,
    `${d}. ${MONTHS_DE[m - 1]} ${y}`,
    `${String(d).padStart(2, "0")}.${String(m).padStart(2, "0")}.${y}`,
  ];
  const squash = (x: string) => x.toLowerCase().replace(/\s+/g, ""); // "2027 年 1 月 15 日" = "2027年1月15日"
  return forms.some((f) => t.includes(f.toLowerCase()) || squash(t).includes(squash(f)));
}

function strayNumbers(text: string, allowed: string[]): string[] {
  const nums = text.match(/\d[\d./-]*/g) ?? [];
  return nums.filter((n) => !allowed.some((a) => a.includes(n) || n.includes(a)));
}

function renderTable(rows: z.infer<typeof Output>["rows"], lang: Lang): string {
  const head = { en: "# | Data point | Unit | What we need | Typical source", zh: "# | 数据项 | 单位 | 所需内容 | 常见来源文件", de: "# | Datenpunkt | Einheit | Was wir benötigen | Typische Quelle" }[lang];
  const lines = rows.map((r) => `${r.n} | ${lang === "zh" ? `${r.zh} (${r.en})` : lang === "de" ? `${r.de} (${r.en})` : r.en} | ${r.unit || "–"} | ${r.askFor} | ${r.evidenceDoc}`);
  return [head, ...lines].join("\n");
}

export const chaseWriterAgent = defineAgent({
  name: "chase",
  version: "1.0.0",
  description: "Draft a bilingual, template-anchored supplier data request from the gap list.",
  input: Input,
  output: Output,
  async run(input, ctx) {
    const rows = input.gaps.map((g, idx) => {
      const def = getField(g.fieldId);
      return { n: idx + 1, fieldId: g.fieldId, en: def?.name ?? g.fieldId, zh: def?.nameZh ?? def?.name ?? g.fieldId, de: def?.nameDe ?? def?.name ?? g.fieldId, unit: def?.unit ?? "", askFor: g.askFor, evidenceDoc: g.evidenceDoc };
    });
    // Numbers the model may repeat: everything we gave it (deadline, regulation, codes, item count).
    const allowed = [input.deadline, ...input.deadline.split("-"), ...input.deadline.split("-").map((x) => String(Number(x))), "2023/1542", "2027", "18", "2", ...input.modelCodes, input.modelLabel, String(rows.length)];
    let framing = templateFraming(input);
    let framingFromLlm = false;
    let stray: string[] = [];

    const llm = await ctx.llm({
      role: "fast",
      system: `You write short, courteous, precise B2B emails from an EU e-bike brand to its battery supplier, in English, Simplified Chinese and German. Context: Regulation (EU) 2023/1542 requires a digital battery passport for LMT batteries from 18 February 2027. A data table is appended by the system after your intro; do NOT list fields or numbers yourself. Mention the deadline date exactly as given. Keep each intro under 90 words. Chinese must be natural business Chinese (not literal translation).`,
      user: JSON.stringify({ supplier: input.supplierName, brand: input.brandName, product: input.modelLabel, modelCodes: input.modelCodes, deadline: input.deadline, missingItemCount: rows.length }),
      schema: Framing,
      schemaName: "chase_framing",
      maxTokens: 3000,
      temperature: 0.3,
    });
    if (llm) {
      const candidate = { ...framing, ...llm.data, de: llm.data.de ?? framing.de };
      stray = (["en", "zh", "de"] as const).flatMap((l) => strayNumbers(`${candidate[l].subject} ${candidate[l].intro} ${candidate[l].closing}`, allowed));
      let deadlineKept = mentionsDate(candidate.en.intro, input.deadline) && mentionsDate(candidate.zh.intro, input.deadline);
      if (!stray.length && !deadlineKept) {
        // The model left out the reply-by date: code adds it (facts come from code, wording from the model).
        const add = { en: ` Please send the data by ${input.deadline}.`, zh: `请于 ${input.deadline} 前提供上述数据。`, de: ` Bitte senden Sie die Daten bis ${input.deadline}.` };
        for (const l of ["en", "zh", "de"] as const) if (!mentionsDate(candidate[l].intro, input.deadline)) candidate[l] = { ...candidate[l], intro: `${candidate[l].intro.trimEnd()}${add[l]}` };
        deadlineKept = true;
        ctx.note("deadline sentence appended to LLM framing");
      }
      if (!stray.length && deadlineKept) {
        framing = candidate;
        framingFromLlm = true;
        ctx.note("merged: LLM framing accepted");
      } else ctx.note(`LLM framing rejected (stray numbers: ${stray.join(", ") || "none"}; deadline kept: ${deadlineKept}${deadlineKept ? "" : `; en: "…${candidate.en.intro.slice(-140)}" zh: "…${candidate.zh.intro.slice(-70)}"`}) → template used`);
    }

    let backTranslation: z.infer<typeof BackTranslation> | null = null;
    if (framingFromLlm && input.languages.includes("zh")) {
      const bt = await ctx.llm({
        role: "fast",
        system: "Translate the Chinese email intro into English literally, then judge whether it faithfully conveys: (1) a request for battery passport data, (2) the deadline date, (3) Regulation (EU) 2023/1542, (4) no promises, prices or commitments that the English original does not make.",
        user: JSON.stringify({ chinese: framing.zh.intro, englishOriginal: framing.en.intro }),
        schema: BackTranslation,
        schemaName: "back_translation",
        maxTokens: 1500,
      });
      if (bt) {
        backTranslation = bt.data;
        if (!bt.data.faithful) {
          framing.zh = templateFraming(input).zh;
          ctx.note("back-translation not faithful → Chinese template used");
        }
      }
    }

    const subject: Record<string, string> = {};
    const body: Record<string, string> = {};
    for (const l of input.languages) {
      subject[l] = framing[l].subject;
      body[l] = `${framing[l].intro}\n\n${renderTable(rows, l)}\n\n${framing[l].closing}`;
    }
    return { subject, body, rows, checks: { framingFromLlm, strayNumbers: stray, backTranslation } };
  },
});
