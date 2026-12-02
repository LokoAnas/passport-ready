/** Load .env.local / .env for scripts (Next.js does this itself for the app). */
import { config } from "dotenv";
import path from "node:path";

for (const f of [".env.local", ".env"]) config({ path: path.resolve(process.cwd(), f), quiet: true });
