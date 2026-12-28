/**
 * ============================================================================
 * Strict L1 Domain Screening Engine (`l1Screening.routes.ts`)
 * ============================================================================
 * Authentic, zero-fluff technical domain gate across 6 core engineering tracks.
 * - Server-side grading only (correct answers & rubrics NEVER sent to client).
 * - Hard Pass Gate: Total >= 75/100 AND MCQ >= 30/50 AND Scenario >= 30/50.
 * - Anti-Cheat Proctoring: >= 3 tab switches -> automatic DISQUALIFIED (0/100).
 * - Generic / buzzword / shallow answers TRULY FAIL with exact missed concepts.
 * ============================================================================
 */

import crypto from 'node:crypto';
import { Router, Response } from 'express';
import { SupabaseClient } from '@autoshortlist/shared-core';
import { AuthedRequest } from '../middleware/auth';

interface McqQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  concept: string;
}

interface ScenarioQuestion {
  id: string;
  prompt: string;
  minWords: number;
  conceptGroups: Array<{ label: string; keywords: string[] }>;
}

interface DomainBank {
  key: string;
  label: string;
  tagline: string;
  durationSec: number;
  mcqs: McqQuestion[];
  scenarios: ScenarioQuestion[];
}

const DOMAIN_BANKS: Record<string, DomainBank> = {
  devops: {
    key: 'devops',
    label: 'DevOps, Cloud & SRE',
    tagline: 'Kubernetes debugging, Docker security, Terraform state, Linux internals & zero-downtime CI/CD',
    durationSec: 900,
    mcqs: [
      {
        id: 'do-m1',
        prompt: 'A Kubernetes pod repeatedly restarts with Exit Code 137 (`OOMKilled`). What is the exact root cause and first remediation?',
        options: [
          'The container exceeded its cgroup memory limit and the Linux OOM killer sent SIGKILL; profile heap/memory leaks and tune requests/limits.',
          'The liveness probe returned HTTP 404; increase initialDelaySeconds.',
          'The container image tag was missing; switch imagePullPolicy to Always.',
          'DNS resolution failed in CoreDNS; restart kube-proxy.',
        ],
        correctIndex: 0,
        concept: 'Kubernetes OOMKilled (Exit Code 137 / cgroup memory limits)',
      },
      {
        id: 'do-m2',
        prompt: 'In Linux, `df -h` shows 100% disk used on `/var`, yet `du -sh /var/*` only accounts for 40%. What is the most likely cause?',
        options: [
          'A running process still holds an open file descriptor to a deleted large log file; inspect with `lsof +L1` and truncate/reload the process.',
          'Swap space is full; run `swapoff -a`.',
          'The ext4 filesystem needs defragmentation.',
          'Network buffers are consuming disk blocks.',
        ],
        correctIndex: 0,
        concept: 'Linux open file descriptors on deleted files (`lsof +L1`)',
      },
      {
        id: 'do-m3',
        prompt: 'Why should Terraform remote state (e.g. S3) ALWAYS be paired with state locking (e.g. DynamoDB or native lockfile)?',
        options: [
          'To prevent concurrent `terraform apply` runs from corrupting state and creating duplicate/orphaned cloud resources.',
          'To compress `.tfstate` JSON files by 50%.',
          'To avoid writing `variables.tf` files.',
          'To automatically rotate AWS IAM access keys.',
        ],
        correctIndex: 0,
        concept: 'Terraform remote state locking & concurrency safety',
      },
      {
        id: 'do-m4',
        prompt: 'Which Dockerfile practice BOTH shrinks final image size AND minimizes production attack surface?',
        options: [
          'Multi-stage build copying only compiled artifacts into a minimal/distroless runtime image running as a non-root `USER`.',
          'Using `FROM ubuntu:latest` and running `apt-get upgrade` in every layer.',
          'Storing `.env` secrets inside `ENV` layers so containers boot faster.',
          'Running `chmod 777 /app` as root for compatibility.',
        ],
        correctIndex: 0,
        concept: 'Docker multi-stage builds & non-root least-privilege runtime',
      },
      {
        id: 'do-m5',
        prompt: 'During a rolling deployment in Kubernetes, users see intermittent 502 errors for 5 seconds when old pods terminate. What fixes this cleanly?',
        options: [
          'Configure a `readinessProbe`, handle `SIGTERM` gracefully to drain in-flight requests, and add a `preStop` sleep hook so kube-proxy removes endpoints first.',
          'Delete the Service object and recreate it after rollout.',
          'Set `terminationGracePeriodSeconds: 0` so pods die instantly.',
          'Disable TLS on the Ingress controller.',
        ],
        correctIndex: 0,
        concept: 'Zero-downtime K8s termination (`SIGTERM`, `preStop`, readinessProbe)',
      },
    ],
    scenarios: [
      {
        id: 'do-s1',
        prompt: 'Production Incident: Immediately after a Jenkins/CI release, API error rate jumps to 35% with 502 Bad Gateway and pods entering CrashLoopBackOff. Detail your exact step-by-step triage commands, immediate mitigation (rollback), root-cause investigation, and long-term CI/CD guardrail.',
        minWords: 25,
        conceptGroups: [
          { label: 'Pod & log triage (`kubectl describe` / `logs --previous`)', keywords: ['kubectl', 'describe', 'logs', 'previous', 'events', 'exit code', 'oom'] },
          { label: 'Immediate rollback (`rollout undo` / previous image tag)', keywords: ['rollback', 'rollout undo', 'revert', 'previous version', 'canary', 'blue-green'] },
          { label: 'Root-cause verification (env/config/db/memory)', keywords: ['config', 'secret', 'env', 'migration', 'memory', 'readiness', 'healthcheck', 'probe'] },
          { label: 'Preventive CI/CD guardrail (smoke test / canary / alerts)', keywords: ['smoke', 'staging', 'canary', 'alert', 'prometheus', 'grafana', 'automated', 'pipeline'] },
        ],
      },
      {
        id: 'do-s2',
        prompt: 'Architecture & Security: A developer accidentally committed an AWS secret key to a public Git repo and ran `git push`. Explain the exact remediation sequence (not just deleting the commit) and how you prevent this across the org permanently.',
        minWords: 25,
        conceptGroups: [
          { label: 'Immediate credential revocation & rotation', keywords: ['revoke', 'rotate', 'disable', 'deactivate', 'invalidate', 'iam'] },
          { label: 'Audit blast radius (CloudTrail / access logs)', keywords: ['cloudtrail', 'audit', 'logs', 'activity', 'unauthorized', 'access'] },
          { label: 'Git history scrub (`filter-repo` / BFG / force push)', keywords: ['history', 'filter-repo', 'bfg', 'rewrite', 'purge', 'force'] },
          { label: 'Prevention (OIDC / Vault / pre-commit secret scanning)', keywords: ['oidc', 'vault', 'secrets manager', 'gitleaks', 'trufflehog', 'pre-commit', 'secret scanning', 'iam role'] },
        ],
      },
    ],
  },

  frontend_react: {
    key: 'frontend_react',
    label: 'Frontend (React & TypeScript)',
    tagline: 'React rendering internals, async race conditions, Web Vitals, TypeScript safety & browser security',
    durationSec: 900,
    mcqs: [
      {
        id: 'fe-m1',
        prompt: 'Why does using array `index` as a React `key` break component state when items are inserted, deleted, or reordered?',
        options: [
          'React matches elements by key across renders, so shifting indices reuses the wrong component instance and preserves stale local state/DOM focus.',
          'React forbids numeric keys in StrictMode and throws a compile error.',
          'It prevents CSS Flexbox from recalculating layout.',
          'It disables Virtual DOM diffing completely.',
        ],
        correctIndex: 0,
        concept: 'React reconciliation & stable keys',
      },
      {
        id: 'fe-m2',
        prompt: 'A search input fires `fetch()` on every keystroke. Typing "react" quickly sometimes shows stale results for "re" after "react" finishes. What is the clean React fix?',
        options: [
          'Use `AbortController` in the `useEffect` cleanup (plus debouncing) to cancel in-flight stale requests before applying state.',
          'Wrap `fetch()` inside `useMemo()`.',
          'Store the search string in `localStorage`.',
          'Call `window.location.reload()` on input change.',
        ],
        correctIndex: 0,
        concept: 'Async race conditions & AbortController cleanup',
      },
      {
        id: 'fe-m3',
        prompt: 'Why is storing a JWT in `localStorage` riskier than an `HttpOnly; Secure; SameSite=Lax` cookie?',
        options: [
          'Any XSS script running on the page can read `localStorage` and exfiltrate the token, whereas `HttpOnly` cookies are inaccessible to JavaScript.',
          '`localStorage` is automatically cleared on every page refresh.',
          '`localStorage` cannot store strings longer than 128 bytes.',
          'Browsers block `localStorage` over HTTPS.',
        ],
        correctIndex: 0,
        concept: 'XSS protection & HttpOnly cookie security',
      },
      {
        id: 'fe-m4',
        prompt: 'In TypeScript, what is the critical safety difference between `unknown` and `any`?',
        options: [
          '`unknown` forces type narrowing/validation before accessing properties or calling methods, whereas `any` disables type checking entirely.',
          '`unknown` is only valid in `.d.ts` files.',
          '`any` is evaluated at runtime while `unknown` is stripped.',
          'There is no difference; they are aliases.',
        ],
        correctIndex: 0,
        concept: 'TypeScript `unknown` vs `any` type narrowing',
      },
      {
        id: 'fe-m5',
        prompt: 'Which Core Web Vital measures unexpected visual movement of page elements while loading (e.g. images without dimensions)?',
        options: [
          'CLS (Cumulative Layout Shift).',
          'TTFB (Time to First Byte).',
          'CORS (Cross-Origin Resource Sharing).',
          'DOMContentLoaded.',
        ],
        correctIndex: 0,
        concept: 'Core Web Vitals — CLS',
      },
    ],
    scenarios: [
      {
        id: 'fe-s1',
        prompt: 'Performance Incident: A React analytics dashboard renders 15,000 rows and freezes the browser for 3 seconds on every filter keystroke. Explain how you profile it and the exact architectural fixes you implement.',
        minWords: 25,
        conceptGroups: [
          { label: 'Profiling (React DevTools Profiler / Chrome Performance flamegraph)', keywords: ['profiler', 'devtools', 'flamegraph', 'performance', 're-render', 'render'] },
          { label: 'DOM Virtualization / Windowing or server pagination', keywords: ['virtual', 'window', 'tanstack', 'pagination', 'infinite', 'chunk'] },
          { label: 'Input responsiveness (debounce / useDeferredValue / startTransition)', keywords: ['debounce', 'transition', 'deferred', 'throttle', 'memo', 'usememo'] },
          { label: 'Avoiding unnecessary re-renders (stable props / state colocation)', keywords: ['colocat', 'memo', 'selector', 'split', 'key', 'callback'] },
        ],
      },
      {
        id: 'fe-s2',
        prompt: 'Security & Architecture: A customer reports that pasting `<img src=x onerror=alert(1)>` into a bio field executes JavaScript for other users viewing their profile. Explain the vulnerability, immediate fix, and defense-in-depth headers.',
        minWords: 25,
        conceptGroups: [
          { label: 'Identify Stored XSS & unsafe HTML injection (`dangerouslySetInnerHTML`)', keywords: ['xss', 'stored', 'dangerouslysetinnerhtml', 'innerhtml', 'inject', 'script'] },
          { label: 'Sanitization & output encoding (DOMPurify / React default escaping)', keywords: ['sanitize', 'dompurify', 'escape', 'encode', 'plain text'] },
          { label: 'Content Security Policy (CSP) & HttpOnly cookies', keywords: ['csp', 'content-security-policy', 'httponly', 'cookie', 'header'] },
          { label: 'Backend input validation / allowlisting', keywords: ['backend', 'server', 'validate', 'strip', 'allowlist', 'whitelist'] },
        ],
      },
    ],
  },

  backend_java_node: {
    key: 'backend_java_node',
    label: 'Backend (Java, Node.js & Databases)',
    tagline: 'Concurrency & DB locks, SQL indexing, idempotency, memory/event-loop tuning & API security',
    durationSec: 900,
    mcqs: [
      {
        id: 'be-m1',
        prompt: 'Two concurrent API requests debit $100 from a wallet with $100 balance at the exact same millisecond, causing a -$100 balance. What is the correct database-level fix?',
        options: [
          'Use a database transaction with `SELECT ... FOR UPDATE` (or atomic `UPDATE ... WHERE balance >= 100`) plus a `CHECK (balance >= 0)` constraint.',
          'Add a 500ms `setTimeout` before the second query.',
          'Validate the balance only in the frontend React form.',
          'Store the balance in a global JavaScript variable.',
        ],
        correctIndex: 0,
        concept: 'Database concurrency control (`FOR UPDATE` / atomic conditional UPDATE / CHECK constraint)',
      },
      {
        id: 'be-m2',
        prompt: 'A PostgreSQL table has a composite B-Tree index on `(tenant_id, created_at)`. Which query CANNOT efficiently use this index as a leading key lookup?',
        options: [
          '`WHERE created_at > NOW() - INTERVAL \'7 days\'` (omits leading column `tenant_id`).',
          '`WHERE tenant_id = $1 AND created_at > $2`.',
          '`WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20`.',
          '`WHERE tenant_id = $1`.',
        ],
        correctIndex: 0,
        concept: 'Composite B-Tree leftmost-prefix rule',
      },
      {
        id: 'be-m3',
        prompt: 'Why should payment or webhook-processing POST endpoints require an `Idempotency-Key`?',
        options: [
          'So network retries or duplicate webhook deliveries return the original result instead of charging the customer or creating duplicate records twice.',
          'To compress JSON payloads over HTTP/2.',
          'To bypass authentication middleware.',
          'To replace database foreign keys.',
        ],
        correctIndex: 0,
        concept: 'API Idempotency Keys for safe retries',
      },
      {
        id: 'be-m4',
        prompt: 'In Node.js, running a heavy synchronous CPU loop (e.g. hashing or parsing a 200MB JSON synchronously) on a single Express route causes all other users to time out. Why?',
        options: [
          'Node.js runs JavaScript on a single event loop thread; blocking it starves all concurrent I/O callbacks until the CPU work finishes.',
          'Express automatically locks PostgreSQL during JSON parsing.',
          'TCP sockets close after 100ms in Node.js.',
          'Node.js cannot handle more than 2 HTTP connections.',
        ],
        correctIndex: 0,
        concept: 'Node.js single-threaded event loop starvation',
      },
      {
        id: 'be-m5',
        prompt: 'What is the "N+1 query problem" in ORM-backed APIs and how do you eliminate it?',
        options: [
          'Fetching N parent rows in 1 query and then running N separate queries in a loop for child rows; fix with `JOIN`, `WHERE id IN (...)` batching, or DataLoader.',
          'Adding N+1 indexes to a table; fix by dropping primary keys.',
          'Running N+1 microservices; fix by using GraphQL.',
          'Returning N+1 HTTP status codes.',
        ],
        correctIndex: 0,
        concept: 'N+1 query elimination via JOIN / batching',
      },
    ],
    scenarios: [
      {
        id: 'be-s1',
        prompt: 'Production Incident: PostgreSQL CPU hits 100% every morning at 10 AM and API latency jumps from 40ms to 12 seconds. Explain your exact diagnostic steps (`EXPLAIN ANALYZE`, `pg_stat_activity`), immediate stabilization, and permanent indexing/caching fixes.',
        minWords: 25,
        conceptGroups: [
          { label: 'Identify slow queries (`pg_stat_activity` / `pg_stat_statements` / `EXPLAIN ANALYZE`)', keywords: ['explain', 'analyze', 'pg_stat', 'slow query', 'seq scan', 'lock'] },
          { label: 'Indexing & query tuning (composite/partial index, pagination)', keywords: ['index', 'composite', 'partial', 'pagination', 'limit', 'join', 'n+1'] },
          { label: 'Connection pooling & caching (PgBouncer / Redis / read replica)', keywords: ['pool', 'pgbouncer', 'redis', 'cache', 'replica', 'rate limit'] },
          { label: 'Immediate stabilization (timeout / kill runaway query / throttle)', keywords: ['timeout', 'terminate', 'cancel', 'throttle', 'circuit', 'shed'] },
        ],
      },
      {
        id: 'be-s2',
        prompt: 'System Design: Design a multi-tenant quota enforcer (e.g. max 3 accounts per user) that remains 100% race-condition-proof when an Admin and a User submit at the exact same millisecond across 4 load-balanced API pods.',
        minWords: 25,
        conceptGroups: [
          { label: 'Database-level atomic lock (advisory lock / row lock / serializable transaction)', keywords: ['lock', 'advisory', 'for update', 'transaction', 'atomic', 'trigger', 'serializable'] },
          { label: 'Unique constraint / partial unique index for duplicate prevention', keywords: ['unique', 'constraint', 'index', 'partial', '409', 'conflict'] },
          { label: 'Soft-delete audit preservation (count deleted + active)', keywords: ['soft', 'delete', 'status', 'audit', 'lifetime', 'history'] },
          { label: 'Why app-memory locks fail across multiple pods', keywords: ['pod', 'distributed', 'multiple', 'instance', 'race', 'redis', 'database'] },
        ],
      },
    ],
  },

  data_ai_ml: {
    key: 'data_ai_ml',
    label: 'Data, AI & ML Engineering',
    tagline: 'ML evaluation & data leakage, RAG grounding, SQL analytics & LLM production guardrails',
    durationSec: 900,
    mcqs: [
      {
        id: 'ai-m1',
        prompt: 'A fraud detection dataset has 99.5% legitimate transactions and 0.5% fraud. A model predicts "legitimate" for every row and scores 99.5% accuracy. Which metric actually evaluates its usefulness?',
        options: [
          'Precision, Recall, F1-Score, and PR-AUC (Precision-Recall AUC).',
          'Plain Accuracy and R-squared.',
          'Mean Absolute Error (MAE).',
          'Training loss only.',
        ],
        correctIndex: 0,
        concept: 'Imbalanced classification metrics (Precision/Recall/PR-AUC)',
      },
      {
        id: 'ai-m2',
        prompt: 'Fitting `StandardScaler` on the entire dataset BEFORE splitting into train and test sets causes what serious ML bug?',
        options: [
          'Data leakage — test set statistics leak into training normalization, artificially inflating validation metrics.',
          'Gradient vanishing in decision trees.',
          'SQL injection in feature stores.',
          'Out-of-memory GPU crashes.',
        ],
        correctIndex: 0,
        concept: 'Data leakage in preprocessing pipelines',
      },
      {
        id: 'ai-m3',
        prompt: 'In a production RAG (Retrieval-Augmented Generation) system, why is Hybrid Search (BM25 lexical + Vector semantic + Reranker) superior to pure vector search?',
        options: [
          'Exact identifiers (error codes, SKUs, acronyms, names) are often missed by dense embeddings alone, whereas BM25 catches exact terms and reranking boosts precision.',
          'BM25 eliminates the need for a database.',
          'Hybrid search removes the LLM token limit.',
          'Vector search cannot run on English text.',
        ],
        correctIndex: 0,
        concept: 'Hybrid RAG retrieval (BM25 + dense vectors + reranking)',
      },
      {
        id: 'ai-m4',
        prompt: 'In SQL, what is the difference between `ROW_NUMBER()` and `DENSE_RANK()` when two rows tie for 1st place?',
        options: [
          '`ROW_NUMBER()` assigns unique sequential numbers (1, 2, 3), while `DENSE_RANK()` assigns ties the same rank without gaps (1, 1, 2).',
          '`ROW_NUMBER()` drops duplicate rows automatically.',
          '`DENSE_RANK()` only works with `GROUP BY`.',
          'They return identical outputs.',
        ],
        correctIndex: 0,
        concept: 'SQL window functions (`ROW_NUMBER` vs `DENSE_RANK`)',
      },
      {
        id: 'ai-m5',
        prompt: 'What is the most reliable way to prevent an LLM agent from hallucinating unsupported pricing or policy facts?',
        options: [
          'Ground responses in retrieved authoritative documents with citations, enforce structured JSON output schemas, set low temperature, and instruct abstention when evidence is missing.',
          'Set `temperature = 1.8` for more creative answers.',
          'Tell the model "please be 100% accurate" without providing context.',
          'Disable token limits.',
        ],
        correctIndex: 0,
        concept: 'LLM grounding, citations & abstention guardrails',
      },
    ],
    scenarios: [
      {
        id: 'ai-s1',
        prompt: 'Production Incident: Your company RAG assistant starts quoting deprecated 2024 pricing to enterprise customers and occasionally invents non-existent API flags. Detail how you fix indexing freshness, retrieval quality, grounding, and automated evals.',
        minWords: 25,
        conceptGroups: [
          { label: 'Index freshness & metadata filtering (TTL / doc versioning / delete stale chunks)', keywords: ['stale', 'version', 'metadata', 'reindex', 'delete', 'fresh', 'sync', 'timestamp'] },
          { label: 'Hybrid retrieval + reranking + chunking strategy', keywords: ['hybrid', 'bm25', 'rerank', 'chunk', 'embedding', 'retrieval'] },
          { label: 'Strict grounding & citation / abstain when not in context', keywords: ['ground', 'citation', 'source', 'abstain', 'context', 'temperature', 'hallucinat'] },
          { label: 'Automated evaluation harness (golden dataset / faithfulness / regression CI)', keywords: ['eval', 'golden', 'benchmark', 'faithfulness', 'precision', 'recall', 'test'] },
        ],
      },
      {
        id: 'ai-s2',
        prompt: 'ML Debugging: A churn prediction model achieved 0.94 AUC offline, but after deploying to production its precision dropped to 0.41. Walk through the exact root causes you investigate (leakage, drift, schema mismatch) and how you monitor it.',
        minWords: 25,
        conceptGroups: [
          { label: 'Target/feature leakage check (future data leaking into training)', keywords: ['leakage', 'future', 'target', 'split', 'timestamp'] },
          { label: 'Train-serving skew & feature pipeline parity', keywords: ['skew', 'feature', 'pipeline', 'null', 'schema', 'preprocessing'] },
          { label: 'Data drift / concept drift monitoring (PSI / KS / distribution)', keywords: ['drift', 'distribution', 'shift', 'monitor', 'alert'] },
          { label: 'Shadow deployment / canary / rollback & retraining cadence', keywords: ['shadow', 'canary', 'rollback', 'retrain', 'calibration', 'threshold'] },
        ],
      },
    ],
  },

  forward_deployed: {
    key: 'forward_deployed',
    label: 'Forward Deployed Engineer (FDE)',
    tagline: 'Customer production debugging, rapid MVP scoping, multi-tenant architecture & zero-downtime migrations',
    durationSec: 900,
    mcqs: [
      {
        id: 'fde-m1',
        prompt: 'An enterprise pilot customer demands a custom hardcoded rule in your shared multi-tenant backend by Friday. What is the right FDE engineering decision?',
        options: [
          'Implement it as a tenant-scoped feature flag / declarative config rule so the customer gets value by Friday without polluting core code for other tenants.',
          'Hardcode `if (customerId === "acme")` across 12 services.',
          'Fork the entire repository into a permanent custom branch.',
          'Refuse the request without offering an alternative.',
        ],
        correctIndex: 0,
        concept: 'Multi-tenant configuration vs hardcoded tenant forks',
      },
      {
        id: 'fde-m2',
        prompt: 'A customer webhook integration works in Postman but fails from their browser app with a CORS preflight error. What is the real cause?',
        options: [
          'Browsers enforce CORS `OPTIONS` preflight checks and require matching `Access-Control-Allow-Origin` / `Allow-Headers` on the server, whereas Postman ignores CORS.',
          'Postman uses UDP while browsers use TCP.',
          'The customer database password expired.',
          'JSON is not supported in Chrome.',
        ],
        correctIndex: 0,
        concept: 'CORS preflight (`OPTIONS`) & browser vs server clients',
      },
      {
        id: 'fde-m3',
        prompt: 'During a live customer data migration (2M rows), what guarantees zero data loss and safe recovery if step 3 fails?',
        options: [
          'Idempotent batched upserts with dry-run validation, row-count/checksum reconciliation, and a tested rollback snapshot.',
          'Running a single `DELETE FROM table` followed by a manual CSV upload.',
          'Disabling all database backups to save disk space.',
          'Migrating directly in production without testing on staging.',
        ],
        correctIndex: 0,
        concept: 'Idempotent zero-downtime data migration & reconciliation',
      },
      {
        id: 'fde-m4',
        prompt: 'A customer reports "your API is down" during a high-stakes executive demo. What is your first 2-minute triage action?',
        options: [
          'Verify health endpoints, inspect request IDs/logs & HTTP status codes (4xx vs 5xx), confirm whether it is customer-side auth/network or platform-wide, and communicate a clear ETA.',
          'Immediately restart the production database without checking logs.',
          'Tell the customer to open a ticket for next week.',
          'Blame the customer network before checking server logs.',
        ],
        correctIndex: 0,
        concept: 'Live customer incident triage & communication',
      },
      {
        id: 'fde-m5',
        prompt: 'Why should an FDE separate customer-specific data adapters from the core domain schema?',
        options: [
          'So messy customer schemas map cleanly at the edge via an adapter layer while keeping core business logic reusable and testable.',
          'To increase the number of microservices.',
          'Because SQL does not support joins.',
          'To avoid writing unit tests.',
        ],
        correctIndex: 0,
        concept: 'Edge adapter / anti-corruption layer design',
      },
    ],
    scenarios: [
      {
        id: 'fde-s1',
        prompt: 'Customer Escalation: A Fortune 500 pilot says 12% of their nightly synced records are silently missing in your platform with no visible errors. Explain how you trace the gap end-to-end, fix silent failures, and report back to the customer VP.',
        minWords: 25,
        conceptGroups: [
          { label: 'End-to-end reconciliation (source count vs ingested vs dead-letter/dropped)', keywords: ['reconcil', 'count', 'diff', 'missing', 'id', 'log', 'trace'] },
          { label: 'Root causes (pagination off-by-one, rate-limit, silent catch, timezone/encoding)', keywords: ['pagination', 'rate limit', 'silent', 'catch', 'encoding', 'null', 'validation', 'schema'] },
          { label: 'Fix (dead-letter queue / structured error reporting / idempotent backfill)', keywords: ['dlq', 'dead-letter', 'retry', 'backfill', 'idempotent', 'alert', 'observability'] },
          { label: 'Executive communication (root cause, exact impact, backfill ETA, prevention)', keywords: ['eta', 'customer', 'report', 'root cause', 'impact', 'prevent'] },
        ],
      },
      {
        id: 'fde-s2',
        prompt: 'Rapid Pilot Architecture: You have 5 days to integrate a customer legacy SFTP CSV feed + Okta SSO into your SaaS so they sign a $200K contract. Outline your pragmatic architecture, security boundaries, and what you intentionally defer.',
        minWords: 25,
        conceptGroups: [
          { label: 'SFTP ingestion worker with schema validation & idempotency', keywords: ['sftp', 'csv', 'validate', 'schema', 'idempotent', 'batch', 'worker'] },
          { label: 'Standard OIDC/SAML SSO with tenant isolation', keywords: ['okta', 'oidc', 'saml', 'sso', 'tenant', 'rbac', 'isolation'] },
          { label: 'Scope discipline (MVP first, defer non-critical nice-to-haves)', keywords: ['mvp', 'scope', 'defer', 'phase', 'priority', 'flag'] },
          { label: 'Observability & handoff (audit logs, runbook, alerts)', keywords: ['audit', 'log', 'alert', 'runbook', 'monitor', 'test'] },
        ],
      },
    ],
  },

  qa_automation: {
    key: 'qa_automation',
    label: 'QA & Test Automation',
    tagline: 'Playwright/Selenium reliability, API contract testing, CI flakiness & security boundary testing',
    durationSec: 900,
    mcqs: [
      {
        id: 'qa-m1',
        prompt: 'A Playwright E2E suite fails randomly in CI 20% of the time with `Element not found` or timeout errors. What is the root cause and proper fix?',
        options: [
          'Brittle CSS/XPath selectors and hardcoded `sleep()` waits; switch to stable `data-testid`/role locators and deterministic auto-waiting assertions (`expect(locator).toBeVisible()`).',
          'Increase `sleep(30000)` on every test step.',
          'Disable headless mode permanently.',
          'Mark failing tests as `test.skip()`.',
        ],
        correctIndex: 0,
        concept: 'Playwright deterministic locators & auto-waiting',
      },
      {
        id: 'qa-m2',
        prompt: 'Why do parallel E2E tests fail intermittently when all workers share the same seeded test user account?',
        options: [
          'Concurrent tests mutate the same shared DB state (sessions, carts, quotas), causing race conditions; isolate each test with fresh per-test tenant/user fixtures.',
          'Playwright cannot open more than 1 browser tab.',
          'PostgreSQL locks the entire server during reads.',
          'HTTP cookies do not work in parallel.',
        ],
        correctIndex: 0,
        concept: 'Parallel test data isolation',
      },
      {
        id: 'qa-m3',
        prompt: 'What is the primary goal of API contract testing between a frontend/consumer and a backend microservice?',
        options: [
          'Catch breaking request/response schema changes early in CI before deploying mismatched services to production.',
          'Measure CSS animation frame rates.',
          'Replace database migrations.',
          'Stress-test network cables.',
        ],
        correctIndex: 0,
        concept: 'API contract & schema testing',
      },
      {
        id: 'qa-m4',
        prompt: 'Which set of inputs best represents boundary-value + negative security testing for a numeric seat-limit field (allowed range: 1 to 100)?',
        options: [
          '`0`, `1`, `100`, `101`, `-1`, `"10; DROP TABLE"`, `null`, and float `1.5`.',
          '`10`, `20`, `30`, `40`.',
          'Only `50`.',
          'Only valid strings.',
        ],
        correctIndex: 0,
        concept: 'Boundary-value & negative security testing',
      },
      {
        id: 'qa-m5',
        prompt: 'In the Testing Pyramid, why should most automated checks be fast unit & API integration tests rather than slow UI E2E tests?',
        options: [
          'Unit/API tests run in seconds with low flakiness and pinpoint exact failures, reserving UI E2E tests for critical end-to-end user journeys.',
          'UI E2E tests cannot click buttons.',
          'Unit tests replace manual exploratory testing completely.',
          'API tests do not require assertions.',
        ],
        correctIndex: 0,
        concept: 'Testing Pyramid & fast feedback loops',
      },
    ],
    scenarios: [
      {
        id: 'qa-s1',
        prompt: 'Production Escape: A checkout bug where applying a coupon twice gave a negative total slipped past QA into production. Write the exact root-cause gap, the API + E2E + concurrency test cases you add, and how you gate CI releases.',
        minWords: 25,
        conceptGroups: [
          { label: 'Missing negative/idempotency/concurrency test coverage', keywords: ['duplicate', 'twice', 'negative', 'boundary', 'concurrency', 'idempoten', 'race'] },
          { label: 'API-level assertion (409/400 rejection + DB constraint check)', keywords: ['api', 'status', '400', '409', 'assert', 'schema', 'constraint'] },
          { label: 'E2E regression test in CI pipeline', keywords: ['e2e', 'playwright', 'cypress', 'regression', 'ci', 'pipeline', 'gate'] },
          { label: 'Parallel/double-click test simulation', keywords: ['parallel', 'promise.all', 'double', 'simultaneous', 'load'] },
        ],
      },
      {
        id: 'qa-s2',
        prompt: 'CI Reliability: Your team has 180 Playwright tests taking 45 minutes and failing randomly so developers ignore CI. Explain how you bring runtime under 6 minutes and eliminate flakiness.',
        minWords: 25,
        conceptGroups: [
          { label: 'Sharding & parallel workers in CI', keywords: ['shard', 'parallel', 'worker', 'matrix', 'split'] },
          { label: 'API seeding / auth storageState instead of slow UI logins', keywords: ['storagestate', 'api', 'seed', 'cookie', 'fixture', 'login'] },
          { label: 'Eliminate sleeps, mock external 3rd-party dependencies, trace viewer', keywords: ['sleep', 'wait', 'mock', 'route', 'trace', 'testid', 'locator'] },
          { label: 'Move non-UI logic down to API/unit tests & quarantine true flakes', keywords: ['pyramid', 'unit', 'integration', 'quarantine', 'flake', 'retry'] },
        ],
      },
    ],
  },
};

