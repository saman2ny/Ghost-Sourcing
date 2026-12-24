import { AutofillMessage, AutofillResult, MatchApiResponse } from './types';

interface FieldRule {
  key: string;
  patterns: RegExp[];
  getValue: (data: MatchApiResponse) => string;
  preferTextarea?: boolean;
}

const FIELD_RULES: FieldRule[] = [
  {
    key: 'First Name',
    patterns: [/\bfirst[\s_-]*name\b/i, /\bgiven[\s_-]*name\b/i, /^first$/i],
    getValue: (d) => d.candidate.firstName,
  },
  {
    key: 'Last Name',
    patterns: [/\blast[\s_-]*name\b/i, /\bfamily[\s_-]*name\b/i, /\bsurname\b/i, /^last$/i],
    getValue: (d) => d.candidate.lastName,
  },
  {
    key: 'Full Name',
    patterns: [/\bfull[\s_-]*name\b/i, /\byour[\s_-]*name\b/i, /^name$/i],
    getValue: (d) => d.candidate.fullName,
  },
  {
    key: 'Email',
    patterns: [/\be-?mail\b/i],
    getValue: (d) => d.candidate.email,
  },
  {
    key: 'Phone',
    patterns: [/\bphone\b/i, /\bmobile\b/i, /\btelephone\b/i, /\bcontact[\s_-]*number\b/i],
    getValue: (d) => d.candidate.phone,
  },
  {
    key: 'LinkedIn',
    patterns: [/\blinkedin\b/i],
    getValue: (d) => d.candidate.linkedinUrl,
  },
  {
    key: 'GitHub',
    patterns: [/\bgithub\b/i],
    getValue: (d) => d.candidate.githubUrl,
  },
  {
    key: 'Portfolio / Website',
    patterns: [/\bportfolio\b/i, /\bwebsite\b/i, /\bpersonal[\s_-]*site\b/i, /\burls?\[other\]\b/i],
    getValue: (d) => d.candidate.portfolioUrl || d.candidate.githubUrl,
  },
  {
    key: 'Location / City',
    patterns: [/\blocation\b/i, /\bcity\b/i, /\bcurrent[\s_-]*city\b/i, /\bwhere are you based\b/i],
    getValue: (d) => d.candidate.location,
  },
  {
    key: 'Notice Period',
    patterns: [/\bnotice[\s_-]*period\b/i, /\bavailability\b/i, /\bhow soon can you join\b/i],
    getValue: (d) => d.candidate.noticePeriod,
  },
  {
    key: 'Current CTC',
    patterns: [/\bcurrent[\s_-]*(ctc|salary|compensation)\b/i],
    getValue: (d) => d.candidate.currentCtc,
  },
  {
    key: 'Expected CTC',
    patterns: [/\bexpected[\s_-]*(ctc|salary|compensation)\b/i, /\bdesired[\s_-]*(salary|compensation)\b/i],
    getValue: (d) => d.candidate.expectedCtc,
  },
  {
    key: 'Years of Experience',
    patterns: [/\byears?[\s_-]*of[\s_-]*experience\b/i, /\btotal[\s_-]*experience\b/i],
    getValue: (d) => (d.candidate.totalExperienceYears ? String(d.candidate.totalExperienceYears) : ''),
  },
  {
    key: 'Work Authorization',
    patterns: [/\bauthorized to work\b/i, /\bwork authorization\b/i, /\bvisa sponsorship\b/i],
    getValue: (d) => d.screeningAnswers.workAuthorization,
  },
  {
    key: 'Screening / Cover Note',
    patterns: [
      /\bwhy.*interested\b/i,
      /\bwhy.*join\b/i,
      /\badditional information\b/i,
      /\bcover[\s_-]*letter\b/i,
      /\btell us about yourself\b/i,
      /\bsummary\b/i,
    ],
    getValue: (d) => d.screeningAnswers.whyInterested || d.screeningAnswers.summary,
    preferTextarea: true,
  },
];

function getAssociatedLabelText(el: HTMLElement): string {
  const parts: string[] = [];

  const aria = el.getAttribute('aria-label');
  if (aria) parts.push(aria);

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      const ref = document.getElementById(id);
      if (ref?.textContent) parts.push(ref.textContent);
    }
  }

  const id = el.getAttribute('id');
  if (id) {
    const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (label?.textContent) parts.push(label.textContent);
  }

  const parentLabel = el.closest('label');
  if (parentLabel?.textContent) parts.push(parentLabel.textContent);

  const wrapper = el.closest('.field, .application-question, .application-field, [class*="ashby-application-form-field"], [class*="field"]');
  if (wrapper) {
    const labelEl = wrapper.querySelector('label, .application-label, .label');
    if (labelEl?.textContent) parts.push(labelEl.textContent);
  }

  const name = el.getAttribute('name');
  if (name) parts.push(name);
  const placeholder = el.getAttribute('placeholder');
  if (placeholder) parts.push(placeholder);
  if (id) parts.push(id);

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function setNativeControlValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string
): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

