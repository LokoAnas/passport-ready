# PassReady — gaps to close

What PassReady still lacks, as a product and as a business, measured against the Battery Regulation and the Commission's guidance as of **3 December 2026**.

- **Legal source:** [`docs/battery-regulation-2023-1542.md`](battery-regulation-2023-1542.md) (consolidated text, including the 2025 and 2026 amendments).
- **Source labels:** each gap says where its source stands.
  - **Law:** read in the regulation text.
  - **Guidance:** Commission guidance, non-binding.
  - **To verify:** comes from secondary summaries; check against the original document.

## The short version

1. **The obligation is real and fixed.** From **18 February 2027**, every LMT battery placed on the EU market needs a passport, at any capacity (Art. 77(1)). No adopted law or open proposal moves this date. The battery classes and dates are confirmed; the rest of the field list is not.
2. **The field list is not yet verified.** Our catalog has 63 fields. The Commission's guidance v4 (19 Nov 2026) has 71 data points, 59 of them to fill for LMT.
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

### P0 — Field catalog not verified against guidance v4
- **Law / guidance:** Annex XIII lists the passport content. Guidance v4, *Digital Batteries Passport – data points by category* (19 Nov 2026, replaces v3.2):
  - It has 71 numbered data points, each with a verdict per category: mandatory, optional, conditional, or "not to be filled as of February 2027".
  - For LMT: **59 to fill, 12 not to fill**.
  - v4 changed the following data points:
    - 8: "Town" became "Locality";
    - 12: free text allowed;
    - 17–23 and 45: dates made precise;
    - 43 and 47–50: linked documents, plus a field on their integrity.
- **App today:**
  - [`src/domain/fields/lmt-v4.ts`](../src/domain/fields/lmt-v4.ts) has **63 fields**: 47 mandatory, 4 conditional, 8 deferred, 4 n/a.
  - It was built from third-party summaries, not the Commission PDF, and every field is `verified: false`.
  - The README and the landing page say "63 data points; 51 apply". Those counts are probably stale.
- **To do:**
  - Get the v4 PDF and rebuild the catalog row by row: about 8 rows are missing, and each LMT verdict needs checking.
  - Set `verified: true` only on rows that match.
  - Fix the counts in the README, the site and the pitch.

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
- **To verify:** the summary of the registry act (Implementing Regulation (EU) 2026/1778) says the registry fetches the passport **as JSON from the identifier's URL** to validate it at upload.
- **App today:** `/p/[uid]` is an HTML page, and `/api/public/[uid]` returns our own JSON shape. Neither follows a standard data model.
- **To do:**
  - Export each passport in the Battery Pass / DIN DKE SPEC 99100 data model, aligned with the harmonised standards EN 18216 and EN 18219–18223.
  - Serve it at the identifier's URL.
  - Keep a versioned JSON per battery.

### P0 — Restricted fields: no access control, and the demo exposes them
- **Law:** Art. 77(2) and Annex XIII define three access levels:
  1. **Public:** model data, materials, performance, declaration of conformity, labels.
  2. **Legitimate interest** (repairers, remanufacturers, second-life operators, recyclers, buyers) and the Commission: detailed composition, part numbers, dismantling and safety information, plus per-battery performance and state of health.
  3. **Notified bodies, market surveillance authorities and the Commission only:** **test reports proving compliance**, such as UN 38.3.

  Art. 78(f) limits who can enter or change data. The implementing act that decides who counts as "legitimate interest" (Art. 77(9)) is late: it is a draft (Ares(2026)9814179) with a committee vote expected Dec 2026 or Jan 2027 *(to verify)*.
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
- **To verify (registry summary):**
  - One entry per individual battery, not per model.
  - The operator must be verified with an eIDAS qualified electronic seal; verification lasts up to 3 years.
  - Upload is by web form, bulk JSON or XML, or an API taking 1–100 passports per call. If one passport fails, the whole batch is rejected.
  - Uploading on an operator's behalf (Art. 19(4)) is not open yet.
  - Per the user guide of 16 Sep 2026, **battery uploads are not available yet** because the battery data catalogue isn't defined.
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

  The standards on access rights and integrity (EN 18239 and EN 18246) are not yet confirmed as published.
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
- **Law / guidance:**
  - Carbon footprint (Art. 7) waits for a delegated act that is not yet adopted.
  - Due diligence starts **18 Aug 2027** (Art. 48, amended by Reg. 2025/1561), with only companies above €40 m turnover in scope (Art. 47).
  - Recycled content waits for its own methodology act.
- **App today:** these fields are marked deferred, which is correct.
- **To do:**
  - Keep the dates current: one field note says "18 Aug 2028", which should be re-checked.
  - Alert customers when a field becomes due.

### P2 — Declaration of conformity and responsibility per brand
- **Law:**
  - Art. 18 requires a declaration of conformity from the operator itself.
  - Under FAQ Q2.3–Q2.4 *(guidance)*, whoever completes the battery is responsible. For example, a vehicle maker that adds the battery management system, or an EU firm assembling imported packs.
  - Under FAQ Q3.4 *(guidance)*, loose cells or modules sold as DIY kits count as the battery.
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
| Guidance v4, full 71-row table | Rebuild the field catalog | DG GROW battery passport page (PDF) |
| Registry user guide (16 Sep 2026) | Battery upload status, JSON fetch at the identifier's URL | Commission passport registry pages |
| Draft access-rights act Ares(2026)9814179 and its committee vote | Who can see which fields | Have Your Say, comitology register |
| Omnibus VIII, Parliament plenary 14 Dec 2026 | Last route to any passport change | Legislative Observatory 2025/0397(COD) |
| Standards EN 18239 / EN 18246 in the Official Journal | Access rights and integrity | Official Journal, CEN-CENELEC JTC 24 |
| Germany: authority and fines for passport offences (BattDG § 60) | Risk messaging | gesetze-im-internet.de |
| Due-diligence field date ("Aug 2028" in the catalog vs Aug 2027 in law) | Correct deferral note | Guidance v4, Art. 48 |
