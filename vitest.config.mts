import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    // Tests must never hit the network: force mock mode.
    env: { NEBIUS_API_KEY: "", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", LLM_PROVIDER: "auto", TAVILY_API_KEY: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "", PASSREADY_DATA_DIR: ".data/test" },
    testTimeout: 30_000,
  },
});
