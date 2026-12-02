/**
 * Deterministic, regex-based extractors over a page's text layer.
 *
 * They serve three purposes:
 *  1. Offline fallback: the full pipeline runs without an LLM key.
 *  2. Cross-check: values found by both regex and LLM get a confidence boost.
 *  3. Aux evidence for the Validator (cited laws, disposal advice, composition).
 *
 * Every fact returned carries the exact line it came from as its quote.
 */
import { CAS_BY_NUMBER, CAS_RE, detectChemistry, isValidCas, type CompositionEntry } from "./chemistry";
import { findQuantities, parseLocaleNumber, parseTemperatureRange, type Quantity } from "./units";
import type { Scope } from "./types";

export interface ExtractedFact {
  fieldId: string;
  value: unknown;
  display: string;
  unit: string | null;
  raw: string;
  quote: string;
  scope: Scope;
  confidence: number;
}

const rawLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

/**
 * Lines plus "label + value" joins: PDF tables often put a label ("Mass 质量",
 * "Antragsteller/Hersteller") on one line and its value on the next.
 */
const lines = (text: string) => {
  const ls = rawLines(text);
  const out: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    out.push(ls[i]);
    if (i + 1 < ls.length && ls[i].length <= 60 && !/\d/.test(ls[i]) && !/[.;]$/.test(ls[i])) out.push(`${ls[i]} ${ls[i + 1]}`);
  }
  return out;
};

function lineOf(text: string, needle: string): string {
  return lines(text).find((l) => l.includes(needle)) ?? needle;
}

/** Cell-level signal: ~3.6 V nominal or explicit "cell". */
export function looksCellLevel(voltage: number | undefined, text: string): boolean {
  if (voltage !== undefined && voltage > 2 && voltage < 4.5) return true;
  return /\b(single )?cell (specification|datasheet)|\bINR\d{5}|\bICR\d{5}|电芯规格/i.test(text) && !/battery pack|akkupack|电池包/i.test(text);
}

export function extractVoltage(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const l of lines(text)) {
    const qs = findQuantities(l, "V");
    if (!qs.length) continue;
    const lower = l.toLowerCase();
    const label = /nominal|nenn|标称|rated|額定|额定/.test(lower)
      ? "nominal_voltage"
      : /max|charg(e|ing) (cut|volt)|ladeschluss|充电限制|最高|上限/.test(lower)
        ? "maximum_voltage"
        : /min|cut-?off|discharge (cut|end)|entladeschluss|放电截止|最低|下限/.test(lower)
          ? "minimum_voltage"
          : qs.length === 1 && /\d+\s*v\b.*\d+\s*ah/i.test(l)
            ? "nominal_voltage"
            : null;
    if (!label) continue;
    const q = qs[0];
    out.push(qtyFact(label, q, l, q.value < 4.5 ? "cell" : "pack", 0.7));
  }
  return out;
}

function qtyFact(fieldId: string, q: Quantity, quote: string, scope: Scope, confidence: number): ExtractedFact {
  return { fieldId, value: q.value, display: `${q.value} ${q.unit}`, unit: q.unit, raw: q.raw, quote, scope, confidence };
}

export function extractCapacityEnergy(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const l of lines(text)) {
    for (const q of findQuantities(l, "Ah")) {
      const cell = q.value < 8 && /cell|zelle|电芯|INR|ICR|18650|21700/i.test(l);
      const scope: Scope = cell ? "cell" : "pack";
      out.push(qtyFact(cell ? "cell_capacity" : "rated_capacity", q, l, scope, 0.7));
    }
    for (const q of findQuantities(l, "Wh")) {
      const before = l.slice(Math.max(0, l.indexOf(q.raw) - 18), l.indexOf(q.raw)).toLowerCase();
      // Transport-rule thresholds ("> 100 Wh", "mehr als 100 Wh", "不超过100Wh") are not product values.
      if (/[<>≤≥]|more than|less than|mehr als|weniger als|über|unter|exceed|nicht mehr|up to|\bbis\b|超过|不超过|大于|小于/.test(before)) continue;
      if ((q.value === 100 || q.value === 20) && /gefahrgut|transport|adr|iata|imdg|sondervorschrift|special provision|packing instruction/i.test(l)) continue;
      out.push(qtyFact("rated_energy", q, l, q.value < 30 ? "cell" : "pack", 0.7));
    }
  }
  return dedupe(out);
}

