# PassReady — gaps to close

What PassReady still lacks, as a product and as a business, measured against the Battery Regulation and the Commission's guidance as of **3 December 2026**.

- **Legal source:** [`docs/battery-regulation-2023-1542.md`](battery-regulation-2023-1542.md) (consolidated text, including the 2025 and 2026 amendments).
- **Source labels:** each gap says where its source stands.
  - **Law:** read in the regulation text.
  - **Guidance:** Commission guidance, non-binding (guidance v4 PDF, FAQ, registry user and API guides, all read in full).
  - **To verify:** comes from secondary summaries; check against the original document.
- **Updated 3 Dec 2026** after a source check of every "to verify" claim. Corrected items are marked *(corrected)*.

## The short version

1. **The obligation is real and fixed.** From **18 February 2027**, every LMT battery placed on the EU market needs a passport, at any capacity (Art. 77(1)). No adopted law or open proposal moves this date: the Council's Omnibus VIII mandate (doc. 11147/26) leaves Art. 77 untouched and keeps the QR code from 18 Feb 2027. Omnibus VIII does change LMT removability to module level, which affects the dismantling information (data point 48), not the date.
2. **The field list now follows guidance v4** *(corrected)*. The catalog covers all 71 data points (59 to fill for LMT, 12 not), but no row has yet been checked by a person against the PDF.
3. **The demo is not a real passport yet.** Four things are missing:
   - a standard battery identifier;
   - a machine-readable passport in the standard format;
   - controlled access for the restricted fields;
   - a real registry upload.
4. **The network model may conflict with the law.** Art. 78(d) forbids a service provider from re-using passport data beyond the service it was hired for. The network must run on public supplier documents only, never on one brand's passport data. It needs legal review before we pitch it.
5. **The business is unvalidated.** We have not yet established who actually buys (brand, supplier or consultant), how big the segment without passport tooling is, or what the price is.

---

## Part 1 — Product gaps against the law

Priority: **P0** blocks a real pilot · **P1** needed before the first paying customer · **P2** needed at scale.

