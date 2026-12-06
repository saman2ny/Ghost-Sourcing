# AutoShortlist (Level-5 Microservices Platform)

Multi-tenant, 24/7 automated job application platform built with TypeScript, Supabase (`pgcrypto`), Redis/BullMQ, Playwright, Groq LLM, Nodemailer, and a Glassmorphism Web Console.

---

## Architecture & Core Concepts

| Component | Path | Responsibility |
| :--- | :--- | :--- |
| **Database Schema** | [supabase/migrations/001_autoshortlist_schema.sql](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/supabase/migrations/001_autoshortlist_schema.sql) | `institutes`, `candidates`, `platform_users`, `applied_jobs`, `pgcrypto` vault & atomic RPCs |
| **Shared Core** | [packages/shared-core](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/packages/shared-core/src/index.ts) | Env loader, Supabase/Redis clients, `crypto.randomBytes` + `bcryptjs`, `nameAnchorGuard`, `cvSanitizer`, `quotaGuard` |
| **API Gateway** | [services/api-gateway](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/services/api-gateway/src/server.ts) | Closed-door auth, 3 role APIs, AI CV Studio, PDF rendering, Nodemailer receipts |
| **Web Console** | [apps/web-console](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/apps/web-console/login.html) | Glassmorphism UI for `/login`, `/change-password`, Father, Institute & Individual dashboards |
| **Dispatch Scheduler** | [services/dispatch-scheduler](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/services/dispatch-scheduler/src/index.ts) | 9:00 AM IST cron + manual dispatch intersecting module/region grants |
| **Naukri Worker** | [services/worker-naukri](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/services/worker-naukri/src/index.ts) | 4-lane Playwright worker, one-shot `Master_CV.pdf` seeding, 3-gate tailoring, modal/drawer apply |
| **Indeed Worker** | [services/worker-indeed](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/services/worker-indeed/src/index.ts) | 4-lane Indeed scouting & dual DB logging |
| **Global Worker** | [services/worker-global](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/services/worker-global/src/index.ts) | 4-lane region-scoped scouting (`target_regions`) & dual DB logging |

### Key Business & Security Rules
- **Closed-Door Auth:** No public `/signup`. Only `FATHER_ADMIN` provisions `INSTITUTE` or `INDIVIDUAL` accounts (`POST /api/admin/create-tenant`), generating a 12-char random temporary password with `must_reset_password = true`.
- **Name Anchor Guard (`nameAnchorGuard.ts`):** Pure-code check on the top 8 non-empty lines of uploaded/updated CVs against `locked_full_name`. Mismatches set `name_mismatch_flag = true`, pause auto-apply, lock edits (`403`), invalidate the session, and alert the Father Dashboard.
- **Zero-Hallucination CV Studio (`cvSanitizer.ts`):** Rewrites CVs strictly from verified facts + `approved_keywords` within institute token quotas (`tokens_used < token_limit`), renders `/tmp/tailored_<jobId>.pdf` inside `try/finally`, and leaves `Master_CV.pdf` untouched on `#attachCV`.
- **Permission-Gated Dispatch:** Runs daily at `09:00` IST (`Asia/Kolkata`) for `ACTIVE` candidates (`auto_apply_paused = false`, `name_mismatch_flag = false`) with deterministic `jobId`s (`<candidateId>_<module>_YYYY-MM-DD`).

---

## How to Run All the Apps

### 1. Provision Supabase Database
1. Open **Supabase Dashboard → SQL Editor → New query**.
2. Paste and run [supabase/migrations/001_autoshortlist_schema.sql](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/supabase/migrations/001_autoshortlist_schema.sql).

### 2. Configure `.env`
Copy `.env.example` to `.env` and fill in:
- `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY` (`sb_secret_...` from **Settings → API Keys → Secret keys**)
- `DB_ENCRYPTION_SECRET` (32+ char random secret)
- `GROQ_API_KEY` & `GROQ_MODEL` (`llama-3.3-70b-versatile`)
- `FATHER_ADMIN_EMAIL`, `FATHER_ADMIN_PASS`, `WEB_BASE_URL`
- `SMTP_*`, `ADMIN_ALERT_EMAIL`, `LANE_PROXIES`

### 3. Option A — Run Everything with Docker Compose (Recommended)
Starts `redis`, `api-gateway`, `dispatch-scheduler`, `worker-naukri`, `worker-indeed`, and `worker-global` with a shared `/tmp` scratch volume:
```bash
docker compose up -d --build
```

Check status & logs:
```bash
docker compose ps
docker compose logs -f api-gateway dispatch-scheduler worker-naukri
```

### 4. Option B — Build & Run Locally (Without Docker for Node Services)
Ensure Redis is running locally (`REDIS_URL=redis://localhost:6379` in `.env`), then build all workspaces:
```bash
npm install
npm run build
```

Start each service in its own terminal:
```bash
# Terminal 1: API Gateway + Glassmorphism Console (port 3001)
node services/api-gateway/dist/server.js

# Terminal 2: 9:00 AM IST Dispatch Scheduler
node services/dispatch-scheduler/dist/index.js

# Terminal 3: Naukri 4-Lane Worker
node services/worker-naukri/dist/index.js

# Terminal 4: Indeed 4-Lane Worker
node services/worker-indeed/dist/index.js

# Terminal 5: Global 4-Lane Worker
node services/worker-global/dist/index.js
```

### 5. Dashboard & Console URLs
| Page | URL | Who Can Access |
| :--- | :--- | :--- |
| **Login** | `http://localhost:3001/login` | Public (sign in with `FATHER_ADMIN_EMAIL` / `FATHER_ADMIN_PASS` or provisioned credentials) |
| **Change Password** | `http://localhost:3001/change-password` | Any signed-in user with `must_reset_password = true` |
| **Father Dashboard** | `http://localhost:3001/father-dashboard` | `FATHER_ADMIN`, `OPS_SUPPORT` |
| **Institute Dashboard** | `http://localhost:3001/institute-dashboard` | `INSTITUTE_ADMIN` (and `FATHER_ADMIN`) |
| **Individual Dashboard** | `http://localhost:3001/individual-dashboard` | `INDIVIDUAL_USER` (and `FATHER_ADMIN`) |
| **Auto Role Router** | `http://localhost:3001/` | Redirects automatically to the signed-in user's dashboard |
| **Health Check** | `http://localhost:3001/health` | Public (`{ status: "ok" }`) |
