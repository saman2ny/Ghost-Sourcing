# AutoShortlist (NaukriGhost)

Automated, multi-tenant 24/7 Naukri job application engine with a **Glassmorphism Console**, **4-lane BullMQ worker**, **Groq ATS tailoring**, and **pgcrypto-encrypted Supabase storage**.

---

## Project Structure

| Path | Purpose |
| :--- | :--- |
| [supabase/schema.sql](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/supabase/schema.sql) | Tables (`institutes`, `candidates`, `applied_jobs`) & `pgcrypto` RPCs |
| [docker-compose.yml](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/docker-compose.yml) | Redis + `naukri-ghost-agent` with hot reload (`node --watch`) |
| [agent/index.js](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/agent/index.js) | App entrypoint (boots worker, scheduler, and web server) |
| [agent/onboard.js](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/agent/onboard.js) | CLI tool to onboard a candidate + capture live Naukri `storageState` |
| [agent/seed_sample.js](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/agent/seed_sample.js) | Quick script to seed `DREAM PLACERS ACADEMY` + 1 sample candidate |
| [agent/templates/base_cv.html](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/agent/templates/base_cv.html) | Single-page ATS HTML resume template |
| [agent/src/](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/agent/src) | Modular core: `config.js`, `groq.js`, `pdf.js`, `naukri.js`, `worker.js`, `server.js` |
| [agent/public/](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/agent/public) | Glassmorphism UI: `login.html` and `dashboard.html` |

---

## How the CV Pipeline Works

1. **Tailor:** `tailorResumeWithGroq` scores the JD (`0–100`) and tailors headline, summary, skills, and projects using **only** the candidate's `approved_keywords` (skips JDs `< 70`).
2. **Render PDF:** `buildTailoredHtml` fills `base_cv_html` (or `agent/templates/base_cv.html` if `NULL`), renders an A4 PDF in `/tmp` via Playwright `page.pdf()`, and deletes the temp file immediately after reading the buffer.
3. **Upload & Apply:** `uploadTailoredCvToProfile` uploads the PDF to `#attachCV` on Naukri, opens the JD, clicks **Apply**, and auto-answers the screening chatbot drawer.
4. **Save to DB & Email:** Logs the result (`APPLIED` / `EXTERNAL_REDIRECT` / `FAILED`) to `applied_jobs`, emails the candidate with the JD + tailored PDF, and saves refreshed `storageState` cookies back to `candidates` (never calls `/logout`).

---

## Quick Start (End-to-End)

### 1. Database Setup (Supabase)
Run [supabase/schema.sql](file:///Users/ramyadhamodharan/Sam-hub/Ghost-Sourcing/supabase/schema.sql) in **Supabase Dashboard → SQL Editor**.

### 2. Environment (`.env`)
Copy `.env.example` to `.env` and set:
- `SUPABASE_URL` — your Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY` — **`sb_secret_...`** key from **Settings → API Keys → Secret keys** *(not the `anon`/publishable key)*
- `DB_ENCRYPTION_SECRET` — 32+ char secret for `pgcrypto`
- `GROQ_API_KEY` — your Groq API key (`GROQ_MODEL=llama-3.3-70b-versatile`)
- `DASHBOARD_USER` / `DASHBOARD_PASS` — Glassmorphism Console login
- `LANE_PROXIES`, `SMTP_*`, `ADMIN_ALERT_EMAIL`

### 3. Start the Stack
```bash
docker compose up -d --build
```
- **Console:** `http://localhost:3001/login`
- **Health:** `http://localhost:3001/health`
- **Logs:** `docker compose logs -f naukri-ghost-agent`

---

## Manual Data Feeding Commands

### Option 1: Seed Sample Institute & Candidate
```bash
node agent/seed_sample.js
```

### Option 2: Onboard a Real Candidate (Interactive + Live Naukri Login)
```bash
cd agent && npm install && node onboard.js
```

### Option 3: Onboard via CLI Flags
```bash
node agent/onboard.js \
  --institute-id "<INSTITUTE_UUID>" \
  --full-name "Aarav Sharma" \
  --email "aarav.sharma@dreamplacers.in" \
  --naukri-email "aarav.naukri@gmail.com" \
  --naukri-password "YourNaukriPassword" \
  --keywords "Node.js,React,PostgreSQL,Express.js,JavaScript" \
  --notice-period "Immediate" \
  --expected-ctc "6 LPA" \
  --location "Bengaluru" \
  --experience "1 Year"
```

### Option 4: Direct SQL Management (Supabase SQL Editor)
```sql
-- Add an institute
INSERT INTO institutes (name, admin_email, plan_tier, daily_candidate_limit)
VALUES ('DREAM PLACERS ACADEMY', 'admin@dreamplacers.in', 'ACTIVE', 20)
RETURNING id, name;

-- Check candidates & status
SELECT id, full_name, email, status, current_location FROM candidates;

-- Re-activate a candidate after OTP/CAPTCHA verification
UPDATE candidates SET status = 'ACTIVE' WHERE email = 'aarav.sharma@dreamplacers.in';

-- Stop applications for a placed candidate
UPDATE candidates SET status = 'PLACED' WHERE email = 'aarav.sharma@dreamplacers.in';
```