### P1 — Field catalog: synced to guidance v4, human check still open *(corrected)*
- **Guidance:** *Digital Batteries Passport – data points by category*, version 4 (19 Nov 2026; [PDF](https://single-market-economy.ec.europa.eu/document/download/cd1e5e6c-4a4a-4b99-995a-49eb6916187e_en?filename=Digital%20Batteries%20Passport%20-%20data%20point%20by%20category.pdf)). The PDF's URL stays the same across versions, so re-check it when a new version is announced.
  - **Version history:** v4 calls its predecessor "version 3"; the file it replaced was labelled 3.2 (19 Oct 2026).
  - **Structure:** 71 data points. Rows 1–2 cite Art. 77(3), rows 3–15 Annex VI Part A, and rows 16–71 Annex XIII.
  - **For LMT:** **59 to fill** (48 mandatory, 11 conditional) and **12 not to fill** (16, 17–23, 25, 33, 45, 61).
  - **v4 changes:**
    - 8: "Town" became "Locality";
    - 12: free text allowed;
    - 17–23 and 45: dates made precise;
    - 43 and 47–50: web links plus a field on their integrity.
  - **Unlisted change:** v4 also moved data point 19 (due diligence) to 18 Aug 2028 without listing it.
- **Done (3 Dec 2026):** [`src/domain/fields/lmt-v4.ts`](../src/domain/fields/lmt-v4.ts) now has 73 entries covering all 71 rows (rows 7 and 38 have two entries each).
  - **Added the 9 missing rows:** 52, 54, 56, 58, 60 and 68–71.
  - **Renumbered:** rows 6–9 and the minimum/nominal voltages (26/27).
  - **Row 38:** split into separate cell and pack resistance.
  - **Row 42:** now the conditional Cd/Pb symbol.
  - **Row 51:** now "same as data point 11", copied by the Mapper.
  - **Notes:** corrected the stale field notes.
  - **README:** now says "71 data points; 59 apply to an LMT battery".
- **Still to do:**
  - **Human check:** a person compares each row with the PDF and sets `verified: true`. The type now allows it. Start with rows 31–32 and 57–58, where the PDF table extracted messily.
  - **Integrity values:** store one (a hash) next to each linked document (rows 43, 47–50).
  - **Pitch deck:** the problem slide still says "51 of the 63 data points".
  - **Demo data:** re-seed it so stored passports include the new rows.

### P0 — The battery identifier is not standard
- **Law:** Art. 77(3) requires the QR code and the unique identifier to follow ISO/IEC 15459-1 to -6 or an equivalent. These standards need an issuing-agency prefix (for example GS1), so the identifier is globally unique and traceable to an issuer.
- **App today:** `PR-` plus 10 characters of a SHA-256 hash ([`src/app/api/models/[id]/batteries/route.ts`](../src/app/api/models/%5Bid%5D/batteries/route.ts)). That is fine for a demo, but it does not comply.
- **To do:**
  - Let the operator bring their own issuing-agency prefix (GS1 company prefix or similar).
  - Build identifiers per ISO/IEC 15459 and the identifier standard EN 18219.
  - Encode the QR code according to Annex VI Part C and EN 18220.

### P0 — No machine-readable passport in a standard format
- **Law:** under Art. 77(5) the data must be:
  - based on open standards;
  - interoperable;
  - machine-readable, structured and searchable;
  - transferable "without vendor lock-in".

  Art. 78(a) requires full interoperability with other EU product passports.
- **Confirmed** *(corrected)*: at upload the registry fetches the passport **as JSON from the identifier's URL**. If the passport can't be reached, the upload fails with `UPI_NOT_RESOLVABLE` (Implementing Reg. (EU) 2026/1778 Art. 8(7); Commission API guide). The Commission's Semantic Data Guide (30 Oct 2026) publishes battery JSON Schema and SHACL shapes, including an LMT sub-group.
- **Format:** no data format is mandatory in law. JSON-LD is optional. The ESPR passport standards (EN 18216, EN 18219–18223) give presumption of conformity under ESPR, not under the Battery Regulation.
- **App today:** `/p/[uid]` is an HTML page, and `/api/public/[uid]` returns our own JSON shape. Neither follows a standard data model.
- **To do:**
  - Make the **Commission's battery JSON schema (LMT sub-group)** the primary export.
  - Serve it over HTTPS at each battery's identifier URL.
  - Keep a versioned JSON per battery.
  - Offer Battery Pass / DIN DKE SPEC 99100 as an optional mapping.

### P0 — Restricted fields: no access control, and the demo exposes them
- **Law:** Art. 77(2) and Annex XIII define three access levels:
  1. **Public:** model data, materials, performance, declaration of conformity, labels.
  2. **Legitimate interest** (repairers, remanufacturers, second-life operators, recyclers, buyers) and the Commission: detailed composition, part numbers, dismantling and safety information, plus per-battery performance and state of health.
  3. **Notified bodies, market surveillance authorities and the Commission only:** **test reports proving compliance**, such as UN 38.3.

  Art. 78(f) limits who can enter or change data.
- **Access-rights act (Art. 77(9))** *(corrected)*: the act was due 18 Aug 2026 and is still a draft. It was consulted on Have Your Say (initiative 16473, 19 Oct–16 Nov 2026). Planned adoption is "Q4 2026" according to the Commission, or Jan 2027 according to one source. No committee vote date is public, and the earlier "Ares(2026)9814179" number could not be found.
  - **Who sees what, per the draft** *(secondary sources)*:
    - point 2(b) spare-part information also goes to the **battery purchaser**;
    - point 2(d) safety information may be public;
    - point 3 test reports are for authorities only;
    - point 4 per-battery data goes to the purchaser and anyone acting for them.
  - **The draft sets no authentication method,** so role checks must be designed against the standards EN 18239 and EN 18246.
- **App today:**
  - `/api/public/[uid]` correctly returns only public fields and says the others are restricted.
  - But there is no way for a legitimate-interest party or an authority to log in and see more.
  - `/api/showcase` and the landing-page passport return **every field, including restricted ones**, with their values. That is acceptable for demo data built from public documents, but not for real customer data.
  - The evidence viewer shows document pages. For test reports, that is authority-only material.
- **To do:**
  - Gate the showcase so it shows restricted fields only for demo organisations.
  - Hide source pages of authority-only documents in any public view.
  - Plan role-based access (authority, legitimate interest) that follows the Art. 77(9) act once adopted.

### P1 — The registry upload is a mock
- **Law:** under Art. 77(10) the operator must upload the unique identifier to the EU passport registry (set up under ESPR Art. 13).
- **Confirmed** *(corrected; Implementing Reg. (EU) 2026/1778, Commission user and API guides)*:
  - **Legal basis:** ESPR Art. 13(5). The regulation was published 17 Jul 2026 and has been in force since 6 Aug 2026. The registry has been live since 20 Jul 2026.
  - **Granularity:** one entry per individual battery, not per model.
  - **Operator verification:** with eIDAS (qualified electronic seal or attestation), valid for up to 3 years (Art. 4).
  - **Upload channels:**
    - the **web form takes one passport at a time**;
    - **file upload** takes 1–100 passports as JSON or XML (up to 1 GB);
    - the **API** takes 1–100 per call, with a task ID and an idempotency key, and is all-or-nothing.
  - **Model and batch identifiers are legally required where they exist** (Art. 8(4)), even though the form marks them optional.
  - **Proof of registration:** downloadable for 90 days and can be regenerated.
  - **Customs:** the registration identifier for a battery does not go in the customs declaration (FAQ Q4.1).
  - **Uploading on an operator's behalf is legal** (Arts. 8(2) and 19(4)) if the third party is itself verified. No guide yet describes a flow for it.
- **Unverified:** whether battery uploads work today.
  - The user guide of 16 Sep 2026 said they were unavailable because the battery data catalogue wasn't defined.
  - The 30 Oct technical guidance already ships LMT battery shapes.
  - Only a test with a real registry account settles this.
- **App today:** [`src/app/api/registry/submit/route.ts`](../src/app/api/registry/submit/route.ts) is a labelled mock.
- **To do:**
  - Read the registry user guide and confirm the points above.
  - Prepare batch JSON in the registry format, handle errors per battery, and store the registration identifier and proof (downloadable for 90 days).
  - Help customers get eIDAS-verified early.

### P1 — Per-battery data from the battery management system
- **Law:**
  - Annex XIII point 4 requires, per battery: performance and durability values, state of health, status (original, repurposed, re-used, remanufactured, waste), cycle count, negative events such as accidents, and operating temperature and state of charge.
  - Art. 14 has required LMT battery management systems to hold the state-of-health parameters since **18 Aug 2024**.
- **App today:** these fields are modelled (`state_of_health`, `per_unit`) but have no data source. Supplier PDFs cannot supply them.
- **To do:**
  - Design a data feed from the battery management system or the manufacturer (API or CSV upload).
  - Define who updates it and how often.
  - Show "awaiting data" honestly until a feed exists.

### P1 — Battery life-cycle events
- **Law:**
  - Under Art. 77(7), a battery that is prepared for re-use, repurposed or remanufactured gets a **new passport linked to the original**, and responsibility moves to the new operator.
  - When a battery becomes waste, responsibility moves to the producer or a producer responsibility organisation.
  - Under Art. 77(8), the passport ceases to exist after recycling.
  - Under Art. 13(9), changed batteries need new labels.
- **App today:** no status changes, no linking of passports, no hand-over of responsibility.
- **To do:** add status changes, passport linking, and transfer of the passport to a new operator. This is also an expansion path into second-life batteries.

### P1 — Availability, integrity and security of the data
- **Law:** Art. 78 requires:
  - (c) storage by the responsible operator or someone it has authorised;
  - (e) the passport stays available **after the operator ceases to exist**;
  - (g) data authentication, reliability and integrity;
  - (h) high security, privacy and fraud prevention.

  The standards on access rights and integrity (EN 18239 and EN 18246) were published by CEN in Sept 2026 per one secondary source. Their citation in the Official Journal is unconfirmed.
- **Integrity is now a data requirement** *(corrected)*, not just good practice: the registry stores a hash per passport version (Implementing Reg. 2026/1778 Art. 8(9)(d)), and v4 adds integrity fields to data points 43 and 47–50.
- **App today:**
  - Hosting is a hackathon project (Vercel plus Supabase), with no long-term guarantee.
  - Passports are not signed or versioned; there is an audit log, but no way to prove a passport is untampered.
- **To do:**
  - Run production on production infrastructure with an EU region and backups.
  - Write a continuity plan (data escrow or hand-over if PassReady or the customer stops trading).
  - Hash and sign each passport version.

### P1 — QR code on the physical battery
- **Law:** from 18 Feb 2027 the QR code must be printed or engraved on the battery: visibly, legibly and indelibly. Only if that is impossible may it go on the packaging and accompanying documents (Art. 13(6)–(7)).
- **App today:** QR codes are generated per battery. There is no label output or printing guidance.
- **To do:** produce print-ready label files (size, error-correction level, placement guidance) and a batch export for the factory.

### P2 — Fields that become due later
- **Law / guidance** *(corrected)*:
  - **Carbon footprint (data points 17–18):** not to be filled until an implementing act sets the format.
  - **Due diligence:** two dates, and both are right.
    - The **obligation** starts **18 Aug 2027** (Art. 48, amended by Reg. 2025/1561), for companies above €40 m turnover (Art. 47).
    - The **passport field** (data point 19) is required from **18 Aug 2028** per guidance v4. FAQ Q7.3 still says Aug 2027, so the two Commission documents conflict.
  - **Recycled content (20–23):** applies "as envisaged by Art. 8".
- **App today:** these fields are deferred, and the notes now say this.
- **To do:** alert customers when a field becomes due, and watch for a FAQ update on data point 19.

### P1 — Field states: what may be empty, and what blocks selling *(new)*
- **Law / guidance:** on 18 Feb 2027 an empty field is legal only in three cases:
  - **The government deferred it:** v4 says not to fill it yet. That covers carbon footprint (17–18, waiting for an implementing act), due diligence (19, 18 Aug 2028), recycled content (20–23, per Art. 8) and instructions for use (45, pending Omnibus VIII). Annex XIII can also gain fields later by delegated act (Art. 77(2)).
  - **It fills during use:** cycles, negative events, operating conditions and the state-of-charge record (68–71). State-of-health values (62–66) and status (67) change over the battery's life, and FAQ Q8.7 lets offline e-bike batteries be updated at servicing.
  - **It doesn't apply:** "if applicable" fields such as the Cd/Pb symbol (42) or the warranty (35).

  A mandatory field that is empty because the brand or supplier didn't deliver is **not** allowed. The passport must be "accurate, complete and up to date" at placing on the market (Art. 77(4)), so the battery shouldn't be sold.
- **What PassReady should show:** every field in one of five states.

  | State | Meaning | In the app today |
  |---|---|---|
  | Required now | Must have a value before the battery is sold | ✅ `mandatory` in the catalog, `filled` / `gap` / `flagged` on the passport |
  | Due later (with date) | Deferred by the Commission; becomes required on a date | ⚠️ Partial: `deferred` exists, but the date is only free text in `statusNote`. There is no machine-readable date and no reminder. |
  | Filled during use | Empty at sale; filled or updated from BMS, service or status changes | ⚠️ Partial: `awaiting_bms` exists, but it doesn't separate fields required at sale (62–66) from "once in use" ones (68–71). There is no way to update a passport after sale. |
  | Not applicable | Doesn't apply to this battery | ⚠️ Partial: `na` exists at catalog level only. The brand can't mark a conditional field (e.g. no Cd/Pb) as "doesn't apply", so it shows as a gap. |
  | Missing, blocks selling | Required now and empty | ❌ Missing: `gap` exists, but nothing stops publishing. The mock registry submit blocks only on critical or error **flags**, not on empty mandatory fields. |
- **To do:**
  - Add a machine-readable `dueFrom` date (or "awaiting act") to deferred catalog rows. Show a countdown and send a reminder before each date.
  - Add an `atPlacing` vs `inUse` marker to dynamic rows, and an update flow for sold batteries (BMS feed, service visit, status change).
  - Let the brand mark conditional fields "not applicable" with a reason, stored in the audit log.
  - Block registry submission and public publishing while any required-now field is empty, and list the blockers ("3 fields stop you from selling").
- **Selling point:** "We tell you exactly which gaps stop you from selling, and we remind you when government fields become due."

### P1 — Per-battery values needed on day one *(new)*
- **Guidance:** per FAQ Q4.2 and Q8.6, data points **51–60 and 67 must be filled when the battery is placed on the market**. Data points 68–71 (cycles, negative events, operating conditions, state-of-charge record) can stay empty until the battery is in use.
- **Gap:** supplier PDFs rarely contain per-serial values for capacity fade, power fade, resistance increase or lifetime in years (52–60).
- **To do:**
  - Add an end-of-line data request to the supplier: a CSV per serial number, delivered with the packing list.
  - Show which rows will be "0 % fade when new" values, and get the supplier's confirmation for each.
- **Other useful FAQ answers:**
  - **Q8.7:** offline e-bike batteries can be updated when brought in for servicing.
  - **Q8.5:** state-of-health data apply only where there is a battery management system.
  - **Q7.7:** detailed composition may use a 1 % or 0.1 % threshold, but a bare "LFP" is not enough.

### P2 — Declaration of conformity and responsibility per brand
- **Law:**
  - Art. 18 requires a declaration of conformity from the operator itself.
  - *(corrected)* Responsibility per the FAQ *(guidance)*:
    - **Q2.3:** a vehicle maker that adds the battery management system is responsible; one that only installs a finished battery is not.
    - **Q2.5:** an EU firm assembling imported packs and a battery management system is responsible.
    - **Q3.5:** the importer of a finished product with a battery fitted (for example an e-bike) is responsible.
    - **Q3.1:** the finished battery includes the battery management system.
  - FAQ Q3.4 calls DIY kits only "a limited exception" for cells or modules ready for the end user with common tools. It does not mention e-bike conversion kits, which remain a gray area.
- **App today:**
  - Rule 5 already blocks using another brand's declaration as this brand's own.
  - There is no step that works out who the responsible operator is.
- **To do:** add a short onboarding question set (who assembles, who adds the battery management system, imported or EU-made, kit or finished pack) that names the responsible operator.

---

## Part 2 — Business model gaps

### B1 — The network versus Art. 78(d) (highest risk)
- **Law:** operators that store or process passport data on behalf of the responsible operator "shall not be allowed to sell, re-use or process such data … beyond what is necessary" for that service (Art. 78(d)).
- **Risk:** "Brand B starts pre-filled" reads as re-using data from Brand A's passport. As built, the network uses **public supplier documents** (public safety data sheets, test summaries), which is different. But the line must be strict and provable.
- **To do:**
  - Never pre-fill from another brand's passport data or private uploads (rules 4 and 5 in `CLAUDE.md` already say this; add a test that proves it).
  - Store network data separately from passport data.
  - Consider a supplier-owned model: the supplier publishes its pack data and licenses it to its customers. That makes the supplier the data owner and removes the question.
  - **Get a legal opinion before pitching the network to customers or investors.**

### B2 — Is the target segment real?
- **Risk:** most mid-range and premium e-bikes use drive-system batteries from Bosch, Shimano, Yamaha or Brose. Those makers will issue passports themselves.
- **Assumed segment:**
  - direct-to-consumer e-bike brands;
  - e-scooter importers;
  - cargo-bike makers;
  - conversion-kit sellers;
  - small EU pack assemblers buying from Asian cell or pack makers.
- **To do:** in 10 interviews, confirm who owns the passport job, how they solve it today, and whether their supplier will do it for them. Kill criterion: if most say "our supplier handles it", pivot to selling to suppliers or consultants.

### B3 — Who pays, and how much
- **Open questions:**
  - Who pays: the brand per model, the supplier per pack (shared across its customers), or consultants and test labs as resellers?
  - The price per battery model per year is still a placeholder ("€X").
- **To do:**
  - Test both payment directions in interviews.
  - Price-test one number ("€X per model per year") rather than asking open questions.
  - Our AI cost is about $0.10 per passport, so price on value and liability, not on cost.

### B4 — Liability
- **Law:** the operator placing the battery on the market stays responsible, even with a written authorisation (Art. 77(4); FAQ Q2.1 *(guidance)*). In Germany, wrong passport information carries fines of up to €10,000 per offence (BattDG § 60) *(to verify)*.
- **Risk:** if our extraction is wrong, the customer is fined. Today about 71% of values are found automatically, and humans must check the rest.
- **To do:**
  - Customer must approve before publishing (already the case for flagged items; extend it to every field).
  - Terms of service with a liability cap and a clear "you are the legal signer" statement.
  - Professional liability insurance before the first paid pilot.

### B5 — Claims we must not make
- **"Certified passport service provider":** no such status exists yet. The rules for service providers are a delegated act planned for Q2 2027.
- **"Compliant" or "passport-ready" output:** not until the field list is verified and a passport passes a real registry upload.
- **"10-year retention":** the law has no such period. The passport lives until the battery is recycled (Art. 77(8)) and must survive the operator closing (Art. 78(e)). Our code makes no such claim; keep it that way.

### B6 — Competition and positioning
- **Landscape:** Circulor, Minespider, Spherity and others, plus platforms built on the Battery Pass consortium data model. They mostly serve electric-vehicle makers and large manufacturers.
- **Our position:**
  - Be the **data preparation layer**: supplier documents in, a verified passport out, exportable to any platform.
  - Do not compete on hosting.
  - Lead with "works for a 5-person e-bike brand in a day".
- **To do:** ask every prospect which tools they have looked at, and why they didn't pick one.

### B7 — Trust and data handling
- **Missing:**
  - a data-processing agreement;
  - a statement of EU hosting;
  - written confirmation that model providers (Nebius, Anthropic, OpenAI) don't train on customer data;
  - a deletion-on-request process;
  - an NDA template;
  - a security page.
- **To do:** a one-page data-handling note before asking anyone for real supplier documents.

### B8 — Timing
- About 11 weeks remain before 18 Feb 2027. A brand that isn't ready now needs onboarding in days.
- After the deadline the work keeps coming: every new battery model, every supplier change and every new serial batch.
- **To do:** sell the one-model pilot as "your first passport before February", then recurring per-model and per-serial updates.

### B9 — No customer evidence yet
- We have no interviews, no pilot, and no customer documents tested.
- **To do:** within 3 weeks, run 8–10 discovery calls (via MotionLab, test labs, compliance consultants, ZIV and LEVA-EU) and one design-partner pilot on one battery model. Measure:
  - share of fields filled with a source;
  - wrong values;
  - supplier follow-ups needed;
  - hours saved.

### B10 — Expansion (once LMT works)
| When | Market | Fit |
|---|---|---|
| Now (same law, same date) | Industrial batteries > 2 kWh (home storage, backup), L-category electric-vehicle batteries > 25 kg | Same passport, same guidance, more fields |
| 2027–2028 | Second-life, repurposed and remanufactured batteries | Passport linking (Art. 77(7)) |
| 2029 | Detergents (Reg. (EU) 2026/405, from 23 Sep 2029), construction products (Reg. (EU) 2024/3110, after a delegated act) | Supplier documents into a passport |
| 2030 | Toys (Reg. (EU) 2025/2509, from 1 Aug 2030) | Passport replaces the paper declaration of conformity |
| 2028 onward | ESPR product groups: steel first (around H2 2028), then textiles, tyres, aluminium | Same engine, new field catalogs |

---

## Part 3 — Operations and security

- **Keys:** rotate every hackathon key (Nebius, Anthropic, OpenAI, Tavily, Supabase, Vercel, GitHub).
- **Benchmark token:** the token shown on the benchmarks page was for the demo only. Remove it, or disable public benchmark runs.
- **Separate demo and customer environments:** no customer data in the demo project.
- **Supabase:** confirm an EU region. Check row-level security and that service-role keys are used only on the server.
- **Spend limits:** set spend alerts per model provider.

---

## Part 4 — To verify

| Item | Why | Source to get |
|---|---|---|
| Human check of every catalog row against the v4 PDF | Set `verified: true` | Guidance v4 PDF (link above) |
| A real battery registration with a test registry account | Does battery upload work yet? | Commission passport registry |
| Access-rights act (initiative 16473): adoption and final annex text | Who can see which fields | Have Your Say, Official Journal |
| Omnibus VIII: ENVI vote of 1 Dec and plenary of 14 Dec 2026 | Any new amendment on the passport (the Council mandate has none) | Legislative Observatory 2025/0397(COD) |
| Standards EN 18239 / EN 18246 cited in the Official Journal | Access rights and integrity | Official Journal, CEN-CENELEC JTC 24 |
| FAQ Q7.3 (Aug 2027) vs guidance v4 data point 19 (18 Aug 2028) | Due-diligence field date | Next FAQ edition |
| Germany: authority and fines for passport offences (BattDG § 60) | Risk messaging | gesetze-im-internet.de |

**Closed on 3 Dec 2026:** the guidance v4 table, the registry user and API guides, the Commission FAQ, the Council's Omnibus VIII mandate, and whether ESPR Arts. 9–12 apply to batteries (they don't; only the registry under ESPR Art. 13 does).