export function extractMass(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const l of lines(text)) {
    if (!/weight|mass|gewicht|masse|重量|质量/i.test(l)) continue;
    const q = findQuantities(l, "kg")[0];
    if (!q) continue;
    const scope: Scope = q.value < 0.2 ? "cell" : "pack";
    out.push(qtyFact("battery_mass", q, l, scope, 0.75));
  }
  return out;
}

export function extractTemperature(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const l of lines(text)) {
    if (!/storage|stor(e|ing)|lager|储存|存储|idle/i.test(l)) continue;
    const r = parseTemperatureRange(l);
    if (!r) continue;
    out.push({ fieldId: "temperature_range_idle", value: { min: r.min, max: r.max }, display: `${r.min} … ${r.max} °C`, unit: "°C", raw: r.raw, quote: l, scope: "unknown", confidence: 0.65 });
  }
  return out;
}

export function extractCycleLife(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const l of lines(text)) {
    if (!/cycle life|cycles|zyklen|循环寿命/i.test(l)) continue;
    const m = l.match(/(\d[\d.,]*)\s*(cycles|zyklen|次)/i) ?? l.match(/cycle life[^\d]{0,30}(\d[\d.,]*)/i);
    const n = m ? parseLocaleNumber(m[1]) : null;
    if (!n || n < 50) continue;
    const cell = /cell|zelle|电芯/i.test(text.slice(0, 600));
    out.push({ fieldId: cell ? "cell_cycle_life" : "expected_lifetime_cycles", value: n, display: `${n} cycles`, unit: "cycles", raw: m![0], quote: l, scope: cell ? "cell" : "pack", confidence: 0.6 });
  }
  return out;
}

export function extractChemistry(text: string): ExtractedFact[] {
  const codes = detectChemistry(text);
  if (!codes.length) return [];
  const code = codes[0];
  const patterns: Record<string, RegExp> = {
    NMC: /N[CM][MC]|nickel|mangan|三元/i,
    LFP: /LFP|LiFePO|iron phosphate|磷酸铁锂/i,
    NCA: /NCA|alumin/i,
    LMO: /LMO|LiMn2O4|manganese oxide/i,
    LCO: /LCO|LiCoO2|cobalt oxide/i,
  };
  const quote = lines(text).find((l) => (patterns[code] ?? /./).test(l) && detectChemistry(l).includes(code)) ?? lines(text).find((l) => detectChemistry(l).length) ?? "";
  return [{ fieldId: "battery_chemistry", value: code, display: code, unit: null, raw: quote, quote, scope: "unknown", confidence: 0.65 }];
}

/** Composition rows: "Lithium nickel manganese cobalt oxide 182442-95-1 20-50%". */
const METAL_WORDS = /(nickel|kobalt|cobalt|mangan(?:ese)?|magnesium|lithium|graphit|aluminium|aluminum|kupfer|copper|eisen|iron)/i;

/** Composition rows without CAS: "Nickel/Kobalt/Magnesium/Lithium-Dioxide: 35 – 40%" (label and % may be on two lines). */
function extractCompositionNoCas(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  const ls = rawLines(text);
  ls.forEach((l, i) => {
    if (CAS_RE.test(l)) {
      CAS_RE.lastIndex = 0;
      return;
    }
    CAS_RE.lastIndex = 0;
    if (!METAL_WORDS.test(l) || l.length > 90) return;
    const joined = /%/.test(l) ? l : `${l} ${ls[i + 1] ?? ""}`;
    const m = joined.match(/^(.*?)[:\s]+(\d+(?:[.,]\d+)?)\s*(?:[-–~]\s*(\d+(?:[.,]\d+)?))?\s*%/);
    if (!m || !METAL_WORDS.test(m[1])) return;
    const a = parseLocaleNumber(m[2]);
    const b = m[3] ? parseLocaleNumber(m[3]) : a;
    const entry: CompositionEntry = { name: m[1].replace(/[:\s]+$/, "").trim(), cas: null, pctMin: a, pctMax: b };
    out.push({ fieldId: "composition_entry", value: entry, display: `${entry.name} ${a === b ? `${b}%` : `${a}–${b}%`}`, unit: null, raw: m[0], quote: joined === l ? l : `${l} ${ls[i + 1]}`, scope: "unknown", confidence: 0.6 });
  });
  return out;
}

