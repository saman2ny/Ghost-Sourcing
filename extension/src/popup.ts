import { AutofillMessage, AutofillResult, ExtensionSettings, MatchApiResponse, SupportedAts } from './types';

const STORAGE_KEY = 'ghostSourcingSettings';
const DEFAULT_API_URL = 'http://localhost:4000';

const pageBadge = document.getElementById('pageBadge') as HTMLSpanElement;
const apiInput = document.getElementById('apiBaseUrl') as HTMLInputElement;
const tokenInput = document.getElementById('authToken') as HTMLInputElement;
const saveBtn = document.getElementById('saveBtn') as HTMLButtonElement;
const autofillBtn = document.getElementById('autofillBtn') as HTMLButtonElement;
const statusBox = document.getElementById('statusBox') as HTMLDivElement;

let activeTabId: number | null = null;
let activeTabUrl = '';
let detectedAts: SupportedAts = 'unsupported';

function detectAtsFromUrl(url: string): SupportedAts {
  const lower = (url || '').toLowerCase();
  if (lower.includes('job-boards.greenhouse.io/') || lower.includes('boards.greenhouse.io/')) {
    return 'greenhouse';
  }
  if (lower.includes('jobs.lever.co/')) {
    return 'lever';
  }
  if (lower.includes('jobs.ashbyhq.com/')) {
    return 'ashby';
  }
  return 'unsupported';
}

function setStatus(kind: 'info' | 'ok' | 'err', html: string): void {
  statusBox.className = `status visible ${kind === 'ok' ? 'ok' : kind === 'err' ? 'err' : ''}`;
  statusBox.innerHTML = html;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function loadSettings(): Promise<ExtensionSettings> {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const saved = (res[STORAGE_KEY] || {}) as Partial<ExtensionSettings>;
  return {
    apiBaseUrl: (saved.apiBaseUrl || DEFAULT_API_URL).trim(),
    authToken: (saved.authToken || '').trim(),
  };
}

async function saveSettings(): Promise<ExtensionSettings> {
  const settings: ExtensionSettings = {
    apiBaseUrl: (apiInput.value.trim() || DEFAULT_API_URL).replace(/\/+$/, ''),
    authToken: tokenInput.value.trim(),
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: settings });
  return settings;
}

async function init(): Promise<void> {
  const settings = await loadSettings();
  apiInput.value = settings.apiBaseUrl;
  tokenInput.value = settings.authToken;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  activeTabUrl = tab?.url || '';
  detectedAts = detectAtsFromUrl(activeTabUrl);

  if (detectedAts === 'greenhouse') {
    pageBadge.textContent = 'Greenhouse';
    pageBadge.className = 'badge badge-green';
  } else if (detectedAts === 'lever') {
    pageBadge.textContent = 'Lever';
    pageBadge.className = 'badge badge-blue';
  } else if (detectedAts === 'ashby') {
    pageBadge.textContent = 'Ashby';
    pageBadge.className = 'badge badge-blue';
  } else {
    pageBadge.textContent = 'Unsupported';
    pageBadge.className = 'badge badge-slate';
    autofillBtn.disabled = true;
    setStatus('info', 'Open a Greenhouse, Lever, or Ashby (<code>jobs.ashbyhq.com</code>) job application page to autofill.');
  }
}

saveBtn.addEventListener('click', async () => {
  await saveSettings();
  setStatus('ok', 'Settings saved locally.');
});

