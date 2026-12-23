# COMMON — canonical product inventory and acceptance backlog

Baseline: development branch `common/unified-workspace` at d5b4e100a600f0b9565cd0d46cad4bf3d8d15768. This is a conservative engineering inventory, not a declaration of completion or live availability. P includes working code and partially implemented workflows; even P items require regression, integration and permission checks. M includes unimplemented or unverified depth. G requires external approval and is not unlocked by code alone. Inspect source and tests before updating statuses. This inventory expands the workstreams in CODEX_BUILD_PLAN.md; the larger product vision remains in PRODUCT_SPEC.md and OWNERSHIP_CHARTER.md.

## Existing implementation map

| Area | Source of truth |
|---|---|
| Browser-local workspace | `docs/workspace/` (model, app, files, reports, quant worker, datasets, risk, notebook, Python runtime, editor) |
| Member network | `docs/live-community.js`, `docs/live/`, `docs/agent-desk.js`, `docs/capital-model.js`, `docs/capital-ledger.js` |
| Existing research/market tools | `docs/lab/`, `docs/terminal/`, `backend/` |
| Database and AI | `supabase/migrations/`, `supabase/schema-drafts/`, `supabase/functions/common-research-agent/` |
| Verification | `tests/`, `.github/workflows/` |

## Status and known blockers

The [independent acceptance audit](INDEPENDENT_ACCEPTANCE_AUDIT.md) cross-references implementation candidate evidence, disposable tests, and remaining blockers by requirement ID. The grouped requirements below remain open where they combine several granular features.

- Workstream 01 foundation evidence and remaining coverage are tracked in [Foundation contracts](FOUNDATION_CONTRACTS.md). Existing product-level acceptance remains subject to review.

- Latest known frontend/API and disposable database checks passed at d5b4e10. Full workspace checks were still running for that head at inventory creation. Prior workspace runs failed. Inspect fresh job logs, particularly editor browser and Python runtime smoke tests, before claiming readiness.
- AI provider and external journal flags remain disabled unless independently configured and verified; no paid activation authorized.
- No actual pooled money, deposit, withdrawal, securities execution or legally binding vote is active. No production merge or deployment is authorized by this inventory.
- $0 incremental development budget: use existing services, free limits and licensed open-source dependencies; external requirements are explicit gates, not fake implementations.

## Detailed acceptance requirements

### Q01 — AI agents (workstream 02)

- [ ] Q01.01 **Partial / implemented in branch** — Authenticated, opt-in research assistant; six modes (review/explain/plan/code/fundamentals/risk), bounded server quota and provider gate
- [ ] Q01.02 **Partial / implemented in branch** — Device-local and private project-scoped assistant templates, explicitly selected research notes and saved analysis history
- [ ] Q01.03 **Partial / implemented in branch** — Gated goal-based plans can resume from explicit, bounded private saved turns. Durable execution sessions, full conversational context and compaction remain open.
- [ ] Q01.04 **Partial / implemented in branch** — Gated planning can verify approved saved backtest evidence and retain a deterministic receipt. Broader tool execution, debugging and corrections remain open.
- [ ] Q01.05 **Remaining** — Fundamental, technical, quant, portfolio, macro, SEC, risk, modeling, data retrieval and verification agents
- [ ] Q01.06 **Remaining** — Multi-agent orchestration, streaming responses, tool traces, model selection and cost tracking
- [ ] Q01.07 **Partial / implemented in branch** — Private planning runs with reviewed evidence, versioned approval, expiry, retry and cancellation fencing. Long-running workers and broader job controls remain open.

### Q02 — Research IDE (workstream 03)

- [ ] Q02.01 **Partial / implemented in branch** — Local project lifecycle remains available. An explicit upload creates an account revision on the existing Research Studio identity. Browser and PostgreSQL tests cover reopening, owner isolation, stale writes and restoring prior revisions.
- [ ] Q02.02 **Partial / implemented in branch** — Text file explorer, relative paths, revision history and restore, side-by-side review, file tabs and source draft recovery.
- [ ] Q02.03 **Partial / implemented in branch** — Python and SQL lexical highlighting and keyword suggestions. Symbol completion, linting and language diagnostics remain open.
- [ ] Q02.04 **Partial / implemented in branch** — Cross-file search and reviewed replacement remain available. Account assistant drafts can create reviewed Python files for separate approval and execution. Inline edits, richer diffs and full terminal ergonomics remain open.
- [ ] Q02.05 **Partial / implemented in branch** — Browser-local templates, project duplication and versioned source bundles. Complete project import, Git, sharing and collaborative editing remain open.

