# AutoShortlist — Multi-Tenant Placement & Talent Markets Platform

Enterprise career sourcing, real-time **Industry Talent Markets**, and automated placement execution platform built with **Angular 19 Micro-Frontends**, **Rust (Axum) Microservices**, **Node.js / TypeScript & Playwright Workers**, **Python JobSpy Discovery Worker**, **PostgreSQL / Supabase**, **Redis 7 (AOF + RDB)**, and **Groq AI**.

**Quick Links:** [Platform Capabilities](#platform-capabilities) &middot; [User Roles](#user-roles) &middot; [Architecture](#architecture) &middot; [Job Sourcing Pipeline](#job-sourcing-pipeline) &middot; [Environment Variables](#environment-variables) &middot; [Quick Start](#quick-start) &middot; [Application URLs](#application-urls)

---

## Platform Capabilities

1. **Industry Talent Markets (`/markets`)**: Sub-100ms server-side paginated job explorer (`25` rows / `~30 KB` per page) backed by Rust (`talent-markets-service`), organized into 8 Industry Hubs with inline filter chips (`Skills`, `Company`, `Location`, `Function`, `Seniority`, `Country`), **Hiring Companies Velocity** view, **Server-Side Saved Signals** (with live `<24h` match badges), shareable filter URLs, and 1-click CSV export.
2. **100% Web-Native Fill & Apply Drawer**: Lazy-hydrates full formatted Job Descriptions (Workday, Oracle HCM, Phenom, BambooHR, Rippling, SmartRecruiters, JobSpy) directly inside the web drawer, runs CV-vs-JD keyword matching, cross-track duplicate-application checks (Naukri + ATS), fact-locked Before/After AI CV tailoring, and Candidate Default Answers Vault—zero browser extension required.
3. **Free Multi-ATS & Enterprise Career Portal Aggregation**: Polls `247+` direct boards across 15+ ATS platforms every 2 hours (`0 */2 * * *`) plus a plug-and-play `enterprise_portals.json` registry (Phenom People, Eightfold.ai PCSX, SAP SuccessFactors) and a Python `jobspy-worker` (`Indeed`, `Naukri`, `Glassdoor`, `LinkedIn`)—zero paid job API keys.
4. **Auto-Apply Engine (3-Module Workspace)**: Automated Apply Queue (`worker-auto-apply`), Portal Onboarding, and Invite Candidates with per-candidate CAPTCHA/OTP/429 safety state machine and Co-Pilot review mode.
5. **ATS CV Studio & Multi-Tenant Governance**: Built-in ATS resume builder (`/cv-builder`), candidate seat caps, AI token usage ledger & recharge approvals, company-by-company interview round tracker, and a standalone common entry site (`landing-web` on port `4100`).

---

## User Roles

| Role | Access Scope | Key Capabilities | Default Workspace |
| :--- | :--- | :--- | :--- |
| **Super Admin** (`FATHER_ADMIN`) | Platform-Wide | Manage partner organizations, toggle active/suspended status, approve AI Token Recharge & Candidate Seat Top-Up requests, oversee direct candidates and platform KPIs | [`/super-admin`](http://localhost:4200/super-admin) |
| **Organization Admin** (`INSTITUTE_ADMIN`) | Organization / Placement Academy | Manage enrolled candidates, run Auto-Apply 3-module workflows (Apply Queue, Portal Onboarding, Invite Candidates), Industry Talent Markets, ATS CV Studio, Interviews, Insights, and Seat/AI Token quotas | [`/markets`](http://localhost:4200/markets) |
| **Candidate Member** (`INDIVIDUAL` / `CANDIDATE`) | Self-Service | Personal career dashboard, ATS CV Studio, Industry Talent Markets, Groq AI CV tailoring, Career Insights, and application logs | [`/candidate`](http://localhost:4200/candidate) |

---

## Architecture

| Service | Port | Tech | Source | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| `landing-web` | `4100` | Static HTML/JS + Nginx | [`landing-web/`](landing-web) | Domain-agnostic common portal entry site with live market counts & console switcher |
| `angular-shell` | `4200` | Angular 19 + Nginx | [`angular-mfe/`](angular-mfe) | Host shell + lazy-loaded MFEs (`father`, `personal`, `candidates`, `auto-apply`, `talent-markets`, `cv-studio`, `interviews`, `insights`, `logs`) |
| `bff-gateway` | `4000` | Rust (Axum) | [`rust-workspace/services/bff-gateway`](rust-workspace/services/bff-gateway) | Unified `/api/*` API gateway routing to Rust microservices & Node sidecar |
| `auth-service` | `4001` | Rust (Axum) | [`rust-workspace/services/auth-service`](rust-workspace/services/auth-service) | JWT login, session verification (`/api/auth/me`) & logout |
| `candidate-service` | `4002` | Rust (Axum) | [`rust-workspace/services/candidate-service`](rust-workspace/services/candidate-service) | Candidate profile updates, thin-CV readiness gate & Groq AI keyword generation |
| `portal-service` | `4003` | Rust (Axum) | [`rust-workspace/services/portal-service`](rust-workspace/services/portal-service) | Role overviews, live Naukri progress, Co-Pilot review, session resume, interview tracker & quota requests |
| `talent-markets-service` | `4005` | Rust (Axum) | [`rust-workspace/services/talent-markets-service`](rust-workspace/services/talent-markets-service) | Sub-100ms server-side paginated Industry Talent Markets (`/api/markets/summary`, `/jobs`, `/companies`, `/signals`, `/sync`) |
| `api-gateway` | `3001` | Node.js / Express | [`services/api-gateway`](services/api-gateway) | ATS poller (`0 */2 * * *`), Enterprise Portal ingestors (`phenomIngestor.ts`), `/api/jobs/ingest`, lazy JD detail hydration, Default Answers Vault & onboarding APIs |
| `jobspy-worker` | `8090` *(internal)* | Python 3.11 + JobSpy | [`services/jobspy-worker`](services/jobspy-worker) | 6-hour scheduled India multi-department sync + internal `/on-demand` enrichment endpoint with rotating proxy support |
| `worker-auto-apply` | — | Node.js + Playwright | [`services/worker-auto-apply`](services/worker-auto-apply) | Auto-Apply Engine (`autoApplyRunner.ts`), CAPTCHA/OTP/429 safety state machine & Co-Pilot tailoring |
| `dispatch-scheduler` | — | Node.js + BullMQ | [`services/dispatch-scheduler`](services/dispatch-scheduler) | Scheduled batch job dispatcher |
| `redis` | `6379` | Redis 7 (AOF + RDB) | [`docker-compose.yml`](docker-compose.yml) | Durable job indexes (`--appendonly yes --appendfsync everysec --save 60 1`), BullMQ queues, saved signals & cooldown locks |

---

## Job Sourcing Pipeline

- **12 Free Public ATS Adapters**: Greenhouse, Lever (US + EU), Ashby, Workable, SmartRecruiters, Recruitee, Personio, Teamtailor, Pinpoint, Breezy, BambooHR, and Rippling.
- **Enterprise Workday & Oracle Cloud HCM**: Verified India/Chennai enterprise boards (Ford Business Solutions, Caterpillar, AstraZeneca, Maersk, Verizon, Pfizer, HCLTech, Oracle, JPMorgan Chase, Salesforce) with India/Chennai targeted query slices.
- **Modular Enterprise Career Portals** ([`enterprise_portals.json`](services/api-gateway/src/config/enterprise_portals.json)):
  - **Phenom People** (`/widgets`): Virtusa (with dedicated Chennai slice)
  - **Eightfold.ai PCSX** (`/api/pcsx/search`): PayPal, Ericsson
  - **SAP SuccessFactors** (`jobs2web`): EY
  - Ready `pending_adapter` slots for Wipro, Tech Mahindra, Cognizant, Infosys, and TCS.
- **Python JobSpy Worker** ([`worker.py`](services/jobspy-worker/worker.py)):
  - Multi-department × 5-India-hub (`Chennai`, `Bengaluru`, `Hyderabad`, `Pune`, `Mumbai`) matrix across **Indeed**, **Naukri** (city-only location), **Glassdoor**, and **LinkedIn** (`linkedin_fetch_description=False`).
  - Universal on-demand enrichment (`< 10` matches → 6-hour Redis cooldown `jobspy:ondemand:<hash>` → background worker fetch).
- **Data Hygiene & Security**:
  - 18 standardized departments via `classifyDepartmentAndRole()` (HR, Education, Finance/R2R, BPO/Voice, Healthcare, Legal/Marketing, Sales, Supply Chain, Delivery, Data/AI, Cloud/DevOps, QA, Product, Engineering, IT Ops, Consulting, Campus, General).
  - Canonical multi-city deduplication (strips legal suffixes & title filler noise, collapses multi-city reposts, preserves direct employer URLs over aggregator URLs).
  - Timing-safe `X-Ingest-Secret` verification, SSRF host allowlists, and strict XSS/HTML/URL sanitization across Node, Python, and Angular.

---

## Environment Variables

Copy [`.env.example`](.env.example) to `.env` and configure:

| Variable | Required | Description |
| :--- | :--- | :--- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DB_ENCRYPTION_SECRET` | Yes | Supabase PostgreSQL connection & AES-256-GCM encryption secret |
| `REDIS_URL` | Yes | Redis connection string (default `redis://redis:6379`) |
| `GROQ_API_KEY`, `GROQ_MODEL` | Yes | Groq LLM key for AI keyword generation & CV tailoring |
| `JOB_INGEST_SECRET` | Yes | Shared secret protecting `POST /api/jobs/ingest` and `jobspy-worker` `/on-demand` |
| `ATS_SYNC_CRON` | No | Direct ATS sync schedule (default `0 */2 * * *`) |
| `JOBSPY_SITES`, `JOBSPY_HUBS`, `JOBSPY_RESULTS_WANTED`, `JOBSPY_HOURS_OLD`, `JOBSPY_CRON` | No | JobSpy discovery tuning (defaults: `indeed,naukri,linkedin,glassdoor`, 5 India hubs, `50` results, `72h`, `0 */6 * * *`) |
| `JOBSPY_PROXIES` | No | Optional comma-separated rotating residential proxies (`http://user:pass@ip:port`) to eliminate LinkedIn `429` throttling |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | No | Email notifications & application receipts |

---

## Quick Start

1. Copy [`.env.example`](.env.example) to `.env` and set your credentials.
2. Apply SQL migrations from [`supabase/migrations/`](supabase/migrations) in Supabase.
3. Build and start all services:

```bash
docker compose up --build -d
```

4. Check service health:

```bash
docker compose ps
```

### Useful Operational Commands

```bash
# Run one-shot multi-department JobSpy sync
docker exec ghost-sourcing-jobspy-worker-1 python worker.py --once

# Run dedicated high-volume Chennai JobSpy sweep (Indeed & Naukri 100)
docker exec ghost-sourcing-jobspy-worker-1 python worker.py --chennai-sweep

# Run incremental sync for Chennai enterprise Workday & Oracle HCM boards
docker exec ghost-sourcing-api-gateway-1 node services/api-gateway/dist/scripts/seedChennaiEnterpriseBoards.js
```

---

## Application URLs

- **Common Landing & Portal Entry:** [http://localhost:4100](http://localhost:4100)
- **Web Console (Angular Shell):** [http://localhost:4200](http://localhost:4200)
- **BFF Gateway Health:** [http://localhost:4000/api/health](http://localhost:4000/api/health)
- **Markets Summary API:** [http://localhost:4000/api/markets/summary](http://localhost:4000/api/markets/summary)

| Workspace | Route |
| :--- | :--- |
| Industry Talent Markets (All Hubs) | [`/markets`](http://localhost:4200/markets) &middot; [`/markets/it-services`](http://localhost:4200/markets/it-services) &middot; [`/markets/fintech-banking`](http://localhost:4200/markets/fintech-banking) &middot; [`/markets/enterprise-gcc`](http://localhost:4200/markets/enterprise-gcc) |
| ATS CV Studio | [http://localhost:4200/cv-builder](http://localhost:4200/cv-builder) |
| Super Admin Console | [http://localhost:4200/super-admin](http://localhost:4200/super-admin) |
| Candidate Console | [http://localhost:4200/candidate](http://localhost:4200/candidate) |
| Candidates Roster | [http://localhost:4200/candidates](http://localhost:4200/candidates) |
| Auto-Apply — Queue / Onboarding / Invite | [`/auto-apply`](http://localhost:4200/auto-apply) &middot; [`/auto-apply/onboarding`](http://localhost:4200/auto-apply/onboarding) &middot; [`/auto-apply/invite`](http://localhost:4200/auto-apply/invite) |
| Interview & Round Tracker | [http://localhost:4200/interviews](http://localhost:4200/interviews) |
| Career & Placement Insights | [http://localhost:4200/insights](http://localhost:4200/insights) |
| Application Logs | [http://localhost:4200/logs](http://localhost:4200/logs) |