export function extractComposition(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [...extractCompositionNoCas(text)];
  for (const l of lines(text)) {
    const casMatches = [...l.matchAll(CAS_RE)];
    if (!casMatches.length) continue;
    for (const cm of casMatches) {
      const cas = cm[1];
      if (!isValidCas(cas) && !CAS_BY_NUMBER.has(cas)) continue;
      const before = l.slice(0, cm.index).replace(/[|:;]+/g, " ").trim();
      const after = l.slice((cm.index ?? 0) + cas.length);
      const pct = after.match(/([<>≤≥]?\s*\d+(?:[.,]\d+)?)\s*(?:[-–~]|to|bis)?\s*(\d+(?:[.,]\d+)?)?\s*%/);
      let pctMin: number | null = null;
      let pctMax: number | null = null;
      if (pct) {
        const a = parseLocaleNumber(pct[1].replace(/[<>≤≥\s]/g, ""));
        const b = pct[2] ? parseLocaleNumber(pct[2]) : null;
        if (/[<≤]/.test(pct[1])) [pctMin, pctMax] = [0, a];
        else if (b !== null) [pctMin, pctMax] = [a, b];
        else [pctMin, pctMax] = [a, a];
      }
      const name = before.split(/\s{2,}|\t/).pop()?.replace(/^\d+[.)]\s*/, "") || CAS_BY_NUMBER.get(cas)?.name || cas;
      const entry: CompositionEntry = { name: name.slice(-80), cas, pctMin, pctMax };
      const pctDisplay = pctMin === null ? "" : pctMin === pctMax ? ` ${pctMax}%` : ` ${pctMin}–${pctMax}%`;
      out.push({ fieldId: "composition_entry", value: entry, display: `${entry.name} (CAS ${cas})${pctDisplay}`, unit: null, raw: cm[0], quote: l, scope: "unknown", confidence: 0.7 });
    }
  }
  return out;
}

const LAW_PATTERNS: [string, RegExp][] = [
  ["2006/66/EC (repealed Battery Directive)", /2006\s*\/\s*66\s*\/\s*(EC|EG|CE)/i],
  ["Regulation (EU) 2023/1542", /2023\s*\/\s*1542/],
  ["REACH 1907/2006", /1907\s*\/\s*2006/],
  ["CLP 1272/2008", /1272\s*\/\s*2008/],
  ["RoHS 2011/65/EU", /2011\s*\/\s*65\s*\/\s*(EU|EG)/i],
  ["EMC 2014/30/EU", /2014\s*\/\s*30\s*\/\s*(EU|EG)/i],
  ["EN 15194", /EN\s*15194/i],
  ["EN 50604-1", /EN\s*50604/i],
  ["UN38.3", /UN\s*38\.3/i],
  ["US OSHA 29 CFR 1910.1200", /29\s*CFR|OSHA/i],
  ["US DOT 49 CFR", /49\s*CFR/i],
  ["US TSCA", /\bTSCA\b/],
  ["US RCRA", /\bRCRA\b/],
  ["US CERCLA / SARA", /\bCERCLA\b|\bSARA\b/],
  ["California Prop 65", /prop(osition)?\s*65/i],
];

export function extractLegislation(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const [label, re] of LAW_PATTERNS) {
    const l = lines(text).find((x) => re.test(x));
    if (l) out.push({ fieldId: "cited_legislation", value: label, display: label, unit: null, raw: l.match(re)?.[0] ?? label, quote: l, scope: "unknown", confidence: 0.95 });
  }
  return out;
}

const DISPOSAL_RE = /\bbur(y|ied|ial)\b|landfill|vergraben|deponie|household (waste|trash|garbage)|hausmüll|填埋/i;