### Q03 — Compute and notebooks (workstream 03)

- [ ] Q03.01 **Partial / implemented in branch** — Fixed-function notebook cells: notes, data profile, return distribution, drawdown, SMA backtest, ordered cells, provenance, export and persistence
- [ ] Q03.02 **Partial / implemented in branch** — Experimental browser Python: pinned Pyodide, opt-in source, worker/opaque iframe, package selection (numpy/pandas/scipy/statsmodels), output cap, cancel and history; actual isolation/runtime tests need to pass
- [ ] Q03.03 **Partial / implemented in branch** — Executable Python notebook cells with per-run review, cancel and local output persistence are verified. Persistent kernels, project data access and hosted artifacts remain open.
- [ ] Q03.04 **Partial / implemented in branch** — Browser Python runs record pinned environment and dependency manifests. Hosted manifests, expanded package availability, secret handling and resource monitoring remain open.
- [ ] Q03.05 **Remaining** — Separate isolated cloud compute, CPU/memory/time limits, network deny by default, queued jobs, parallelism, suspension and recovery

### Q04 — Market data and APIs (workstream 04)

Q04.01 browser metadata, source isolation, and upgrade evidence are recorded in [Browser dataset catalog](DATASET_STORAGE.md).

- [ ] Q04.01 **Partial / implemented in branch** — Historical CSV import, IndexedDB dataset library, provenance hashes, quality checks and reusable inputs; user-uploaded daily close data
- [ ] Q04.02 **Partial / implemented in branch** — Existing SEC EDGAR/fundamentals and official economic-data integrations, with browser-observed Treasury revision comparison. Broader coverage, historic vintages and shared ingestion remain open.
- [ ] Q04.03 **Remaining** — Equity, ETF, international, futures, options, FX, fixed income, trade/quote and depth provider adapters; entitlements
- [ ] Q04.04 **Remaining** — Security master, symbol resolution, corporate actions, adjusted OHLCV, dividends, calendar/time zone, continuous futures, point-in-time data and caching
- [ ] Q04.05 **Remaining** — Versioned REST, Python SDK, MCP, scoped API keys, rotation/revocation, rate limits, usage analytics, bulk exports, webhooks, developer docs and examples (coordinate 10)

### Q05 — Backtests and scientific validation (workstream 05)

- [ ] Q05.01 **Partial / implemented in branch** — Chronological SMA/buy-hold backtest, fee modeling, benchmark, holdout reports, trade logs and comparison
- [ ] Q05.02 **Partial / implemented in branch** — Seeded block bootstrap, bounded walk-forward parameter sweep, OOS folds, training-only selection, regime diagnostics and source hashes
- [ ] Q05.03 **Partial / implemented in branch** — Worker-based shared-cash multi-asset daily SMA and trailing-return backtesting, combined signals, matched run comparison and report reuse in Canvas. Versioned Boolean daily strategy rules, prior-volume-constrained fills, trailing stops, cash reconciliation, and benchmark-relative reports are now covered. Approved Python strategy execution, intraday and derivatives engines remain open.
- [ ] Q05.04 **Partial / implemented in branch** — Delayed fills, per-side commission and slippage, close-based stop and target, cash sizing and benchmark comparison. V3 can cap fills using prior reported volume and apply a configurable fixed execution penalty. Leverage, margin, and measured market impact remain open.
- [ ] Q05.05 **Partial / implemented in branch** — Paired regression with fixed holdouts, error baselines and supplied release-time eligibility. Multiple regression, regime-conditioned tests, inference, multiple testing and survivorship remain open.
- [ ] Q05.06 **Remaining** — Prop-firm scenario rules and pass probabilities, order flow, volume profile, footprint, bid/ask imbalance, CVD, heatmaps and session analysis on eligible data

### Q06 — Portfolio and fundamental intelligence (workstream 04/05)

- [ ] Q06.01 **Partial / implemented in branch** — Multi-asset covariance/correlation, historical and Gaussian VaR, historical ES, risk contributions, historical drawdown and simulated rebalancing; local risk reports
- [ ] Q06.02 **Partial / implemented in branch** — Existing terminal financial calculators, DCF and options payoff/Greeks; audit existing coverage
- [ ] Q06.03 **Partial / implemented in branch** — Worker-backed long-only mean-variance optimization, efficient frontier and saved allocation comparisons. Risk parity, factor models, costs, attribution, stress and executable rebalancing remain open.
- [ ] Q06.04 **Remaining** — Options IV surfaces, term structures, exposure and strategy research
- [ ] Q06.05 **Remaining** — Corporate ownership mapping, 13F comparisons, beneficial owners, insiders, shareholder concentration, boards, proxies, governance and corporate-action intelligence
- [ ] Q06.06 **Remaining** — Statement analysis, comparable valuation, acquisition/PE modeling, capital structures, venture cap tables/runway/dilution and investment memos

