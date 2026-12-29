export interface FaqItem {
  category: string;
  q: string;
  a: string;
}

export const FAQ_CATEGORIES = [
  'All',
  'Institutes & Academies',
  'Employers & Hiring',
  'Strict L1 Screening',
  'Candidates & Portals',
  'Pricing & Pilots',
  'Security, API & MCP',
] as const;

export const ALL_FAQS: FaqItem[] = [
  // 1. Institutes & Academies
  {
    category: 'Institutes & Academies',
    q: 'How does Institute onboarding & flexible seat scaling work?',
    a: 'Book a 20-minute walkthrough on /enquiry or select your seat count directly on /pricing. Our onboarding team provisions your isolated Organization Console with white-label branding (logo, accent color, custom header), ATS CV Studio, and 1-click Verified Shortlist Share Links within 24 hours. Scale seats anytime from 25 to 300+.',
  },
  {
    category: 'Institutes & Academies',
    q: 'What is the 4-Step Placement Workflow for institutes?',
    a: 'Step 1: Organization Console is provisioned with your seat quota. Step 2: Enroll candidates in one central Candidates tab (globally unique email, Country -> State -> City across 150,000+ cities, and Argon2id Candidate Portal login). Step 3: Build or import each student’s Master CV in ATS CV Studio. Step 4: Connect Naukri, Indeed, and Shine accounts and share Verified Shortlists with employers.',
  },
  {
    category: 'Institutes & Academies',
    q: 'How do Verified Shortlist Share Links work?',
    a: 'From your Organization Console, click Share Verified Shortlist Link to generate a protected /shortlist/:token URL showcasing your batch’s ATS scores, L1 Verified badges, target roles, verified skills, and notice periods. Logged-in hiring employers can review your cohort and send 1-click Interview Requests immediately.',
  },
  {
    category: 'Institutes & Academies',
    q: 'Can coaching institutes bundle JobScout seats into student course fees?',
    a: 'Yes. Many training academies include a JobScout Candidate Portal seat inside their placement-assistance fee. You track exact seat usage and AI token consumption in real time under Seats & Token Usage and can request instant +10 seat or +500K token top-ups anytime.',
  },

  // 2. Employers & Hiring
  {
    category: 'Employers & Hiring',
    q: 'How do Employers get access to JobScout?',
    a: 'To protect candidate privacy and keep our talent pool spam-free, Employer accounts are provisioned after a quick Demo / Verification via /enquiry. Once provisioned, your hiring team receives verified Employer Console credentials plus your own branded Company Careers Portal.',
  },
  {
    category: 'Employers & Hiring',
    q: 'Do Employers get their own branded Career Page like enterprise ATS tools?',
    a: 'Yes. Every provisioned Employer automatically receives a branded Careers Portal (/company/:slug/careers — "Careers at <Your Company> · Powered by JobScout") displaying all open jobs you post, with Role/Skill Search, Location & Experience filters, Job IDs, Openings, and 1-click Apply that automatically triggers your L1 screening.',
  },
  {
    category: 'Employers & Hiring',
    q: 'How is JobScout different from enterprise ATS tools like RippleHire or Workday?',
    a: 'Enterprise ATS tools require 3–6 months of IT/HRIS implementation, cost ₹15L–₹1Cr+/year, and only manage incoming applicants for one company. JobScout is a 2-sided Placement OS: you get your own Direct Jobs & Branded Careers Page PLUS immediate access to a verified talent pool across partner institutes with 0% agency commission.',
  },
  {
    category: 'Employers & Hiring',
    q: 'How does the sequential Employer Hiring Cycle work?',
    a: 'JobScout enforces a clean 4-stage business cycle: (1) Post an Open Role, (2) Assign L1 Technical Check to unscreened applicants or talent-pool candidates, (3) Request Interviews once a candidate is L1 Verified, and (4) Track every stage (Requested -> Accepted -> Scheduled -> Hired) in your Interview Pipeline.',
  },

  // 3. Strict L1 Screening
  {
    category: 'Strict L1 Screening',
    q: 'Can weak or generic candidates pass JobScout’s L1 Domain Screening?',
    a: 'No. Correct answers and grading rubrics never leave the server. Candidates must pass BOTH Section 1 (5 Hard Domain Debugging/Architecture MCQs >= 30/50) AND Section 2 (2 Real Production Incident Scenarios >= 30/50) with >= 75/100 overall. Shallow or generic answers truly FAIL with exact missed technical concepts listed.',
  },
  {
    category: 'Strict L1 Screening',
    q: 'Which technical domains are covered in Strict L1 Screening?',
    a: 'Six production-hardened engineering tracks: DevOps / Cloud & SRE, Frontend (React & TypeScript), Backend (Java, Node.js & SQL), Data / AI & ML Engineering, Forward Deployed Engineer (FDE), and QA & Test Automation.',
  },
  {
    category: 'Strict L1 Screening',
    q: 'How does Anti-Cheat Proctoring work during L1 Assessments?',
    a: 'Every L1 assessment is strictly timed (15 minutes), monitors browser tab switches via visibility tracking (3 or more tab switches automatically DISQUALIFY the attempt with 0/100), and blocks/penalizes copy-paste inside scenario response boxes.',
  },
  {
    category: 'Strict L1 Screening',
    q: 'Who assigns L1 Assessments, and are external applicants separated from the Candidate Portal?',
    a: 'L1 Assessments are assigned strictly by Employers for their specific company and role (/assess/:token). Applicants take the exam on a dedicated, company-branded assessment screen — completely separated from JobScout’s paid Candidate Portal tools.',
  },

  // 4. Candidates & Portals
  {
    category: 'Candidates & Portals',
    q: 'How does the RealPay Swipe Deck calculate "Money you keep"?',
    a: 'Every role on the RealPay Swipe Deck resolves country, currency, and local rent strictly from the job’s own location (e.g., Bengaluru in INR, Toronto in CAD, Austin in USD) across 250 countries and 148,000+ cities. When a listing includes salary, we show Likely In-Hand Pay minus Local Rent minus Local Commute = Money you keep. If a job or internship does not list pay, we honestly display "Pay not listed" instead of guessing.',
  },
  {
    category: 'Candidates & Portals',
    q: 'How does LinkedIn Co-Pilot work on Global plans?',
    a: 'To protect candidate accounts, JobScout never stores LinkedIn passwords or session cookies and never runs unattended browser automation on LinkedIn. LinkedIn Co-Pilot prepares your tailored resume (using only your real skills) and draft screening answers in Review Queue so you can click Open & Apply Manually in your own browser and mark it submitted.',
  },
  {
    category: 'Candidates & Portals',
    q: 'How do Recruiter Swipe Deck, Match Chat & Interview Booking work?',
    a: 'Partner recruiters browse anonymized candidate cards (skills, experience, city hub, L1 verified badge — zero personal email/phone pre-match). Once both sides match, identity unlocks, Match Chat opens, and either side can propose 1–3 interview slots and download an RFC 5545 .ics calendar invite.',
  },
  {
    category: 'Candidates & Portals',
    q: 'How does ATS CV Studio calculate the 0–100 ATS Readiness score?',
    a: 'Unlike generic resume builders that inflate empty templates, ATS CV Studio starts at 0/100 and scores strictly on Target Keywords proven inside Projects/Experience (35 pts), Impact & Quantified Metrics (25 pts), Domain Fit (20 pts), Profile (10 pts), and Education (10 pts). CVs with zero projects/experience are hard-capped at <= 25/100 until real proof is added.',
  },
  {
    category: 'Candidates & Portals',
    q: 'Does JobScout overwrite a candidate’s existing Naukri, Indeed, or Shine CV?',
    a: 'Never. Connect Existing Account mode signs in cleanly with OTP verification and zero CV overwrite. Create Fresh Account mode walks through complete native registration fields cleanly.',
  },
  {
    category: 'Candidates & Portals',
    q: 'How does the 3-account lifetime limit per portal (Naukri, Indeed, Shine) work?',
    a: 'PostgreSQL enforces an atomic lifetime cap of 3 accounts per portal per candidate (shared across Institute Admin and Candidate logins) using advisory locks and partial unique indexes. Soft-deleting an account does not reset the 3/3 lifetime count, and parallel duplicate email/phone attempts are blocked atomically with HTTP 409/403.',
  },
  {
    category: 'Candidates & Portals',
    q: 'Where do live openings in Industry Talent Markets come from?',
    a: 'Industry Talent Markets aggregates deduplicated public job feeds every 2 hours across Direct Career Boards (Greenhouse, Lever, Ashby, Workday, SmartRecruiters), Remote-first boards (WeWorkRemotely, RemoteOK, Remotive, Himalayas, Jobicy, Arbeitnow), and regional feeds — filterable by Role, Country, City, Experience Band, and Source.',
  },

  // 5. Pricing & Pilots
  {
    category: 'Pricing & Pilots',
    q: 'Are all prices transparent and what currency are they billed in?',
    a: 'Yes — every tier is published transparently in both INR and USD (excluding GST/VAT/applicable taxes): Individuals (B2C) at ₹499 / ₹1,999 / ₹4,999 per month ($9 / $29 / $59 Global); Institutes (B2B) with flexible seat scaling starting at ₹14,900/mo ($149/mo, 25–75 seats), ₹34,900/mo ($399/mo, 100–300 seats), and Custom Institute (300+ seats); and Employer Hiring Console at ₹4,999/mo ($59/mo), ₹12,900/mo ($149/mo), and Custom Employer — all with 0% placement commission.',
  },
  {
    category: 'Pricing & Pilots',
    q: 'What happens if we downgrade or pause a paid plan?',
    a: 'Zero data loss: all existing candidate CVs, swipe history, interview logs, and placement offer records remain safely preserved in PostgreSQL until you reactivate or adjust your seat tier.',
  },
  {
    category: 'Pricing & Pilots',
    q: 'What are AI Tokens used for and how do top-ups work?',
    a: 'AI Tokens power Groq-accelerated ATS CV tailoring, target role/skill keyword generation, and interview preparation drills. Each plan includes a generous monthly token wallet, and additional +500K token packs ($29) or +10 seat packs ($59) can be requested directly inside your workspace.',
  },

  // 6. Security, API & MCP
  {
    category: 'Security, API & MCP',
    q: 'How are passwords and dashboard URLs protected?',
    a: 'Every password is protected with HMAC-SHA256 server-side Pepper + Argon2id hashing, and administrative consoles enforce 6-digit TOTP 2FA. Every dashboard route and external link (/shortlist/:token, /assess/:token, /company/:slug/careers) enforces Zero-Trust authentication, strict role allowlists, and token-format validation.',
  },
  {
    category: 'Security, API & MCP',
    q: 'Where is JobScout hosted and who owns the database?',
    a: 'JobScout runs on a 100% self-hosted Docker Compose stack with PostgreSQL 16 (with Row-Level Security), Redis, RustFS S3-compatible object storage, Rust high-speed microservices, and Node.js API Gateway — zero third-party BaaS lock-in.',
  },
  {
    category: 'Security, API & MCP',
    q: 'Can we connect Claude, ChatGPT, Cursor, or custom agents to JobScout? Is MCP free?',
    a: 'JobScout ships with a paid, credit-metered Streamable HTTP MCP server (POST /mcp) requiring a scoped Bearer API key (js_mcp_live_...). Each tool call deducts 1–5 MCP credits (returning HTTP 402 Payment Required when exhausted) and is available on Institute Growth (₹34,900/mo | $399/mo), Employer Hiring Pro (₹12,900/mo | $149/mo), Custom Enterprise, or standalone pay-as-you-go credit packs.',
  },
];