export function extractDisposalAdvice(text: string): ExtractedFact[] {
  const NEGATED = /\b(nicht|not|never|keine?n?|nie|don'?t|do not|must not|darf nicht|dürfen nicht|verboten|prohibited)\b|禁止|不得|不要|严禁/i;
  return rawLines(text)
    .filter((l) => DISPOSAL_RE.test(l) && !NEGATED.test(l))
    .map((l) => ({ fieldId: "disposal_advice", value: l, display: l, unit: null, raw: l.match(DISPOSAL_RE)?.[0] ?? l, quote: l, scope: "unknown" as Scope, confidence: 0.9 }));
}

export function extractExtinguishing(text: string): ExtractedFact[] {
  const ls = lines(text);
  const idx = ls.findIndex((l) => /suitable extinguishing|extinguishing media|geeignete löschmittel|löschmittel|灭火(剂|介质|方法)/i.test(l));
  if (idx < 0) return [];
  const window = ls.slice(idx, idx + 3).join(" ");
  const agents = [
    ["water", /\bwater\b|wasser|水/i],
    ["CO2", /CO2|CO₂|carbon dioxide|kohlendioxid|二氧化碳/i],
    ["dry powder", /dry (chemical|powder)|pulver|干粉/i],
    ["foam", /\bfoam\b|schaum|泡沫/i],
    ["sand", /\bsand\b|沙/i],
    ["Lith-X / class D", /lith-?x|class d/i],
  ] as const;
  const found = agents.filter(([, re]) => re.test(window)).map(([n]) => n);
  if (!found.length) return [];
  return [{ fieldId: "extinguishing_agent", value: found, display: found.join(", "), unit: null, raw: window.slice(0, 200), quote: ls[idx + (found.length && !agents.some(([, re]) => re.test(ls[idx])) ? 1 : 0)] ?? ls[idx], scope: "unknown", confidence: 0.7 }];
}

export function extractUnNumber(text: string): ExtractedFact[] {
  const m = text.match(/\bUN\s?(3480|3481|3090|3091|3171)\b/);
  if (!m) return [];
  return [{ fieldId: "un_number", value: `UN${m[1]}`, display: `UN${m[1]}`, unit: null, raw: m[0], quote: lineOf(text, m[0]), scope: "unknown", confidence: 0.95 }];
}

const MODEL_CODE_RE = /(?:\b(?:model|modell|type|typ|article|artikel(?:nummer)?|art\.?\s?nr\.?|item)|型号|型號)\s*(?:no\.?|nr\.?|number)?\s*(?:型号|型號)?\s*[:：#]?\s*([A-Z0-9][A-Z0-9\-_/.]{3,24})/gi;

export function extractModelCodes(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const m of text.matchAll(MODEL_CODE_RE)) {
    const code = m[1].replace(/[.,;:]+$/, "");
    if (!/\d/.test(code) || /^\d{4}-\d{2}-\d{2}$/.test(code)) continue;
    const isCell = /^(INR|ICR|IMR|NCR)\d/i.test(code);
    const isArticle = /artik|article|art\.?\s?nr|item/i.test(m[0]);
    out.push({
      fieldId: isCell ? "cell_model" : isArticle ? "article_number" : "battery_model",
      value: code,
      display: code,
      unit: null,
      raw: m[0],
      quote: lineOf(text, m[0].trim()),
      scope: isCell ? "cell" : "pack",
      confidence: 0.6,
    });
  }
  // Article numbers: "Artikel-Nr. 300682, 0323" or a label followed by "(300715/ 7608)" a few lines down.
  const ls = rawLines(text);
  ls.forEach((l, i) => {
    if (!/artikel-?\s?nr|art\.\s?nr|article no|item no|货号/i.test(l)) return;
    const window = [l.replace(/.*?(artikel-?\s?nr\.?|art\.\s?nr\.?|article no\.?|item no\.?|货号)/i, ""), ...ls.slice(i + 1, i + 3)].join(" ");
    for (const m of window.matchAll(/\b(\d{4,8})\b/g)) {
      if (/^(19|20)\d{2}$/.test(m[1]) && !/\(|\//.test(window)) continue; // likely a year
      out.push({ fieldId: "article_number", value: m[1], display: m[1], unit: null, raw: m[1], quote: l, scope: "pack", confidence: 0.6 });
    }
  });
  // Cell types written without a label (e.g. "INR21700-50E").
  for (const m of text.matchAll(/\b((?:INR|ICR|IMR|NCR)\d{5}[-\w]*)/g)) {
    out.push({ fieldId: "cell_model", value: m[1], display: m[1], unit: null, raw: m[1], quote: lineOf(text, m[1]), scope: "cell", confidence: 0.8 });
  }
  return dedupe(out);
}

const COMPANY_RE = /([A-Z][\w&.,'()\- ]{2,80}?(?:Co\.,?\s?Ltd\.?|Co\.\s?Limited|Ltd\.?|GmbH(?: & Co\. KG)?|AG|Inc\.?|LLC|S\.A\.|B\.V\.|Limited|有限公司))/g;

export function extractCompanies(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const l of lines(text)) {
    const role = /manufactur|hersteller|producer|制造商|生产商|factory|工厂/i.test(l)
      ? "supplier_name"
      : /supplier|lieferant|distribut|importer|inverkehrbringer|applicant|申请/i.test(l)
        ? "supplier_name"
        : null;
    for (const m of l.matchAll(COMPANY_RE)) {
      const name = m[1].replace(/^(name|company|firma|manufacturer|supplier|hersteller|lieferant)\s*[:：]?\s*/i, "").trim();
      if (name.length < 5) continue;
      out.push({ fieldId: role ?? "supplier_name", value: name, display: name, unit: null, raw: m[1], quote: l, scope: "unknown", confidence: role ? 0.7 : 0.45 });
    }
  }
  return dedupe(out);
}

export function extractManufacturingPlace(text: string): ExtractedFact[] {
  const out: ExtractedFact[] = [];
  for (const l of lines(text)) {
    const label = l.match(/address|adresse|anschrift|地址/i);
    if (!label) continue;
    const after = l.slice((label.index ?? 0) + label[0].length).replace(/^[\s:：]+/, "");
    const m = after.match(/(Dongguan|Shenzhen|Huizhou|Changzhou|Ningbo|Xiamen|Guangzhou|Tianjin|Suzhou|Hangzhou|Shanghai|Jiangsu|Guangdong|Zhejiang|Fujian)[^,;]*(?:,\s*[^,;]+){0,2}/i);
    if (!m) continue;
    const place = after.slice(0, (m.index ?? 0) + m[0].length).trim().replace(/[,;]\s*$/, "");
    out.push({ fieldId: "manufacturing_place", value: place, display: place, unit: null, raw: place, quote: l, scope: "unknown", confidence: 0.55 });
  }
  return out.slice(0, 2);
}

function dedupe(facts: ExtractedFact[]): ExtractedFact[] {
  const seen = new Set<string>();
  return facts.filter((f) => {
    const k = `${f.fieldId}|${JSON.stringify(f.value)}|${f.scope}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Run every extractor over one page. */
export function extractAll(text: string): ExtractedFact[] {
  return dedupe([
    ...extractVoltage(text),
    ...extractCapacityEnergy(text),
    ...extractMass(text),
    ...extractTemperature(text),
    ...extractCycleLife(text),
    ...extractChemistry(text),
    ...extractComposition(text),
    ...extractLegislation(text),
    ...extractDisposalAdvice(text),
    ...extractExtinguishing(text),
    ...extractUnNumber(text),
    ...extractModelCodes(text),
    ...extractCompanies(text),
    ...extractManufacturingPlace(text),
  ]);
}

/** Whitespace/punctuation-insensitive check that a quote really appears on the page. */
export function quoteAppears(quote: string, pageText: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[\s　]+/g, "").replace(/[.,;:()[\]{}"'“”‘’|/\\-]/g, "");
  const q = norm(quote);
  if (!q) return false;
  const p = norm(pageText);
  if (p.includes(q)) return true;
  // Tolerate small OCR/LLM drift: 85 % of 6-char shingles must appear.
  if (q.length < 12) return false;
  const shingles: string[] = [];
  for (let i = 0; i + 6 <= q.length; i += 3) shingles.push(q.slice(i, i + 6));
  const hit = shingles.filter((s) => p.includes(s)).length;
  return hit / shingles.length >= 0.85;
}