### S01 — Identity, connections and discovery (workstream 06)

- [ ] S01.01 **Partial / implemented in branch** — Supabase authentication/profile, registration/recovery, display names/biographies, DM preference, member profiles, shared-group member directory and block/unblock
- [ ] S01.02 **Partial / implemented in branch** — Public signup SMTP and Google provider setup not established; verify existing auth and permissions
- [ ] S01.03 **Remaining** — Profile avatar/cover, experience, interests, philosophy, published research, optional verified credentials
- [ ] S01.04 **Partial / implemented in branch** — Follow/unfollow, account-scoped Followers and Following lists, and consent-based connection requests with Received, Sent and Accepted views. Mutual member discovery, suggestions, granular privacy, mute, custom lists and safe contact discovery remain open.
- [ ] S01.05 **Remaining** — Global member/research search, pagination, discovery/recommendations, MFA, devices/session management, privacy/export/deletion and recovery controls

### S02 — Social publishing and education (workstream 07)

- [ ] S02.01 **Partial / implemented in branch** — Member/community research feed, public discovery, likes, replies, local bookmarks, shared research projects
- [ ] S02.02 **Partial / implemented in branch** — Chronological Following feed with cursor pagination and account-backed discussion bookmarks. Ranking, mentions, tags, reposts, nested replies and editing/revisions remain open.
- [ ] S02.03 **Partial / implemented in branch** — One versioned discussion draft per account with explicit sync and conflict review. Multiple drafts, attachments, scheduled publishing and richer publication surfaces remain open.
- [ ] S02.04 **Remaining** — Collaborative workspaces, shared files/notebooks, contributor permissions, assignments, peer review, evidence versioning, publication approval and reusable strategies
- [ ] S02.05 **Partial / implemented in branch** — Financial lessons, scored exercises, private progress, and a contextual financial glossary within Studio. More educational surfaces remain open.
- [ ] S02.06 **Remaining** — Interactive risk education, beginner onboarding, mentorship and accessible explanations

### S03 — Circles and messaging (workstream 08)

- [ ] S03.01 **Partial / implemented in branch** — Public/private circles, membership/invites, research library, mandate/trust, member directory, group chat and mutual-member opt-in DMs, with attributed removal by the message author or an authorized circle moderator. Open DMs have bounded incremental polling, a recipient-owned read cursor, and unread counts for the currently listed members. Group unread counts and push-based realtime delivery remain open.
- [ ] S03.02 **Remaining** — Requests, custom roles and granular permissions, committees, subgroups, private/discussion/research/announcement channels, pinned resources
- [ ] S03.03 **Remaining** — Member removal/suspension, ownership transfer, archive/restore, audit trail and circle branding
- [ ] S03.04 **Remaining** — Real-time delivery, group DMs, unread counters, read receipts, replies, reactions, presence/typing, search, edit/delete, archives, attachments and notification settings
- [ ] S03.05 **Partial / implemented in branch** — Private in-app inbox for direct messages and connection requests and acceptances, with unread filters, archive/restore and per-type preferences. Additional source categories, email, push and optional voice/video remain open.

### S04 — Governance and financial operations (workstream 09)

- [ ] S04.01 **Partial / implemented in branch** — Nonbinding polls, voting and result details; not corporate proxy or legally binding investment authority
- [ ] S04.02 **Partial / implemented in branch** — Circle capital scenario planner with acquisition budget/reserves/costs/stress/quorum illustration; educational only
- [ ] S04.03 **Partial / implemented in branch** — Gated external journal, exact reversals and aggregate period statements with manual closing-cash comparison. Provider-verified balances and financial activation remain open.
- [ ] S04.04 **Partial / implemented in branch** — Private proposal memoranda record diligence, risks and disclosures. Legal entity onboarding, committee design, ownership rights and memo amendments remain open.
- [ ] S04.05 **Partial / implemented in branch** — Independent nonbinding review, private-circle charter versions, frozen voter eligibility, quorum and support thresholds. Committee voting, binding authority and execution auditing remain open.
- [ ] S04.06 **Partial / implemented in branch** — Gated journal reconciliation submissions and independently reviewed immutable decisions. Provider-verified reconciliation, member ownership accounts and financial operations remain open.
- [ ] S04.07 **Remaining** — Authorized brokerage orders, position and settlement tracking, NAV, distributions, redemptions/exits, fees, statements, tax records and disputes
- [ ] S04.08 **External activation gate** — Live money movement, custody, investment offers and securities execution: requires approved legal structure, authorized financial partners and operational controls; no live activation before gates