autofillBtn.addEventListener('click', async () => {
  if (detectedAts === 'unsupported' || activeTabId === null) {
    setStatus('err', 'Current tab is not a supported Greenhouse or Lever application page.');
    return;
  }

  const settings = await saveSettings();
  if (!settings.authToken) {
    setStatus('err', 'Please enter your Extension Auth Token first.');
    return;
  }

  autofillBtn.disabled = true;
  setStatus('info', 'Fetching candidate profile & screening answers…');

  try {
    const params = new URLSearchParams({ url: activeTabUrl });
    const hash = activeTabUrl.includes('#') ? activeTabUrl.split('#')[1] : '';
    const hashParams = new URLSearchParams(hash);
    const gsJob = hashParams.get('gs_job');
    const gsCand = hashParams.get('gs_cand');
    if (gsJob) params.set('jobId', gsJob);
    if (gsCand) params.set('candidateId', gsCand);

    const endpoint = `${settings.apiBaseUrl}/api/extension/ats/autofill-payload?${params.toString()}`;
    const resp = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'x-ext-token': settings.authToken,
        'x-extension-key': settings.authToken,
        Authorization: `Bearer ${settings.authToken}`,
        Accept: 'application/json',
      },
    });

    const data = (await resp.json().catch(() => ({}))) as MatchApiResponse & { error?: string };
    if (!resp.ok || !data.ok) {
      throw new Error(data.error || `Backend returned HTTP ${resp.status}`);
    }

    // Ensure content script is present on the tab before messaging
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTabId },
        files: ['content.js'],
      });
    } catch {
      // already injected via manifest
    }

    const msg: AutofillMessage = {
      type: 'AUTOFILL_FORM',
      payload: data,
      apiBaseUrl: settings.apiBaseUrl,
    };
    const result = (await chrome.tabs.sendMessage(activeTabId, msg)) as AutofillResult;

    const filledCount = result?.filledFields?.length || 0;
    const unmapped = result?.unmappedRequired || [];
    const dupWarn = data.guardrails?.alreadyApplied
      ? `<div style="margin-top:5px;padding:6px 8px;border-radius:6px;background:#fef2f2;color:#991b1b;border:1px solid #fecaca"><strong>Double-Apply Warning:</strong> Already applied to <strong>${escapeHtml(data.guardrails.previousApplication?.company || '')}</strong> (${escapeHtml(data.guardrails.previousApplication?.track || 'previous track')}) on ${escapeHtml((data.guardrails.previousApplication?.appliedAt || '').slice(0, 10))}.</div>`
      : '';
    const capWarn = data.guardrails?.softCapReached
      ? `<div style="margin-top:4px;color:#b45309"><strong>Daily Soft Cap:</strong> ${data.guardrails.todayAppliedCount}/${data.guardrails.dailySoftCap} applications logged today.</div>`
      : '';
    const ghostWarn = data.matchedJob?.isStaleGhostRisk
      ? `<div style="margin-top:4px;color:#b45309"><strong>Note:</strong> Listing is ${data.matchedJob.ageDays} days old (stale/ghost-risk).</div>`
      : '';
    const resumeNote = result?.resumeAttached
      ? `<div style="margin-top:4px;color:#047857"><strong>Resume PDF attached automatically:</strong> ${escapeHtml(data.resume.filename)}</div>`
      : result?.resumeFallbackUrl
        ? `<div style="margin-top:4px">Site blocked auto-attach — <a href="${escapeHtml(result.resumeFallbackUrl)}" target="_blank" rel="noopener" style="color:#c2410c;font-weight:700">Download ${escapeHtml(data.resume.filename)}</a> and upload manually.</div>`
        : data.resume?.filename
          ? `<div style="margin-top:4px">Attach resume manually: <strong>${escapeHtml(data.resume.filename)}</strong></div>`
          : '';
    const unmappedHtml = unmapped.length
      ? `<div style="margin-top:6px"><strong>Required fields to complete manually (${unmapped.length}):</strong><ul class="unmapped">${unmapped
          .slice(0, 8)
          .map((u) => `<li>${escapeHtml(u)}</li>`)
          .join('')}</ul></div>`
      : '';

    setStatus(
      'ok',
      `<strong>Autofilled ${filledCount} field(s)</strong> for ${escapeHtml(data.candidate.fullName)}. Paused before Submit.${dupWarn}${capWarn}${ghostWarn}${resumeNote}${unmappedHtml}`
    );
  } catch (err) {
    setStatus('err', escapeHtml(err instanceof Error ? err.message : 'Autofill failed'));
  } finally {
    autofillBtn.disabled = false;
  }
});

init().catch((err) => {
  setStatus('err', escapeHtml(err instanceof Error ? err.message : 'Initialization failed'));
});
