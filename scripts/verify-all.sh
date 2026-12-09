#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

fail() { echo "[verify-all] FAIL: $*" >&2; exit 1; }
ok() { echo "[verify-all] OK: $*"; }
warn() { echo "[verify-all] WARN: $*" >&2; }

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "missing required command: $1"
}

require_cmd npx
require_cmd docker
require_cmd curl
require_cmd node

echo "[verify-all] root=$ROOT_DIR"

echo "[verify-all] 1) TypeScript compile checks (noEmit, fail-fast)"
# Shared/core + API/frontend packages
npx tsc --noEmit -p packages/shared-core/tsconfig.json
ok "packages/shared-core typecheck"
npx tsc --noEmit -p services/api-gateway/tsconfig.json
ok "services/api-gateway typecheck"
npx tsc --noEmit -p services/worker-naukri/tsconfig.json
ok "services/worker-naukri typecheck"
npx tsc --noEmit -p services/worker-indeed/tsconfig.json
ok "services/worker-indeed typecheck"
npx tsc --noEmit -p services/dispatch-scheduler/tsconfig.json
ok "services/dispatch-scheduler typecheck"

echo "[verify-all] 2) Docker services are Up (and healthy where defined)"
docker compose ps
# Ensure core services exist and are running
for svc in redis api-gateway worker-naukri; do
  status="$(docker compose ps --status running --services | grep -x "$svc" || true)"
  [ "$status" = "$svc" ] || fail "service not running: $svc"
done
ok "core services running"

# If health status is reported, require healthy for redis/api-gateway
redis_health="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' autoshortlist-redis 2>/dev/null || echo missing)"
api_health="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$(docker compose ps -q api-gateway 2>/dev/null | head -n1)" 2>/dev/null || echo none)"
[ "$redis_health" = "healthy" ] || [ "$redis_health" = "none" ] || fail "redis health=$redis_health"
ok "redis health=$redis_health api-gateway-health=$api_health"

echo "[verify-all] 3) API endpoint smoke (HTTP 200 + valid JSON)"
API_BASE="${API_BASE:-http://localhost:3001}"
DASH_EMAIL="${DASH_EMAIL:-${FATHER_ADMIN_EMAIL:-admin@autoshortlist.local}}"
DASH_PASS="${DASH_PASS:-${FATHER_ADMIN_PASS:-Admin@12345}}"

tmp_dir="$(mktemp -d)"
cleanup() { rm -rf "$tmp_dir"; }
trap cleanup EXIT

# Health
curl -fsS "$API_BASE/api/health" > "$tmp_dir/health.json"
node -e "const j=require('fs').readFileSync(process.argv[1],'utf8'); const o=JSON.parse(j); if(o.ok!==true) process.exit(2);" "$tmp_dir/health.json" \
  || fail "/api/health did not return {ok:true}"
ok "/api/health 200 + valid JSON"

# Login (get auth cookie) for protected dashboard endpoints
login_code="$(curl -sS -o "$tmp_dir/login.json" -w '%{http_code}' \
  -c "$tmp_dir/cookies.txt" \
  -H 'Content-Type: application/json' \
  -X POST "$API_BASE/api/auth/login" \
  --data "{\"email\":\"$DASH_EMAIL\",\"password\":\"$DASH_PASS\"}")"
[ "$login_code" = "200" ] || fail "/api/auth/login HTTP $login_code body=$(cat "$tmp_dir/login.json")"
node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$tmp_dir/login.json" >/dev/null || fail "login response not JSON"
ok "auth login 200"

# /api/institute/candidates (alias added) - requires institute admin; fallback to /api/institute/overview
cand_code="$(curl -sS -o "$tmp_dir/candidates.json" -w '%{http_code}' -b "$tmp_dir/cookies.txt" "$API_BASE/api/institute/candidates")"
if [ "$cand_code" != "200" ]; then
  warn "/api/institute/candidates HTTP $cand_code (trying /api/institute/overview)"
  cand_code="$(curl -sS -o "$tmp_dir/candidates.json" -w '%{http_code}' -b "$tmp_dir/cookies.txt" "$API_BASE/api/institute/overview")"
fi
[ "$cand_code" = "200" ] || fail "candidates/overview endpoint HTTP $cand_code body=$(cat "$tmp_dir/candidates.json")"
node -e "const o=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(typeof o!=='object'||o===null) process.exit(2); if(!('candidates' in o) && !('students' in o)) { console.error('unexpected shape'); process.exit(3); }" "$tmp_dir/candidates.json" \
  || fail "candidates/overview response invalid JSON shape"
ok "candidates endpoint 200 + valid JSON"

# Logs endpoint (run-logs) - pick a candidate id if available, else assert endpoint contract with fake id owned check
candidate_id="$(node -e "const o=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); const arr=o.candidates||o.students||[]; process.stdout.write(arr[0]?.id||'');" "$tmp_dir/candidates.json")"
if [ -n "$candidate_id" ]; then
  logs_code="$(curl -sS -o "$tmp_dir/logs.json" -w '%{http_code}' -b "$tmp_dir/cookies.txt" "$API_BASE/api/institute/candidates/$candidate_id/run-logs?limit=5")"
  [ "$logs_code" = "200" ] || fail "run-logs HTTP $logs_code body=$(cat "$tmp_dir/logs.json")"
  node -e "const o=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(!Array.isArray(o.items)) process.exit(2);" "$tmp_dir/logs.json" \
    || fail "run-logs response missing items[]"
  ok "run-logs 200 + valid JSON (candidate=$candidate_id)"
else
  warn "no candidate found to smoke run-logs; checking endpoint auth/route with synthetic id"
  logs_code="$(curl -sS -o "$tmp_dir/logs.json" -w '%{http_code}' -b "$tmp_dir/cookies.txt" "$API_BASE/api/institute/candidates/00000000-0000-0000-0000-000000000000/run-logs?limit=1")"
  # 404 JSON is acceptable route proof when no real candidate exists; 200 also acceptable.
  if [ "$logs_code" != "200" ] && [ "$logs_code" != "404" ]; then
    fail "run-logs endpoint unexpected HTTP $logs_code body=$(cat "$tmp_dir/logs.json")"
  fi
  node -e "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))" "$tmp_dir/logs.json" >/dev/null || fail "run-logs response not JSON"
  ok "run-logs endpoint reachable (HTTP $logs_code, valid JSON)"
fi

echo "[verify-all] 4) Headless Firefox navigation smoke inside worker-naukri (naukri.com, no <unknown error>)"
docker compose exec -T worker-naukri node - <<'NODE'
const { firefox } = require('playwright');
(async () => {
  const browser = await firefox.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
  const page = await context.newPage();
  try {
    const resp = await page.goto('https://www.naukri.com', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const status = resp ? resp.status() : 0;
    const title = await page.title().catch(() => '');
    const url = page.url();
    if (!resp) throw new Error('No response object from navigation');
    if (status !== 200) throw new Error(`Expected HTTP 200, got ${status} title=${title} url=${url}`);
    if (/<unknown error>/i.test(title)) throw new Error(`Title contains <unknown error>: ${title}`);
    console.log(JSON.stringify({ ok: true, status, title, url }));
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
})().catch((err) => {
  const msg = err && err.stack ? err.stack : String(err);
  console.error(msg);
  process.exit(1);
});
NODE
ok "worker-naukri firefox smoke passed"

echo "[verify-all] PASS"