function gradeScenarioStrict(
  answer: string,
  q: ScenarioQuestion
): { score: number; matched: string[]; missed: string[]; rejectedReason?: string } {
  const clean = (answer || '').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const lower = clean.toLowerCase();

  if (words.length < q.minWords || clean.length < 100) {
    return {
      score: 0,
      matched: [],
      missed: q.conceptGroups.map((g) => g.label),
      rejectedReason: `Answer too brief/shallow (${words.length} words; minimum ${q.minWords} technical words required).`,
    };
  }

  // Detect low-effort generic filler
  const genericFiller = /^(i will check logs|restart the server|google it|ask senior|fix the bug|test it properly)[.\s!]*$/i;
  if (genericFiller.test(clean)) {
    return {
      score: 0,
      matched: [],
      missed: q.conceptGroups.map((g) => g.label),
      rejectedReason: 'Generic non-technical answer rejected.',
    };
  }

  const matched: string[] = [];
  const missed: string[] = [];
  for (const grp of q.conceptGroups) {
    const hit = grp.keywords.some((kw) => lower.includes(kw.toLowerCase()));
    if (hit) matched.push(grp.label);
    else missed.push(grp.label);
  }

  // 25 pts max per scenario: proportional to matched concept groups + depth bonus only if >= 2 concepts matched
  const ratio = matched.length / Math.max(1, q.conceptGroups.length);
  let score = Math.round(ratio * 22);
  if (matched.length >= 2 && words.length >= 45) score += 3;
  score = Math.min(25, Math.max(0, score));

  return { score, matched, missed };
}

