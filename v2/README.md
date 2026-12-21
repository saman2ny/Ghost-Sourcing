# AutoShortlist v2 — Angular 19 MFE + Rust Microservices

Isolated **v2** stack running on separate ports (`UI: 4200`, `BFF: 4000`) alongside your live **v1** stack (`port 3001` + Playwright workers), sharing the same Redis & Supabase database with zero disruption.

Supports all three roles:
- **Father Admin (`FATHER_ADMIN`)** — Platform KPIs, institute management (status, seat/token quotas, modules), and individual user overview.
- **Institute Admin (`INSTITUTE_ADMIN`)** — Candidate roster, Naukri/Indeed auto-apply, Global Search, and logs.
- **Personal / Individual User (`INDIVIDUAL` / `CANDIDATE`)** — Self-service dashboard, Groq AI keyword generator, portal controls, Global Search, and logs.

---

## Architecture

| Service | Port | Tech | Responsibility |
| :--- | :--- | :--- | :--- |
| `angular-shell` | `4200` | Angular 19 + Nginx | Host shell + 7 lazy-loaded MFEs (`father`, `personal`, `candidates`, `naukri`, `indeed`, `global`, `logs`) |
| `bff-gateway` | `4000` | Rust (Axum) | Single `/api/*` entry point; routes to Rust services or v1 legacy sidecar |
| `auth-service` | `4001` | Rust (Axum) | JWT session verification (`/api/auth/me`) & logout (`/api/auth/logout`) |
| `candidate-service` | `4002` | Rust (Axum) | Candidate/personal profile updates & Groq AI keyword generation |
| `portal-service` | `4003` | Rust (Axum) | Father/Institute/Personal overviews, institute quota updates, Redis state & logs |
| `global-service` | `4004` | Rust (Axum) | Multi-source global job discovery (Remotive, Himalayas, Arbeitnow) & pitches |

---

## Prerequisites

1. **v1 stack running** so the shared Docker network (`ghost-sourcing_default`), Redis (`autoshortlist-redis:6379`), and legacy API gateway (`ghost-sourcing-api-gateway-1:3001`) are available.
2. **Root `.env` file** located one level above this folder (`../.env`):

```env
SUPABASE_URL=https://<your-project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<your-supabase-service-role-key>
JWT_SECRET=<same-jwt-secret-as-v1>
GROQ_API_KEY=<your-groq-api-key>
GROQ_MODEL=llama-3.1-8b-instant
```

---

## Quick Start

From inside the `v2/` folder:

```bash
# Build and start all v2 services
docker compose -f docker-compose.v2.yml up --build -d

# Check container status
docker compose -f docker-compose.v2.yml ps

# Tail logs
docker compose -f docker-compose.v2.yml logs -f

# Stop v2 (v1 remains untouched)
docker compose -f docker-compose.v2.yml down
```

---

## URLs

### Frontend (`http://localhost:4200`)

| Role | Page | URL |
| :--- | :--- | :--- |
| All Roles | Login / Auto-redirect | http://localhost:4200 |
| Father Admin | Platform & Institutes Console | http://localhost:4200/father |
| Personal / Individual | Self-Service Dashboard | http://localhost:4200/personal |
| Institute / Father | Candidates Roster | http://localhost:4200/candidates |
| Institute / Father | Naukri Auto-Apply | http://localhost:4200/naukri |
| Institute / Father | Indeed Auto-Apply | http://localhost:4200/indeed |
| All Roles | Global Search | http://localhost:4200/global |
| All Roles | Application Logs | http://localhost:4200/logs |

### Backend Health (`http://localhost:4000`)

- BFF Gateway: http://localhost:4000/api/health

---

## Login Credentials

v2 contains **no hardcoded credentials**. Sign in at http://localhost:4200 using your existing v1 Supabase accounts:

| Role | Email | Password | Default Route |
| :--- | :--- | :--- | :--- |
| Father Admin (`FATHER_ADMIN`) | `<your-father-admin-email>` | `<your-father-admin-password>` | `/father` |
| Institute Admin (`INSTITUTE_ADMIN`) | `<your-institute-admin-email>` | `<your-institute-admin-password>` | `/naukri` |
| Personal / Individual | `<your-personal-user-email>` | `<your-personal-user-password>` | `/personal` |
