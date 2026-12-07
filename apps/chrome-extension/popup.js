let candidates = [];
let stopRequested = false;

const apiUrlEl = document.getElementById('apiUrl');
const extTokenEl = document.getElementById('extToken');
const connectBtn = document.getElementById('connectBtn');
const runnerCard = document.getElementById('runnerCard');
const candSelect = document.getElementById('candSelect');
const portalSelect = document.getElementById('portalSelect');
const maxJobsEl = document.getElementById('maxJobs');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const logBox = document.getElementById('logBox');

function log(msg) {
  const line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logBox.prepend(line);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function extApi(path, opts = {}) {
  const base = apiUrlEl.value.trim().replace(/\/+$/, '');
  const token = extTokenEl.value.trim();
  const res = await fetch(`${base}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'x-ext-token': token,
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadCandidates() {
  const data = await extApi('/api/extension/candidates');
  candidates = data.candidates || [];
  candSelect.innerHTML = candidates
    .map((c) => `<option value="${c.id}">${c.locked_full_name} (${(c.target_roles || [])[0] || 'Candidate'})</option>`)
    .join('');
  runnerCard.style.display = 'block';
  log(`Loaded ${candidates.length} candidate(s).`);
}

chrome.storage.local.get(['apiUrl', 'extToken'], async (saved) => {
  if (saved.apiUrl) apiUrlEl.value = saved.apiUrl;
  if (saved.extToken) {
    extTokenEl.value = saved.extToken;
    try {
      await loadCandidates();
    } catch (_) {}
  }
});

connectBtn.addEventListener('click', async () => {
  connectBtn.disabled = true;
  try {
    await chrome.storage.local.set({
      apiUrl: apiUrlEl.value.trim().replace(/\/+$/, ''),
      extToken: extTokenEl.value.trim(),
    });
    await loadCandidates();
  } catch (err) {
    log(`Error: ${err.message}`);
  } finally {
    connectBtn.disabled = false;
  }
});

stopBtn.addEventListener('click', () => {
  stopRequested = true;
  log('Stopping after current job...');
});

async function navigateAndWait(tabId, url) {
  await chrome.tabs.update(tabId, { url });
  for (let i = 0; i < 30; i += 1) {
    await sleep(600);
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete') break;
  }
  await sleep(2200);
}

async function runInTab(tabId, func, args = []) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args,
  });
  return result;
}

startBtn.addEventListener('click', async () => {
  const cand = candidates.find((c) => c.id === candSelect.value);
  if (!cand) return log('Select a candidate first.');

  const mod = portalSelect.value;
  const maxJobs = Math.min(25, Math.max(1, Number(maxJobsEl.value) || 5));
  stopRequested = false;
  startBtn.disabled = true;
  stopBtn.disabled = false;
  logBox.innerHTML = '';

  let scoutedCount = 0;
  let appliedCount = 0;
  let extCount = 0;
  const updateCounters = () => {
    document.getElementById('stScouted').textContent = String(scoutedCount);
    document.getElementById('stApplied').textContent = String(appliedCount);
    document.getElementById('stExternal').textContent = String(extCount);
  };
  updateCounters();

  try {
    const tab = await chrome.tabs.create({ url: mod === 'naukri' ? 'https://www.naukri.com' : 'https://in.indeed.com', active: true });
    const roles = (cand.target_roles && cand.target_roles.length) ? cand.target_roles : ['software developer'];
    const cards = [];
    const seen = new Set();

    for (const role of roles) {
      if (stopRequested || cards.length >= maxJobs) break;
      const searchUrl = mod === 'naukri'
        ? `https://www.naukri.com/${encodeURIComponent(role.trim().replace(/\s+/g, '-').toLowerCase())}-jobs`
        : `https://in.indeed.com/jobs?q=${encodeURIComponent(role)}&l=${encodeURIComponent(cand.current_location || 'India')}`;

      log(`Searching ${role}...`);
      await navigateAndWait(tab.id, searchUrl);

      const found = await runInTab(tab.id, (portal) => {
        if (portal === 'naukri') {
          return Array.from(document.querySelectorAll('article.jobTuple, div.srp-jobtuple-wrapper, [data-job-id]')).map((el) => {
            const a = el.querySelector('a.title') || el.querySelector('a[href*="job-listings"]');
            const comp = el.querySelector('a.comp-name, span.comp-name');
            return {
              id: el.getAttribute('data-job-id') || '',
              title: a?.textContent?.trim() || '',
              company: comp?.textContent?.trim() || '',
              url: a?.getAttribute('href') || '',
            };
          });
        }
        return Array.from(document.querySelectorAll('a[data-jk]')).map((a) => ({
          id: a.getAttribute('data-jk') || '',
          title: a.textContent?.trim() || 'Role',
          company: a.closest('[data-testid="slider_item"], .job_seen_beacon')?.querySelector('[data-testid="company-name"]')?.textContent?.trim() || 'Company',
          url: a.getAttribute('href') || '',
        }));
      }, [mod]);

      for (const c of found || []) {
        if (cards.length >= maxJobs) break;
        const jobId = c.id || (c.url.match(/(\d{6,})/)?.[1] || '');
        if (!jobId || !c.url || seen.has(jobId)) continue;
        seen.add(jobId);
        const fullUrl = c.url.startsWith('http')
          ? c.url
          : `${mod === 'naukri' ? 'https://www.naukri.com' : 'https://in.indeed.com'}${c.url}`;
        cards.push({ id: jobId, title: c.title || 'Role', company: c.company || 'Company', url: fullUrl });
      }
    }

    scoutedCount = cards.length;
    updateCounters();
    log(`Scouted ${scoutedCount} job(s). Evaluating fit...`);

    for (const jd of cards) {
      if (stopRequested) break;
      await navigateAndWait(tab.id, jd.url);

      const pageData = await runInTab(tab.id, (portal) => {
        if (portal === 'naukri') {
          const jdEl = document.querySelector('section.job-desc, div.dang-inner-html');
          const buttons = Array.from(document.querySelectorAll('button, a'));
          const extBtn = buttons.find((b) => /apply on company site/i.test(b.textContent || ''));
          const applyBtn = document.querySelector('#apply-button') || buttons.find((b) => /^apply$/i.test((b.textContent || '').trim()));
          return {
            jdText: jdEl?.innerText || document.body?.innerText?.slice(0, 3000) || '',
            isExternal: Boolean(extBtn),
            hasApply: Boolean(applyBtn),
          };
        }
        const jdEl = document.querySelector('#jobDescriptionText');
        const applyBtn = document.querySelector('#indeedApplyButton, button[id*="apply" i]');
        const extLink = document.querySelector('a[href*="applystart"], button:has-text("Apply on company site")');
        return {
          jdText: jdEl?.innerText || document.body?.innerText?.slice(0, 3000) || '',
          isExternal: !applyBtn && Boolean(extLink),
          hasApply: Boolean(applyBtn),
        };
      }, [mod]);

      let fitScore = 75;
      let shouldApply = true;
      try {
        const sc = await extApi('/api/extension/score', {
          method: 'POST',
          body: { candidateId: cand.id, title: jd.title, company: jd.company, jdText: pageData.jdText },
        });
        fitScore = sc.fitScore;
        shouldApply = sc.shouldApply;
      } catch (_) {}

      if (!shouldApply) {
        log(`Skipped (${fitScore}% fit): ${jd.title}`);
        continue;
      }

      let status = 'EXTERNAL_REDIRECT';
      if (!pageData.isExternal && pageData.hasApply) {
        await runInTab(tab.id, (portal) => {
          if (portal === 'naukri') {
            const buttons = Array.from(document.querySelectorAll('button, a'));
            const btn = document.querySelector('#apply-button') || buttons.find((b) => /^apply$/i.test((b.textContent || '').trim()));
            btn?.click();
          } else {
            const btn = document.querySelector('#indeedApplyButton, button[id*="apply" i]');
            btn?.click();
          }
        }, [mod]);
        await sleep(2500);
        status = 'APPLIED';
        appliedCount += 1;
        log(`Applied (${fitScore}%): ${jd.title} @ ${jd.company}`);
      } else {
        extCount += 1;
        log(`External (${fitScore}%): ${jd.title} @ ${jd.company}`);
      }

      updateCounters();
      await extApi('/api/extension/log-application', {
        method: 'POST',
        body: {
          candidateId: cand.id,
          module: mod,
          externalJobId: jd.id,
          title: jd.title,
          company: jd.company,
          url: jd.url,
          status,
          fitScore,
        },
      }).catch((e) => log(`Log error: ${e.message}`));

      await sleep(3500);
    }

    log(`Finished! Applied: ${appliedCount}, External: ${extCount}.`);
  } catch (err) {
    log(`Error: ${err.message}`);
  } finally {
    startBtn.disabled = false;
    stopBtn.disabled = true;
  }
});