export function createL1ScreeningRoutes(
  supabase: SupabaseClient,
  requireAuth: (req: AuthedRequest, res: Response, next: () => void) => void
): Router {
  const router = Router();

  // Zero-Trust: EVERY L1 screening & assessment endpoint requires an authenticated session
  router.use(requireAuth);

  // --------------------------------------------------------------------------
  // AUTHENTICATED ASSESSMENT PORTAL (`/assess/:token`)
  // Logged-in candidates (or Super Admin) only; pre-assigned invites verify email match!
  // --------------------------------------------------------------------------
  router.get('/assess/:token', async (req: AuthedRequest, res) => {
    const token = String(req.params.token || '').trim();
    if (!/^[A-Za-z0-9_-]{8,32}$/.test(token)) {
      return res.status(400).json({ error: 'Invalid or tampered assessment token.' });
    }
    const { data: inv, error } = await supabase
      .from('employer_l1_invites')
      .select('id, company_name, role_title, domain_key, domain_label, applicant_name, applicant_email, status, total_score, mcq_score, scenario_score, failure_reasons, tab_switches, completed_at')
      .eq('share_token', token)
      .single();
    if (error || !inv) return res.status(404).json({ error: 'Assessment link not found or expired.' });
    if (
      req.user?.role !== 'FATHER_ADMIN' &&
      req.user?.role !== 'EMPLOYER_USER' &&
      inv.applicant_email &&
      inv.applicant_email.toLowerCase() !== (req.user?.email || '').toLowerCase()
    ) {
      return res.status(403).json({ error: 'This assessment invite is assigned to a different email address.' });
    }
    const bank = DOMAIN_BANKS[String(inv.domain_key)];
    return res.json({
      ok: true,
      invite: inv,
      durationSec: bank?.durationSec || 900,
      mcqCount: bank?.mcqs.length || 5,
      scenarioCount: bank?.scenarios.length || 2,
      passThreshold: 75,
    });
  });

  router.post('/assess/:token/start', async (req: AuthedRequest, res) => {
    const token = String(req.params.token || '').trim();
    const applicantName = String(req.body?.applicantName || '').trim();
    const applicantEmail = (req.user?.email || String(req.body?.applicantEmail || '')).trim().toLowerCase();

    const { data: inv, error } = await supabase
      .from('employer_l1_invites')
      .select('*')
      .eq('share_token', token)
      .single();
    if (error || !inv) return res.status(404).json({ error: 'Assessment link not found.' });
    if (
      req.user?.role !== 'FATHER_ADMIN' &&
      inv.applicant_email &&
      inv.applicant_email.toLowerCase() !== (req.user?.email || '').toLowerCase()
    ) {
      return res.status(403).json({ error: 'This assessment invite is assigned to a different email address.' });
    }
    if (['PASSED', 'FAILED', 'DISQUALIFIED'].includes(String(inv.status))) {
      return res.status(409).json({ error: `This assessment has already been completed (${inv.status}).` });
    }

    const finalName = applicantName || inv.applicant_name || req.user?.email?.split('@')[0] || '';
    const finalEmail = applicantEmail || inv.applicant_email || '';
    if (finalName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(finalEmail)) {
      return res.status(400).json({ error: 'Enter your full name and valid email address to begin.' });
    }

    const bank = DOMAIN_BANKS[String(inv.domain_key)];
    if (!bank) return res.status(400).json({ error: 'Invalid domain bank.' });

    await supabase
      .from('employer_l1_invites')
      .update({
        applicant_name: finalName,
        applicant_email: finalEmail,
        candidate_id: inv.candidate_id || req.user?.candidate_id || null,
        status: 'IN_PROGRESS',
        started_at: new Date().toISOString(),
      })
      .eq('id', inv.id);

    // NEVER send correctIndex or grading rubrics to the browser
    return res.json({
      ok: true,
      companyName: inv.company_name,
      roleTitle: inv.role_title,
      domainKey: bank.key,
      domainLabel: bank.label,
      durationSec: bank.durationSec,
      passThreshold: 75,
      mcqs: bank.mcqs.map((m) => ({ id: m.id, prompt: m.prompt, options: m.options })),
      scenarios: bank.scenarios.map((s) => ({ id: s.id, prompt: s.prompt, minWords: s.minWords })),
    });
  });

  router.post('/assess/:token/submit', async (req: AuthedRequest, res) => {
    const token = String(req.params.token || '').trim();
    const { data: inv, error } = await supabase
      .from('employer_l1_invites')
      .select('*')
      .eq('share_token', token)
      .single();
    if (error || !inv) return res.status(404).json({ error: 'Assessment not found.' });
    if (
      req.user?.role !== 'FATHER_ADMIN' &&
      inv.applicant_email &&
      inv.applicant_email.toLowerCase() !== (req.user?.email || '').toLowerCase()
    ) {
      return res.status(403).json({ error: 'Forbidden: assessment belongs to a different account.' });
    }
    if (['PASSED', 'FAILED', 'DISQUALIFIED'].includes(String(inv.status))) {
      return res.status(409).json({ error: `Assessment already finalized (${inv.status}).` });
    }

    const bank = DOMAIN_BANKS[String(inv.domain_key)];
    if (!bank) return res.status(400).json({ error: 'Domain bank not found.' });

    const b = (req.body || {}) as {
      mcqAnswers?: Record<string, number>;
      scenarioAnswers?: Record<string, string>;
      tabSwitches?: number;
      pasteAttempts?: number;
    };
    const tabSwitches = Math.max(0, Number(b.tabSwitches) || 0);
    const pasteAttempts = Math.max(0, Number(b.pasteAttempts) || 0);
    const mcqAnswers = b.mcqAnswers || {};
    const scenarioAnswers = b.scenarioAnswers || {};

    let mcqScore = 0;
    let scenarioScore = 0;
    let totalScore = 0;
    let verdict: 'PASSED' | 'FAILED' | 'DISQUALIFIED' = 'FAILED';
    const failureReasons: string[] = [];

    if (tabSwitches >= 3) {
      verdict = 'DISQUALIFIED';
      failureReasons.push(`Proctoring violation: ${tabSwitches} tab switches detected (max allowed: 2).`);
    } else {
      for (const q of bank.mcqs) {
        if (Number(mcqAnswers[q.id]) === q.correctIndex) mcqScore += 10;
        else failureReasons.push(`MCQ Failed: ${q.concept}`);
      }
      for (const s of bank.scenarios) {
        const graded = gradeScenarioStrict(String(scenarioAnswers[s.id] || ''), s);
        scenarioScore += graded.score;
        if (graded.rejectedReason) failureReasons.push(`Scenario (${s.id.toUpperCase()}): ${graded.rejectedReason}`);
        else if (graded.missed.length > 0) failureReasons.push(`Scenario (${s.id.toUpperCase()}) missed: ${graded.missed.join('; ')}`);
      }
      if (pasteAttempts >= 2) {
        scenarioScore = Math.max(0, scenarioScore - 10);
        failureReasons.push(`Proctoring penalty (-10 pts): ${pasteAttempts} paste attempts detected.`);
      }
      totalScore = mcqScore + scenarioScore;
      const passedMcq = mcqScore >= 30;
      const passedScenario = scenarioScore >= 30;
      const passedTotal = totalScore >= 75;
      if (!passedMcq) failureReasons.unshift(`Section 1 (Domain MCQs) failed: ${mcqScore}/50 (min 30/50 required).`);
      if (!passedScenario) failureReasons.unshift(`Section 2 (Production Scenarios) failed: ${scenarioScore}/50 (min 30/50 required).`);
      if (!passedTotal && passedMcq && passedScenario) failureReasons.unshift(`Overall score ${totalScore}/100 is below 75/100.`);
      verdict = passedMcq && passedScenario && passedTotal ? 'PASSED' : 'FAILED';
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from('employer_l1_invites')
      .update({
        status: verdict,
        mcq_score: mcqScore,
        scenario_score: scenarioScore,
        total_score: totalScore,
        failure_reasons: failureReasons,
        tab_switches: tabSwitches,
        paste_attempts: pasteAttempts,
        completed_at: nowIso,
      })
      .eq('id', inv.id);

    // If invite was linked to a JobScout candidate, update their L1 status too
    if (inv.candidate_id) {
      await supabase
        .from('candidates')
        .update({
          l1_screening_status: verdict,
          l1_screening_domain: bank.label,
          l1_screening_score: totalScore,
          l1_verified_at: verdict === 'PASSED' ? nowIso : null,
        })
        .eq('id', inv.candidate_id);
    }

    return res.json({
      ok: true,
      result: {
        companyName: inv.company_name,
        roleTitle: inv.role_title,
        domainLabel: bank.label,
        mcqScore,
        scenarioScore,
        totalScore,
        passThreshold: 75,
        verdict,
        failureReasons,
        tabSwitches,
      },
    });
  });

  // Employer-assigned L1 Invites (list & create)
  router.get('/employer/invites', async (req: AuthedRequest, res) => {
    if (!['EMPLOYER_USER', 'FATHER_ADMIN'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Employer access required.' });
    }
    let q = supabase.from('employer_l1_invites').select('*').order('created_at', { ascending: false });
    if (req.user?.role === 'EMPLOYER_USER' && req.user.employer_id) {
      q = q.eq('employer_id', req.user.employer_id);
    }
    const { data, error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true, invites: data || [] });
  });

  router.post('/employer/invites', async (req: AuthedRequest, res) => {
    if (!['EMPLOYER_USER', 'FATHER_ADMIN'].includes(req.user?.role || '')) {
      return res.status(403).json({ error: 'Employer access required.' });
    }
    const employerId =
      req.user?.role === 'EMPLOYER_USER'
        ? req.user.employer_id
        : String(req.body?.employerId || '').trim();
    if (!employerId) return res.status(400).json({ error: 'employerId is required.' });

    const domainKey = String(req.body?.domainKey || 'devops').trim().toLowerCase();
    const bank = DOMAIN_BANKS[domainKey];
    if (!bank) return res.status(400).json({ error: 'Invalid domainKey.' });

    const roleTitle = String(req.body?.roleTitle || bank.label).trim();
    const applicantName = String(req.body?.applicantName || '').trim() || null;
    const applicantEmail = String(req.body?.applicantEmail || '').trim().toLowerCase() || null;
    const candidateId = String(req.body?.candidateId || '').trim() || null;

    const { data: emp } = await supabase.from('employers').select('company_name').eq('id', employerId).single();
    const shareToken = crypto.randomBytes(9).toString('base64url');

    const { data: created, error } = await supabase
      .from('employer_l1_invites')
      .insert({
        employer_id: employerId,
        share_token: shareToken,
        company_name: emp?.company_name || 'Hiring Partner',
        role_title: roleTitle,
        domain_key: bank.key,
        domain_label: bank.label,
        candidate_id: candidateId,
        applicant_name: applicantName,
        applicant_email: applicantEmail,
        status: 'INVITED',
      })
      .select('*')
      .single();

    if (error || !created) return res.status(500).json({ error: error?.message || 'Failed to create L1 invite.' });
    return res.status(201).json({
      ok: true,
      invite: created,
      assessPath: `/assess/${shareToken}`,
    });
  });

  async function resolveCandidateId(req: AuthedRequest, requested?: string): Promise<string | null> {
    if (req.user?.role === 'INDIVIDUAL_USER') {
      return req.user.candidate_id || null;
    }
    const cid = String(requested || '').trim();
    if (!cid) return null;
    if (req.user?.role === 'FATHER_ADMIN') return cid;
    if (req.user?.role === 'INSTITUTE_ADMIN') {
      const { data } = await supabase
        .from('candidates')
        .select('id')
        .eq('id', cid)
        .eq('institute_id', req.user.institute_id || '')
        .limit(1);
      return data && data.length > 0 ? cid : null;
    }
    return null;
  }

  // List available L1 screening domains
  router.get('/domains', (_req, res) => {
    const domains = Object.values(DOMAIN_BANKS).map((d) => ({
      key: d.key,
      label: d.label,
      tagline: d.tagline,
      durationSec: d.durationSec,
      mcqCount: d.mcqs.length,
      scenarioCount: d.scenarios.length,
      passThreshold: 75,
    }));
    return res.json({ ok: true, domains });
  });

  // Fetch candidate's L1 screening history & current verification status
  router.get('/history', async (req: AuthedRequest, res) => {
    const candidateId = await resolveCandidateId(req, String(req.query.candidateId || ''));
    if (!candidateId) return res.status(400).json({ error: 'Valid candidateId is required.' });

    const [candRes, attRes] = await Promise.all([
      supabase
        .from('candidates')
        .select('id, locked_full_name, l1_screening_status, l1_screening_domain, l1_screening_score, l1_verified_at')
        .eq('id', candidateId)
        .single(),
      supabase
        .from('l1_screening_attempts')
        .select('id, domain_key, domain_label, mcq_score, scenario_score, total_score, pass_threshold, verdict, failure_reasons, tab_switches, paste_attempts, duration_sec, started_at, completed_at')
        .eq('candidate_id', candidateId)
        .order('started_at', { ascending: false })
        .limit(15),
    ]);

    return res.json({
      ok: true,
      candidate: candRes.data || null,
      attempts: attRes.data || [],
    });
  });

  // Start a new timed, proctored L1 domain screening (strips all answers & rubrics!)
  router.post('/start', async (req: AuthedRequest, res) => {
    const domainKey = String(req.body?.domainKey || '').trim().toLowerCase();
    const bank = DOMAIN_BANKS[domainKey];
    if (!bank) {
      return res.status(400).json({ error: 'Invalid domainKey.' });
    }
    const candidateId = await resolveCandidateId(req, req.body?.candidateId);
    if (!candidateId) return res.status(400).json({ error: 'Valid candidateId is required.' });

    const { data: attempt, error } = await supabase
      .from('l1_screening_attempts')
      .insert({
        candidate_id: candidateId,
        domain_key: bank.key,
        domain_label: bank.label,
        difficulty: 'L1_STRICT',
        questions_json: {
          mcqIds: bank.mcqs.map((m) => m.id),
          scenarioIds: bank.scenarios.map((s) => s.id),
        },
        pass_threshold: 75,
        verdict: 'IN_PROGRESS',
      })
      .select('id, domain_key, domain_label, pass_threshold, started_at')
      .single();

    if (error || !attempt) {
      return res.status(500).json({ error: error?.message || 'Failed to start L1 screening.' });
    }

    // NEVER send correctIndex or conceptGroups to the client
    return res.status(201).json({
      ok: true,
      attemptId: attempt.id,
      domainKey: bank.key,
      domainLabel: bank.label,
      durationSec: bank.durationSec,
      passThreshold: 75,
      rules: [
        'Pass Gate: Overall >= 75/100 AND Section 1 (MCQ) >= 30/50 AND Section 2 (Scenarios) >= 30/50.',
        'Anti-Cheat Proctoring: 3 or more tab switches automatically DISQUALIFIES the attempt (0/100).',
        'No Rubber-Stamping: Generic or shallow answers fail the domain check with exact missed concepts.',
      ],
      mcqs: bank.mcqs.map((m) => ({
        id: m.id,
        prompt: m.prompt,
        options: m.options,
      })),
      scenarios: bank.scenarios.map((s) => ({
        id: s.id,
        prompt: s.prompt,
        minWords: s.minWords,
      })),
    });
  });

  // Strict server-side grading on submit
  router.post('/:attemptId/submit', async (req: AuthedRequest, res) => {
    const attemptId = String(req.params.attemptId || '').trim();
    const { data: attempt, error: fetchErr } = await supabase
      .from('l1_screening_attempts')
      .select('*')
      .eq('id', attemptId)
      .single();

    if (fetchErr || !attempt) return res.status(404).json({ error: 'Screening attempt not found.' });
    if (attempt.verdict !== 'IN_PROGRESS') {
      return res.status(409).json({ error: `Attempt already finalized (${attempt.verdict}).` });
    }

    const authorizedCid = await resolveCandidateId(req, attempt.candidate_id);
    if (!authorizedCid || authorizedCid !== attempt.candidate_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const bank = DOMAIN_BANKS[String(attempt.domain_key)];
    if (!bank) return res.status(400).json({ error: 'Domain bank not found.' });

    const b = (req.body || {}) as {
      mcqAnswers?: Record<string, number>;
      scenarioAnswers?: Record<string, string>;
      tabSwitches?: number;
      pasteAttempts?: number;
    };

    const tabSwitches = Math.max(0, Number(b.tabSwitches) || 0);
    const pasteAttempts = Math.max(0, Number(b.pasteAttempts) || 0);
    const mcqAnswers = b.mcqAnswers || {};
    const scenarioAnswers = b.scenarioAnswers || {};
    const durationSec = Math.max(1, Math.round((Date.now() - new Date(attempt.started_at).getTime()) / 1000));

    let mcqScore = 0;
    let scenarioScore = 0;
    let totalScore = 0;
    let verdict: 'PASSED' | 'FAILED' | 'DISQUALIFIED' = 'FAILED';
    const failureReasons: string[] = [];

    if (tabSwitches >= 3) {
      verdict = 'DISQUALIFIED';
      failureReasons.push(`Proctoring violation: ${tabSwitches} tab switches detected (max allowed: 2).`);
    } else {
      // Grade Section 1: 5 Hard MCQs (10 pts each = 50 pts)
      for (const q of bank.mcqs) {
        const chosen = Number(mcqAnswers[q.id]);
        if (chosen === q.correctIndex) {
          mcqScore += 10;
        } else {
          failureReasons.push(`MCQ Failed: ${q.concept}`);
        }
      }

      // Grade Section 2: 2 Production Scenarios (25 pts each = 50 pts)
      for (const s of bank.scenarios) {
        const ans = String(scenarioAnswers[s.id] || '');
        const graded = gradeScenarioStrict(ans, s);
        scenarioScore += graded.score;
        if (graded.rejectedReason) {
          failureReasons.push(`Scenario (${s.id.toUpperCase()}): ${graded.rejectedReason}`);
        } else if (graded.missed.length > 0) {
          failureReasons.push(`Scenario (${s.id.toUpperCase()}) missed: ${graded.missed.join('; ')}`);
        }
      }

      if (pasteAttempts >= 2) {
        // Penalize suspected copy-paste on scenario answers
        scenarioScore = Math.max(0, scenarioScore - 10);
        failureReasons.push(`Proctoring penalty (-10 pts): ${pasteAttempts} paste attempts detected in scenario box.`);
      }

      totalScore = mcqScore + scenarioScore;

      const passedMcq = mcqScore >= 30;
      const passedScenario = scenarioScore >= 30;
      const passedTotal = totalScore >= 75;

      if (!passedMcq) failureReasons.unshift(`Section 1 (Domain MCQs) failed: ${mcqScore}/50 (minimum 30/50 required).`);
      if (!passedScenario) failureReasons.unshift(`Section 2 (Production Scenarios) failed: ${scenarioScore}/50 (minimum 30/50 required).`);
      if (!passedTotal && passedMcq && passedScenario) {
        failureReasons.unshift(`Overall score ${totalScore}/100 is below the strict 75/100 L1 pass bar.`);
      }

      verdict = passedMcq && passedScenario && passedTotal ? 'PASSED' : 'FAILED';
    }

    const nowIso = new Date().toISOString();
    const { data: finalized, error: updErr } = await supabase
      .from('l1_screening_attempts')
      .update({
        answers_json: { mcqAnswers, scenarioAnswers },
        mcq_score: mcqScore,
        scenario_score: scenarioScore,
        total_score: totalScore,
        verdict,
        failure_reasons: failureReasons,
        tab_switches: tabSwitches,
        paste_attempts: pasteAttempts,
        duration_sec: durationSec,
        completed_at: nowIso,
      })
      .eq('id', attemptId)
      .select('*')
      .single();

    if (updErr) return res.status(500).json({ error: updErr.message });

    // Persist latest authoritative L1 status directly onto candidate profile
    await supabase
      .from('candidates')
      .update({
        l1_screening_status: verdict,
        l1_screening_domain: bank.label,
        l1_screening_score: totalScore,
        l1_verified_at: verdict === 'PASSED' ? nowIso : null,
      })
      .eq('id', attempt.candidate_id);

    return res.json({
      ok: true,
      result: {
        attemptId: finalized.id,
        domainKey: bank.key,
        domainLabel: bank.label,
        mcqScore,
        scenarioScore,
        totalScore,
        passThreshold: 75,
        verdict,
        failureReasons,
        tabSwitches,
        pasteAttempts,
        durationSec,
      },
    });
  });

  return router;
}
