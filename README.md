# AutoShortlist — Angular 19 MFE + Rust Microservices + Playwright Workers

Multi-tenant automated job sourcing & application platform built with **Angular 19 Micro-Frontends**, **Rust (Axum) Microservices**, **Playwright Automation Workers**, **PostgreSQL / Supabase**, **Redis / BullMQ**, and **Groq AI**.

Supports all three roles:
- **Father Admin (`FATHER_ADMIN`)** — Platform KPIs, institute management (status, seat/token quotas, modules), recharge & seat top-up approvals, and individual user overview.
- **Institute Admin (`INSTITUTE_ADMIN`)** — Candidate roster, Naukri & Indeed 3-module workflows (Auto-Apply, Signup, Invite Existing), 2-step Global Search with per-JD tailored CVs, Insights, AI Token & Seat quota tracking, and logs.
- **Personal / Individual User (`INDIVIDUAL` / `CANDIDATE`)** — Self-service dashboard, Groq AI keyword generator, portal controls, Global Search, Insights, and logs.

---

## Architecture

| Service | Port | Tech | Responsibility |
| :--- | :--- | :--- | :--- |
| `angular-shell` | `4200` | Angular 19 + Nginx | Host shell + lazy-loaded MFEs (`father`, `personal`, `candidates`, `naukri`, `indeed`, `global`, `insights`, `logs`) |
| `bff-gateway` | `4000` | Rust (Axum) | Single `/api/*` entry point routing to Rust services & Playwright sidecar gateway |
| `auth-service` | `4001` | Rust (Axum) | JWT login, session verification (`/api/auth/me`) & logout |
| `candidate-service` | `4002` | Rust (Axum) | Candidate/personal profile updates, CV readiness gate & Groq AI keyword generation |
| `portal-service` | `4003` | Rust (Axum) | Overviews, live Naukri/Indeed progress, Co-Pilot review, session resume, recharge/seat requests & logs |
| `global-service` | `4004` | Rust (Axum) | 2-step Global Search across 18 live ATS/remote sources + Groq CV-vs-JD tailoring |
| `api-gateway` | `3001` | Node.js / Express | Portal OTP onboarding sidecar, invites, queue triggers, token/seat request APIs & email receipts |
| `worker-naukri` | — | Node.js + Playwright | Strict 3-green-tick Naukri auto-apply, CAPTCHA/rate-limit safety state machine & Co-Pilot tailoring |
| `worker-indeed` | — | Node.js + Playwright | Indeed auto-apply & onboarding worker |
| `dispatch-scheduler` | — | Node.js + BullMQ | Scheduled batch dispatcher |
| `redis` | `6379` | Redis 7 | BullMQ queues, live run state, pause flags & request queues |

---

## Quick Start

1. Copy `.env.example` to `.env` and fill in your Supabase, JWT, Groq, and SMTP credentials.
2. Start the entire stack from the repository root:

```bash
docker compose up --build -d
```

3. Check container health:

```bash
docker compose ps
```

---

## URLs

- **Web App:** http://localhost:4200
- **BFF Gateway Health:** http://localhost:4000/api/health

| Role | Default Route |
| :--- | :--- |
| Father Admin (`FATHER_ADMIN`) | `/father` |
| Institute Admin (`INSTITUTE_ADMIN`) | `/naukri` |
| Personal / Individual | `/personal` |
