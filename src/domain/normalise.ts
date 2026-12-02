/**
 * Turn any raw value (LLM string, regex match, supplier reply) into the catalog's
 * canonical value for that field. Returns null when the value cannot be trusted.
 */
import { normaliseChemistry, type CompositionEntry } from "./chemistry";
import { AUX_FIELDS, getField, type AuxFieldId } from "./fields/lmt-v4";
import { formatQuantity, normaliseNumeric, parseLocaleNumber, parseTemperatureRange } from "./units";

export interface Normalised {
  value: unknown;
  display: string;
  unit: string | null;
}

export function normaliseFactValue(fieldId: string, value: unknown, unitHint: string | null): Normalised | null {
  if (value === null || value === undefined || value === "") return null;
  const def = getField(fieldId);
  const aux = AUX_FIELDS[fieldId as AuxFieldId];
  const expectedUnit = def?.unit ?? aux?.unit;
  const valueType = def?.valueType ?? (expectedUnit ? "number" : fieldId === "composition_entry" ? "composition" : "text");

  switch (valueType) {
    case "number": {
      const n = normaliseNumeric(value, unitHint, expectedUnit);
      if (!n) return null;
      return { value: n.value, display: formatQuantity(n.value, n.unit), unit: n.unit };
    }
    case "range": {
      if (typeof value === "object" && value && "min" in value && "max" in value) {
        const v = value as { min: unknown; max: unknown };
        const min = typeof v.min === "number" ? v.min : parseLocaleNumber(String(v.min));
        const max = typeof v.max === "number" ? v.max : parseLocaleNumber(String(v.max));
        if (min === null || max === null) return null;
        return { value: { min, max }, display: `${min} … ${max} ${expectedUnit ?? ""}`.trim(), unit: expectedUnit ?? null };
      }
      const s = String(value);
      const r = parseTemperatureRange(/°|℃/.test(s) ? s : `${s} °C`);
      if (!r) return null;
      return { value: { min: r.min, max: r.max }, display: `${r.min} … ${r.max} °C`, unit: "°C" };
    }
    case "enum": {
      if (fieldId === "battery_chemistry") {
        const c = normaliseChemistry(String(value));
        return c ? { value: c, display: c, unit: null } : null;
      }
      return { value: String(value).trim(), display: String(value).trim(), unit: null };
    }
    case "list": {
      const items = Array.isArray(value)
        ? value.map(String)
        : String(value)
            .split(/[,;\n]|\band\b|、|，/)
            .map((s) => s.trim());
      const clean = [...new Set(items.filter(Boolean))];
      return clean.length ? { value: clean, display: clean.join(", "), unit: null } : null;
    }
    case "composition": {
      const v = value as Partial<CompositionEntry>;
      if (typeof v !== "object" || !v?.name) return null;
      const entry: CompositionEntry = {
        name: String(v.name).trim(),
        cas: v.cas ? String(v.cas).trim() : null,
        pctMin: v.pctMin === undefined || v.pctMin === null ? null : Number(v.pctMin),
        pctMax: v.pctMax === undefined || v.pctMax === null ? null : Number(v.pctMax),
      };
      const pct = entry.pctMin === null ? "" : entry.pctMin === entry.pctMax ? ` ${entry.pctMax}%` : ` ${entry.pctMin}–${entry.pctMax}%`;
      return { value: entry, display: `${entry.name}${entry.cas ? ` (CAS ${entry.cas})` : ""}${pct}`, unit: null };
    }
    case "date": {
      const s = String(value).trim();
      const m = s.match(/(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?/) ?? s.match(/(\d{1,2})[./](\d{4})/);
      if (!m) return { value: s, display: s, unit: null };
      return { value: s, display: s, unit: null };
    }
    default: {
      const s = typeof value === "string" ? value.trim() : JSON.stringify(value);
      return s ? { value: s, display: s.length > 300 ? `${s.slice(0, 297)}…` : s, unit: null } : null;
    }
  }
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.01;
  return JSON.stringify(a).toLowerCase() === JSON.stringify(b).toLowerCase();
}
