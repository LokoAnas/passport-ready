# PassReady

**Supplier PDFs in. EU battery passport out.**

**Live demo:** https://passport-ready-six.vercel.app · **Benchmark:** https://passport-ready-six.vercel.app/benchmarks

---

## The problem

From **18 February 2027**, every battery in an e-bike, e-scooter or other light vehicle sold in the EU needs a digital **battery passport** (Regulation (EU) 2023/1542, Art. 77). No passport, no sale.

The brands and importers who must publish it are stuck:

- **They don't know the fields.** The Commission's guidance (v4, November 2026) lists 71 data points; 59 apply to an LMT battery. Which ones, who owns them and who may see them is nowhere in one place.
- **The data is buried in supplier PDFs.** Safety data sheets, UN 38.3 test reports and declarations of conformity, often in Chinese and English, often scanned, sometimes wrong.
- **Every brand chases the same supplier.** Ten brands buying one pack send ten emails asking for the same numbers.

Today that means spreadsheets, email threads and consultants, again for every new battery model and every supplier change.

## What PassReady does

A brand drops in the supplier's documents. PassReady returns a finished, checked passport:

- **Every value has proof.** Each field shows the document, page and quote it came from, highlighted on the page itself. No quote, no value: a gap, never a guess.
- **Supplier errors are caught.** A repealed directive cited, unsafe "bury the battery" disposal advice, magnesium written for manganese, a declaration that never mentions 2023/1542: all flagged before anything is published.
- **Missing data gets chased.** One precise request goes to the supplier in **English, Chinese and German**. Their reply is read straight back into the passport.
- **One QR code per battery.** A packing list turns the model passport into a public page for every serial number.

## The network effect

PassReady sits between suppliers and brands. Public supplier documents are read once and join a shared network. The next brand buying the same pack types the supplier's name and one invoice line and **starts pre-filled, in about 5 seconds** in our demo.

Suppliers answer once. Each new brand makes the next passport faster and cheaper. Private uploads never leave the brand's own account.

## Try the demo

Open the [live demo](https://passport-ready-six.vercel.app) and click **Run the two-brand demo**:

1. **Brand A** uploads three supplier PDFs. The agents read every page, fill the passport, flag the supplier's mistakes and draft the request for what's missing.
2. **Brand B** buys the same battery pack and starts pre-filled from the network.

The landing page also shows a real passport you can flip through, how the agents work together, and the benchmark numbers.

## Measured, not claimed

We ran the same tasks on 9 real supplier PDFs with 94 hand-labelled values, comparing Nemotron with Claude, GPT and a no-AI baseline. All results are on the [Benchmarks page](https://passport-ready-six.vercel.app/benchmarks).

- **Values found:** Nemotron 3.5 Super VL 71%, same as Claude Opus 5.5 and GPT-6.2 Astra (71%); no-AI rules 53%
- **Scanned, image-only pages:** Nemotron 80%, Claude and GPT 84%, rules 0%
- **Planted supplier errors caught:** 2 of 2 on every model
- **Cost per passport:** Nemotron **$0.10**, Claude $0.35, GPT $0.59: flagship accuracy at a third of the cost

## Responsible by design

- **Evidence or nothing:** a value without a verified quote stays an open gap.
- **Humans stay in charge:** flagged items need review, and any value can be checked against its page, corrected or re-requested. The brand stays the legal signer.
- **Privacy:** only business compliance documents are stored, no consumer personal data. Only documents that are already public join the shared network.
- **Honest gaps:** carbon footprint, due diligence and recycled content are still deferred by the Commission. They are shown as such, never invented.

## How it works

Nine agents, all running on **NVIDIA Nemotron 3.5 Super VL** on **Nebius Token Factory**, work as one pipeline:

| Step | Agents | What they do |
| --- | --- | --- |
| Find & read | Scout, Intake, Reader, Resolver | Find public supplier documents, classify them, read every page (text or image), link them to the right pack |
| Decide & check | Mapper, Validator | One value per field with its source; flag wrong, outdated or unsafe statements |
| Close gaps & share | Gap Analyst, Chase Writer, Curator | List what's missing, write the supplier request, share public documents with the network |

Nemotron reads the page image as well as the text, which is what makes scanned supplier PDFs usable. If no model is available, every agent falls back to deterministic rules, so the app still works.

---

## For developers

```bash
npm install
npm run dataset:fetch   # public supplier PDFs → data/public/
npm run dev             # http://localhost:3000
```

The app runs with no API keys: agents fall back to rules and data is stored in a local JSON file. Copy `.env.example` to `.env.local` to go live:
- **AI:** `NEBIUS_API_KEY`. Claude and GPT keys are optional and used for benchmark comparison.
- **Database:** Supabase keys.
- **Web search:** `TAVILY_API_KEY`.

`npm run doctor` shows which services are live and what to fix.

Useful commands:
- `npm test`, `npm run typecheck`, `npm run lint`
- `npm run bench` runs the model benchmark and saves the results to `/benchmarks`.
- `npm run eval` measures accuracy against the hand-labelled PDFs.

Built with Next.js 16, Supabase and Vercel. The field catalog lives in `src/domain/fields/lmt-v4.ts`, the agents in `src/agents/`, and the pipeline in `src/orchestrator/`.

**Limits:** field definitions follow the LMT v4 list but are marked unverified until checked against the Commission text. State-of-health values wait for a battery-management-system feed. Registry submission is a labelled mock.

Built for Accel AI Innovate Berlin, December 2026.