### S05 — Trust and safety (workstream 10)

- [ ] S05.01 **Partial / implemented in branch** — Reporting/moderation, fraud quarantine rules, appeal/account restrictions, user block and private membership enforcement; existing RLS tests
- [ ] S05.02 **Remaining** — Scam, impersonation, spam/bot, misinformation, undisclosed promotion, manipulation and abuse defenses with review and appeal
- [ ] S05.03 **Remaining** — Evidence credibility and conflict disclosures, transparent reputation methodology, moderator queue, incident operations and member consent
- [ ] S05.04 **Remaining** — Financial security alerts and suspicious-transaction controls for eligible activated integrations

### X01 — Unified product and release infrastructure (workstream 01/10)

The [department integration evidence](DEPARTMENT_INTEGRATION.md) records the completed research-to-circle journey and remaining release requirements for X01.07.

API operations evidence for X01.05 and X01.06 is recorded in [isolated API staging and performance results](API_OPERATIONS.md). Production member identity and full-workload capacity remain open.

- [ ] X01.01 **Partial / implemented in branch** — Separate static research, terminal, studio and community entrypoints; FastAPI prototype and Supabase auth/community backend; draft PR, not unified deployment
- [ ] X01.02 **Remaining** — Unified session, navigation, shared component system and responsive institutional UX; accessible dense data and beginner progressive disclosure
- [ ] X01.03 **Partial / implemented in branch** — Shared navigation to account messaging privacy and private notification preferences. Account security, portfolio, compute, entitlement and billing settings remain open.
- [ ] X01.04 **Remaining** — Mobile iOS/Android strategy, offline/recovery where appropriate, notification permissions
- [ ] X01.05 **Partial / implemented in branch** — Durable PostgreSQL queue and read-only operator health snapshots. Broader typed service boundaries, persistence, storage, pagination, cache, migration strategy, monitoring, backups, disaster recovery, secrets, audit, environment separation and cost limits remain under implementation.
- [ ] X01.06 **Remaining** — Unit/integration/browser/mobile/security/financial verification, accessibility, load and visual tests; staging smoke and deployment/rollback gates
- [ ] X01.07 **Remaining** — End-to-end flow: individual research -> evidence artifact -> permitted sharing -> circle discussion -> decision -> legally authorized financial workflow -> accounting/audit; preserve individual choice

## Definition of done for each ID

Record the PR, exact files/routes, persistence and authorization, empty/loading/error/recovery states, desktop/mobile accessibility, unit/integration/security and numerical tests with actual results, limitations, and dependency/activation status. Check off only after review of working evidence. Never silently remove a requirement or replace it with placeholders; split into smaller acceptance IDs if useful. Preserve previous functionality. See AGENTS.md for engineering standards.

### Durable queue evidence

X01.05, X01.06, Q01.07 and Q03.05 have tested infrastructure coverage for durable job scheduling, scoped database roles, admission caps, concurrency and crash recovery. See [Durable PostgreSQL jobs](DURABLE_JOB_QUEUE.md) for interfaces, query-plan evidence and remaining handler, isolation and rollout gates.

## COMMON Canvas expansion

The [Canvas acceptance checklist](CANVAS_ACCEPTANCE.md) tracks the expansion individually alongside the existing 450 requirements. Canvas includes bounded browser-local visualization and an owner-scoped account revision library for consented specifications. The checklist distinguishes that evidence from hosted, licensed, collaborative and scientific validation work still open.

## Paired research workflow

Open a cross-source Alpha candidate and select Start Research. Relationship tests opens with the two saved dataset fingerprints and the same transformations used to discover the opportunity. Tests can also use uploaded CSVs. Specify `Date` or `Observation Date` and `Value` or `Close` for each source. Predictive mode requires explicit `Available At` UTC timestamps and a positive lag. Lags count matched observations in the selected alignment. Monthly change and year-over-year growth require the exact prior calendar period and carry the latest release time of their inputs.

