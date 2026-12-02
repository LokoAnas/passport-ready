# PassReady

**Supplier PDFs in, EU battery passport out.** Built for Accel AI Innovate Berlin (2 Dec 2026).

A brand that imports e-bike batteries drops in the supplier's safety data sheet, UN 38.3 report and declaration of conformity. Nine NVIDIA Nemotron agents fill the LMT battery passport (Regulation (EU) 2023/1542):
- every value shows its source page and quote;
- errors the supplier shipped are flagged (repealed directive cited, "bury the battery" disposal advice, magnesium instead of manganese, a DoC without 2023/1542);
- a precise request for the missing data is drafted in English, Chinese and German.

Public supplier documents join a shared network. The next brand buying the same pack types the supplier name and one invoice line and starts pre-filled.

## Run it (no keys needed)

```bash
npm install
npm run dataset:fetch      # public PDFs → data/public/
npm run dev                # http://localhost:3000/demo
```

Without keys every service runs in **mock mode**:
- agents use deterministic extractors and rules;
- data lives in `.data/store.json`;
- email is marked sent;
- the registry submission is a labelled mock.

The header badges show what is live.

## On-site checklist (when credentials arrive)

1. `cp .env.example .env.local` and paste what you have:
   - **Nebius:** `NEBIUS_API_KEY` (Token Factory → API keys).
   - **Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
   - **Tavily:** `TAVILY_API_KEY`.
   - **Optional:** `N8N_WEBHOOK_URL`, plus a 24+ char `WEBHOOK_SECRET`.
2. `npm run doctor`
   - Lists models and probes each Nemotron role for JSON output, `json_schema` support and image input.
   - Recommends `LLM_JSON_MODE`.
   - Pings Supabase and the storage bucket, and runs one Tavily search.
   - Fix anything ❌. If a model id moved, the doctor prints the available Nemotron ids.
3. Supabase:
   ```bash
   npx supabase link --project-ref <ref>
   npm run db:push
   ```
   Creates the tables, RLS, the realtime publication and the `passready` bucket. Re-run `npm run doctor`.
4. `npm run record` — runs the full demo story live and writes every LLM response to `data/cassettes/`. That gives the offline safety net: `DEMO_REPLAY=1`.
5. `npm run eval -- --prefill`
   - Reports accuracy and source-page match against `data/labels/`, plus the network pre-fill count, cost and seconds per document.
   - Tune the prompts in `src/agents/reader/prompt.ts` until accuracy is ≥ 90 %.
6. Vercel:
   ```bash
   vercel link
   ```
   Add the same env vars, then set `NEXT_PUBLIC_APP_URL` to the deployment URL so QR codes scan from a phone. Deploy with `vercel --prod`.
   On Vercel the JSON store would live in ephemeral `/tmp`, so use Supabase there.

The labels in `data/labels/` are **drafts** (`"status": "draft"`). Confirm them against the PDFs before quoting accuracy numbers.

## Model providers and benchmark

Agents ask for a role (fast, vision, judge), never a model id. The provider comes from `LLM_PROVIDER`: Nemotron on Nebius Token Factory, Claude or GPT. With `auto`, the first provider that has a key is used, in the order nebius → anthropic → openai.

`npm run bench` runs the same agent tasks on every configured provider plus a rules-only baseline, in parallel, against the hand-labelled PDFs. Results appear on `/benchmarks`:
- **Reader:** label recall and correct source page.
- **Validator judge:** planted errors caught.
- **Chase Writer:** framing and back-translation checks.
- **Curator:** pre-fill matching, including a no-match trap.
- **For every contender:** measured cost and time per passport.

## Architecture

| Layer | What |
| --- | --- |
| `src/domain` | Field catalog (LMT v4, 63 rows, 51 applicable), units, chemistry/CAS, extractors, 11 Validator rules. Pure, unit-tested. |
| `src/agents` | Scout, Intake, Reader, Resolver, Mapper, Validator, Gap Analyst, Chase Writer, Curator. All built on one kit: zod in/out, evidence or nothing, heuristic fallback, telemetry. |
| `src/lib/llm` | Nebius client: json_schema → json_object → prompt negotiation, `<think>` stripping, one repair round, retries, model fallback chain, cache, cassettes, cost per call. |
| `src/orchestrator` | Deterministic state machine: render → intake → read (per page, parallel) → resolve → publish → map → validate → gaps → chase. Loop 1: supplier replies re-enter at the Reader. Loop 2: public facts pre-fill the next brand. |
| `supabase/` | Postgres schema, RLS for three data tiers (network / private / supplier-claimed), append-only audit log, storage bucket. |
| `src/app` | `/demo` split screen, `/brand/[org]/models/[id]` passport workspace, `/network`, `/p/[uid]` public passport (QR target), JSON API under `/api`. |

## Honest limits
- Field definitions follow the LMT v4 list but are marked unverified until checked against the Commission text.
- State of health rows wait for a BMS feed.
- Carbon footprint, due diligence and recycled content are deferred by the Commission. They are shown as such, never invented.
- Registry submission is a mock. The operator stays the legal signer.