function highlightFilled(el: HTMLElement): void {
  el.style.outline = '2px solid #22c55e';
  el.style.backgroundColor = '#f0fdf4';
  el.dataset.ghostAutofilled = 'true';
}

function isEditableVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.hasAttribute('readonly')) return false;
  if (el instanceof HTMLInputElement) {
    const skipTypes = ['hidden', 'submit', 'button', 'reset', 'file', 'checkbox', 'radio', 'image'];
    if (skipTypes.includes((el.type || 'text').toLowerCase())) return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return true;
}

function base64ToPdfFile(base64: string, filename: string, mimeType = 'application/pdf'): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mimeType });
}

function attachResumePdf(data: MatchApiResponse): boolean {
  const base64 = data.resume?.base64Pdf;
  if (!base64) return false;

  const fileInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
  if (!fileInputs.length) return false;

  // Prefer inputs labeled resume/cv, otherwise fall back to the first file input
  const target =
    fileInputs.find((el) => /resume|cv/i.test(getAssociatedLabelText(el))) || fileInputs[0];

  try {
    const file = base64ToPdfFile(
      base64,
      data.resume.filename || 'Tailored_Resume.pdf',
      data.resume.mimeType || 'application/pdf'
    );
    const dt = new DataTransfer();
    dt.items.add(file);
    target.files = dt.files;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));

    const attached = Boolean(target.files && target.files.length > 0);
    if (attached) {
      const container = (target.closest('.field, .application-question, label') as HTMLElement) || target;
      container.style.outline = '2px solid #22c55e';
    }
    return attached;
  } catch (err) {
    console.warn('[Ghost-Sourcing Autofill] Synthetic file assignment blocked; falling back to manual download:', err);
    return false;
  }
}

function runAutofill(data: MatchApiResponse, apiBaseUrl = ''): AutofillResult {
  const controls = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
  ).filter(isEditableVisible);

  const filledFields: string[] = [];

  for (const el of controls) {
    const descriptorText = getAssociatedLabelText(el);
    if (!descriptorText) continue;

    const isTextarea = el instanceof HTMLTextAreaElement;

    for (const rule of FIELD_RULES) {
      if (rule.preferTextarea && !isTextarea) continue;
      if (!rule.patterns.some((rx) => rx.test(descriptorText))) continue;

      const value = (rule.getValue(data) || '').trim();
      if (!value) break;

      setNativeControlValue(el, value);
      highlightFilled(el);
      if (!filledFields.includes(rule.key)) {
        filledFields.push(rule.key);
      }
      break;
    }
  }

  // Detect any remaining empty required fields so the user can finish them quickly.
  const unmappedRequired: string[] = [];
  const requiredEls = Array.from(
    document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      'input[required], textarea[required], select[required], [aria-required="true"]'
    )
  );

  for (const el of requiredEls) {
    if (!isEditableVisible(el)) continue;
    const val = 'value' in el ? String(el.value || '').trim() : '';
    if (!val) {
      const label = getAssociatedLabelText(el).replace(/\s*\*\s*/g, '').slice(0, 70) || 'Unnamed required field';
      if (!unmappedRequired.includes(label)) {
        unmappedRequired.push(label);
      }
    }
  }

  const resumeAttached = attachResumePdf(data);
  if (resumeAttached && !filledFields.includes('Resume PDF')) {
    filledFields.push('Resume PDF');
  }

  const resumeFallbackUrl =
    !resumeAttached && data.resume?.downloadUrl
      ? `${apiBaseUrl.replace(/\/+$/, '')}${data.resume.downloadUrl}`
      : undefined;

  // IMPORTANT: Never auto-click Submit. Always pause for human review.
  if (unmappedRequired.length) {
    console.info('[Ghost-Sourcing Autofill] Unmapped required fields:', unmappedRequired);
  }
  console.info('[Ghost-Sourcing Autofill] Filled fields (paused before Submit):', filledFields);

  return {
    ok: true,
    filledFields,
    unmappedRequired,
    resumeAttached,
    resumeHint: data.resume?.filename,
    resumeFallbackUrl,
  };
}

// Guard against duplicate listener registration when injected dynamically.
const GUARD_KEY = '__ghostSourcingAutofillReady';
if (!(window as unknown as Record<string, unknown>)[GUARD_KEY]) {
  (window as unknown as Record<string, unknown>)[GUARD_KEY] = true;
  chrome.runtime.onMessage.addListener((message: AutofillMessage, _sender, sendResponse) => {
    if (message?.type === 'AUTOFILL_FORM' && message.payload) {
      const result = runAutofill(message.payload, message.apiBaseUrl || '');
      sendResponse(result);
    }
    return false;
  });
}
