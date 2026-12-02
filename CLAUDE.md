@AGENTS.md

# PassReady — notes for Claude Code sessions

Supplier PDFs → EU LMT battery passport (Regulation 2023/1542). One Next.js 16 app; nine agents run as typed steps in a deterministic orchestrator. Product spec: `PassReady Battery Passport Network — Requirements.md`.

## Commands
- `npm run dev` · `npm test` · `npm run typecheck` · `npm run lint` · `npm run build`
- `npm run doctor` — which services are live/mock, and what to fix
- `npm run dataset:fetch` — download the public PDFs in `data/manifest.json`
- `npm run network:seed` (`-- --demo` adds the Brand A → Brand B story) · `npm run record` (same, recording LLM cassettes)
- `npm run eval` (`-- --prefill`) — accuracy vs `data/labels/*.json`

## Layout
- `src/domain/` pure code, no I/O: field catalog (`fields/lmt-v4.ts` is the single source of truth), units, chemistry/CAS, extractors, Validator rules. Unit-tested in `domain.test.ts`.
- `src/agents/<name>/` one folder per agent; all built with `_kit/defineAgent.ts`. Tests with a fake OpenAI client in `agents.test.ts`.
- `src/lib/llm/` Nemotron client (Nebius, OpenAI-compatible): format negotiation, retries, fallback chain, cache, cassettes, telemetry.
- `src/lib/store/` `Store` interface → `MemoryStore` (JSON file, mock mode) or `SupabaseStore`. All data access goes through `repo.ts`.
- `src/orchestrator/pipeline.ts` the state machine; `steps.ts` writes `pipeline_steps` for the live UI.
- `src/app/api/**` route handlers; `src/components/` client UI (polling, no Realtime dependency).

## Rules that keep agents trustworthy (do not break)
1. Evidence or nothing: every fact has document, page and a quote; quotes are verified against the page text. No quote → no value (a gap, never a guess).
2. Deterministic first: numbers, units, chemistry codes, CAS checks, V×Ah≈Wh live in `src/domain`. LLMs read and phrase; code decides.
3. `ctx.llm()` returns `null` on failure and every agent has a heuristic path. The app must work with no API keys.
4. Tiers: only documents with a public `source_url` become `network`; private uploads never cross orgs (`repo.createDocument` and the Curator both enforce it).
5. Cell-level values never fill pack-level fields. Another brand's DoC is evidence, never this brand's DoC.
6. Synthetic things are labelled (MOCK registry, synthetic CSV/reply). Field definitions stay `verified: false` until checked against the Commission v4 text.

## Next.js 16 specifics used here
`cacheComponents` is on: pages pass `params` promises into client components inside `<Suspense>`; GET routes call `await connection()`; background work uses `after()` with `maxDuration`. Route types come from `npx next typegen` (`RouteContext`, `PageProps`).
