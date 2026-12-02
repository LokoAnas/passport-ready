import type { z } from "zod";

/** Remove reasoning traces some models emit inline. */
export function stripThinking(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
    .replace(/^[\s\S]*?<\/think>/i, "") // unterminated opening tag consumed by the template
    .trim();
}

/** Extract the first balanced JSON object/array, tolerating ```json fences and prose. */
export function extractJson(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const src = fenced ? fenced[1] : text;
  const start = src.search(/[{[]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") stack.push(c === "{" ? "}" : "]");
    else if (c === "}" || c === "]") {
      if (stack.pop() !== c) return null;
      if (stack.length === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

/** Light repairs for common model slips: trailing commas, smart quotes. */
function repairJson(s: string): string {
  return s.replace(/,\s*([}\]])/g, "$1").replace(/[“”]/g, '"');
}

export type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function parseJsonWith<T>(schema: z.ZodType<T>, text: string): ParseResult<T> {
  const cleaned = stripThinking(text);
  const json = extractJson(cleaned);
  if (!json) return { ok: false, error: "No JSON object found in the response." };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    try {
      value = JSON.parse(repairJson(json));
    } catch (e) {
      return { ok: false, error: `Invalid JSON: ${(e as Error).message}` };
    }
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    return { ok: false, error: `Schema validation failed: ${issues.join("; ")}` };
  }
  return { ok: true, data: parsed.data };
}
