# AutoShortlist — Multi-Tenant Career Automation Platform

Enterprise career sourcing & automated job application platform built with **Angular 19 Micro-Frontends**, **Rust (Axum) Microservices**, **Playwright Automation Workers**, **PostgreSQL / Supabase**, **Redis / BullMQ**, and **Groq AI**.

**Quick Links:** [User Roles](#user-roles) &middot; [Architecture](#architecture) &middot; [Quick Start](#quick-start) &middot; [Application URLs](#application-urls) &middot; [Database Migrations](supabase/migrations)

---

## User Roles

| Role | Access Scope | Key Capabilities | Default Workspace |
| :--- | :--- | :--- | :--- |
| **Super Admin** (`FATHER_ADMIN`) | Platform-Wide | Manage partner organizations, toggle active/suspended status, approve AI Token Recharge & Candidate Seat Top-Up requests, oversee direct candidates and platform KPIs | [`/super-admin`](http://localhost:4200/super-admin) |
| **Organization Admin** (`INSTITUTE_ADMIN`) | Organization / Placement Partner | Manage enrolled candidates, run Naukri & Indeed 3-module workflows (Auto-Apply, Signup, Invite), 2-Step Global Search with per-JD tailored CVs, Insights, and track Seat & AI Token quotas | [`/naukri`](http://localhost:4200/naukri) |
| **Candidate Member** (`INDIVIDUAL` / `CANDIDATE`) | Self-Service | Personal career dashboard, Groq AI keyword generator, Naukri/Indeed automation controls, Global Search with tailored CVs, Career Insights, and application logs | [`/candidate`](http://localhost:4200/candidate) |

---

## Architecture

| Service | Port | Tech | Source | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| `angular-shell` | `4200` | Angular 19 + Nginx | [`angular-mfe/`](angular-mfe) | Host shell + lazy-loaded MFEs (`father`, `personal`, `candidates`, `naukri`, `indeed`, `global`, `insights`, `logs`) |
| `bff-gateway` | `4000` | Rust (Axum) | [`rust-workspace/services/bff-gateway`](rust-workspace/services/bff-gateway) | Unified `/api/*` API gateway routing to Rust services & Playwright sidecar |
| `auth-service` | `4001` | Rust (Axum) | [`rust-workspace/services/auth-service`](rust-workspace/services/auth-service) | JWT login, session verification (`/api/auth/me`) & logout |
| `candidate-service` | `4002` | Rust (Axum) | [`rust-workspace/services/candidate-service`](rust-workspace/services/candidate-service) | Candidate/member profile updates, CV readiness gate & Groq AI keyword generation |
| `portal-service` | `4003` | Rust (Axum) | [`rust-workspace/services/portal-service`](rust-workspace/services/portal-service) | Role overviews, live Naukri/Indeed progress, Co-Pilot review, session resume, recharge/seat requests & logs |
| `global-service` | `4004` | Rust (Axum) | [`rust-workspace/services/global-service`](rust-workspace/services/global-service) | 2-step Global Search across 18 live enterprise ATS & remote boards + Groq CV-vs-JD tailoring |
| `api-gateway` | `3001` | Node.js / Express | [`services/api-gateway`](services/api-gateway) | Portal OTP onboarding, self-onboarding invites, queue triggers, recharge/seat request APIs & email receipts |
| `worker-naukri` | — | Node.js + Playwright | [`services/worker-naukri`](services/worker-naukri) | Strict 3-green-tick Naukri auto-apply, CAPTCHA/rate-limit safety state machine & Co-Pilot tailoring |
| `worker-indeed` | — | Node.js + Playwright | [`services/worker-indeed`](services/worker-indeed) | Indeed auto-apply & onboarding worker |
| `dispatch-scheduler` | — | Node.js + BullMQ | [`services/dispatch-scheduler`](services/dispatch-scheduler) | Scheduled batch job dispatcher |
| `redis` | `6379` | Redis 7 | [`docker-compose.yml`](docker-compose.yml) | BullMQ queues, live run state, safety pause flags & request queues |

---

## Quick Start

1. Copy [`.env.example`](.env.example) to `.env` and configure your Supabase, JWT, Groq, and SMTP credentials.
2. Apply SQL migrations from [`supabase/migrations/`](supabase/migrations) in your Supabase SQL Editor.
3. Start the entire stack from the repository root using [`docker-compose.yml`](docker-compose.yml):

```bash
docker compose up --build -d
```

4. Check container health:

```bash
docker compose ps
```

---

## Application URLs

- **Web Console:** [http://localhost:4200](http://localhost:4200)
- **BFF Gateway Health:** [http://localhost:4000/api/health](http://localhost:4000/api/health)

| Workspace | Route |
| :--- | :--- |
| Sign In / Auto-Redirect | [http://localhost:4200](http://localhost:4200) |
| Super Admin Console | [http://localhost:4200/super-admin](http://localhost:4200/super-admin) |
| Candidate Console | [http://localhost:4200/candidate](http://localhost:4200/candidate) |
| Candidates Roster | [http://localhost:4200/candidates](http://localhost:4200/candidates) |
| Naukri — Auto-Apply / Signup / Invite | [`/naukri`](http://localhost:4200/naukri) &middot; [`/naukri/signup`](http://localhost:4200/naukri/signup) &middot; [`/naukri/invite`](http://localhost:4200/naukri/invite) |
| Indeed — Auto-Apply / Signup / Invite | [`/indeed`](http://localhost:4200/indeed) &middot; [`/indeed/signup`](http://localhost:4200/indeed/signup) &middot; [`/indeed/invite`](http://localhost:4200/indeed/invite) |
| Global Search (2-Step AI) | [http://localhost:4200/global](http://localhost:4200/global) |
| Interview & Round Tracker | [http://localhost:4200/interviews](http://localhost:4200/interviews) |
| Career & Placement Insights | [http://localhost:4200/insights](http://localhost:4200/insights) |
| Application Logs | [http://localhost:4200/logs](http://localhost:4200/logs) |
