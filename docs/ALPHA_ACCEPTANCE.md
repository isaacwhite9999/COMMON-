# COMMON Alpha Discovery acceptance

Alpha Discovery is available from the shared navigation and research workspace. The acceptance IDs below extend the original product and Canvas checklists.

| ID | Requirement | Status | Evidence and remaining scope |
| --- | --- | --- | --- |
| ALPHA-001 | Searchable catalog of permitted public data | Partial | Three allowlisted series cover Treasury bill rates, BLS CPI-U and World Bank U.S. inflation. Procurement, trade, property, energy, patents, industry and corporate events are open. |
| ALPHA-002 | Provenance, units, date coverage, access and source terms | Verified | Catalog entries identify provider, observation frequency, units, public endpoint and source terms. A snapshot adds returned coverage, retrieval time, missing count and a SHA-256 fingerprint for its analytical CSV. |
| ALPHA-003 | Directional economic relationships with evidence | Partial | Rule output marks provider publication as documented and predictor-to-outcome links as hypotheses. A shared entity graph and traversal across industries remain open. |
| ALPHA-004 | Falsifiable, evidence-driven hypothesis templates | Verified | Each supported series supplies a question, predictor, outcome requirements, mechanism, expected direction, candidate lags, controls, method, validation and limitations. |
| ALPHA-005 | Specialized authorized research agents | Partial | Deterministic discovery runs without a model. Hosted agents, consent integration and typed discovery tools remain open. |
| ALPHA-006 | Statistical screening with methodology and limits | Partial | Prior-window median and MAD, exact calendar-period matching and zero-scale suppression are tested. Broader anomaly methods, change points, lead-lag and significance testing remain open. |
| ALPHA-007 | Alpha Discovery dashboard and filters | Partial | Searchable catalog, observation window, source preview, evidence details and saved investigation status filters work. The manual catalog-wide screen proposes available hypotheses without requiring a source selection; failures are individually surfaced. Interest-based ranking, industry-wide browsing and event intelligence remain open. |
| ALPHA-008 | Private opt-in manual briefing | Verified | An explicit click requests a single selected public series or screens all reviewed catalog entries using their returned coverage windows. Reviewing a scan candidate reuses its exact snapshot. A series and observation-date key deduplicates saved versions. |
| ALPHA-009 | Personalized scheduled briefings | Open | Profile, preference, diversity, consent, quota and durable schedule interfaces remain open. |
| ALPHA-010 | Start Research and evidence handoff | Verified | Creates an editable device-local project, saves its source in the existing dataset library and opens the project. Duplicate starts reuse the project. Canvas opens the same library snapshot on explicit selection. |
| ALPHA-011 | Historical edge library and exercises | Open | Curated external studies, false discovery case work and interactive exercises remain open. |
| ALPHA-012 | Transparent hypothesis evaluation | Partial | Screening shows available input, required outcome, mechanism and vintage/holdout requirements. Cross-catalog ranking and novelty validation remain open. |
| ALPHA-013 | Research adversary and methodological safeguards | Partial | Plans require publication vintages, chronological holdout, fixed lag selection, alternative explanations and regime checks. Automated independent adversarial tests of a hypothesis remain open. |
| ALPHA-014 | Living research and negative results | Partial | Save, activate, complete, reject and retain earlier evidence when a saved observation changes. Monitoring, automated alerts and shared pipelines remain open. |
| ALPHA-015 | Private storage and authorized collaboration | Partial | Device-local history, dataset and project persistence are covered. Account isolation, sharing permissions, peer review and investment memorandum workflows remain open. Avoid shared browser profiles for private plans. |
| ALPHA-016 | Integrated responsive research experience | Partial | Shared navigation, responsive layout, disclosure panels, actionable hypothesis and saved plan work. Explicit beginner, advanced and professional modes remain open. |
| ALPHA-017 | Point-in-time and financial integrity | Partial | The screen distinguishes observation dates from retrieval time and leaves publication availability unknown. Vintage reconstruction and independently timed dependent variables remain open. |

## Calculation and storage

The latest comparable observation is screened against up to 12 strictly earlier comparable changes. A minimum of eight changes and positive median absolute deviation are required for the robust score. The scale is MAD × 1.4826, with |score| ≥ 3 labeled unusual in the sample. Monthly Treasury and annual inflation use period-over-period differences. Unadjusted monthly CPI uses the exact prior-year month. Missing calendar periods are never bridged. A screen does not establish prediction, statistical significance or causality. The research plan records the unit, transform, baseline dates and methodological limits.

Provider adapters accept fixed HTTPS endpoints, enforce response bounds, check series identity and reject duplicate dates. Requests do not contain account data. The browser caches one validated raw snapshot for each provider series for five minutes, coalesces concurrent reads and preserves the effective retrieval time. Explicit refresh requests a new snapshot. Historical ranges filter observations from the returned window. The dataset library deduplicates analytical CSVs by content hash. JSON evidence preserves null observation values. The numeric CSV contains usable values and a canonical series ID. Economic observations have their own kind in the shared library and cannot enter the saved-price workflows. External provider calls are initiated by the user.

## Manual catalog screen

Scan available data explicitly requests the currently reviewed catalog entries in bounded batches of no more than three requests, with a maximum of twelve eligible series. No retrieval runs on page load. Source failures remain visible beside successful candidates; a failed source never receives a fabricated hypothesis. Findings are grouped by unusual, within threshold, insufficient robust score, or unavailable, with alphabetical ordering within each category. Different frequencies and observation dates are disclosed and scores are not compared as significance or expected returns. The scan uses each provider's returned coverage (independent of the manual source/date filters). Opening a candidate uses the original in-memory snapshot and the existing save/project/Canvas workflows. No relationship is confirmed by this screen, and no scheduled or background monitoring is active.

## Verification

Run `node --test tests/alpha-discovery.test.cjs` for known answers, cache behavior, missing periods and source validation. Use `node tests/alpha-discovery-browser.test.mjs` against the loopback preview for the mobile catalog-to-briefing, evidence export, saved project and Canvas flow. Browser tests use a labeled fixture. Public-provider smoke retrievals are separate from browser tests.

Treasury Fiscal Data published 72 normalized observations in a live smoke request, covering 2020-12-31 through 2026-11-30. BLS returned 35 monthly rows, including one missing value. The World Bank Indicators API returned 66 annual rows from 1960 through 2025, including one missing value. Public access and attribution are governed by source terms. The source statements do not authorize release schedules or credentials.

- [Treasury Fiscal Data API documentation](https://fiscaldata.treasury.gov/api-documentation/)
- [BLS Public Data API limits](https://www.bls.gov/developers/api_faqs.htm) and [attribution and reuse](https://www.bls.gov/bls/linksite.htm)
- [World Bank Indicators API](https://datahelpdesk.worldbank.org/knowledgebase/articles/889392-about-the-indicators-api-documentation) and [indicator metadata](https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG)
