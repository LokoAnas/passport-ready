import { describe, expect, it } from "vitest";
import { parseLocaleNumber, parseQuantity, parseTemperatureRange, normaliseNumeric } from "./units";
import { compositionNameIssue, deriveCrms, detectChemistry, isValidCas, normaliseChemistry } from "./chemistry";
import { extractAll, extractComposition, extractDisposalAdvice, extractLegislation, quoteAppears } from "./extract";
import { APPLICABLE_FIELDS, LMT_FIELDS, catalogCounts, fieldsForDocType } from "./fields/lmt-v4";
import { runRules, type RuleContext } from "./rules";
import type { FactRow } from "./types";

describe("units", () => {
  it("parses EN and DE numbers", () => {
    expect(parseLocaleNumber("16,0")).toBe(16);
    expect(parseLocaleNumber("1.234,5")).toBe(1234.5);
    expect(parseLocaleNumber("1,234.5")).toBe(1234.5);
    expect(parseLocaleNumber("3.6")).toBe(3.6);
    expect(parseLocaleNumber("−20")).toBe(-20);
  });
  it("parses quantities with prefixes", () => {
    expect(parseQuantity("36V 16Ah 576Wh", "Wh")).toMatchObject({ value: 576, unit: "Wh" });
    expect(parseQuantity("Capacity: 4900 mAh")).toMatchObject({ value: 4.9, unit: "Ah" });
    expect(parseQuantity("Gewicht: 2,9 kg")).toMatchObject({ value: 2.9, unit: "kg" });
    expect(parseQuantity("mass 3450 g")).toMatchObject({ value: 3.45, unit: "kg" });
  });
  it("parses temperature ranges", () => {
    expect(parseTemperatureRange("Storage: -20 ~ 60 °C")).toMatchObject({ min: -20, max: 60 });
    expect(parseTemperatureRange("Lagertemperatur von -10 bis 40 °C")).toMatchObject({ min: -10, max: 40 });
    expect(parseTemperatureRange("储存温度 0℃~45℃")).toMatchObject({ min: 0, max: 45 });
  });
  it("normalises LLM values against the expected unit", () => {
    expect(normaliseNumeric("16,0 Ah", null, "Ah")).toEqual({ value: 16, unit: "Ah" });
    expect(normaliseNumeric(4900, "mAh", "Ah")).toEqual({ value: 4.9, unit: "Ah" });
    expect(normaliseNumeric("36", "V", "V")).toEqual({ value: 36, unit: "V" });
    expect(normaliseNumeric("12 Wh", null, "Ah")).toBeNull();
  });
});

describe("chemistry", () => {
  it("detects chemistries in EN/DE/ZH", () => {
    expect(detectChemistry("Lithium Nickel Manganese Cobalt Oxide")).toContain("NMC");
    expect(detectChemistry("LiFePO4 cells")).toContain("LFP");
    expect(normaliseChemistry("NCM811")).toBe("NMC");
    expect(normaliseChemistry("三元锂")).toBe("NMC");
  });
  it("validates CAS check digits", () => {
    expect(isValidCas("7439-96-5")).toBe(true);
    expect(isValidCas("7439-96-4")).toBe(false);
  });
  it("catches Magnesium where manganese is meant", () => {
    expect(compositionNameIssue({ name: "Magnesium", cas: "7439-96-5", pctMin: 1, pctMax: 5 }, "NMC")).toMatch(/Manganese/);
    expect(compositionNameIssue({ name: "Magnesium", cas: null, pctMin: 1, pctMax: 5 }, "NMC")).toMatch(/manganese/);
    expect(compositionNameIssue({ name: "Manganese", cas: "7439-96-5", pctMin: 1, pctMax: 5 }, "NMC")).toBeNull();
  });
  it("derives CRMs", () => {
    expect(deriveCrms([{ name: "Graphite", cas: "7782-42-5", pctMin: 10, pctMax: 20 }], "NMC")).toEqual(
      expect.arrayContaining(["Cobalt", "Lithium", "Natural graphite", "Nickel (battery grade)", "Manganese (battery grade)"]),
    );
  });
});