A single-predictor least-squares model trains once, using a chronological split. In predictive mode, the predictor must already be available at midnight UTC on the outcome observation date and the outcome must become available later. Training labels must have been released by the first holdout decision. The report records alignment, methodology, excluded observations, source fingerprints, training-mean baseline error, first-difference correlation and correlations for each half of the holdout. The public endpoint snapshots have unknown release times and are eligible for descriptive runs. User-supplied timestamps do not verify source vintages or revisions.

Saved experiments can create a linked backtest on separate eligible price datasets, open a Canvas holdout application, export JSON or review a text summary for authenticated circle publishing. Research and experiment results are browser-local, including on shared browser profiles. Retain original input files to reproduce experiments run from uploads. The sharing transfer contains editable text and source fingerprints. Market observations, source files and browser credentials stay local.

Verification includes [known answers and perturbations](../tests/workspace-relationship.test.cjs), [Alpha to strategy and Canvas](../tests/research-relationship-browser.test.mjs), [matched strategies](../tests/workspace-browser.test.mjs) and [permission-aware publishing](../tests/research-journey.test.mjs).

## Account research workspace

A user can keep a device project local or review an upload under **Account storage**. An approved upload creates a private Research Studio identity. The original device project stays available. Reopen the account copy from **Account projects** on another signed-in browser. Account documents support notes, source files with revisions, notebook inputs and dataset fingerprints. Relationship results and Python execution records require their own content selections. Dataset-library CSV bytes, notebook outputs and portfolio simulations stay on the device. Project source files may include CSV text and are disclosed in the upload review. Repeated saves append owner-scoped revisions using a revision precondition. The database retains eight revisions and caps the account IDE library at twelve documents.

Studio assistant conversations use the same workspace ID. Saved assistant drafts with a single Python code block can be reviewed as a new source file. Model calls still use the existing consent and provider gate. Running reviewed code still requires explicit approval in the browser sandbox. The revision-scoped Canvas handoff reads only the requested experiment and clears a displayed account source when the member identity changes. The holdout check independently recalculates fitted values and both error measurements from the stored rows, and checks order and supplied release times.

The current editor keeps active account edits and tab state in memory. Saving an account revision is deliberate. Stale writes retain unsaved edits until the user chooses to export or open another revision. Device source drafts use tab-local storage. Local project import remains source-bundle-based. Account-scoped market-data snapshots, notebook outputs, broader analytical artifacts, collaborative editing and persistent kernels remain open.

Evidence comes from [the account journey](../tests/workspace-account-browser.test.mjs), [PostgreSQL checks](../tests/pg_workspace_document_smoke.sql) and [editor interactions](../tests/workspace-source-editor-browser.test.mjs).


## Corporate and quantitative integration

The terminal company route uses SEC CIKs and supports issuer search, filed statements, available acceptance timestamps, recent filings, Form 4 summaries, hypothesis handoff, valuation scenarios and Canvas charts. Terminal integration uses the read-only same-origin API. Configure a real organizational contact in `SEC_USER_AGENT`. For a local same-origin build, point `COMMON_RESEARCH_SITE_DIR` to the generated release bundle’s `site` directory and open `/research/terminal/#companies`. A static showcase displays an unavailable state for SEC API operations without the backend. The SEC current issuer profile and recent filing coverage do not establish a complete historical ownership census or complete publication history.

In Research projects → Multi-asset backtest, choose **Build rules** to define separate Boolean entry and exit groups. Save a strategy specification in the project files or import a versioned JSON specification. This strategy engine uses aligned date-only daily closes, cash-funded long positions, and next-common-close fills. The optional prior-volume cap requires unadjusted prices and share volume. Outstanding liquidation orders are retried subject to that cap. Extra impact is a fixed per-side price penalty. The holdout report retains source fingerprints, reconciliation checks, higher-cost results and a seeded circular block bootstrap. The bootstrap is descriptive and does not measure future regime or selection bias. Source specifications use the existing account project save path. Full multi-asset run objects remain device-local. Publication uses the existing explicit summary review and circle permission path (PLATFORM-015). A local Node 24 test processed six assets with 5,000 parsed rows each across 21 runs. The median was 58.5 ms and p95 was 123 ms for one simulation, reconciliation and bootstrap. CSV parsing, worker startup, the cost-sensitivity replay and rendering were outside that measurement.

Evidence includes [known-answer accounting and risk](../tests/workspace-declarative-strategy.test.cjs), [builder and Canvas journey](../tests/workspace-declarative-browser.test.mjs), and [company research journey](../tests/corporate-terminal-browser.test.mjs). The existing PostgreSQL account and publication permission checks still apply.
