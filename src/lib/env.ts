import { z } from "zod";

/**
 * Single source of truth for configuration.
 * Every external service is optional: when its keys are missing the matching
 * `mode` is "mock" and the app degrades to local, deterministic behaviour.
 */
const schema = z.object({
  NEBIUS_API_KEY: z.string().optional().default(""),
  NEBIUS_BASE_URL: z.string().url().default("https://api.tokenfactory.nebius.com/v1/"),
  MODEL_FAST: z.string().default("nvidia/Nemotron-3_5-Lightning"),
  MODEL_VISION: z.string().default("nvidia/Nemotron-3.5-Super-VL"),
  MODEL_JUDGE: z.string().default("nvidia/Nemotron-3-Ultra-550b-a55b"),
  MODEL_FALLBACK: z.string().default("nvidia/nemotron-3-super-120b-a12b"),
  // Claude (Anthropic) and GPT (OpenAI): same agents, same roles, different models.
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  CLAUDE_MODEL_FAST: z.string().default("claude-haiku-5-5"),
  CLAUDE_MODEL_VISION: z.string().default("claude-opus-5-5"),
  CLAUDE_MODEL_JUDGE: z.string().default("claude-opus-5-5"),
  CLAUDE_MODEL_FALLBACK: z.string().default("claude-sonnet-5-5"),
  OPENAI_API_KEY: z.string().optional().default(""),
  OPENAI_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  OPENAI_MODEL_FAST: z.string().default("gpt-6-luna"),
  OPENAI_MODEL_VISION: z.string().default("gpt-6.2-astra"),
  OPENAI_MODEL_JUDGE: z.string().default("gpt-6.2-astra"),
  OPENAI_MODEL_FALLBACK: z.string().default("gpt-6.2-sol"),
  // auto = first provider with a key: nebius → anthropic → openai. Or force one.
  LLM_PROVIDER: z.enum(["auto", "nebius", "anthropic", "openai"]).default("auto"),
  // Nemotron model profile: "tiered" (Lightning / Super VL / Ultra by role) or "super_vl"
  // (every agent on Nemotron 3.5 Super VL, the NVIDIA side-challenge model).
  LLM_PROFILE: z.enum(["tiered", "super_vl"]).default("tiered"),
  LLM_JSON_MODE: z.enum(["auto", "json_schema", "json_object", "prompt"]).default("auto"),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(90_000),
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).max(6).default(3),

  NEXT_PUBLIC_SUPABASE_URL: z.string().optional().default(""),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional().default(""),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(""),
  SUPABASE_STORAGE_BUCKET: z.string().default("passready"),

  TAVILY_API_KEY: z.string().optional().default(""),
  N8N_WEBHOOK_URL: z.string().optional().default(""),
  WEBHOOK_SECRET: z.string().optional().default(""),

  NEXT_PUBLIC_APP_URL: z.string().default("http://localhost:3000"),
  DEMO_REPLAY: z.string().optional().default("0"),
  RECORD_CASSETTES: z.string().optional().default("0"),
  PASSREADY_DATA_DIR: z.string().optional().default(""),
  // Required to start a benchmark run from the (public) UI. Unset = read-only benchmarks page.
  BENCHMARK_TOKEN: z.string().optional().default(""),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

/** Test hook: re-read process.env. */
export function resetEnvCache() {
  cached = null;
}

const truthy = (v: string) => v === "1" || v.toLowerCase() === "true";

export type ServiceMode = "live" | "mock";
export type ProviderId = "nebius" | "anthropic" | "openai";
export const PROVIDER_ORDER: ProviderId[] = ["nebius", "anthropic", "openai"];

export function providerKey(e: Env, p: ProviderId): string {
  return { nebius: e.NEBIUS_API_KEY, anthropic: e.ANTHROPIC_API_KEY, openai: e.OPENAI_API_KEY }[p];
}

/** The provider agents use by default: the forced one if it has a key, else the first with a key. */
export function defaultProvider(e: Env = env()): ProviderId | null {
  if (e.LLM_PROVIDER !== "auto") return providerKey(e, e.LLM_PROVIDER) ? e.LLM_PROVIDER : null;
  return PROVIDER_ORDER.find((p) => providerKey(e, p)) ?? null;
}

export function modes() {
  const e = env();
  return {
    llm: (defaultProvider(e) ? "live" : "mock") as ServiceMode,
    llmProvider: defaultProvider(e),
    llmProviders: PROVIDER_ORDER.filter((p) => providerKey(e, p)),
    db: (e.NEXT_PUBLIC_SUPABASE_URL && e.SUPABASE_SERVICE_ROLE_KEY ? "live" : "mock") as ServiceMode,
    search: (e.TAVILY_API_KEY ? "live" : "mock") as ServiceMode,
    email: (e.N8N_WEBHOOK_URL ? "live" : "mock") as ServiceMode,
    demoReplay: truthy(e.DEMO_REPLAY),
    recordCassettes: truthy(e.RECORD_CASSETTES),
  };
}