describe("extractors", () => {
  const sds = [
    "Product: Li-ion battery pack 36V 16Ah 576Wh",
    "Model: ZZ3611005-B",
    "Manufacturer: Dongguan Greenway Battery Co., Ltd.",
    "Lithium nickel manganese cobalt oxide 182442-95-1 20-50%",
    "Graphite 7782-42-5 10-30%",
    "Storage temperature: -20 ~ 45 °C",
    "Suitable extinguishing media:",
    "Water, CO2, dry powder",
    "Disposal: the battery may be buried in a landfill",
    "Regulatory: OSHA 29 CFR 1910.1200",
    "Weight: 3.2 kg",
  ].join("\n");

  it("finds the core pack values with quotes", () => {
    const facts = extractAll(sds);
    const by = (id: string) => facts.filter((f) => f.fieldId === id);
    expect(by("rated_capacity")[0]).toMatchObject({ value: 16, scope: "pack" });
    expect(by("rated_energy")[0]).toMatchObject({ value: 576 });
    expect(by("nominal_voltage")[0]).toMatchObject({ value: 36 });
    expect(by("battery_mass")[0]).toMatchObject({ value: 3.2 });
    expect(by("battery_model")[0]).toMatchObject({ value: "ZZ3611005-B" });
    expect(by("battery_chemistry")[0]).toMatchObject({ value: "NMC" });
    expect(by("temperature_range_idle")[0].value).toEqual({ min: -20, max: 45 });
    expect(by("extinguishing_agent")[0].value).toEqual(["water", "CO2", "dry powder"]);
    for (const f of facts) expect(quoteAppears(f.quote, sds)).toBe(true);
  });
  it("parses composition rows", () => {
    const c = extractComposition("Lithium nickel manganese cobalt oxide 182442-95-1 20-50%");
    expect(c[0].value).toMatchObject({ cas: "182442-95-1", pctMin: 20, pctMax: 50 });
  });
  it("flags disposal advice and legislation", () => {
    expect(extractDisposalAdvice(sds)).toHaveLength(1);
    expect(extractLegislation("gemäß Richtlinie 2006/66/EG").map((f) => f.value)).toContain("2006/66/EC (repealed Battery Directive)");
  });
  it("tolerates whitespace drift in quotes", () => {
    expect(quoteAppears("36V  16Ah  576 Wh", "Product: Li-ion battery pack 36V 16Ah 576Wh")).toBe(true);
    expect(quoteAppears("48V 20Ah", "Product: Li-ion battery pack 36V 16Ah 576Wh")).toBe(false);
  });
});

describe("catalog", () => {
  it("has unique ids and rows sorted sensibly", () => {
    const ids = LMT_FIELDS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    const c = catalogCounts();
    expect(c.applicable).toBe(APPLICABLE_FIELDS.length);
    expect(c.stateOfHealth).toBe(9); // v4 rows 62–66 and 68–71
    expect(c.total).toBe(c.mandatory + c.conditional + c.deferred + c.na);
  });
  it("routes SDS fields to the Reader", () => {
    const ids = fieldsForDocType("sds").map((f) => f.id);
    expect(ids).toContain("extinguishing_agent");
    expect(ids).not.toContain("remaining_capacity");
  });
});

describe("rules", () => {
  const fact = (p: Partial<FactRow>): FactRow => ({
    id: Math.random().toString(36).slice(2),
    document_id: "d1",
    page_no: 1,
    field_id: "x",
    value: null,
    display: "",
    unit: null,
    raw: "",
    quote: "q",
    quote_verified: true,
    scope: "pack",
    confidence: 0.8,
    extractor: "heuristic",
    agent_run_id: null,
    created_at: "",
    ...p,
  });

  it("raises the Appendix flags", () => {
    const facts = [
      fact({ field_id: "disposal_advice", value: "bury" }),
      fact({ field_id: "cited_legislation", value: "US OSHA 29 CFR 1910.1200" }),
      fact({ document_id: "d2", field_id: "cited_legislation", value: "2006/66/EC (repealed Battery Directive)" }),
      fact({ document_id: "d2", field_id: "composition_entry", value: { name: "Magnesium", cas: null, pctMin: 1, pctMax: 5 } }),
      fact({ document_id: "d3", field_id: "cited_legislation", value: "EN 15194" }),
      fact({ id: "e1", field_id: "rated_energy", value: 500, display: "500 Wh" }),
      fact({ id: "v1", field_id: "nominal_voltage", value: 36, display: "36 V" }),
    ];
    const ctx: RuleContext = {
      documents: [
        { id: "d1", title: "SDS A", doc_type: "sds" },
        { id: "d2", title: "SDS B", doc_type: "sds" },
        { id: "d3", title: "DoC", doc_type: "doc" },
      ],
      facts,
      fields: [
        { fieldId: "battery_chemistry", value: "NMC", display: "NMC", factId: null, sourceFactIds: [] },
        { fieldId: "nominal_voltage", value: 36, display: "36 V", factId: "v1", sourceFactIds: ["v1"] },
        { fieldId: "rated_capacity", value: 16, display: "16 Ah", factId: null, sourceFactIds: [] },
      ],
    };
    const ids = runRules(ctx).map((f) => f.rule_id);
    expect(ids).toEqual(expect.arrayContaining(["R001", "R002", "R003", "R004", "R005", "R007"]));
    expect(runRules(ctx)[0].severity).toBe("critical");
  });
});
