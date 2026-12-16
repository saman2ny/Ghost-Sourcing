window.AS = {
  escapeHtml(value) {
    const div = document.createElement('div');
    div.textContent = value == null ? '' : String(value);
    return div.innerHTML;
  },
  showToast(message) {
    let toast = document.getElementById('toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'toast';
      toast.className = 'glass toast';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.display = 'block';
    setTimeout(() => { toast.style.display = 'none'; }, 3500);
  },
  async api(url, options = {}) {
    const res = await fetch(url, options);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.status === 401 || (res.redirected && /\/login(\?|$)/i.test(res.url)) || (String(url).startsWith('/api/') && ct.includes('text/html'))) {
      window.location.href = '/login';
      throw new Error('Session expired. Redirecting to login...');
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data.mustResetPassword) {
      window.location.href = '/change-password';
      throw new Error('Password reset required');
    }
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  },
  async logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  },
  openModal({ title, subtitle = '', fields = [], presets = [], submitLabel = 'Submit', onSubmit }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';

    const presetHtml = presets.length
      ? `<div class="chip-grid" style="margin-bottom:14px;">${presets
          .map((p) => `<button type="button" class="btn btn-sm" data-preset="${p.value}">${this.escapeHtml(p.label)}</button>`)
          .join('')}</div>`
      : '';

    const fieldsHtml = fields
      .map(
        (f) => `
          <div class="field">
            <label>${this.escapeHtml(f.label)}</label>
            <input id="modal-${this.escapeHtml(f.name)}" type="${this.escapeHtml(f.type || 'text')}" value="${this.escapeHtml(f.value ?? '')}" placeholder="${this.escapeHtml(f.placeholder || '')}" ${f.min != null ? `min="${f.min}"` : ''} ${f.required ? 'required' : ''} />
          </div>
        `
      )
      .join('');

    backdrop.innerHTML = `
      <div class="modal-card">
        <h2 style="font-size:16px;font-weight:700;margin-bottom:4px;">${this.escapeHtml(title)}</h2>
        ${subtitle ? `<p class="muted" style="margin-bottom:14px;">${this.escapeHtml(subtitle)}</p>` : ''}
        ${presetHtml}
        <form id="asModalForm">
          ${fieldsHtml}
          <div class="actions" style="justify-content:flex-end;margin-top:8px;">
            <button type="button" class="btn" id="asModalCancel">Cancel</button>
            <button type="submit" class="btn btn-accent">${this.escapeHtml(submitLabel)}</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(backdrop);

    backdrop.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const firstInput = backdrop.querySelector('input');
        if (firstInput) firstInput.value = btn.dataset.preset;
      });
    });

    const close = () => backdrop.remove();
    backdrop.querySelector('#asModalCancel').addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

    backdrop.querySelector('#asModalForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const values = {};
      for (const f of fields) {
        values[f.name] = backdrop.querySelector(`#modal-${f.name}`).value.trim();
      }
      await onSubmit(values, close);
    });
  },
  openPlanModal({ title, subtitle = '', plans = [], submitLabel = 'Request Selected Plan', onSubmit }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    let selectedPlan = plans[1] || plans[0];

    const plansHtml = plans
      .map(
        (p, idx) => `
          <div class="plan-card ${p === selectedPlan ? 'selected' : ''}" data-pidx="${idx}">
            <div style="font-size:12px;font-weight:700;color:var(--accent);text-transform:uppercase;">${this.escapeHtml(p.name)}</div>
            <div style="font-size:18px;font-weight:800;margin:4px 0;">${this.escapeHtml(p.displayValue || ('+' + Number(p.tokens).toLocaleString()))}</div>
            <div class="muted">${this.escapeHtml(p.desc)}</div>
          </div>
        `
      )
      .join('');

    backdrop.innerHTML = `
      <div class="modal-card">
        <h2 style="font-size:16px;font-weight:700;margin-bottom:4px;">${this.escapeHtml(title)}</h2>
        ${subtitle ? `<p class="muted" style="margin-bottom:14px;">${this.escapeHtml(subtitle)}</p>` : ''}
        <div class="plan-grid">${plansHtml}</div>
        <form id="asPlanForm">
          <div class="field">
            <label>Payment / Note Reference (Optional)</label>
            <input id="asPlanNote" type="text" placeholder="e.g. UTR / Invoice ref or reason" />
          </div>
          <div class="actions" style="justify-content:flex-end;margin-top:8px;">
            <button type="button" class="btn" id="asPlanCancel">Cancel</button>
            <button type="submit" class="btn btn-accent">${this.escapeHtml(submitLabel)}</button>
          </div>
        </form>
      </div>
    `;

    document.body.appendChild(backdrop);

    backdrop.querySelectorAll('.plan-card').forEach((card) => {
      card.addEventListener('click', () => {
        backdrop.querySelectorAll('.plan-card').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        selectedPlan = plans[Number(card.dataset.pidx)];
      });
    });

    const close = () => backdrop.remove();
    backdrop.querySelector('#asPlanCancel').addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

    backdrop.querySelector('#asPlanForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const note = backdrop.querySelector('#asPlanNote').value.trim();
      await onSubmit(selectedPlan, note, close);
    });
  },
  renderCvTemplatePicker(containerId, hiddenInputId, onSelect) {
    const container = document.getElementById(containerId);
    const input = document.getElementById(hiddenInputId);
    if (!container || !input) return;

    const templates = [
      {
        id: 'modern-tech',
        name: 'Modern Tech',
        tag: 'Terracotta accent & cards',
        thumb: `<div class="tpl-thumb">
          <div style="background:#f8fafc;border-left:3px solid #c2410c;padding:4px 6px;border-radius:3px;">
            <div style="font-size:9px;font-weight:800;color:#0f172a;">Karthik Nair</div>
            <div style="font-size:6.5px;font-weight:600;color:#c2410c;">Senior Angular Developer</div>
          </div>
          <div style="font-size:6px;font-weight:700;border-left:2px solid #c2410c;padding-left:4px;color:#0f172a;">SKILLS</div>
          <div style="display:flex;gap:3px;flex-wrap:wrap;">
            <span style="padding:1px 4px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;border-radius:2px;font-size:6px;">Angular</span>
            <span style="padding:1px 4px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;border-radius:2px;font-size:6px;">RxJS</span>
            <span style="padding:1px 4px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;border-radius:2px;font-size:6px;">TypeScript</span>
          </div>
          <div style="border:1px solid #e2e8f0;border-radius:3px;padding:4px;">
            <div style="font-weight:700;color:#0f172a;font-size:6.5px;">E-Commerce Portal</div>
            <div class="tpl-line sm" style="margin-top:2px;"></div>
          </div>
        </div>`,
      },
      {
        id: 'classic-ats',
        name: 'Classic ATS',
        tag: 'Single-column B&W serif',
        thumb: `<div class="tpl-thumb" style="font-family:Georgia,serif;color:#111;">
          <div style="text-align:center;border-bottom:1.5px solid #111;padding-bottom:3px;">
            <div style="font-size:9px;font-weight:700;">Karthik Nair</div>
            <div style="font-size:6.5px;">Senior Angular Developer</div>
          </div>
          <div style="font-size:6px;font-weight:700;border-bottom:1px solid #555;padding-bottom:1px;">SUMMARY</div>
          <div style="font-size:6px;color:#222;">8+ yrs building scalable web apps.</div>
          <div style="font-size:6px;font-weight:700;border-bottom:1px solid #555;padding-bottom:1px;">SKILLS</div>
          <div style="font-size:6px;">Angular &bull; RxJS &bull; TypeScript &bull; REST</div>
        </div>`,
      },
      {
        id: 'executive-minimal',
        name: 'Executive',
        tag: 'Navy banner & compact',
        thumb: `<div class="tpl-thumb">
          <div style="background:#0f172a;color:#fff;padding:5px 6px;border-radius:3px;">
            <div style="font-size:9px;font-weight:700;">Karthik Nair</div>
            <div style="font-size:6.5px;color:#cbd5e1;">Senior Angular Developer</div>
          </div>
          <div style="font-size:6px;font-weight:700;border-bottom:1px solid #cbd5e1;color:#0f172a;">EXPERIENCE</div>
          <div style="border-left:2px solid #94a3b8;padding-left:5px;">
            <div style="font-weight:700;font-size:6.5px;color:#0f172a;">Lead Frontend</div>
            <div class="tpl-line sm" style="margin-top:2px;"></div>
          </div>
          <div style="display:flex;gap:3px;"><span style="padding:1px 4px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:2px;font-size:6px;">Angular</span><span style="padding:1px 4px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:2px;font-size:6px;">NgRx</span></div>
        </div>`,
      },
      {
        id: 'two-column',
        name: 'Two-Column',
        tag: 'Dark sidebar + main',
        thumb: `<div class="tpl-thumb" style="display:grid;grid-template-columns:38% 1fr;gap:5px;">
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div style="background:#1e293b;color:#fff;padding:4px;border-radius:3px;">
              <div style="font-size:7.5px;font-weight:800;">Karthik</div>
              <div style="font-size:5.5px;color:#fdba74;">Angular Dev</div>
            </div>
            <div style="flex:1;background:#f8fafc;border:1px solid #e2e8f0;border-radius:3px;padding:3px;font-size:5.5px;">
              <div style="font-weight:700;border-bottom:1px solid #c2410c;margin-bottom:2px;">SKILLS</div>
              Angular, RxJS, TS
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:4px;">
            <div style="font-size:6px;font-weight:700;border-bottom:1.5px solid #c2410c;color:#0f172a;">SUMMARY</div>
            <div class="tpl-line sm" style="width:95%;"></div>
            <div style="font-size:6px;font-weight:700;border-bottom:1.5px solid #c2410c;color:#0f172a;">PROJECTS</div>
            <div class="tpl-line sm" style="width:90%;"></div>
            <div class="tpl-line xs" style="width:70%;"></div>
          </div>
        </div>`,
      },
      {
        id: 'clean-emerald',
        name: 'Clean Emerald',
        tag: 'Teal accent & pills',
        thumb: `<div class="tpl-thumb" style="border-top:4px solid #059669;">
          <div style="border-bottom:1px solid #d1fae5;padding-bottom:3px;">
            <div style="font-size:9px;font-weight:800;color:#064e3b;">Karthik Nair</div>
            <div style="font-size:6.5px;font-weight:600;color:#059669;">Senior Angular Developer</div>
          </div>
          <div style="display:flex;gap:3px;">
            <span style="padding:1px 5px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:99px;font-size:6px;">Angular</span>
            <span style="padding:1px 5px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;border-radius:99px;font-size:6px;">RxJS</span>
          </div>
          <div style="border-left:2px solid #10b981;background:#f9fafb;padding:3px 5px;">
            <div style="font-weight:700;font-size:6.5px;color:#111827;">Analytics Dashboard</div>
            <div class="tpl-line sm" style="margin-top:2px;"></div>
          </div>
        </div>`,
      },
      {
        id: 'compact-grid',
        name: 'Compact Grid',
        tag: 'Dense 1-page layout',
        thumb: `<div class="tpl-thumb">
          <div style="border-bottom:1.5px solid #27272a;padding-bottom:2px;">
            <div style="font-size:8.5px;font-weight:800;color:#09090b;">Karthik Nair</div>
            <div style="font-size:6px;color:#3f3f46;">Senior Angular Developer &bull; Bengaluru</div>
          </div>
          <div style="background:#f4f4f5;padding:1px 4px;font-size:5.5px;font-weight:700;border-radius:2px;">SKILLS</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:2px;font-size:5.5px;color:#27272a;">
            <span>Angular</span><span>RxJS</span><span>NgRx</span>
          </div>
          <div style="background:#f4f4f5;padding:1px 4px;font-size:5.5px;font-weight:700;border-radius:2px;">PROJECTS</div>
          <div class="tpl-line sm" style="width:92%;"></div>
        </div>`,
      },
    ];

    const current = input.value || 'modern-tech';
    container.innerHTML = `<div class="tpl-grid">${templates
      .map(
        (t) => `
          <div class="tpl-card ${t.id === current ? 'selected' : ''}" data-tpl="${t.id}">
            ${t.thumb}
            <div style="font-size:12px;font-weight:700;color:var(--ink);">${this.escapeHtml(t.name)}</div>
            <div class="muted" style="font-size:11px;">${this.escapeHtml(t.tag)}</div>
          </div>
        `
      )
      .join('')}</div>`;

    container.querySelectorAll('.tpl-card').forEach((card) => {
      card.addEventListener('click', () => {
        const tplId = card.dataset.tpl;
        const meta = templates.find((t) => t.id === tplId) || templates[0];
        this.openCvTemplateDrawer(meta, () => {
          container.querySelectorAll('.tpl-card').forEach((c) => c.classList.remove('selected'));
          card.classList.add('selected');
          input.value = tplId;
          if (typeof onSelect === 'function') onSelect(tplId);
        });
      });
    });
  },
  CV_TEMPLATE_STYLES: {
    'modern-tech': `
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; font-size: 10pt; line-height: 1.5; color: #1e293b; background: #fff; padding: 20px 24px; max-width: 820px; margin: 0 auto; }
      header { background: #f8fafc; border-left: 5px solid #c2410c; border-radius: 6px; padding: 16px 20px; margin-bottom: 18px; }
      h1 { font-size: 22pt; font-weight: 800; letter-spacing: -0.4px; color: #0f172a; margin-bottom: 4px; }
      .headline { font-size: 11pt; font-weight: 600; color: #c2410c; margin-bottom: 6px; }
      .meta { font-size: 9.5pt; color: #475569; font-weight: 500; }
      section { margin-bottom: 16px; }
      h2 { font-size: 10pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #0f172a; border-left: 3px solid #c2410c; padding-left: 8px; margin-bottom: 10px; }
      .summary-text { font-size: 10pt; color: #334155; line-height: 1.58; padding-left: 11px; }
      .skills-wrap { display: flex; flex-wrap: wrap; gap: 6px; padding-left: 11px; }
      .skill-pill { display: inline-block; padding: 4px 10px; border-radius: 5px; background: #fff7ed; border: 1px solid #fed7aa; font-size: 9pt; font-weight: 600; color: #9a3412; }
      .project-item { margin-bottom: 12px; padding: 10px 14px; border: 1px solid #e2e8f0; border-radius: 6px; background: #fff; }
      .project-title { font-size: 10.5pt; font-weight: 700; color: #0f172a; margin-bottom: 5px; }
      ul { padding-left: 18px; } li { margin-bottom: 3px; color: #334155; }
    `,
    'classic-ats': `
      body { font-family: Georgia, "Times New Roman", serif; font-size: 10pt; line-height: 1.48; color: #111; background: #fff; padding: 18px 24px; max-width: 820px; margin: 0 auto; }
      header { text-align: center; border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 16px; }
      h1 { font-size: 21pt; font-weight: 700; color: #000; margin-bottom: 4px; }
      .headline { font-size: 10.5pt; font-weight: 600; color: #222; margin-bottom: 4px; }
      .meta { font-size: 9.5pt; color: #333; }
      section { margin-bottom: 14px; }
      h2 { font-size: 10pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #000; border-bottom: 1px solid #444; padding-bottom: 3px; margin-bottom: 8px; }
      .summary-text { font-size: 10pt; color: #111; line-height: 1.52; }
      .skills-wrap { display: flex; flex-wrap: wrap; gap: 4px 12px; }
      .skill-pill { display: inline-block; font-size: 9.5pt; font-weight: 600; color: #111; }
      .skill-pill:not(:last-child)::after { content: " •"; color: #666; margin-left: 10px; }
      .project-item { margin-bottom: 10px; }
      .project-title { font-size: 10.5pt; font-weight: 700; color: #000; margin-bottom: 3px; }
      ul { padding-left: 18px; } li { margin-bottom: 2px; color: #111; }
    `,
    'executive-minimal': `
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; font-size: 9.5pt; line-height: 1.44; color: #1e293b; background: #fff; padding: 18px 22px; max-width: 820px; margin: 0 auto; }
      header { background: #0f172a; color: #f8fafc; padding: 16px 20px; border-radius: 4px; margin-bottom: 14px; }
      h1 { font-size: 20pt; font-weight: 700; color: #fff; margin-bottom: 3px; }
      .headline { font-size: 10.5pt; font-weight: 500; color: #cbd5e1; margin-bottom: 5px; }
      .meta { font-size: 9pt; color: #94a3b8; }
      section { margin-bottom: 13px; }
      h2 { font-size: 9.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1.1px; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 8px; }
      .summary-text { font-size: 9.5pt; color: #334155; line-height: 1.5; }
      .skills-wrap { display: flex; flex-wrap: wrap; gap: 5px; }
      .skill-pill { display: inline-block; padding: 3px 8px; border-radius: 3px; background: #f1f5f9; border: 1px solid #cbd5e1; font-size: 8.5pt; font-weight: 600; color: #0f172a; }
      .project-item { margin-bottom: 9px; padding-left: 10px; border-left: 2px solid #94a3b8; }
      .project-title { font-size: 10pt; font-weight: 700; color: #0f172a; margin-bottom: 3px; }
      ul { padding-left: 16px; } li { margin-bottom: 2px; color: #334155; }
    `,
    'two-column': `
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; font-size: 9.5pt; line-height: 1.46; color: #1e293b; background: #fff; padding: 16px 20px; max-width: 820px; margin: 0 auto; display: grid; grid-template-columns: 200px 1fr; grid-template-rows: auto auto 1fr; column-gap: 18px; row-gap: 14px; align-items: start; }
      header { grid-column: 1; grid-row: 1; background: #1e293b; color: #fff; padding: 14px; border-radius: 6px; }
      h1 { font-size: 16pt; font-weight: 800; color: #fff; margin-bottom: 4px; line-height: 1.2; }
      .headline { font-size: 9pt; font-weight: 600; color: #fdba74; margin-bottom: 8px; }
      .meta { font-size: 8.5pt; color: #cbd5e1; word-break: break-word; }
      section:nth-of-type(1) { grid-column: 2; grid-row: 1; }
      section:nth-of-type(2) { grid-column: 1; grid-row: 2 / span 2; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px; }
      section:nth-of-type(3) { grid-column: 2; grid-row: 2 / span 2; }
      h2 { font-size: 9.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.9px; color: #0f172a; border-bottom: 2px solid #c2410c; padding-bottom: 4px; margin-bottom: 8px; }
      .summary-text { font-size: 9.5pt; color: #334155; line-height: 1.52; }
      .skills-wrap { display: flex; flex-wrap: wrap; gap: 5px; }
      .skill-pill { display: inline-block; padding: 3px 8px; border-radius: 4px; background: #fff; border: 1px solid #cbd5e1; font-size: 8.5pt; font-weight: 600; color: #0f172a; }
      .project-item { margin-bottom: 11px; padding-bottom: 9px; border-bottom: 1px solid #e2e8f0; }
      .project-title { font-size: 10pt; font-weight: 700; color: #0f172a; margin-bottom: 4px; }
      ul { padding-left: 16px; } li { margin-bottom: 2px; color: #334155; }
    `,
    'clean-emerald': `
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; font-size: 10pt; line-height: 1.5; color: #1f2937; background: #fff; padding: 20px 24px; max-width: 820px; margin: 0 auto; }
      header { border-top: 5px solid #059669; padding: 14px 0 12px; border-bottom: 1px solid #d1fae5; margin-bottom: 16px; }
      h1 { font-size: 22pt; font-weight: 800; color: #064e3b; margin-bottom: 4px; }
      .headline { font-size: 11pt; font-weight: 600; color: #059669; margin-bottom: 5px; }
      .meta { font-size: 9.5pt; color: #4b5563; }
      section { margin-bottom: 15px; }
      h2 { font-size: 9.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #065f46; margin-bottom: 8px; }
      .summary-text { font-size: 10pt; color: #374151; line-height: 1.55; }
      .skills-wrap { display: flex; flex-wrap: wrap; gap: 6px; }
      .skill-pill { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #ecfdf5; border: 1px solid #a7f3d0; font-size: 8.8pt; font-weight: 600; color: #065f46; }
      .project-item { margin-bottom: 11px; padding: 10px 14px; border-left: 3px solid #10b981; background: #f9fafb; }
      .project-title { font-size: 10.5pt; font-weight: 700; color: #111827; margin-bottom: 4px; }
      ul { padding-left: 18px; } li { margin-bottom: 3px; color: #374151; }
    `,
    'compact-grid': `
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; font-size: 9pt; line-height: 1.4; color: #18181b; background: #fff; padding: 14px 18px; max-width: 820px; margin: 0 auto; }
      header { display: flex; flex-direction: column; border-bottom: 2px solid #27272a; padding-bottom: 8px; margin-bottom: 12px; }
      h1 { font-size: 18pt; font-weight: 800; color: #09090b; margin-bottom: 2px; }
      .headline { font-size: 10pt; font-weight: 600; color: #3f3f46; margin-bottom: 2px; }
      .meta { font-size: 8.5pt; color: #52525b; }
      section { margin-bottom: 11px; }
      h2 { font-size: 9pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px; color: #18181b; background: #f4f4f5; padding: 3px 8px; border-radius: 3px; margin-bottom: 7px; }
      .summary-text { font-size: 9pt; color: #27272a; line-height: 1.45; }
      .skills-wrap { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 10px; }
      .skill-pill { display: block; font-size: 8.5pt; font-weight: 600; color: #27272a; padding: 2px 0; border-bottom: 1px dashed #e4e4e7; }
      .project-item { margin-bottom: 8px; }
      .project-title { font-size: 9.5pt; font-weight: 700; color: #09090b; margin-bottom: 2px; }
      ul { padding-left: 16px; } li { margin-bottom: 2px; color: #27272a; }
    `,
  },
  swapCvTemplateStyle(existingHtml, templateId) {
    const css = this.CV_TEMPLATE_STYLES[templateId] || this.CV_TEMPLATE_STYLES['modern-tech'];
    const styleBlock = `<style>\n    @page { size: A4; margin: 10mm 12mm; }\n    * { box-sizing: border-box; margin: 0; padding: 0; }\n    ${css}\n  </style>`;
    if (/<style>[\s\S]*?<\/style>/i.test(existingHtml)) {
      return existingHtml.replace(/<style>[\s\S]*?<\/style>/i, styleBlock);
    }
    return existingHtml;
  },
  buildSampleCvHtml(templateId) {
    const css = this.CV_TEMPLATE_STYLES[templateId] || this.CV_TEMPLATE_STYLES['modern-tech'];
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><style>@page{size:A4;margin:10mm 12mm;}*{box-sizing:border-box;margin:0;padding:0;}${css}</style></head><body>
      <header>
        <h1>Aarav Sharma</h1>
        <div class="headline">Senior Full-Stack Engineer | Angular, Node.js &amp; Cloud</div>
        <div class="meta">aarav.sharma@example.in &nbsp;&bull;&nbsp; Bengaluru, India</div>
      </header>
      <section>
        <h2>Professional Summary</h2>
        <p class="summary-text">Results-driven software engineer with 5+ years of experience building scalable enterprise web applications, reactive frontends, and high-throughput REST/GraphQL APIs. Proven track record reducing page load latency by 42% and automating CI/CD pipelines.</p>
      </section>
      <section>
        <h2>Core Technical Skills</h2>
        <div class="skills-wrap">
          <span class="skill-pill">Angular 17</span><span class="skill-pill">TypeScript</span><span class="skill-pill">RxJS</span>
          <span class="skill-pill">NgRx</span><span class="skill-pill">Node.js</span><span class="skill-pill">PostgreSQL</span>
          <span class="skill-pill">Docker</span><span class="skill-pill">REST APIs</span>
        </div>
      </section>
      <section>
        <h2>Projects &amp; Experience</h2>
        <div class="project-item">
          <div class="project-title">FinTech Payment Gateway Dashboard</div>
          <ul>
            <li>Architected real-time transaction monitoring UI with Angular, RxJS streams, and WebSockets handling 15K+ events/min.</li>
            <li>Reduced bundle size by 36% through lazy-loaded feature modules and strict tree-shaking.</li>
          </ul>
        </div>
        <div class="project-item">
          <div class="project-title">Multi-Tenant Analytics Portal</div>
          <ul>
            <li>Built role-based access control and interactive reporting exports (PDF/CSV) for 120+ enterprise clients.</li>
            <li>Improved API response times from 680ms to 140ms via Redis caching and indexed PostgreSQL queries.</li>
          </ul>
        </div>
      </section>
    </body></html>`;
  },
  openCvTemplateDrawer(meta, onUseTemplate) {
    const backdrop = document.createElement('div');
    backdrop.className = 'cv-drawer-backdrop';
    backdrop.innerHTML = `
      <div class="cv-drawer">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
          <div>
            <div style="font-size:16px;font-weight:700;color:var(--ink);">${this.escapeHtml(meta.name)} Template Preview</div>
            <div class="muted">${this.escapeHtml(meta.tag)} &middot; Static sample CV</div>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-accent btn-sm" id="cvDrawerUseBtn">Use This Template</button>
            <button type="button" class="btn btn-sm" id="cvDrawerCloseBtn">Close</button>
          </div>
        </div>
        <iframe class="cv-drawer-frame" title="CV Template Sample Preview"></iframe>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.querySelector('.cv-drawer-frame').srcdoc = this.buildSampleCvHtml(meta.id);

    const close = () => backdrop.remove();
    backdrop.querySelector('#cvDrawerCloseBtn').addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    backdrop.querySelector('#cvDrawerUseBtn').addEventListener('click', () => {
      onUseTemplate();
      close();
    });
  },
  _startPortalSetupModal({ module, title, subtitle, submitLabel, formHtml, buildPayload, onDone }) {
    const label = module === 'naukri' ? 'Naukri' : 'Indeed';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    let pollTimer = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      backdrop.remove();
    };

    backdrop.innerHTML = `
      <div class="modal-card" style="max-width:660px;">
        <h2 style="font-size:17px;font-weight:700;margin-bottom:4px;">${this.escapeHtml(title)}</h2>
        <p class="muted" style="margin-bottom:14px;">${this.escapeHtml(subtitle)}</p>
        <form id="psForm">
          ${formHtml}
          <div class="actions" style="justify-content:flex-end;margin-top:8px;">
            <button type="button" class="btn" id="psCancel">Cancel</button>
            <button type="submit" class="btn btn-accent">${this.escapeHtml(submitLabel)}</button>
          </div>
        </form>
        <div id="psLiveBox" style="display:none;margin-top:12px;">
          <div class="badge badge-amber" id="psStatusBadge">SETUP_IN_PROGRESS</div>
          <p class="muted" id="psStatusText" style="margin:8px 0 12px;">Launching ${this.escapeHtml(label)} browser session...</p>
          <div id="psRelayWrap" style="display:none;padding:12px;border-radius:10px;border:1px solid #c2410c;background:rgba(194,65,12,0.06);">
            <div id="psRelayLabel" style="font-weight:700;margin-bottom:6px;">Enter Verification Code</div>
            <div style="display:flex;gap:8px;">
              <input id="psRelayInput" placeholder="Enter code or value..." style="flex:1;" />
              <button type="button" class="btn btn-accent btn-sm" id="psRelaySubmit">Submit</button>
            </div>
          </div>
          <div class="actions" style="justify-content:flex-end;margin-top:12px;">
            <button type="button" class="btn" id="psCloseLive">Close</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    backdrop.querySelector('#psCancel').addEventListener('click', cleanup);
    backdrop.querySelector('#psCloseLive').addEventListener('click', cleanup);

    let relayBound = true;
    if (!relayBound) activeSessionId = null;
    backdrop.querySelector('#psRelaySubmit').addEventListener('click', async () => {
      const val = backdrop.querySelector('#psRelayInput').value.trim();
      if (!val || !activeSessionId) return;
      await this.api(`/api/portal-setup/${encodeURIComponent(activeSessionId)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: val }),
      });
      backdrop.querySelector('#psRelayInput').value = '';
      backdrop.querySelector('#psRelayWrap').style.display = 'none';
      backdrop.querySelector('#psStatusText').textContent = `Submitted! Syncing ${label} profile...`;
    });

    backdrop.querySelector('#psForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await this.api(`/api/portal-setup/${module}/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildPayload(backdrop)),
        });
        activeSessionId = res.sessionId;
        backdrop.querySelector('#psForm').style.display = 'none';
        backdrop.querySelector('#psLiveBox').style.display = 'block';

        pollTimer = setInterval(async () => {
          try {
            const st = await this.api(`/api/portal-setup/${encodeURIComponent(activeSessionId)}/status`);
            backdrop.querySelector('#psStatusBadge').textContent = st.status;
            if (st.status === 'OTP_RELAY_PENDING' && st.prompt) {
              backdrop.querySelector('#psRelayLabel').textContent = st.prompt.label;
              backdrop.querySelector('#psRelayWrap').style.display = 'block';
              backdrop.querySelector('#psStatusText').textContent = `Waiting for input (${st.prompt.expiresInSec}s timeout)...`;
            } else if (st.status === 'ACTIVE') {
              clearInterval(pollTimer);
              this.showToast(`${label} setup complete & ACTIVE!`);
              if (typeof onDone === 'function') onDone();
              cleanup();
            } else if (st.status === 'SETUP_FAILED') {
              clearInterval(pollTimer);
              backdrop.querySelector('#psStatusBadge').className = 'badge badge-rose';
              backdrop.querySelector('#psStatusText').textContent = st.error || 'Setup failed';
            }
          } catch (_) {}
        }, 1500);
      } catch (err) {
        this.showToast(err.message);
      }
    });

    return backdrop;
  },
  renderStepper(steps, activeStep) {
    return `<div class="stepper">${steps
      .map((label, idx) => {
        const num = idx + 1;
        const cls = num < activeStep ? 'done' : num === activeStep ? 'active' : '';
        return `<div class="stepper-item ${cls}" data-step-idx="${num}">
          <span class="stepper-dot">${num < activeStep ? '&#10003;' : num}</span>
          <span class="stepper-label">${this.escapeHtml(label)}</span>
        </div>`;
      })
      .join('')}</div>`;
  },
  updateStepper(container, activeStep) {
    container.querySelectorAll('.stepper-item').forEach((item) => {
      const num = Number(item.dataset.stepIdx);
      item.classList.remove('active', 'done');
      const dot = item.querySelector('.stepper-dot');
      if (num < activeStep) {
        item.classList.add('done');
        if (dot) dot.innerHTML = '&#10003;';
      } else if (num === activeStep) {
        item.classList.add('active');
        if (dot) dot.textContent = String(num);
      } else {
        if (dot) dot.textContent = String(num);
      }
    });
  },
  openNaukriSetupModal({ candidateId = null, candidateName = '', defaultEmail = '', defaultPhone = '', onDone }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    let pollTimer = null;
    let parsedCvData = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      backdrop.remove();
    };

    const cityList = [
      'New Delhi', 'Bengaluru', 'Mumbai', 'Pune', 'Chennai',
      'Hyderabad', 'Gurugram', 'Noida', 'Ahmedabad', 'Kolkata',
    ];

    backdrop.innerHTML = `
      <div class="modal-card" style="max-width:860px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <div>
            <h2 id="nkModalTitle" style="font-size:19px;font-weight:800;margin-bottom:2px;">Connect your Naukri account</h2>
            <p id="nkModalSub" class="muted" style="margin:0;">Link an existing Naukri account for daily auto-apply or register a new one</p>
          </div>
          <button type="button" class="btn btn-sm" id="nkCloseBtn">Close</button>
        </div>

        <div style="display:flex;gap:8px;margin-bottom:14px;">
          <button type="button" class="btn btn-sm btn-accent" data-nkmode="CONNECT_EXISTING_ACCOUNT">Connect Existing Account</button>
          <button type="button" class="btn btn-sm" data-nkmode="CREATE_NEW_ACCOUNT">Create New Account</button>
        </div>

        <div id="nkErrorBanner" style="display:none;margin-bottom:12px;padding:10px 12px;border-radius:10px;border:1px solid #be123c;background:rgba(190,18,60,0.08);color:#be123c;font-size:12.5px;font-weight:600;"></div>

        <div class="nk-reg-shell" id="nkStage1Wrap">
          <aside class="nk-reg-aside">
            <h3>On registering, you can</h3>
            <ul>
              <li>Build your profile and let recruiters find you</li>
              <li>Get job postings delivered right to your email</li>
              <li>Find a job and grow your career</li>
            </ul>
          </aside>

          <form id="nkStage1Form" novalidate>
            <div class="field">
              <label>Full name *</label>
              <input id="nkFullName" type="text" value="${this.escapeHtml(candidateName)}" placeholder="What is your name?" ${candidateId ? 'readonly style="opacity:0.85;background:rgba(241,245,249,0.7);"' : 'required'} />
            </div>

            <div class="field">
              <label>Email ID *</label>
              <input id="nkEmail" type="email" value="${this.escapeHtml(defaultEmail)}" placeholder="Tell us your Email ID" required />
              <div class="muted" style="font-size:11.5px;margin-top:4px;">We'll send relevant jobs and updates to this email</div>
            </div>

            <div class="field">
              <label>Password *</label>
              <div style="display:flex;align-items:center;gap:6px;">
                <input id="nkPass" type="password" minlength="6" placeholder="(Minimum 6 characters)" style="flex:1;" required />
                <button type="button" class="btn btn-sm" id="nkPassToggle" title="Show / Hide Password" aria-label="Show password" style="padding:8px 10px;">👁</button>
              </div>
              <div class="muted" style="font-size:11.5px;margin-top:4px;">This helps your account stay protected</div>
            </div>

            <div class="field" id="nkPhoneWrap">
              <label>Mobile number *</label>
              <div style="display:flex;align-items:center;gap:8px;">
                <span class="glass" style="padding:10px 12px;font-size:13px;font-weight:600;border-radius:10px;">+91</span>
                <input id="nkPhone" type="tel" value="${this.escapeHtml(defaultPhone)}" placeholder="Enter your mobile number" style="flex:1;" required />
              </div>
              <div class="muted" style="font-size:11.5px;margin-top:4px;">Recruiters will contact you on this number</div>
            </div>

            <div class="field" id="nkWorkWrap">
              <label>Work status *</label>
              <input type="hidden" id="nkWork" value="" />
              <div class="grid-2" style="margin-bottom:0;gap:10px;">
                <div class="plan-card" data-nkwork="EXPERIENCED" style="text-align:left;padding:12px;">
                  <div style="font-weight:700;font-size:13.5px;">I'm experienced</div>
                  <div class="muted" style="font-size:11.5px;margin-top:2px;">I have work experience (excluding internships)</div>
                </div>
                <div class="plan-card" data-nkwork="FRESHER" style="text-align:left;padding:12px;">
                  <div style="font-weight:700;font-size:13.5px;">I'm a fresher</div>
                  <div class="muted" style="font-size:11.5px;margin-top:2px;">I am a student/ Haven't worked after graduation</div>
                </div>
              </div>
            </div>

            <div id="nkExpResumeSec" style="display:none;" class="field">
              <label>Resume</label>
              <div class="nk-upload-row">
                <button type="button" class="btn btn-accent btn-sm" id="nkUploadBtn">Upload Resume</button>
                <input id="nkResumeInput" type="file" accept=".doc,.docx,.pdf,.rtf" style="display:none;" />
                <span id="nkResumeFileName" class="muted" style="font-size:12px;">No file chosen</span>
              </div>
              <div class="muted" style="font-size:11.5px;margin-top:4px;">DOC, DOCx, PDF, RTF | Max: 2 MB</div>
              <div class="muted" style="font-size:11.5px;">Recruiters prefer candidates who have a resume on their profile</div>
              <div id="nkCvParseStatus" class="muted" style="font-size:11.5px;margin-top:4px;color:#15803d;display:none;"></div>
            </div>

            <div id="nkFresherCitySec" style="display:none;" class="field">
              <label style="display:inline-flex;align-items:center;gap:8px;margin-bottom:8px;cursor:pointer;">
                <input type="checkbox" id="nkOutsideIndia" />
                <span>Outside India</span>
              </label>
              <label>Current city *</label>
              <input id="nkCurrentCity" type="text" placeholder="Mention the city you live in" />
              <div class="muted" style="font-size:11.5px;margin-top:4px;">This helps recruiters know your location preferences</div>
              <div class="nk-city-pills" id="nkCityPills">
                ${cityList.map((c) => `<button type="button" class="nk-city-pill" data-city="${c}">${c}</button>`).join('')}
              </div>
            </div>

            <div class="field" id="nkPromoWrap" style="margin-top:6px;">
              <label style="display:flex;align-items:flex-start;gap:8px;font-weight:500;cursor:pointer;">
                <input type="checkbox" id="nkPromoOptIn" checked style="margin-top:3px;" />
                <span>Send me important updates &amp; promotions via SMS, email, and WhatsApp</span>
              </label>
            </div>

            <p class="muted" style="font-size:11.5px;margin-bottom:12px;">
              By continuing, you agree to the Terms and Conditions &amp; Privacy Policy of Naukri.com
            </p>

            <button type="submit" class="btn btn-accent" id="nkRegisterBtn" disabled>Connect Existing Account</button>
          </form>
        </div>

        <div id="nkLiveBox" style="display:none;margin-top:12px;">
          <div class="badge badge-amber" id="nkStatusBadge">SETUP_IN_PROGRESS</div>
          <p class="muted" id="nkStatusText" style="margin:8px 0 12px;">Submitting registration on Naukri.com...</p>
          <div id="nkRelayWrap" style="display:none;padding:12px;border-radius:10px;border:1px solid #c2410c;background:rgba(194,65,12,0.06);">
            <div id="nkRelayLabel" style="font-weight:700;margin-bottom:6px;">Enter Naukri SMS OTP</div>
            <div style="display:flex;gap:8px;">
              <input id="nkRelayInput" placeholder="Enter OTP..." style="flex:1;" />
              <button type="button" class="btn btn-accent btn-sm" id="nkRelaySubmit">Verify OTP</button>
            </div>
          </div>
          <div class="actions" style="justify-content:flex-end;margin-top:12px;">
            <button type="button" class="btn btn-accent" id="nkTryAgainBtn" style="display:none;">Try Again</button>
            <button type="button" class="btn" id="nkCloseLive">Close</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    backdrop.querySelector('#nkCloseBtn').addEventListener('click', cleanup);
    backdrop.querySelector('#nkCloseLive').addEventListener('click', cleanup);

    const nameEl = backdrop.querySelector('#nkFullName');
    const emailEl = backdrop.querySelector('#nkEmail');
    const passEl = backdrop.querySelector('#nkPass');
    const passToggleEl = backdrop.querySelector('#nkPassToggle');
    passToggleEl.addEventListener('click', () => {
      const show = passEl.type === 'password';
      passEl.type = show ? 'text' : 'password';
      passToggleEl.textContent = show ? '🙈' : '👁';
    });
    const phoneEl = backdrop.querySelector('#nkPhone');
    const workEl = backdrop.querySelector('#nkWork');
    const expSec = backdrop.querySelector('#nkExpResumeSec');
    const fresherSec = backdrop.querySelector('#nkFresherCitySec');
    const cityEl = backdrop.querySelector('#nkCurrentCity');
    const regBtn = backdrop.querySelector('#nkRegisterBtn');
    const phoneWrap = backdrop.querySelector('#nkPhoneWrap');
    const workWrap = backdrop.querySelector('#nkWorkWrap');
    const promoWrap = backdrop.querySelector('#nkPromoWrap');
    const modeBtns = backdrop.querySelectorAll('[data-nkmode]');
    let setupMode = 'CONNECT_EXISTING_ACCOUNT';

    const syncRegisterState = () => {
      const hasName = nameEl.value.trim().length >= 2;
      const hasEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailEl.value.trim());
      const hasPass = passEl.value.length >= 6;
      if (setupMode === 'CONNECT_EXISTING_ACCOUNT') {
        regBtn.disabled = !(hasName && hasEmail && hasPass);
        return;
      }
      const hasPhone = phoneEl.value.replace(/\D/g, '').length >= 10;
      const ws = workEl.value;
      const hasCityIfFresher = ws !== 'FRESHER' || cityEl.value.trim().length >= 2;
      regBtn.disabled = !(hasName && hasEmail && hasPass && hasPhone && (ws === 'EXPERIENCED' || ws === 'FRESHER') && hasCityIfFresher);
    };

    let activeSessionId = null;

    const resetSetupView = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      activeSessionId = null;
      backdrop.querySelector('#nkLiveBox').style.display = 'none';
      backdrop.querySelector('#nkRelayWrap').style.display = 'none';
      backdrop.querySelector('#nkTryAgainBtn').style.display = 'none';
      backdrop.querySelector('#nkErrorBanner').style.display = 'none';
      backdrop.querySelector('#nkErrorBanner').textContent = '';
      backdrop.querySelector('#nkStatusBadge').className = 'badge badge-amber';
      backdrop.querySelector('#nkStatusBadge').textContent = 'SETUP_IN_PROGRESS';
      backdrop.querySelector('#nkStatusText').textContent = 'Submitting registration on Naukri.com...';
      backdrop.querySelector('#nkStage1Wrap').style.display = 'grid';
    };

    backdrop.querySelector('#nkTryAgainBtn').addEventListener('click', resetSetupView);

    const applyMode = (nextMode) => {
      resetSetupView();
      setupMode = nextMode;
      const isExisting = setupMode === 'CONNECT_EXISTING_ACCOUNT';
      modeBtns.forEach((b) => b.classList.toggle('btn-accent', b.dataset.nkmode === setupMode));
      backdrop.querySelector('#nkModalTitle').textContent = isExisting ? 'Connect your Naukri account' : 'Create your Naukri profile';
      backdrop.querySelector('#nkModalSub').textContent = isExisting
        ? 'Enter your existing Naukri email and password (OTP will be requested here if prompted)'
        : "Search & apply to jobs from India's No.1 Job Site";
      phoneWrap.style.display = isExisting ? 'none' : 'block';
      workWrap.style.display = isExisting ? 'none' : 'block';
      promoWrap.style.display = isExisting ? 'none' : 'block';
      expSec.style.display = !isExisting && workEl.value === 'EXPERIENCED' ? 'block' : 'none';
      fresherSec.style.display = !isExisting && workEl.value === 'FRESHER' ? 'block' : 'none';
      regBtn.textContent = isExisting ? 'Connect Existing Account' : 'Register now';
      syncRegisterState();
    };

    modeBtns.forEach((btn) => btn.addEventListener('click', () => applyMode(btn.dataset.nkmode)));
    applyMode('CONNECT_EXISTING_ACCOUNT');

    [nameEl, emailEl, passEl, phoneEl, cityEl].forEach((el) => el.addEventListener('input', syncRegisterState));

    backdrop.querySelectorAll('[data-nkwork]').forEach((card) => {
      card.addEventListener('click', () => {
        backdrop.querySelectorAll('[data-nkwork]').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        workEl.value = card.dataset.nkwork;
        expSec.style.display = workEl.value === 'EXPERIENCED' ? 'block' : 'none';
        fresherSec.style.display = workEl.value === 'FRESHER' ? 'block' : 'none';
        syncRegisterState();
      });
    });

    backdrop.querySelectorAll('.nk-city-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        backdrop.querySelectorAll('.nk-city-pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        cityEl.value = pill.dataset.city;
        syncRegisterState();
      });
    });

    const uploadBtn = backdrop.querySelector('#nkUploadBtn');
    const fileInput = backdrop.querySelector('#nkResumeInput');
    const fileNameEl = backdrop.querySelector('#nkResumeFileName');
    const parseStatusEl = backdrop.querySelector('#nkCvParseStatus');

    uploadBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        fileInput.value = '';
        fileNameEl.textContent = 'File exceeds 2 MB limit';
        return this.showToast('Resume must be <= 2 MB');
      }
      fileNameEl.textContent = file.name;
      parseStatusEl.style.display = 'block';
      parseStatusEl.textContent = 'Parsing resume into profile sections...';
      try {
        const form = new FormData();
        form.append('cvFile', file);
        const res = await this.api('/api/cv/parse-naukri', { method: 'POST', body: form });
        parsedCvData = res.parsed || null;
        if (parsedCvData) {
          if (!candidateId && !nameEl.value.trim() && parsedCvData.fullName) nameEl.value = parsedCvData.fullName;
          if (!emailEl.value.trim() && parsedCvData.email) emailEl.value = parsedCvData.email;
          if (!phoneEl.value.trim() && parsedCvData.phone) phoneEl.value = parsedCvData.phone;
          if (!cityEl.value.trim() && parsedCvData.currentCity) cityEl.value = parsedCvData.currentCity;
          syncRegisterState();
          parseStatusEl.textContent = `Parsed: ${(parsedCvData.keySkills || []).length} skills, ${(parsedCvData.employments || []).length} employment, ${(parsedCvData.educations || []).length} education, ${(parsedCvData.projects || []).length} projects.`;
        }
      } catch (err) {
        parseStatusEl.textContent = `Resume attached (parse note: ${err.message})`;
      }
    });

    let relayBound = true;
    if (!relayBound) activeSessionId = null;
    backdrop.querySelector('#nkRelaySubmit').addEventListener('click', async () => {
      const val = backdrop.querySelector('#nkRelayInput').value.trim();
      if (!val || !activeSessionId) return;
      await this.api(`/api/portal-setup/${encodeURIComponent(activeSessionId)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: val }),
      });
      backdrop.querySelector('#nkRelayInput').value = '';
      backdrop.querySelector('#nkRelayWrap').style.display = 'none';
      backdrop.querySelector('#nkStatusText').textContent = 'OTP submitted! Completing Naukri registration...';
    });

    backdrop.querySelector('#nkStage1Form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (regBtn.disabled) return;
      const errBanner = backdrop.querySelector('#nkErrorBanner');
      errBanner.style.display = 'none';
      errBanner.textContent = '';
      try {
        if (parsedCvData) {
          window.__naukriParsedCv = parsedCvData;
        }
        const res = await this.api('/api/portal-setup/naukri/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateId: candidateId || undefined,
            lockedFullName: nameEl.value.trim(),
            portalEmail: emailEl.value.trim(),
            portalPassword: passEl.value,
            phone: phoneEl.value.trim(),
            workStatus: setupMode === 'CREATE_NEW_ACCOUNT' ? workEl.value : undefined,
            currentLocation: setupMode === 'CREATE_NEW_ACCOUNT'
              ? (workEl.value === 'FRESHER' ? cityEl.value.trim() : (parsedCvData?.currentCity || 'India'))
              : undefined,
            targetRoles: parsedCvData?.resumeHeadline ? [parsedCvData.resumeHeadline.split('|')[0].trim()] : undefined,
            approvedKeywords: parsedCvData?.keySkills?.length ? parsedCvData.keySkills : undefined,
            mode: setupMode,
          }),
        });
        activeSessionId = res.sessionId;
        backdrop.querySelector('#nkStage1Wrap').style.display = 'none';
        backdrop.querySelector('#nkLiveBox').style.display = 'block';

        pollTimer = setInterval(async () => {
          try {
            const st = await this.api(`/api/portal-setup/${encodeURIComponent(activeSessionId)}/status`);
            backdrop.querySelector('#nkStatusBadge').textContent = st.status;
            if (st.status === 'OTP_RELAY_PENDING' && st.prompt) {
              backdrop.querySelector('#nkRelayLabel').textContent = st.prompt.label;
              backdrop.querySelector('#nkRelayWrap').style.display = 'block';
              backdrop.querySelector('#nkStatusText').textContent = `Waiting for verification (${st.prompt.expiresInSec}s timeout)...`;
            } else if (st.status === 'ACTIVE') {
              clearInterval(pollTimer);
              const cid = st.candidateId || candidateId;
              this.showToast('Naukri connected! Loading your live Naukri profile...');
              cleanup();
              if (typeof onDone === 'function') { try { onDone(); } catch (_) {} }
              let profRes = null;
              let savedProfile = null;
              try {
                profRes = await this.api(`/api/portal-setup/naukri/profile/${encodeURIComponent(cid)}`);
                savedProfile = profRes?.naukriProfile || null;
                const isProfileEmpty = !savedProfile || (!savedProfile.resumeHeadline && !(savedProfile.keySkills || []).length && !(savedProfile.employments || []).length && !(savedProfile.educations || []).length);
                if (isProfileEmpty) {
                  const fetched = await this.api(`/api/portal-setup/naukri/profile/${encodeURIComponent(cid)}/fetch`, { method: 'POST' });
                  if (fetched?.naukriProfile) savedProfile = fetched.naukriProfile;
                }
              } catch (_) {}
              this.openNaukriProfileEditor({ candidateId: cid, candidate: profRes?.candidate || {}, savedProfile, parsedCv: parsedCvData, onDone });
            } else if (st.status === 'SETUP_FAILED') {
              clearInterval(pollTimer);
              pollTimer = null;
              backdrop.querySelector('#nkStatusBadge').className = 'badge badge-rose';
              backdrop.querySelector('#nkStatusText').textContent = st.error || 'Setup failed';
              backdrop.querySelector('#nkTryAgainBtn').style.display = 'inline-flex';
            }
          } catch (_) {}
        }, 1500);
      } catch (err) {
        const rawMsg = err?.message || 'Failed to start Naukri setup';
        const displayMsg = /failed to fetch|networkerror|load failed/i.test(rawMsg)
          ? 'API Gateway unreachable on /api/portal-setup/naukri/start — verify docker container is running'
          : rawMsg;
        errBanner.textContent = displayMsg;
        errBanner.style.display = 'block';
        this.showToast(displayMsg);
      }
    });
  },
  openIndeedProfileEditor({ candidateId, candidate = {}, savedProfile = null, onDone }) {
    const base = savedProfile || {};
    const nameParts = String(candidate.locked_full_name || 'Candidate').trim().split(/\s+/);
    const state = {
      contact: {
        firstName: nameParts[0] || '',
        surname: nameParts.slice(1).join(' ') || '',
        countryCode: '+91',
        phone: candidate.phone || '',
        showPhoneOnIndeed: true,
        country: 'India',
        streetAddress: '',
        location: candidate.current_location || 'Bengaluru',
        area: '',
        postalCode: '',
        ...(base.contact || {}),
      },
      sourcingStatus: base.sourcingStatus || 'OPT_IN',
      preferences: {
        jobTitles: [...(candidate.target_roles || [])].slice(0, 10),
        minBasePay: '',
        payPeriod: 'per year',
        commute: '',
        remote: 'Hybrid work',
        jobTypes: ['Permanent'],
        workScheduleDays: 'Monday to Friday',
        workScheduleShift: 'Morning shift',
        relocation: 'Willing to relocate anywhere',
        availableImmediately: true,
        ...(base.preferences || {}),
      },
    };

    let activeTab = 'resume';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const close = () => backdrop.remove();

    const openSub = (title, bodyHtml, onSave) => {
      const sub = document.createElement('div');
      sub.className = 'modal-backdrop';
      sub.style.zIndex = '80';
      sub.innerHTML = `
        <div class="modal-card" style="max-width:560px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <h3 style="font-size:16px;font-weight:700;margin:0;">${this.escapeHtml(title)}</h3>
            <button type="button" class="btn btn-sm" id="inSubClose">Cancel</button>
          </div>
          <form id="inSubForm">${bodyHtml}
            <div class="actions" style="justify-content:flex-end;margin-top:14px;">
              <button type="button" class="btn" id="inSubCancel">Cancel</button>
              <button type="submit" class="btn btn-accent">Save</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(sub);
      const closeSub = () => sub.remove();
      sub.querySelector('#inSubClose').addEventListener('click', closeSub);
      sub.querySelector('#inSubCancel').addEventListener('click', closeSub);
      sub.querySelector('#inSubForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const ok = await onSave(sub);
        if (ok !== false) { closeSub(); render(); }
      });
      return sub;
    };

    const render = () => {
      const fullName = `${state.contact.firstName} ${state.contact.surname}`.trim() || candidate.locked_full_name || 'Candidate';
      backdrop.innerHTML = `
        <div class="modal-card" style="max-width:860px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px;">
            <span style="font-size:18px;font-weight:900;color:#2557a7;">indeed <span class="muted" style="font-size:13px;font-weight:600;">Profile (Stage 2)</span></span>
            <div class="actions">
              <button type="button" class="btn btn-accent btn-sm" id="inSaveProfileBtn">Save &amp; Sync to Indeed</button>
              <button type="button" class="btn btn-sm" id="inProfClose">Close</button>
            </div>
          </div>

          <div class="nk-sec-card" style="margin-bottom:14px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
              <div>
                <h3 style="font-size:18px;font-weight:800;margin-bottom:4px;">${this.escapeHtml(fullName)}</h3>
                <div class="muted" style="font-size:12.5px;">${this.escapeHtml(state.contact.location || '-')} &middot; ${this.escapeHtml(state.contact.phone || 'No phone')} &middot; ${this.escapeHtml(candidate.email || '')}</div>
              </div>
              <div class="actions">
                <button type="button" class="btn btn-sm" id="inEditContactBtn">Edit Contact</button>
                <button type="button" class="btn btn-sm" id="inPrivacyBtn">Sourcing status: ${state.sourcingStatus === 'OPT_IN' ? 'Employers can find you' : "Employers can't find you"}</button>
              </div>
            </div>
          </div>

          <div style="display:flex;gap:8px;border-bottom:1px solid rgba(120,95,70,0.2);padding-bottom:10px;margin-bottom:14px;">
            <button type="button" class="btn btn-sm ${activeTab === 'resume' ? 'btn-accent' : ''}" id="inTabResume">Resume (1 of 2)</button>
            <button type="button" class="btn btn-sm ${activeTab === 'prefs' ? 'btn-accent' : ''}" id="inTabPrefs">Preferences (2 of 2)</button>
          </div>

          ${activeTab === 'resume' ? `
            <div class="nk-sec-card">
              <div class="nk-sec-head">
                <h3>Master CV Resume</h3>
                <div class="actions">
                  ${candidate.base_cv_html ? `<a class="btn btn-sm" href="/api/cv/download/${encodeURIComponent(candidateId)}" style="text-decoration:none;">Download</a>` : ''}
                  <button type="button" class="btn btn-sm" id="inReplaceCvBtn">Replace file</button>
                </div>
              </div>
              <div class="muted" style="font-size:12.5px;margin-bottom:10px;">${candidate.base_cv_html ? 'Master_CV.pdf ready for Indeed profile sync.' : 'Build Master CV in AI CV Studio to preview PDF here.'}</div>
              ${candidate.base_cv_html ? `<iframe id="inCvPreviewFrame" style="width:100%;height:340px;border:1px solid #e2e8f0;border-radius:10px;background:#fff;"></iframe>` : ''}
              <input type="file" id="inReplaceCvInput" accept=".pdf,.doc,.docx" style="display:none;" />
            </div>
          ` : `
            <div style="margin-bottom:8px;font-size:12px;font-weight:700;color:var(--ink-muted);">Employers can't see these preferences.</div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Job titles (Max 10)</h3><button type="button" class="nk-link-btn" id="inAddJobTitleBtn">Add job title</button></div>
              <div class="nk-chip-list">${state.preferences.jobTitles.length ? state.preferences.jobTitles.map((t) => `<span class="nk-chip">${this.escapeHtml(t)}</span>`).join('') : '<span class="muted">No job titles added</span>'}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Minimum base pay</h3><button type="button" class="nk-link-btn" id="inEditPayBtn">Edit minimum base pay</button></div>
              <div class="muted" style="font-size:13px;">${state.preferences.minBasePay ? `${this.escapeHtml(state.preferences.minBasePay)} ${this.escapeHtml(state.preferences.payPeriod)}` : 'Not set'}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Remote</h3><button type="button" class="nk-link-btn" id="inEditRemoteBtn">Edit remote preference</button></div>
              <div class="muted" style="font-size:13px;">${this.escapeHtml(state.preferences.remote || 'Hybrid work')}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Job types</h3><button type="button" class="nk-link-btn" id="inEditJobTypeBtn">Edit job types</button></div>
              <div class="muted" style="font-size:13px;">${(state.preferences.jobTypes || []).map((j) => this.escapeHtml(j)).join(', ') || 'Permanent'}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Work schedule</h3><button type="button" class="nk-link-btn" id="inEditSchedBtn">Edit work schedule</button></div>
              <div class="muted" style="font-size:13px;">Days: ${this.escapeHtml(state.preferences.workScheduleDays)} &middot; Shifts: ${this.escapeHtml(state.preferences.workScheduleShift)}</div>
            </div>

            <div style="margin:12px 0 8px;font-size:12px;font-weight:700;color:var(--ink-muted);">Employers can see these preferences.</div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Relocation</h3><button type="button" class="nk-link-btn" id="inEditRelocBtn">Edit relocation</button></div>
              <div class="muted" style="font-size:13px;">${this.escapeHtml(state.preferences.relocation)}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head">
                <div>
                  <h3 style="margin-bottom:2px;">I am available to start immediately</h3>
                  <div class="muted" style="font-size:12px;">Let employers know that you can begin working straight away.</div>
                </div>
                <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-weight:700;">
                  <input type="checkbox" role="switch" id="inAvailSwitch" ${state.preferences.availableImmediately ? 'checked' : ''} />
                  <span>${state.preferences.availableImmediately ? 'ON' : 'OFF'}</span>
                </label>
              </div>
            </div>
          `}
        </div>
      `;

      if (activeTab === 'resume' && candidate.base_cv_html) {
        backdrop.querySelector('#inCvPreviewFrame').srcdoc = candidate.base_cv_html;
      }

      backdrop.querySelector('#inProfClose').addEventListener('click', close);
      backdrop.querySelector('#inTabResume').addEventListener('click', () => { activeTab = 'resume'; render(); });
      backdrop.querySelector('#inTabPrefs').addEventListener('click', () => { activeTab = 'prefs'; render(); });

      backdrop.querySelector('#inEditContactBtn').addEventListener('click', () => {
        const c = state.contact;
        openSub('Contact information', `
          <p class="muted" style="margin-bottom:10px;">Fields marked with (*) are required.</p>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>First name *</label><input id="icFirst" value="${this.escapeHtml(c.firstName)}" required /></div>
            <div class="field"><label>Surname *</label><input id="icLast" value="${this.escapeHtml(c.surname)}" required /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Country code</label><select id="icCC"><option ${c.countryCode === '+91' ? 'selected' : ''}>+91 (India)</option><option ${c.countryCode === '+1' ? 'selected' : ''}>+1 (US)</option></select></div>
            <div class="field"><label>Phone</label><input id="icPhone" value="${this.escapeHtml(c.phone || '')}" /></div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:8px;margin-bottom:10px;font-weight:500;"><input type="checkbox" id="icShowPh" ${c.showPhoneOnIndeed ? 'checked' : ''} /> Show my number on Indeed</label>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Country</label><select id="icCountry"><option>India</option><option>United States</option><option>United Kingdom</option></select></div>
            <div class="field"><label>Location *</label><input id="icLoc" value="${this.escapeHtml(c.location || '')}" required /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Area</label><input id="icArea" value="${this.escapeHtml(c.area || '')}" /></div>
            <div class="field"><label>Postal code</label><input id="icPin" value="${this.escapeHtml(c.postalCode || '')}" /></div>
          </div>
        `, (s) => {
          state.contact = {
            ...c,
            firstName: s.querySelector('#icFirst').value.trim(),
            surname: s.querySelector('#icLast').value.trim(),
            phone: s.querySelector('#icPhone').value.trim(),
            showPhoneOnIndeed: s.querySelector('#icShowPh').checked,
            country: s.querySelector('#icCountry').value,
            location: s.querySelector('#icLoc').value.trim(),
            area: s.querySelector('#icArea').value.trim(),
            postalCode: s.querySelector('#icPin').value.trim(),
          };
        });
      });

      backdrop.querySelector('#inPrivacyBtn').addEventListener('click', () => {
        openSub('Profile settings', `
          <div class="field">
            <label style="display:flex;align-items:center;gap:8px;font-weight:600;margin-bottom:8px;"><input type="radio" name="inPriv" value="OPT_IN" ${state.sourcingStatus === 'OPT_IN' ? 'checked' : ''} /> Employers can find you</label>
            <label style="display:flex;align-items:center;gap:8px;font-weight:600;"><input type="radio" name="inPriv" value="OPT_OUT" ${state.sourcingStatus === 'OPT_OUT' ? 'checked' : ''} /> Employers can't find you</label>
          </div>
        `, (s) => {
          state.sourcingStatus = s.querySelector('input[name="inPriv"]:checked')?.value || 'OPT_IN';
        });
      });

      if (activeTab === 'resume') {
        backdrop.querySelector('#inReplaceCvBtn').addEventListener('click', () => backdrop.querySelector('#inReplaceCvInput').click());
      } else {
        backdrop.querySelector('#inAddJobTitleBtn').addEventListener('click', () => {
          const titles = [...state.preferences.jobTitles];
          const sub = openSub('Add desired job titles', `
            <p class="muted" style="margin-bottom:8px;">Add up to 10 job titles</p>
            <div id="inJtChips" class="nk-chip-list" style="margin-bottom:10px;"></div>
            <div style="display:flex;gap:8px;">
              <input id="inJtInput" placeholder="Start typing for suggested job titles" style="flex:1;" />
              <button type="button" class="btn btn-sm" id="inJtAdd">Add</button>
            </div>
          `, () => {
            state.preferences.jobTitles = titles;
          });
          const drawJt = () => {
            sub.querySelector('#inJtChips').innerHTML = titles.map((t, i) => `<span class="nk-chip">${this.escapeHtml(t)} <a href="#" data-rm-jt="${i}" style="color:#be123c;text-decoration:none;font-weight:700;">&times;</a></span>`).join('');
            sub.querySelectorAll('[data-rm-jt]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); titles.splice(Number(a.dataset.rmJt), 1); drawJt(); }));
          };
          drawJt();
          sub.querySelector('#inJtAdd').addEventListener('click', () => {
            const v = sub.querySelector('#inJtInput').value.trim();
            if (!v) return;
            if (titles.length >= 10) return this.showToast('Max 10 desired job titles allowed');
            if (!titles.includes(v)) { titles.push(v); sub.querySelector('#inJtInput').value = ''; drawJt(); }
          });
        });

        backdrop.querySelector('#inEditPayBtn').addEventListener('click', () => {
          openSub('Edit pay preference', `
            <div class="grid-2" style="margin-bottom:0;">
              <div class="field"><label>Minimum base pay *</label><input id="ipPay" value="${this.escapeHtml(state.preferences.minBasePay || '')}" placeholder="e.g. 6,00,000" required /></div>
              <div class="field"><label>Pay period</label><select id="ipPer"><option ${state.preferences.payPeriod === 'per year' ? 'selected' : ''}>per year</option><option ${state.preferences.payPeriod === 'per month' ? 'selected' : ''}>per month</option><option ${state.preferences.payPeriod === 'per hour' ? 'selected' : ''}>per hour</option></select></div>
            </div>
          `, (s) => {
            state.preferences.minBasePay = s.querySelector('#ipPay').value.trim();
            state.preferences.payPeriod = s.querySelector('#ipPer').value;
          });
        });

        backdrop.querySelector('#inEditRemoteBtn').addEventListener('click', () => {
          openSub('Remote preference', `
            <div class="field"><label>Work setting</label><select id="ipRem"><option>Remote</option><option>Hybrid work</option><option>In-person</option></select></div>
          `, (s) => { state.preferences.remote = s.querySelector('#ipRem').value; });
        });

        backdrop.querySelector('#inEditJobTypeBtn').addEventListener('click', () => {
          const cur = new Set(state.preferences.jobTypes || []);
          openSub('Job types', `
            <div class="chip-grid">
              ${['Permanent', 'Full-time', 'Fresher', 'Internship', 'Contractual / Temporary', 'Part-time'].map((j) => `<label class="chip-check"><input type="checkbox" name="ipJT" value="${j}" ${cur.has(j) ? 'checked' : ''} /> ${j}</label>`).join('')}
            </div>
          `, (s) => { state.preferences.jobTypes = Array.from(s.querySelectorAll('input[name="ipJT"]:checked')).map((c) => c.value); });
        });

        backdrop.querySelector('#inEditSchedBtn').addEventListener('click', () => {
          openSub('Work schedule', `
            <div class="grid-2" style="margin-bottom:0;">
              <div class="field"><label>Days</label><select id="ipDays"><option>Monday to Friday</option><option>Weekend availability</option></select></div>
              <div class="field"><label>Shifts</label><select id="ipShift"><option>Morning shift</option><option>Day shift</option><option>Night shift</option><option>Rotational shift</option></select></div>
            </div>
          `, (s) => {
            state.preferences.workScheduleDays = s.querySelector('#ipDays').value;
            state.preferences.workScheduleShift = s.querySelector('#ipShift').value;
          });
        });

        backdrop.querySelector('#inEditRelocBtn').addEventListener('click', () => {
          openSub('Relocation', `
            <div class="field"><label>Relocation preference</label><select id="ipRel"><option>Willing to relocate anywhere</option><option>Willing to relocate to specific places</option><option>Not willing to relocate</option></select></div>
          `, (s) => { state.preferences.relocation = s.querySelector('#ipRel').value; });
        });

        backdrop.querySelector('#inAvailSwitch').addEventListener('change', (e) => {
          state.preferences.availableImmediately = e.target.checked;
          render();
        });
      }

      backdrop.querySelector('#inSaveProfileBtn').addEventListener('click', async () => {
        try {
          await this.api('/api/portal-setup/indeed/profile-save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ candidateId, indeedProfile: state }),
          });
          this.showToast('Indeed Stage 2 Profile saved & queued for sync!');
          if (typeof onDone === 'function') onDone();
          close();
        } catch (err) {
          this.showToast(err.message);
        }
      });
    };

    document.body.appendChild(backdrop);
    render();
  },
  openNaukriProfileEditor({ candidateId, candidate = {}, savedProfile = null, parsedCv = null, onDone }) {
    const base = savedProfile || {};
    const dedupeSkills = (arr) => {
      const seen = new Set();
      return (arr || []).filter((k) => {
        const lk = String(k || '').trim().toLowerCase();
        if (!lk || seen.has(lk)) return false;
        seen.add(lk);
        return true;
      });
    };
    const state = {
      resumeHeadline: base.resumeHeadline || parsedCv?.resumeHeadline || '',
      profileSummary: base.profileSummary || parsedCv?.profileSummary || '',
      keySkills: dedupeSkills(base.keySkills || parsedCv?.keySkills || candidate.approved_keywords || []),
      employments: [...(base.employments || parsedCv?.employments || [])],
      educations: [...(base.educations || parsedCv?.educations || [])],
      itSkills: [...(base.itSkills || parsedCv?.itSkills || [])],
      projects: [...(base.projects || parsedCv?.projects || [])],
      accomplishments: {
        onlineProfiles: [],
        workSamples: [],
        publications: [],
        presentations: [],
        patents: [],
        certifications: [],
        ...(base.accomplishments || {}),
      },
      careerProfile: {
        currentIndustry: 'IT Services & Consulting',
        department: 'Engineering - Software & QA',
        roleCategory: 'Software Development',
        jobRole: (candidate.target_roles || [])[0] || 'Software Developer',
        desiredJobType: ['Permanent'],
        desiredEmploymentType: ['Full time'],
        preferredRoles: [...(candidate.target_roles || [])].slice(0, 3),
        preferredLocations: [...(candidate.target_regions || [])].slice(0, 10),
        preferredSalary: candidate.expected_ctc || '',
        preferredShift: 'Day',
        ...(base.careerProfile || {}),
      },
      personalDetails: {
        gender: 'Male',
        maritalStatus: 'Single/unmarried',
        dobDay: '',
        dobMonth: '',
        dobYear: '',
        category: 'General',
        usaPermit: 'No',
        otherPermits: '',
        permanentAddress: '',
        hometown: candidate.current_location || '',
        pincode: '',
        languages: [{ language: 'English', proficiency: 'Proficient', read: true, write: true, speak: true }],
        ...(base.personalDetails || {}),
      },
    };

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const close = () => backdrop.remove();

    const calcCompletion = () => {
      let score = 20;
      if (state.resumeHeadline) score += 10;
      if (state.keySkills.length) score += 10;
      if (state.employments.length) score += 15;
      if (state.educations.length) score += 15;
      if (state.itSkills.length) score += 5;
      if (state.projects.length) score += 10;
      if (state.profileSummary) score += 5;
      if (state.careerProfile.preferredRoles?.length) score += 5;
      if (state.personalDetails.hometown) score += 5;
      return Math.min(100, score);
    };

    const openSubModal = (title, bodyHtml, onSave) => {
      const sub = document.createElement('div');
      sub.className = 'modal-backdrop';
      sub.style.zIndex = '80';
      sub.innerHTML = `
        <div class="modal-card" style="max-width:620px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <h3 style="font-size:16px;font-weight:700;margin:0;">${this.escapeHtml(title)}</h3>
            <button type="button" id="nkSubCancel" aria-label="Close" style="border:none;background:transparent;font-size:20px;line-height:1;cursor:pointer;color:var(--muted);padding:2px 6px;">&times;</button>
          </div>
          <form id="nkSubForm">${bodyHtml}
            <div class="actions" style="justify-content:flex-end;margin-top:14px;">
              <button type="button" class="btn" id="nkSubCancel2">Cancel</button>
              <button type="submit" class="btn btn-accent">Save</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(sub);
      const closeSub = () => sub.remove();
      sub.querySelector('#nkSubCancel').addEventListener('click', closeSub);
      sub.querySelector('#nkSubCancel2').addEventListener('click', closeSub);
      sub.querySelector('#nkSubForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const ok = await onSave(sub, closeSub);
        if (ok !== false) { closeSub(); renderAll(); }
      });
      return sub;
    };

    const renderAll = () => {
      const pct = calcCompletion();
      backdrop.innerHTML = `
        <div class="modal-card" style="max-width:980px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px;">
            <div>
              <h2 style="font-size:18px;font-weight:800;margin:0;">${this.escapeHtml(candidate.locked_full_name || 'Naukri Profile')}</h2>
              <div class="muted">${this.escapeHtml(state.careerProfile.jobRole || '')} &middot; ${this.escapeHtml(candidate.current_location || '')} &middot; Profile Completion: <strong>${pct}%</strong></div>
            </div>
            <div class="actions">
              <button type="button" class="btn btn-sm" id="nkFetchLiveProfile">Fetch from Naukri</button>
              <button type="button" class="btn btn-accent btn-sm" id="nkSaveAllProfile">Save &amp; Sync to Naukri</button>
              <button type="button" class="btn btn-sm" id="nkProfClose">Close</button>
            </div>
          </div>

          <div class="nk-prof-shell">
            <aside class="nk-quick-links">
              <div style="font-weight:700;font-size:13px;margin-bottom:4px;">Quick links</div>
              <div class="nk-ql-item" data-scroll="sec-resume"><span>Resume</span><span class="nk-ql-action">Update</span></div>
              <div class="nk-ql-item" data-scroll="sec-headline"><span>Resume headline</span></div>
              <div class="nk-ql-item" data-scroll="sec-skills"><span>Key skills</span></div>
              <div class="nk-ql-item" data-scroll="sec-emp"><span>Employment</span><span class="nk-ql-action" data-add="emp">Add</span></div>
              <div class="nk-ql-item" data-scroll="sec-edu"><span>Education</span><span class="nk-ql-action" data-add="edu">Add</span></div>
              <div class="nk-ql-item" data-scroll="sec-itskills"><span>IT skills</span><span class="nk-ql-action" data-add="itskill">Add</span></div>
              <div class="nk-ql-item" data-scroll="sec-proj"><span>Projects</span><span class="nk-ql-action" data-add="proj">Add</span></div>
              <div class="nk-ql-item" data-scroll="sec-summary"><span>Profile summary</span></div>
              <div class="nk-ql-item" data-scroll="sec-accomplishments"><span>Accomplishments</span></div>
              <div class="nk-ql-item" data-scroll="sec-career"><span>Career profile</span></div>
              <div class="nk-ql-item" data-scroll="sec-personal"><span>Personal details</span></div>
            </aside>

            <div>
              <div class="nk-sec-card" id="sec-resume">
                <div class="nk-sec-head"><h3>Resume</h3><button type="button" class="nk-link-btn" id="nkUpdateResumeBtn">Update resume</button></div>
                <div class="muted" style="font-size:12px;">Supported Formats: doc, docx, rtf, pdf, upto 2 MB (parses into sections below)</div>
                <input type="file" id="nkStage2ResumeFile" accept=".doc,.docx,.pdf,.rtf" style="display:none;" />
              </div>

              <div class="nk-sec-card" id="sec-headline">
                <div class="nk-sec-head"><h3>Resume headline</h3><button type="button" class="nk-link-btn" id="nkEditHeadlineBtn">Edit</button></div>
                <div style="font-size:13px;">${this.escapeHtml(state.resumeHeadline || 'Add a concise headline (minimum 5 words)...')}</div>
              </div>

              <div class="nk-sec-card" id="sec-skills">
                <div class="nk-sec-head"><h3>Key skills (${state.keySkills.length})</h3><button type="button" class="nk-link-btn" id="nkEditSkillsBtn">Edit</button></div>
                <div class="nk-chip-list">${state.keySkills.length ? state.keySkills.map((s) => `<span class="nk-chip">${this.escapeHtml(s)}</span>`).join('') : '<span class="muted">No key skills added yet</span>'}</div>
              </div>

              <div class="nk-sec-card" id="sec-emp">
                <div class="nk-sec-head"><h3>Employment (${state.employments.length})</h3><button type="button" class="nk-link-btn" id="nkAddEmpBtn">Add employment</button></div>
                ${state.employments.length ? state.employments.map((e, i) => `
                  <div style="padding:8px 0;border-top:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                    <div>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <strong>${this.escapeHtml(e.designation || 'Role')}</strong>
                        <button type="button" class="nk-link-btn" data-edit-emp="${i}" title="Edit employment" style="padding:0 3px;line-height:1;">&#9998;</button>
                      </div>
                      <div style="font-size:12.5px;">${this.escapeHtml(e.company || '')}</div>
                      <div class="muted" style="font-size:12px;">${this.escapeHtml(e.employmentType || 'Full-time')}${e.fromYear ? ` &middot; ${this.escapeHtml(e.fromYear)} - ${e.isCurrent ? 'Present' : this.escapeHtml(e.toYear || '')}` : (e.isCurrent ? ' &middot; Present' : '')}${e.noticePeriod ? ` &middot; ${this.escapeHtml(e.noticePeriod)}` : ''}</div>
                      ${e.description ? `<div class="muted" style="font-size:11.5px;margin-top:3px;">${this.escapeHtml(String(e.description).slice(0, 180))}</div>` : ''}
                    </div>
                    <button type="button" class="nk-link-btn" data-del-emp="${i}" style="color:#be123c;">Delete</button>
                  </div>
                `).join('') : '<div class="muted">No employment records added yet</div>'}
              </div>

              <div class="nk-sec-card" id="sec-edu">
                <div class="nk-sec-head"><h3>Education (${state.educations.length})</h3><button type="button" class="nk-link-btn" id="nkAddEduBtn">Add education</button></div>
                ${state.educations.length ? state.educations.map((e, i) => `
                  <div style="padding:8px 0;border-top:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                    <div>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <strong>${this.escapeHtml(e.course || e.education || 'Degree')}</strong> ${this.escapeHtml(e.specialization || '')}
                        <button type="button" class="nk-link-btn" data-edit-edu="${i}" title="Edit education" style="padding:0 3px;line-height:1;">&#9998;</button>
                      </div>
                      <div class="muted" style="font-size:12px;">${this.escapeHtml(e.university || '')}${(e.startYear || e.endYear || e.passingYear) ? ` &middot; ${this.escapeHtml(e.startYear ? `${e.startYear}-${e.endYear || e.passingYear || ''}` : (e.endYear || e.passingYear || ''))}` : ''} (${this.escapeHtml(e.courseType || 'Full time')})</div>
                    </div>
                    <button type="button" class="nk-link-btn" data-del-edu="${i}" style="color:#be123c;">Delete</button>
                  </div>
                `).join('') : '<div class="muted">No education added yet</div>'}
              </div>

              <div class="nk-sec-card" id="sec-itskills">
                <div class="nk-sec-head"><h3>IT skills (${state.itSkills.length})</h3><button type="button" class="nk-link-btn" id="nkAddItBtn">Add details</button></div>
                ${state.itSkills.length ? state.itSkills.map((s, i) => `
                  <div style="padding:6px 0;border-top:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;">
                    <span style="display:inline-flex;align-items:center;gap:6px;"><strong>${this.escapeHtml(s.name || s.skill || '')}</strong> ${s.version ? `v${this.escapeHtml(s.version)}` : ''} &middot; ${this.escapeHtml(s.expYears || '0')}y ${this.escapeHtml(s.expMonths || '0')}m <button type="button" class="nk-link-btn" data-edit-it="${i}" title="Edit IT skill" style="padding:0 3px;line-height:1;">&#9998;</button></span>
                    <button type="button" class="nk-link-btn" data-del-it="${i}" style="color:#be123c;">Delete</button>
                  </div>
                `).join('') : '<div class="muted">No IT skills added yet</div>'}
              </div>

              <div class="nk-sec-card" id="sec-proj">
                <div class="nk-sec-head"><h3>Projects (${state.projects.length})</h3><button type="button" class="nk-link-btn" id="nkAddProjBtn">Add project</button></div>
                ${state.projects.length ? state.projects.map((p, i) => `
                  <div style="padding:8px 0;border-top:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
                    <div>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <strong>${this.escapeHtml(p.title)}</strong> (${this.escapeHtml(p.client || '')} &middot; ${this.escapeHtml(p.status || 'Finished')})
                        <button type="button" class="nk-link-btn" data-edit-proj="${i}" title="Edit project" style="padding:0 3px;line-height:1;">&#9998;</button>
                      </div>
                      <div class="muted" style="font-size:12px;">${this.escapeHtml((p.details || '').slice(0, 140))}</div>
                    </div>
                    <button type="button" class="nk-link-btn" data-del-proj="${i}" style="color:#be123c;">Delete</button>
                  </div>
                `).join('') : '<div class="muted">No projects added yet</div>'}
              </div>

              <div class="nk-sec-card" id="sec-summary">
                <div class="nk-sec-head"><h3>Profile summary</h3><button type="button" class="nk-link-btn" id="nkEditSumBtn">Edit</button></div>
                <div style="font-size:13px;">${this.escapeHtml(state.profileSummary || 'Give recruiters a brief overview of your career highlights...')}</div>
              </div>

              <div class="nk-sec-card" id="sec-accomplishments">
                <div class="nk-sec-head"><h3>Accomplishments</h3></div>
                <div class="muted" style="font-size:12px;margin-bottom:10px;">Showcase your credentials by adding relevant certifications, work samples, online profiles, etc.</div>
                ${[
                  { key: 'onlineProfiles', id: 'nkAccOnline', title: 'Online profile', desc: 'Add link to online professional profiles (e.g. LinkedIn, etc.)' },
                  { key: 'workSamples', id: 'nkAccWork', title: 'Work sample', desc: 'Link relevant work samples (e.g. Github, Behance)' },
                  { key: 'publications', id: 'nkAccPub', title: 'White paper / Research publication / Journal entry', desc: 'Add links to your online publications' },
                  { key: 'presentations', id: 'nkAccPres', title: 'Presentation', desc: 'Add links to your online presentations (e.g. Slide-share presentation links etc.)' },
                  { key: 'patents', id: 'nkAccPat', title: 'Patent', desc: 'Add details of patents you have filed' },
                  { key: 'certifications', id: 'nkAccCert', title: 'Certification', desc: 'Add details of certifications you have completed' },
                ].map((item) => {
                  const list = state.accomplishments[item.key] || [];
                  return `
                    <div style="padding:8px 0;border-top:1px solid #f1f5f9;">
                      <div style="display:flex;justify-content:space-between;align-items:center;">
                        <div><strong style="font-size:13px;">${item.title} (${list.length})</strong><div class="muted" style="font-size:11.5px;">${item.desc}</div></div>
                        <button type="button" class="nk-link-btn" id="${item.id}">Add</button>
                      </div>
                      ${list.map((entry, idx) => `
                        <div style="margin-top:4px;padding-left:8px;font-size:12px;display:flex;justify-content:space-between;gap:8px;">
                          <span><strong>${this.escapeHtml(entry.name || entry.title || entry.socialProfile || '')}</strong> ${entry.url ? `&middot; <a href="${this.escapeHtml(entry.url)}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;">Link</a>` : ''}</span>
                          <button type="button" class="nk-link-btn" data-del-acc="${item.key}:${idx}" style="color:#be123c;">Delete</button>
                        </div>
                      `).join('')}
                    </div>
                  `;
                }).join('')}
              </div>

              <div class="nk-sec-card" id="sec-career">
                <div class="nk-sec-head"><h3>Career profile</h3><button type="button" class="nk-link-btn" id="nkEditCareerBtn">Edit</button></div>
                <div class="muted" style="font-size:12.5px;">
                  <strong>Industry:</strong> ${this.escapeHtml(state.careerProfile.currentIndustry)} &middot;
                  <strong>Role:</strong> ${this.escapeHtml(state.careerProfile.jobRole)} &middot;
                  <strong>Shift:</strong> ${this.escapeHtml(state.careerProfile.preferredShift)}<br/>
                  <strong>Preferred Roles (Max 3):</strong> ${(state.careerProfile.preferredRoles || []).map((r) => this.escapeHtml(r)).join(', ') || '-'}<br/>
                  <strong>Preferred Locations (Max 10):</strong> ${(state.careerProfile.preferredLocations || []).map((l) => this.escapeHtml(l)).join(', ') || '-'}
                </div>
              </div>

              <div class="nk-sec-card" id="sec-personal">
                <div class="nk-sec-head"><h3>Personal details</h3><button type="button" class="nk-link-btn" id="nkEditPersonalBtn">Edit</button></div>
                <div class="muted" style="font-size:12.5px;">
                  <strong>Gender:</strong> ${this.escapeHtml(state.personalDetails.gender)} &middot;
                  <strong>Marital Status:</strong> ${this.escapeHtml(state.personalDetails.maritalStatus)} &middot;
                  <strong>Hometown:</strong> ${this.escapeHtml(state.personalDetails.hometown || '-')}
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      backdrop.querySelector('#nkProfClose').addEventListener('click', close);
      backdrop.querySelectorAll('[data-scroll]').forEach((item) => {
        item.addEventListener('click', (e) => {
          const addType = e.target?.dataset?.add;
          if (addType === 'emp') return backdrop.querySelector('#nkAddEmpBtn').click();
          if (addType === 'edu') return backdrop.querySelector('#nkAddEduBtn').click();
          if (addType === 'itskill') return backdrop.querySelector('#nkAddItBtn').click();
          if (addType === 'proj') return backdrop.querySelector('#nkAddProjBtn').click();
          backdrop.querySelector(`#${item.dataset.scroll}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });

      backdrop.querySelector('#nkUpdateResumeBtn').addEventListener('click', () => backdrop.querySelector('#nkStage2ResumeFile').click());
      backdrop.querySelector('#nkStage2ResumeFile').addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const form = new FormData();
        form.append('cvFile', file);
        try {
          const res = await this.api('/api/cv/parse-naukri', { method: 'POST', body: form });
          const p = res.parsed || {};
          if (p.resumeHeadline && !state.resumeHeadline) state.resumeHeadline = p.resumeHeadline;
          if (p.profileSummary && !state.profileSummary) state.profileSummary = p.profileSummary;
          if (Array.isArray(p.keySkills)) state.keySkills = Array.from(new Set([...state.keySkills, ...p.keySkills]));
          if (Array.isArray(p.employments)) state.employments.push(...p.employments);
          if (Array.isArray(p.educations)) state.educations.push(...p.educations);
          if (Array.isArray(p.itSkills)) state.itSkills.push(...p.itSkills);
          if (Array.isArray(p.projects)) state.projects.push(...p.projects);
          renderAll();
          this.showToast('CV parsed & merged into Naukri sections!');
        } catch (err) {
          this.showToast(err.message);
        }
      });

      backdrop.querySelectorAll('[data-del-emp]').forEach((b) => b.addEventListener('click', () => { state.employments.splice(Number(b.dataset.delEmp), 1); renderAll(); }));
      backdrop.querySelectorAll('[data-del-edu]').forEach((b) => b.addEventListener('click', () => { state.educations.splice(Number(b.dataset.delEdu), 1); renderAll(); }));
      backdrop.querySelectorAll('[data-del-it]').forEach((b) => b.addEventListener('click', () => { state.itSkills.splice(Number(b.dataset.delIt), 1); renderAll(); }));
      backdrop.querySelectorAll('[data-del-proj]').forEach((b) => b.addEventListener('click', () => { state.projects.splice(Number(b.dataset.delProj), 1); renderAll(); }));

      backdrop.querySelectorAll('[data-edit-emp]').forEach((b) => b.addEventListener('click', () => {
        const idx = Number(b.dataset.editEmp);
        const cur = state.employments[idx];
        if (!cur) return;
        openSubModal('Edit Employment', `
          <div class="field"><label>Designation *</label><input id="edEmpDesig" value="${this.escapeHtml(cur.designation || '')}" required /></div>
          <div class="field"><label>Company *</label><input id="edEmpComp" value="${this.escapeHtml(cur.company || '')}" required /></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>From Year</label><input id="edEmpFrom" value="${this.escapeHtml(cur.fromYear || '')}" placeholder="e.g. 2024" /></div>
            <div class="field"><label>To Year</label><input id="edEmpTo" value="${this.escapeHtml(cur.toYear || '')}" placeholder="Present or 2026" /></div>
          </div>
          <div class="field"><label>Notice Period</label><input id="edEmpNotice" value="${this.escapeHtml(cur.noticePeriod || '')}" placeholder="e.g. 15 Days or less" /></div>
          <div class="field"><label>Job Profile / Description</label><textarea id="edEmpDesc" rows="3">${this.escapeHtml(cur.description || '')}</textarea></div>
          <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;font-weight:500;margin-top:4px;"><input type="checkbox" id="edEmpCur" ${cur.isCurrent ? 'checked' : ''} style="width:auto;margin:0;" /><span>Current company</span></label>
        `, (s) => {
          state.employments[idx] = {
            ...cur,
            designation: s.querySelector('#edEmpDesig').value.trim(),
            company: s.querySelector('#edEmpComp').value.trim(),
            fromYear: s.querySelector('#edEmpFrom').value.trim(),
            toYear: s.querySelector('#edEmpTo').value.trim(),
            noticePeriod: s.querySelector('#edEmpNotice').value.trim(),
            description: s.querySelector('#edEmpDesc').value.trim(),
            isCurrent: s.querySelector('#edEmpCur').checked,
          };
        });
      }));

      backdrop.querySelectorAll('[data-edit-edu]').forEach((b) => b.addEventListener('click', () => {
        const idx = Number(b.dataset.editEdu);
        const cur = state.educations[idx];
        if (!cur) return;
        openSubModal('Edit Education', `
          <div class="field"><label>Course / Degree *</label><input id="edEduCourse" value="${this.escapeHtml(cur.course || cur.education || '')}" required /></div>
          <div class="field"><label>Specialization</label><input id="edEduSpec" value="${this.escapeHtml(cur.specialization || '')}" /></div>
          <div class="field"><label>University / Institute *</label><input id="edEduUniv" value="${this.escapeHtml(cur.university || '')}" required /></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Passing Year</label><input id="edEduYear" value="${this.escapeHtml(cur.endYear || cur.passingYear || '')}" placeholder="e.g. 2017" /></div>
            <div class="field"><label>Course Type</label><input id="edEduType" value="${this.escapeHtml(cur.courseType || 'Full time')}" /></div>
          </div>
        `, (s) => {
          state.educations[idx] = {
            ...cur,
            course: s.querySelector('#edEduCourse').value.trim(),
            specialization: s.querySelector('#edEduSpec').value.trim(),
            university: s.querySelector('#edEduUniv').value.trim(),
            endYear: s.querySelector('#edEduYear').value.trim(),
            passingYear: s.querySelector('#edEduYear').value.trim(),
            courseType: s.querySelector('#edEduType').value.trim(),
          };
        });
      }));

      backdrop.querySelectorAll('[data-edit-it]').forEach((b) => b.addEventListener('click', () => {
        const idx = Number(b.dataset.editIt);
        const cur = state.itSkills[idx];
        if (!cur) return;
        openSubModal('Edit IT Skill', `
          <div class="field"><label>Skill *</label><input id="edItName" value="${this.escapeHtml(cur.name || cur.skill || '')}" required /></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Version</label><input id="edItVer" value="${this.escapeHtml(cur.version || '')}" /></div>
            <div class="field"><label>Last Used</label><input id="edItLast" value="${this.escapeHtml(cur.lastUsed || '')}" /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Exp Years</label><input id="edItY" value="${this.escapeHtml(cur.expYears || '')}" /></div>
            <div class="field"><label>Exp Months</label><input id="edItM" value="${this.escapeHtml(cur.expMonths || '')}" /></div>
          </div>
        `, (s) => {
          state.itSkills[idx] = {
            ...cur,
            name: s.querySelector('#edItName').value.trim(),
            skill: s.querySelector('#edItName').value.trim(),
            version: s.querySelector('#edItVer').value.trim(),
            lastUsed: s.querySelector('#edItLast').value.trim(),
            expYears: s.querySelector('#edItY').value.trim(),
            expMonths: s.querySelector('#edItM').value.trim(),
          };
        });
      }));

      backdrop.querySelectorAll('[data-edit-proj]').forEach((b) => b.addEventListener('click', () => {
        const idx = Number(b.dataset.editProj);
        const cur = state.projects[idx];
        if (!cur) return;
        openSubModal('Edit Project', `
          <div class="field"><label>Project Title *</label><input id="edProjTitle" value="${this.escapeHtml(cur.title || '')}" required /></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Client</label><input id="edProjClient" value="${this.escapeHtml(cur.client || '')}" /></div>
            <div class="field"><label>Status</label><input id="edProjStatus" value="${this.escapeHtml(cur.status || 'Finished')}" /></div>
          </div>
          <div class="field"><label>Details</label><textarea id="edProjDetails" rows="4">${this.escapeHtml(cur.details || '')}</textarea></div>
        `, (s) => {
          state.projects[idx] = {
            ...cur,
            title: s.querySelector('#edProjTitle').value.trim(),
            client: s.querySelector('#edProjClient').value.trim(),
            status: s.querySelector('#edProjStatus').value.trim(),
            details: s.querySelector('#edProjDetails').value.trim(),
          };
        });
      }));
      backdrop.querySelectorAll('[data-del-acc]').forEach((b) => b.addEventListener('click', () => {
        const [k, idx] = b.dataset.delAcc.split(':');
        state.accomplishments[k].splice(Number(idx), 1);
        renderAll();
      }));

      backdrop.querySelector('#nkAccOnline').addEventListener('click', () => {
        const sub = openSubModal('Online profiles', `
          <p class="muted" style="margin-bottom:10px;">Add link to online professional profiles (e.g. LinkedIn, etc.)</p>
          <div class="field"><label>Social profile *</label><input id="opName" placeholder="e.g. LinkedIn, GitHub" required /></div>
          <div class="field"><label>URL *</label><input id="opUrl" type="url" placeholder="https://linkedin.com/in/..." required /></div>
          <div class="field">
            <label>Description</label>
            <textarea id="opDesc" rows="3" maxlength="500" placeholder="Optional summary of your profile..."></textarea>
            <div class="muted" id="opCnt" style="font-size:11.5px;text-align:right;margin-top:4px;">500 character(s) left</div>
          </div>
        `, (s) => {
          state.accomplishments.onlineProfiles.push({
            socialProfile: s.querySelector('#opName').value.trim(),
            url: s.querySelector('#opUrl').value.trim(),
            description: s.querySelector('#opDesc').value.trim(),
          });
        });
        sub.querySelector('#opDesc').addEventListener('input', (ev) => {
          sub.querySelector('#opCnt').textContent = `${500 - ev.target.value.length} character(s) left`;
        });
      });

      backdrop.querySelector('#nkAccCert').addEventListener('click', () => {
        const moOpts = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m) => `<option>${m}</option>`).join('');
        const yrOpts = Array.from({ length: 20 }, (_, i) => 2030 - i).map((y) => `<option>${y}</option>`).join('');
        const sub = openSubModal('Certifications', `
          <p class="muted" style="margin-bottom:10px;">Add details of Certifications you have achieved/completed</p>
          <div class="field"><label>Certification name *</label><input id="certName" placeholder="Please enter your certification name" required /></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Certification completion ID</label><input id="certId" placeholder="Issuing organization / ID" /></div>
            <div class="field"><label>Certification URL</label><input id="certUrl" type="url" placeholder="Certificate URL" /></div>
          </div>
          <div class="field">
            <label>Certification validity</label>
            <div style="display:grid;grid-template-columns:1fr 1fr auto 1fr 1fr;gap:6px;align-items:center;">
              <select id="certFromM">${moOpts}</select>
              <select id="certFromY">${yrOpts}</select>
              <span class="muted" style="text-align:center;">To</span>
              <select id="certToM">${moOpts}</select>
              <select id="certToY">${yrOpts}</select>
            </div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:8px;font-weight:500;cursor:pointer;">
            <input type="checkbox" id="certNoExp" />
            <span>This certification does not expire</span>
          </label>
        `, (s) => {
          state.accomplishments.certifications.push({
            name: s.querySelector('#certName').value.trim(),
            completionId: s.querySelector('#certId').value.trim(),
            url: s.querySelector('#certUrl').value.trim(),
            fromMonth: s.querySelector('#certFromM').value,
            fromYear: s.querySelector('#certFromY').value,
            toMonth: s.querySelector('#certNoExp').checked ? '' : s.querySelector('#certToM').value,
            toYear: s.querySelector('#certNoExp').checked ? '' : s.querySelector('#certToY').value,
            doesNotExpire: s.querySelector('#certNoExp').checked,
          });
        });
        sub.querySelector('#certNoExp').addEventListener('change', (ev) => {
          sub.querySelector('#certToM').disabled = ev.target.checked;
          sub.querySelector('#certToY').disabled = ev.target.checked;
        });
      });

      [
        { btnId: 'nkAccWork', key: 'workSamples', title: 'Work sample' },
        { btnId: 'nkAccPub', key: 'publications', title: 'White paper / Research publication' },
        { btnId: 'nkAccPres', key: 'presentations', title: 'Presentation' },
        { btnId: 'nkAccPat', key: 'patents', title: 'Patent' },
      ].forEach(({ btnId, key, title }) => {
        backdrop.querySelector(`#${btnId}`).addEventListener('click', () => {
          openSubModal(title, `
            <div class="field"><label>Title *</label><input id="accT" placeholder="Enter title" required /></div>
            <div class="field"><label>URL</label><input id="accU" type="url" placeholder="https://..." /></div>
            <div class="field"><label>Description</label><textarea id="accD" rows="3" maxlength="500" placeholder="Brief details..."></textarea></div>
          `, (s) => {
            state.accomplishments[key].push({
              title: s.querySelector('#accT').value.trim(),
              url: s.querySelector('#accU').value.trim(),
              description: s.querySelector('#accD').value.trim(),
            });
          });
        });
      });

      backdrop.querySelector('#nkEditHeadlineBtn').addEventListener('click', () => {
        const sub = openSubModal('Edit resume headline', `
          <p class="muted" style="margin-bottom:8px;">It is the first thing recruiters notice in your profile. (Minimum 5 words)</p>
          <div style="display:flex;justify-content:flex-end;margin-bottom:6px;">
            <button type="button" class="btn btn-sm" id="subAiHead">&#10024; Improve with AI</button>
          </div>
          <textarea id="subHeadTxt" rows="3" maxlength="250" required>${this.escapeHtml(state.resumeHeadline)}</textarea>
          <div class="muted" id="subHeadCnt" style="font-size:11.5px;text-align:right;margin-top:4px;">${250 - state.resumeHeadline.length} character(s) left</div>
        `, (s) => {
          state.resumeHeadline = s.querySelector('#subHeadTxt').value.trim();
        });
        sub.querySelector('#subHeadTxt').addEventListener('input', (ev) => {
          sub.querySelector('#subHeadCnt').textContent = `${250 - ev.target.value.length} character(s) left`;
        });
        this.bindAiSuggestButton(sub.querySelector('#subAiHead'), sub.querySelector('#subHeadTxt'), () => ({
          kind: 'resume_headline',
          role: state.careerProfile.jobRole,
          skills: state.keySkills,
          experienceYears: Number(candidate.total_experience_years || 2),
          city: candidate.current_location || 'Bengaluru',
        }), 250);
      });

      backdrop.querySelector('#nkEditSkillsBtn').addEventListener('click', () => {
        const tempSkills = [...state.keySkills];
        const sub = openSubModal('Edit key skills', `
          <p class="muted" style="margin-bottom:8px;">Add skills that best define your expertise (Minimum 1).</p>
          <div id="subSkillsChips" class="nk-chip-list" style="margin-bottom:10px;"></div>
          <div style="display:flex;gap:8px;">
            <input id="subSkillInput" placeholder="Add skills (e.g. React.js)" style="flex:1;" />
            <button type="button" class="btn btn-sm" id="subSkillAdd">Add</button>
          </div>
        `, () => {
          state.keySkills = tempSkills;
        });
        const drawChips = () => {
          sub.querySelector('#subSkillsChips').innerHTML = tempSkills.map((k, idx) =>
            `<span class="nk-chip">${this.escapeHtml(k)} <a href="#" data-rm-sk="${idx}" style="color:#be123c;text-decoration:none;font-weight:700;">&times;</a></span>`
          ).join('');
          sub.querySelectorAll('[data-rm-sk]').forEach((a) => a.addEventListener('click', (ev) => {
            ev.preventDefault();
            tempSkills.splice(Number(a.dataset.rmSk), 1);
            drawChips();
          }));
        };
        drawChips();
        sub.querySelector('#subSkillAdd').addEventListener('click', () => {
          const v = sub.querySelector('#subSkillInput').value.trim();
          if (v && !tempSkills.includes(v)) { tempSkills.push(v); sub.querySelector('#subSkillInput').value = ''; drawChips(); }
        });
      });

      backdrop.querySelector('#nkAddEmpBtn').addEventListener('click', () => {
        const yrOpts = Array.from({ length: 18 }, (_, i) => 2026 - i).map((y) => `<option>${y}</option>`).join('');
        const moOpts = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m) => `<option>${m}</option>`).join('');
        const expYrOpts = Array.from({ length: 31 }, (_, i) => `<option value="${i}">${i} Years</option>`).join('');
        const expMoOpts = Array.from({ length: 12 }, (_, i) => `<option value="${i}">${i} Months</option>`).join('');
        const sub = openSubModal('Add employment', `
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field">
              <label>Is this your current employment?</label>
              <div style="display:flex;gap:14px;padding-top:6px;">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="empCur" value="true" checked /> Yes</label>
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="empCur" value="false" /> No</label>
              </div>
            </div>
            <div class="field">
              <label>Employment type</label>
              <div style="display:flex;gap:14px;padding-top:6px;">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="empType" value="Full-time" checked /> Full-time</label>
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="empType" value="Internship" /> Internship</label>
              </div>
            </div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Total experience</label><div style="display:flex;gap:6px;"><select id="empExpY">${expYrOpts}</select><select id="empExpM">${expMoOpts}</select></div></div>
            <div class="field"><label>Joining date</label><div style="display:flex;gap:6px;"><select id="empYear">${yrOpts}</select><select id="empMonth">${moOpts}</select></div></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Current company name *</label><input id="empComp" placeholder="Type your organization" required /></div>
            <div class="field"><label>Current job title *</label><input id="empDesig" placeholder="Type your designation" required /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Current salary (&#8377;)</label><input id="empSal" placeholder="Eg. 4,50,000" /></div>
            <div class="field"><label>Notice period</label><select id="empNotice"><option>15 Days or less</option><option>1 Month</option><option>2 Months</option><option>3 Months</option><option>More than 3 Months</option></select></div>
          </div>
          <div class="field"><label>Skills used</label><input id="empSkills" placeholder="Add skills (comma-separated)" /></div>
          <div class="field">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <label style="margin:0;">Job profile (Max 4000 chars)</label>
              <button type="button" class="btn btn-sm" id="subAiEmp">&#10024; Write with AI</button>
            </div>
            <textarea id="empDesc" rows="3" maxlength="4000" placeholder="Type here..."></textarea>
          </div>
        `, (s) => {
          state.employments.push({
            isCurrent: s.querySelector('input[name="empCur"]:checked')?.value === 'true',
            employmentType: s.querySelector('input[name="empType"]:checked')?.value || 'Full-time',
            expYears: s.querySelector('#empExpY').value,
            expMonths: s.querySelector('#empExpM').value,
            company: s.querySelector('#empComp').value.trim(),
            designation: s.querySelector('#empDesig').value.trim(),
            startYear: s.querySelector('#empYear').value,
            startMonth: s.querySelector('#empMonth').value,
            salary: s.querySelector('#empSal').value.trim(),
            noticePeriod: s.querySelector('#empNotice').value,
            skillsUsed: s.querySelector('#empSkills').value.trim(),
            jobProfile: s.querySelector('#empDesc').value.trim(),
          });
        });
        this.bindAiSuggestButton(sub.querySelector('#subAiEmp'), sub.querySelector('#empDesc'), () => ({
          kind: 'project_details',
          role: sub.querySelector('#empDesig').value.trim() || state.careerProfile.jobRole,
          companyName: sub.querySelector('#empComp').value.trim(),
          skills: state.keySkills,
          experienceYears: Number(sub.querySelector('#empExpY')?.value || candidate.total_experience_years || 2),
        }), 4000);
      });

      backdrop.querySelector('#nkAddEduBtn').addEventListener('click', () => {
        const yrOpts = Array.from({ length: 25 }, (_, i) => 2028 - i).map((y) => `<option>${y}</option>`).join('');
        openSubModal('Add education', `
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Education *</label><select id="eduLvl"><option>Graduation/Diploma</option><option>Masters/Post-Graduation</option><option>Doctorate/PhD</option><option>12th</option><option>10th</option></select></div>
            <div class="field"><label>Course *</label><select id="eduCourse"><option>B.Tech/B.E.</option><option>B.Sc</option><option>BCA</option><option>B.Com</option><option>B.A</option><option>M.Tech</option><option>MCA</option><option>MBA/PGDM</option><option>M.Sc</option><option>Ph.D/Doctorate</option></select></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>University/Institute *</label><input id="eduUniv" placeholder="Select university/institute" required /></div>
            <div class="field"><label>Specialization</label><input id="eduSpec" placeholder="e.g. Computer Science" /></div>
          </div>
          <div class="field">
            <label>Course type</label>
            <div style="display:flex;gap:14px;flex-wrap:wrap;padding-top:4px;">
              <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="eduType" value="Full time" checked /> Full time</label>
              <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="eduType" value="Part time" /> Part time</label>
              <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="eduType" value="Correspondence/Distance learning" /> Correspondence/Distance learning</label>
            </div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Course duration (Start - End Year)</label><div style="display:flex;gap:6px;"><select id="eduStart">${yrOpts}</select><select id="eduEnd">${yrOpts}</select></div></div>
            <div class="field"><label>Grading system</label><select id="eduGrade"><option>Scale 10 Grading System</option><option>Scale 4 Grading System</option><option>% Marks of 100 Maximum</option><option>Course Requires a Pass</option></select></div>
          </div>
        `, (s) => {
          state.educations.push({
            education: s.querySelector('#eduLvl').value,
            course: s.querySelector('#eduCourse').value,
            university: s.querySelector('#eduUniv').value.trim(),
            specialization: s.querySelector('#eduSpec').value.trim(),
            courseType: s.querySelector('input[name="eduType"]:checked')?.value || 'Full time',
            startYear: s.querySelector('#eduStart').value,
            endYear: s.querySelector('#eduEnd').value,
            gradingSystem: s.querySelector('#eduGrade').value,
          });
        });
      });

      backdrop.querySelector('#nkAddItBtn').addEventListener('click', () => {
        const lastOpts = Array.from({ length: 15 }, (_, i) => 2026 - i).map((y) => `<option>${y}</option>`).join('');
        const yOpts = Array.from({ length: 21 }, (_, i) => `<option value="${i}">${i} Years</option>`).join('');
        const mOpts = Array.from({ length: 12 }, (_, i) => `<option value="${i}">${i} Months</option>`).join('');
        openSubModal('Add IT skills', `
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Skill / software name *</label><input id="itName" placeholder="e.g. React.js" required /></div>
            <div class="field"><label>Software version</label><input id="itVer" placeholder="e.g. 18" /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Last used</label><select id="itLast">${lastOpts}</select></div>
            <div class="field"><label>Experience (Years / Months)</label><div style="display:flex;gap:6px;"><select id="itY">${yOpts}</select><select id="itM">${mOpts}</select></div></div>
          </div>
        `, (s) => {
          state.itSkills.push({
            name: s.querySelector('#itName').value.trim(),
            version: s.querySelector('#itVer').value.trim(),
            lastUsed: s.querySelector('#itLast').value,
            expYears: s.querySelector('#itY').value,
            expMonths: s.querySelector('#itM').value,
          });
        });
      });

      backdrop.querySelector('#nkAddProjBtn').addEventListener('click', () => {
        const tagOpts = [
          ...state.employments.map((e) => `<option>${this.escapeHtml(e.company || e.designation || 'Employment')}</option>`),
          ...state.educations.map((e) => `<option>${this.escapeHtml(e.course || e.university || 'Education')}</option>`),
        ].join('');
        const yrOpts = Array.from({ length: 15 }, (_, i) => 2026 - i).map((y) => `<option>${y}</option>`).join('');
        const moOpts = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m) => `<option>${m}</option>`).join('');
        const sub = openSubModal('Project', `
          <div class="field"><label>Project title *</label><input id="prTitle" placeholder="Enter project title" required /></div>
          <div class="field"><label>Tag this project with your employment/education</label><select id="prTag"><option value="">Select employment/education</option>${tagOpts}</select></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Client *</label><input id="prClient" placeholder="Enter client name" required /></div>
            <div class="field">
              <label>Project status</label>
              <div style="display:flex;gap:14px;padding-top:6px;">
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="prStat" value="In progress" /> In progress</label>
                <label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="prStat" value="Finished" checked /> Finished</label>
              </div>
            </div>
          </div>
          <div class="field"><label>Worked from *</label><div style="display:flex;gap:8px;"><select id="prYear">${yrOpts}</select><select id="prMonth">${moOpts}</select></div></div>
          <div class="field">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <label style="margin:0;">Details of project * (Max 1000 chars)</label>
              <button type="button" class="btn btn-sm" id="subAiProj">&#10024; Write with AI</button>
            </div>
            <textarea id="prDesc" rows="3" maxlength="1000" placeholder="Type here..." required></textarea>
          </div>
        `, (s) => {
          state.projects.push({
            title: s.querySelector('#prTitle').value.trim(),
            tag: s.querySelector('#prTag').value,
            client: s.querySelector('#prClient').value.trim(),
            status: s.querySelector('input[name="prStat"]:checked')?.value || 'Finished',
            workedFromYear: s.querySelector('#prYear').value,
            workedFromMonth: s.querySelector('#prMonth').value,
            details: s.querySelector('#prDesc').value.trim(),
          });
        });
        this.bindAiSuggestButton(sub.querySelector('#subAiProj'), sub.querySelector('#prDesc'), () => ({
          kind: 'project_details',
          projectTitle: sub.querySelector('#prTitle').value.trim(),
          projectClient: sub.querySelector('#prClient').value.trim(),
          role: state.careerProfile.jobRole,
          skills: state.keySkills,
        }), 1000);
      });

      backdrop.querySelector('#nkEditSumBtn').addEventListener('click', () => {
        const sub = openSubModal('Edit profile summary', `
          <div style="display:flex;justify-content:flex-end;margin-bottom:6px;"><button type="button" class="btn btn-sm" id="subAiSum">&#10024; Improve with AI</button></div>
          <textarea id="subSumTxt" rows="4" maxlength="950">${this.escapeHtml(state.profileSummary)}</textarea>
        `, (s) => {
          state.profileSummary = s.querySelector('#subSumTxt').value.trim();
        });
        this.bindAiSuggestButton(sub.querySelector('#subAiSum'), sub.querySelector('#subSumTxt'), () => ({
          kind: 'cv_prompt',
          role: state.careerProfile.jobRole,
          skills: state.keySkills,
          experienceYears: Number(candidate.total_experience_years || 2),
          city: candidate.current_location || 'Bengaluru',
        }), 950);
      });

      backdrop.querySelector('#nkEditCareerBtn').addEventListener('click', () => {
        const cp = state.careerProfile;
        const opt = (arr, cur) => arr.map((v) => `<option ${v === cur ? 'selected' : ''}>${this.escapeHtml(v)}</option>`).join('');
        const industries = ['IT Services & Consulting', 'Software Product', 'Internet', 'FinTech / Payments', 'Banking', 'E-Commerce', 'Recruitment / Staffing', 'EdTech', 'Healthcare & Life Sciences', 'Manufacturing'];
        const depts = ['Engineering - Software & QA', 'Data Science & Analytics', 'UX, Design & Architecture', 'IT & Information Security', 'Product Management', 'Project & Program Management', 'Consulting'];
        const cats = ['Software Development', 'Quality Assurance and Testing', 'DevOps', 'DBA / Data warehousing', 'UI / UX', 'Data Science & Machine Learning', 'Cyber Security'];
        const roles = ['Software Developer', 'Front End Developer', 'Full Stack Developer', 'Back End Developer', 'React Developer', 'Angular Developer', 'Node.js Developer', 'Python Developer', 'Java Developer', 'QA / Automation Engineer', 'Data Analyst', 'DevOps Engineer', 'UI / UX Designer'];
        const allLocs = ['Bengaluru', 'Chennai', 'Hyderabad', 'Mumbai', 'Pune', 'Delhi / NCR', 'Gurugram', 'Noida', 'Kolkata', 'Remote'];
        const prefRoles = [...(cp.preferredRoles || [])];
        const prefLocs = new Set(cp.preferredLocations || []);

        const sub = openSubModal('Career profile', `
          <div class="field"><label>Current industry *</label><select id="cpInd">${opt(industries, cp.currentIndustry)}</select></div>
          <div class="field"><label>Department *</label><select id="cpDept">${opt(depts, cp.department)}</select></div>
          <div class="field"><label>Role category *</label><select id="cpCat">${opt(cats, cp.roleCategory)}</select></div>
          <div class="field"><label>Job role *</label><select id="cpRole">${opt(roles, cp.jobRole)}</select></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field">
              <label>Desired job type</label>
              <div class="chip-grid">
                <label class="chip-check"><input type="checkbox" name="cpJT" value="Permanent" ${(cp.desiredJobType || ['Permanent']).includes('Permanent') ? 'checked' : ''} /> Permanent</label>
                <label class="chip-check"><input type="checkbox" name="cpJT" value="Contractual" ${(cp.desiredJobType || []).includes('Contractual') ? 'checked' : ''} /> Contractual</label>
              </div>
            </div>
            <div class="field">
              <label>Desired employment type</label>
              <div class="chip-grid">
                <label class="chip-check"><input type="checkbox" name="cpET" value="Full time" ${(cp.desiredEmploymentType || ['Full time']).includes('Full time') ? 'checked' : ''} /> Full time</label>
                <label class="chip-check"><input type="checkbox" name="cpET" value="Part time" ${(cp.desiredEmploymentType || []).includes('Part time') ? 'checked' : ''} /> Part time</label>
              </div>
            </div>
          </div>
          <div class="field">
            <label>Preferred job role (Max 3) <span class="muted" id="cpRoleCnt">${prefRoles.length} / 3</span></label>
            <div id="cpRoleChips" class="nk-chip-list" style="margin-bottom:6px;"></div>
            <div style="display:flex;gap:8px;">
              <select id="cpRoleAddSel" style="flex:1;"><option value="">Select role to add...</option>${roles.map((r) => `<option>${this.escapeHtml(r)}</option>`).join('')}</select>
              <input id="cpRoleAddTxt" placeholder="Or type role & click Add" style="flex:1;" />
              <button type="button" class="btn btn-sm" id="cpRoleAddBtn">Add</button>
            </div>
          </div>
          <div class="field">
            <label>Preferred work location (Max 10) <span class="muted" id="cpLocCnt">${prefLocs.size} / 10</span></label>
            <div class="chip-grid" id="cpLocGroup">
              ${allLocs.map((l) => `<label class="chip-check"><input type="checkbox" name="cpLoc" value="${this.escapeHtml(l)}" ${prefLocs.has(l) ? 'checked' : ''} /> ${this.escapeHtml(l)}</label>`).join('')}
            </div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Preferred annual salary (&#8377;)</label><input id="cpSal" value="${this.escapeHtml(cp.preferredSalary || '')}" placeholder="8,00,000" /></div>
            <div class="field">
              <label>Preferred shift</label>
              <input type="hidden" id="cpShift" value="${this.escapeHtml(cp.preferredShift || 'Day')}" />
              <div style="display:flex;gap:8px;">
                ${['Day', 'Night', 'Flexible'].map((sh) => `<button type="button" class="nk-city-pill ${cp.preferredShift === sh ? 'active' : ''}" data-cpshift="${sh}">${sh}</button>`).join('')}
              </div>
            </div>
          </div>
        `, (s) => {
          const locs = Array.from(s.querySelectorAll('input[name="cpLoc"]:checked')).map((c) => c.value).slice(0, 10);
          state.careerProfile = {
            currentIndustry: s.querySelector('#cpInd').value,
            department: s.querySelector('#cpDept').value,
            roleCategory: s.querySelector('#cpCat').value,
            jobRole: s.querySelector('#cpRole').value,
            desiredJobType: Array.from(s.querySelectorAll('input[name="cpJT"]:checked')).map((c) => c.value),
            desiredEmploymentType: Array.from(s.querySelectorAll('input[name="cpET"]:checked')).map((c) => c.value),
            preferredRoles: prefRoles.slice(0, 3),
            preferredLocations: locs,
            preferredSalary: s.querySelector('#cpSal').value.trim(),
            preferredShift: s.querySelector('#cpShift').value,
          };
        });
        const drawPrefRoles = () => {
          sub.querySelector('#cpRoleCnt').textContent = `${prefRoles.length} / 3`;
          sub.querySelector('#cpRoleChips').innerHTML = prefRoles.map((r, i) => `<span class="nk-chip">${this.escapeHtml(r)} <a href="#" data-rm-pr="${i}" style="color:#be123c;text-decoration:none;font-weight:700;">&times;</a></span>`).join('');
          sub.querySelectorAll('[data-rm-pr]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); prefRoles.splice(Number(a.dataset.rmPr), 1); drawPrefRoles(); }));
        };
        drawPrefRoles();
        sub.querySelector('#cpRoleAddBtn').addEventListener('click', () => {
          const v = sub.querySelector('#cpRoleAddTxt').value.trim() || sub.querySelector('#cpRoleAddSel').value;
          if (!v) return;
          if (prefRoles.length >= 3) return this.showToast('Max 3 preferred job roles allowed');
          if (!prefRoles.includes(v)) { prefRoles.push(v); sub.querySelector('#cpRoleAddTxt').value = ''; sub.querySelector('#cpRoleAddSel').value = ''; drawPrefRoles(); }
        });
        sub.querySelector('#cpLocGroup').addEventListener('change', (ev) => {
          const chk = sub.querySelectorAll('input[name="cpLoc"]:checked');
          if (chk.length > 10 && ev.target.checked) { ev.target.checked = false; this.showToast('Max 10 locations allowed'); }
          sub.querySelector('#cpLocCnt').textContent = `${sub.querySelectorAll('input[name="cpLoc"]:checked').length} / 10`;
        });
        sub.querySelectorAll('[data-cpshift]').forEach((b) => b.addEventListener('click', () => {
          sub.querySelectorAll('[data-cpshift]').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          sub.querySelector('#cpShift').value = b.dataset.cpshift;
        }));
      });

      backdrop.querySelector('#nkEditPersonalBtn').addEventListener('click', () => {
        const pd = state.personalDetails;
        const langs = [...(pd.languages || [{ language: 'English', proficiency: 'Proficient', read: true, write: true, speak: true }])];
        const ddOpts = Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map((d) => `<option ${pd.dobDay === d ? 'selected' : ''}>${d}</option>`).join('');
        const mmOpts = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m) => `<option ${pd.dobMonth === m ? 'selected' : ''}>${m}</option>`).join('');
        const yyOpts = Array.from({ length: 40 }, (_, i) => String(2007 - i)).map((y) => `<option ${pd.dobYear === y ? 'selected' : ''}>${y}</option>`).join('');
        const sub = openSubModal('Edit personal details', `
          <div class="field">
            <label>Gender</label>
            <div style="display:flex;gap:14px;padding-top:4px;">
              ${['Male', 'Female', 'Transgender'].map((g) => `<label style="display:inline-flex;align-items:center;gap:6px;font-weight:500;"><input type="radio" name="pdGen" value="${g}" ${pd.gender === g ? 'checked' : ''} /> ${g}</label>`).join('')}
            </div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Marital status</label><select id="pdMar"><option ${pd.maritalStatus === 'Single/unmarried' ? 'selected' : ''}>Single/unmarried</option><option ${pd.maritalStatus === 'Married' ? 'selected' : ''}>Married</option><option ${pd.maritalStatus === 'Other' ? 'selected' : ''}>Other</option></select></div>
            <div class="field"><label>Category</label><select id="pdCat"><option ${pd.category === 'General' ? 'selected' : ''}>General</option><option ${pd.category === 'OBC' ? 'selected' : ''}>OBC</option><option ${pd.category === 'SC' ? 'selected' : ''}>SC</option><option ${pd.category === 'ST' ? 'selected' : ''}>ST</option></select></div>
          </div>
          <div class="field"><label>Date of birth</label><div style="display:flex;gap:6px;"><select id="pdDD"><option value="">DD</option>${ddOpts}</select><select id="pdMM"><option value="">MM</option>${mmOpts}</select><select id="pdYY"><option value="">YYYY</option>${yyOpts}</select></div></div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Work permit for USA</label><select id="pdUsa"><option ${pd.usaPermit === 'No' ? 'selected' : ''}>No</option><option ${pd.usaPermit === 'Have US H1 Visa' ? 'selected' : ''}>Have US H1 Visa</option><option ${pd.usaPermit === 'US Citizen' ? 'selected' : ''}>US Citizen</option></select></div>
            <div class="field"><label>Other countries (Max 3)</label><input id="pdPermit" value="${this.escapeHtml(pd.otherPermits || '')}" placeholder="e.g. UAE, Singapore" /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Hometown</label><input id="pdHome" value="${this.escapeHtml(pd.hometown || '')}" /></div>
            <div class="field"><label>Pincode</label><input id="pdPin" value="${this.escapeHtml(pd.pincode || '')}" /></div>
          </div>
          <div class="field">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <label style="margin:0;">Language proficiency</label>
              <button type="button" class="nk-link-btn" id="pdAddLang">+ Add another language</button>
            </div>
            <div id="pdLangRows" style="display:flex;flex-direction:column;gap:6px;"></div>
          </div>
        `, (s) => {
          state.personalDetails = {
            ...pd,
            gender: s.querySelector('input[name="pdGen"]:checked')?.value || 'Male',
            maritalStatus: s.querySelector('#pdMar').value,
            category: s.querySelector('#pdCat').value,
            dobDay: s.querySelector('#pdDD').value,
            dobMonth: s.querySelector('#pdMM').value,
            dobYear: s.querySelector('#pdYY').value,
            usaPermit: s.querySelector('#pdUsa').value,
            otherPermits: s.querySelector('#pdPermit').value.trim(),
            hometown: s.querySelector('#pdHome').value.trim(),
            pincode: s.querySelector('#pdPin').value.trim(),
            languages: langs,
          };
        });
        const drawLangs = () => {
          sub.querySelector('#pdLangRows').innerHTML = langs.map((l, i) => `
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px;border:1px solid #e2e8f0;border-radius:8px;">
              <input data-li="${i}" data-lf="language" value="${this.escapeHtml(l.language)}" placeholder="Language" style="width:110px;" />
              <select data-li="${i}" data-lf="proficiency" style="width:115px;"><option ${l.proficiency === 'Beginner' ? 'selected' : ''}>Beginner</option><option ${l.proficiency === 'Proficient' ? 'selected' : ''}>Proficient</option><option ${l.proficiency === 'Expert' ? 'selected' : ''}>Expert</option></select>
              <label style="font-size:12px;"><input type="checkbox" data-li="${i}" data-lf="read" ${l.read ? 'checked' : ''} /> Read</label>
              <label style="font-size:12px;"><input type="checkbox" data-li="${i}" data-lf="write" ${l.write ? 'checked' : ''} /> Write</label>
              <label style="font-size:12px;"><input type="checkbox" data-li="${i}" data-lf="speak" ${l.speak ? 'checked' : ''} /> Speak</label>
              <button type="button" class="nk-link-btn" data-rm-l="${i}" style="color:#be123c;">Delete</button>
            </div>
          `).join('');
          sub.querySelectorAll('[data-li]').forEach((el) => el.addEventListener('change', () => {
            const idx = Number(el.dataset.li);
            const f = el.dataset.lf;
            langs[idx][f] = el.type === 'checkbox' ? el.checked : el.value;
          }));
          sub.querySelectorAll('[data-rm-l]').forEach((b) => b.addEventListener('click', () => { langs.splice(Number(b.dataset.rmL), 1); drawLangs(); }));
        };
        drawLangs();
        sub.querySelector('#pdAddLang').addEventListener('click', () => {
          langs.push({ language: 'Hindi', proficiency: 'Proficient', read: true, write: true, speak: true });
          drawLangs();
        });
      });

      backdrop.querySelector('#nkFetchLiveProfile')?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Fetching…';
        try {
          const res = await this.api(`/api/portal-setup/naukri/profile/${encodeURIComponent(candidateId)}/fetch`, { method: 'POST' });
          const p = res?.naukriProfile;
          if (p) {
            if (p.resumeHeadline) state.resumeHeadline = p.resumeHeadline;
            if (p.profileSummary) state.profileSummary = p.profileSummary;
            if (Array.isArray(p.keySkills) && p.keySkills.length) state.keySkills = dedupeSkills(p.keySkills);
            if (Array.isArray(p.employments) && p.employments.length) state.employments = p.employments;
            if (Array.isArray(p.educations) && p.educations.length) state.educations = p.educations;
            if (Array.isArray(p.itSkills) && p.itSkills.length) state.itSkills = p.itSkills;
            if (Array.isArray(p.projects) && p.projects.length) state.projects = p.projects;
            this.showToast('Fetched live profile from Naukri.');
            renderAll();
          } else {
            this.showToast('Fetch started — click Fetch from Naukri again in a few seconds.');
            btn.disabled = false;
            btn.textContent = 'Fetch from Naukri';
          }
        } catch (err) {
          this.showToast(err.message || 'Failed to fetch from Naukri');
          btn.disabled = false;
          btn.textContent = 'Fetch from Naukri';
        }
      });

      backdrop.querySelector('#nkSaveAllProfile').addEventListener('click', async () => {
        try {
          await this.api('/api/portal-setup/naukri/profile-save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ candidateId, naukriProfile: state }),
          });
          this.showToast('Naukri Stage 2 Profile saved & queued for sync!');
          if (typeof onDone === 'function') onDone();
          close();
        } catch (err) {
          this.showToast(err.message);
        }
      });
    };

    document.body.appendChild(backdrop);
    renderAll();
  },
  bindAiSuggestButton(btn, targetEl, getPayload, maxLen = 950) {
    if (!btn || !targetEl) return;
    const origHtml = btn.innerHTML;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Generating...';
      try {
        const res = await this.api('/api/cv/ai-suggest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(getPayload()),
        });
        targetEl.value = (res.text || '').slice(0, maxLen);
        targetEl.dispatchEvent(new Event('input', { bubbles: true }));
        this.showToast('Generated with AI!');
      } catch (err) {
        this.showToast(err.message || 'AI generation failed');
      } finally {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    });
  },
  openIndeedSetupModal({ candidateId = null, candidateName = '', defaultEmail = '', onDone }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    let pollTimer = null;

    const cleanup = () => {
      if (pollTimer) clearInterval(pollTimer);
      backdrop.remove();
    };

    backdrop.innerHTML = `
      <div class="modal-card" style="max-width:480px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <span style="font-size:20px;font-weight:900;color:#2557a7;letter-spacing:-0.5px;">indeed</span>
          <button type="button" class="btn btn-sm" id="inCloseBtn">Close</button>
        </div>

        <div id="inErrorBanner" style="display:none;margin-bottom:12px;padding:10px 12px;border-radius:10px;border:1px solid #be123c;background:rgba(190,18,60,0.08);color:#be123c;font-size:12.5px;font-weight:600;"></div>

        <div id="inStage1Wrap">
          <div style="display:flex;gap:8px;margin-bottom:12px;">
            <button type="button" class="btn btn-sm btn-accent" data-inmode="CONNECT_EXISTING_ACCOUNT">Connect Existing</button>
            <button type="button" class="btn btn-sm" data-inmode="CREATE_NEW_ACCOUNT">Create New</button>
          </div>
          <h2 id="inModalTitle" style="font-size:19px;font-weight:800;margin-bottom:4px;">Connect existing Indeed account</h2>
          <p class="muted" style="margin-bottom:12px;">Sign in with your Indeed email (and password or OTP if prompted).</p>
          <p class="muted" style="font-size:11.5px;line-height:1.45;margin-bottom:14px;">
            By clicking &lsquo;Continue&rsquo; below, you understand and agree to Indeed's
            <a href="https://www.indeed.com/legal?hl=en&co=IN#tos" target="_blank" rel="noopener noreferrer" style="color:#2557a7;">Terms</a>.
            You also consent to our
            <a href="https://hrtechprivacy.com/brands/indeed#Cookie-Policy" target="_blank" rel="noopener noreferrer" style="color:#2557a7;">Cookie</a> and
            <a href="https://www.indeed.com/legal?hl=en&co=IN#PP" target="_blank" rel="noopener noreferrer" style="color:#2557a7;">Privacy</a> policies.
          </p>

          <p class="muted" style="font-size:11.5px;margin-bottom:8px;">All fields marked with * are required.</p>

          <form id="inStage1Form" novalidate>
            <div class="field">
              <label>Email address *</label>
              <input id="inEmail" type="email" value="${this.escapeHtml(defaultEmail)}" required />
            </div>
            <div class="field" id="inPassWrap">
              <label>Password (optional if using email OTP)</label>
              <div style="display:flex;align-items:center;gap:6px;">
                <input id="inPass" type="password" placeholder="Enter Indeed password if applicable" style="flex:1;" />
                <button type="button" class="btn btn-sm" id="inPassToggle" title="Show / Hide Password" aria-label="Show password" style="padding:8px 10px;">👁</button>
              </div>
            </div>
            <button type="submit" class="btn btn-accent" id="inContinueBtn" style="width:100%;justify-content:center;" disabled>Continue</button>
          </form>
        </div>

        <div id="inLiveBox" style="display:none;margin-top:12px;">
          <div class="badge badge-amber" id="inStatusBadge">SETUP_IN_PROGRESS</div>
          <p class="muted" id="inStatusText" style="margin:8px 0 12px;">Connecting to secure.indeed.com/auth...</p>
          <div id="inRelayWrap" style="display:none;padding:12px;border-radius:10px;border:1px solid #2557a7;background:rgba(37,87,167,0.06);">
            <div id="inRelayLabel" style="font-weight:700;margin-bottom:6px;">Enter Indeed Email Verification Code</div>
            <div style="display:flex;gap:8px;">
              <input id="inRelayInput" placeholder="Enter 6-digit code..." style="flex:1;" />
              <button type="button" class="btn btn-accent btn-sm" id="inRelaySubmit">Submit</button>
            </div>
          </div>
          <div class="actions" style="justify-content:flex-end;margin-top:12px;">
            <button type="button" class="btn" id="inCloseLive">Close</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    backdrop.querySelector('#inCloseBtn').addEventListener('click', cleanup);
    backdrop.querySelector('#inCloseLive').addEventListener('click', cleanup);

    const emailEl = backdrop.querySelector('#inEmail');
    const passEl = backdrop.querySelector('#inPass');
    const inPassToggle = backdrop.querySelector('#inPassToggle');
    inPassToggle.addEventListener('click', () => {
      const show = passEl.type === 'password';
      passEl.type = show ? 'text' : 'password';
      inPassToggle.textContent = show ? '🙈' : '👁';
    });
    const passWrap = backdrop.querySelector('#inPassWrap');
    const contBtn = backdrop.querySelector('#inContinueBtn');
    const inModeBtns = backdrop.querySelectorAll('[data-inmode]');
    let inMode = 'CONNECT_EXISTING_ACCOUNT';

    const syncBtn = () => {
      contBtn.disabled = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailEl.value.trim());
    };
    const applyInMode = (nextMode) => {
      inMode = nextMode;
      const isExisting = inMode === 'CONNECT_EXISTING_ACCOUNT';
      inModeBtns.forEach((b) => b.classList.toggle('btn-accent', b.dataset.inmode === inMode));
      backdrop.querySelector('#inModalTitle').textContent = isExisting ? 'Connect existing Indeed account' : 'Ready to take the next step?';
      passWrap.style.display = isExisting ? 'block' : 'none';
      syncBtn();
    };
    inModeBtns.forEach((b) => b.addEventListener('click', () => applyInMode(b.dataset.inmode)));
    applyInMode('CONNECT_EXISTING_ACCOUNT');
    emailEl.addEventListener('input', syncBtn);
    syncBtn();

    let relayBound = true;
    if (!relayBound) activeSessionId = null;
    backdrop.querySelector('#inRelaySubmit').addEventListener('click', async () => {
      const val = backdrop.querySelector('#inRelayInput').value.trim();
      if (!val || !activeSessionId) return;
      await this.api(`/api/portal-setup/${encodeURIComponent(activeSessionId)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: val }),
      });
      backdrop.querySelector('#inRelayInput').value = '';
      backdrop.querySelector('#inRelayWrap').style.display = 'none';
      backdrop.querySelector('#inStatusText').textContent = 'Code submitted! Verifying Indeed session...';
    });

    backdrop.querySelector('#inStage1Form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (contBtn.disabled) return;
      const errBanner = backdrop.querySelector('#inErrorBanner');
      errBanner.style.display = 'none';
      errBanner.textContent = '';
      try {
        const res = await this.api('/api/portal-setup/indeed/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateId: candidateId || undefined,
            lockedFullName: candidateName || undefined,
            portalEmail: emailEl.value.trim(),
            portalPassword: inMode === 'CONNECT_EXISTING_ACCOUNT' ? passEl.value : undefined,
            mode: inMode,
          }),
        });
        activeSessionId = res.sessionId;
        backdrop.querySelector('#inStage1Wrap').style.display = 'none';
        backdrop.querySelector('#inLiveBox').style.display = 'block';

        pollTimer = setInterval(async () => {
          try {
            const st = await this.api(`/api/portal-setup/${encodeURIComponent(activeSessionId)}/status`);
            backdrop.querySelector('#inStatusBadge').textContent = st.status;
            if (st.status === 'OTP_RELAY_PENDING' && st.prompt) {
              backdrop.querySelector('#inRelayLabel').textContent = st.prompt.label;
              backdrop.querySelector('#inRelayWrap').style.display = 'block';
              backdrop.querySelector('#inStatusText').textContent = `Waiting for input (${st.prompt.expiresInSec}s timeout)...`;
            } else if (st.status === 'ACTIVE') {
              clearInterval(pollTimer);
              this.showToast('Indeed Stage 1 connected! Opening Stage 2 Profile...');
              cleanup();
              this.openIndeedProfileEditor({ candidateId: st.candidateId || candidateId, onDone });
            } else if (st.status === 'SETUP_FAILED') {
              clearInterval(pollTimer);
              backdrop.querySelector('#inStatusBadge').className = 'badge badge-rose';
              backdrop.querySelector('#inStatusText').textContent = st.error || 'Setup failed';
            }
          } catch (_) {}
        }, 1500);
      } catch (err) {
        const rawMsg = err?.message || 'Failed to start Indeed setup';
        const displayMsg = /failed to fetch|networkerror|load failed/i.test(rawMsg)
          ? 'API Gateway unreachable on /api/portal-setup/indeed/start — verify docker container is running'
          : rawMsg;
        errBanner.textContent = displayMsg;
        errBanner.style.display = 'block';
        this.showToast(displayMsg);
      }
    });
  },
  openIndeedProfileEditor({ candidateId, candidate = {}, savedProfile = null, onDone }) {
    const base = savedProfile || {};
    const nameParts = String(candidate.locked_full_name || 'Candidate').trim().split(/\s+/);
    const state = {
      contact: {
        firstName: nameParts[0] || '',
        surname: nameParts.slice(1).join(' ') || '',
        countryCode: '+91',
        phone: candidate.phone || '',
        showPhoneOnIndeed: true,
        country: 'India',
        streetAddress: '',
        location: candidate.current_location || 'Bengaluru',
        area: '',
        postalCode: '',
        ...(base.contact || {}),
      },
      sourcingStatus: base.sourcingStatus || 'OPT_IN',
      preferences: {
        jobTitles: [...(candidate.target_roles || [])].slice(0, 10),
        minBasePay: '',
        payPeriod: 'per year',
        commute: '',
        remote: 'Hybrid work',
        jobTypes: ['Permanent'],
        workScheduleDays: 'Monday to Friday',
        workScheduleShift: 'Morning shift',
        relocation: 'Willing to relocate anywhere',
        availableImmediately: true,
        ...(base.preferences || {}),
      },
    };

    let activeTab = 'resume';
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const close = () => backdrop.remove();

    const openSub = (title, bodyHtml, onSave) => {
      const sub = document.createElement('div');
      sub.className = 'modal-backdrop';
      sub.style.zIndex = '80';
      sub.innerHTML = `
        <div class="modal-card" style="max-width:560px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <h3 style="font-size:16px;font-weight:700;margin:0;">${this.escapeHtml(title)}</h3>
            <button type="button" class="btn btn-sm" id="inSubClose">Cancel</button>
          </div>
          <form id="inSubForm">${bodyHtml}
            <div class="actions" style="justify-content:flex-end;margin-top:14px;">
              <button type="button" class="btn" id="inSubCancel">Cancel</button>
              <button type="submit" class="btn btn-accent">Save</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(sub);
      const closeSub = () => sub.remove();
      sub.querySelector('#inSubClose').addEventListener('click', closeSub);
      sub.querySelector('#inSubCancel').addEventListener('click', closeSub);
      sub.querySelector('#inSubForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const ok = await onSave(sub);
        if (ok !== false) { closeSub(); render(); }
      });
      return sub;
    };

    const render = () => {
      const fullName = `${state.contact.firstName} ${state.contact.surname}`.trim() || candidate.locked_full_name || 'Candidate';
      backdrop.innerHTML = `
        <div class="modal-card" style="max-width:860px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:10px;">
            <span style="font-size:18px;font-weight:900;color:#2557a7;">indeed <span class="muted" style="font-size:13px;font-weight:600;">Profile (Stage 2)</span></span>
            <div class="actions">
              <button type="button" class="btn btn-accent btn-sm" id="inSaveProfileBtn">Save &amp; Sync to Indeed</button>
              <button type="button" class="btn btn-sm" id="inProfClose">Close</button>
            </div>
          </div>

          <div class="nk-sec-card" style="margin-bottom:14px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
              <div>
                <h3 style="font-size:18px;font-weight:800;margin-bottom:4px;">${this.escapeHtml(fullName)}</h3>
                <div class="muted" style="font-size:12.5px;">${this.escapeHtml(state.contact.location || '-')} &middot; ${this.escapeHtml(state.contact.phone || 'No phone')} &middot; ${this.escapeHtml(candidate.email || '')}</div>
              </div>
              <div class="actions">
                <button type="button" class="btn btn-sm" id="inEditContactBtn">Edit Contact</button>
                <button type="button" class="btn btn-sm" id="inPrivacyBtn">Sourcing status: ${state.sourcingStatus === 'OPT_IN' ? 'Employers can find you' : "Employers can't find you"}</button>
              </div>
            </div>
          </div>

          <div style="display:flex;gap:8px;border-bottom:1px solid rgba(120,95,70,0.2);padding-bottom:10px;margin-bottom:14px;">
            <button type="button" class="btn btn-sm ${activeTab === 'resume' ? 'btn-accent' : ''}" id="inTabResume">Resume (1 of 2)</button>
            <button type="button" class="btn btn-sm ${activeTab === 'prefs' ? 'btn-accent' : ''}" id="inTabPrefs">Preferences (2 of 2)</button>
          </div>

          ${activeTab === 'resume' ? `
            <div class="nk-sec-card">
              <div class="nk-sec-head">
                <h3>Master CV Resume</h3>
                <div class="actions">
                  ${candidate.base_cv_html ? `<a class="btn btn-sm" href="/api/cv/download/${encodeURIComponent(candidateId)}" style="text-decoration:none;">Download</a>` : ''}
                  <button type="button" class="btn btn-sm" id="inReplaceCvBtn">Replace file</button>
                </div>
              </div>
              <div class="muted" style="font-size:12.5px;margin-bottom:10px;">${candidate.base_cv_html ? 'Master_CV.pdf ready for Indeed profile sync.' : 'Build Master CV in AI CV Studio to preview PDF here.'}</div>
              ${candidate.base_cv_html ? `<iframe id="inCvPreviewFrame" style="width:100%;height:340px;border:1px solid #e2e8f0;border-radius:10px;background:#fff;"></iframe>` : ''}
              <input type="file" id="inReplaceCvInput" accept=".pdf,.doc,.docx" style="display:none;" />
            </div>
          ` : `
            <div style="margin-bottom:8px;font-size:12px;font-weight:700;color:var(--ink-muted);">Employers can't see these preferences.</div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Job titles (Max 10)</h3><button type="button" class="nk-link-btn" id="inAddJobTitleBtn">Add job title</button></div>
              <div class="nk-chip-list">${state.preferences.jobTitles.length ? state.preferences.jobTitles.map((t) => `<span class="nk-chip">${this.escapeHtml(t)}</span>`).join('') : '<span class="muted">No job titles added</span>'}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Minimum base pay</h3><button type="button" class="nk-link-btn" id="inEditPayBtn">Edit minimum base pay</button></div>
              <div class="muted" style="font-size:13px;">${state.preferences.minBasePay ? `${this.escapeHtml(state.preferences.minBasePay)} ${this.escapeHtml(state.preferences.payPeriod)}` : 'Not set'}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Remote</h3><button type="button" class="nk-link-btn" id="inEditRemoteBtn">Edit remote preference</button></div>
              <div class="muted" style="font-size:13px;">${this.escapeHtml(state.preferences.remote || 'Hybrid work')}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Job types</h3><button type="button" class="nk-link-btn" id="inEditJobTypeBtn">Edit job types</button></div>
              <div class="muted" style="font-size:13px;">${(state.preferences.jobTypes || []).map((j) => this.escapeHtml(j)).join(', ') || 'Permanent'}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Work schedule</h3><button type="button" class="nk-link-btn" id="inEditSchedBtn">Edit work schedule</button></div>
              <div class="muted" style="font-size:13px;">Days: ${this.escapeHtml(state.preferences.workScheduleDays)} &middot; Shifts: ${this.escapeHtml(state.preferences.workScheduleShift)}</div>
            </div>

            <div style="margin:12px 0 8px;font-size:12px;font-weight:700;color:var(--ink-muted);">Employers can see these preferences.</div>
            <div class="nk-sec-card">
              <div class="nk-sec-head"><h3>Relocation</h3><button type="button" class="nk-link-btn" id="inEditRelocBtn">Edit relocation</button></div>
              <div class="muted" style="font-size:13px;">${this.escapeHtml(state.preferences.relocation)}</div>
            </div>
            <div class="nk-sec-card">
              <div class="nk-sec-head">
                <div>
                  <h3 style="margin-bottom:2px;">I am available to start immediately</h3>
                  <div class="muted" style="font-size:12px;">Let employers know that you can begin working straight away.</div>
                </div>
                <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-weight:700;">
                  <input type="checkbox" role="switch" id="inAvailSwitch" ${state.preferences.availableImmediately ? 'checked' : ''} />
                  <span>${state.preferences.availableImmediately ? 'ON' : 'OFF'}</span>
                </label>
              </div>
            </div>
          `}
        </div>
      `;

      if (activeTab === 'resume' && candidate.base_cv_html) {
        backdrop.querySelector('#inCvPreviewFrame').srcdoc = candidate.base_cv_html;
      }

      backdrop.querySelector('#inProfClose').addEventListener('click', close);
      backdrop.querySelector('#inTabResume').addEventListener('click', () => { activeTab = 'resume'; render(); });
      backdrop.querySelector('#inTabPrefs').addEventListener('click', () => { activeTab = 'prefs'; render(); });

      backdrop.querySelector('#inEditContactBtn').addEventListener('click', () => {
        const c = state.contact;
        openSub('Contact information', `
          <p class="muted" style="margin-bottom:10px;">Fields marked with (*) are required.</p>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>First name *</label><input id="icFirst" value="${this.escapeHtml(c.firstName)}" required /></div>
            <div class="field"><label>Surname *</label><input id="icLast" value="${this.escapeHtml(c.surname)}" required /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Country code</label><select id="icCC"><option ${c.countryCode === '+91' ? 'selected' : ''}>+91 (India)</option><option ${c.countryCode === '+1' ? 'selected' : ''}>+1 (US)</option></select></div>
            <div class="field"><label>Phone</label><input id="icPhone" value="${this.escapeHtml(c.phone || '')}" /></div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:8px;margin-bottom:10px;font-weight:500;"><input type="checkbox" id="icShowPh" ${c.showPhoneOnIndeed ? 'checked' : ''} /> Show my number on Indeed</label>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Country</label><select id="icCountry"><option>India</option><option>United States</option><option>United Kingdom</option></select></div>
            <div class="field"><label>Location *</label><input id="icLoc" value="${this.escapeHtml(c.location || '')}" required /></div>
          </div>
          <div class="grid-2" style="margin-bottom:0;">
            <div class="field"><label>Area</label><input id="icArea" value="${this.escapeHtml(c.area || '')}" /></div>
            <div class="field"><label>Postal code</label><input id="icPin" value="${this.escapeHtml(c.postalCode || '')}" /></div>
          </div>
        `, (s) => {
          state.contact = {
            ...c,
            firstName: s.querySelector('#icFirst').value.trim(),
            surname: s.querySelector('#icLast').value.trim(),
            phone: s.querySelector('#icPhone').value.trim(),
            showPhoneOnIndeed: s.querySelector('#icShowPh').checked,
            country: s.querySelector('#icCountry').value,
            location: s.querySelector('#icLoc').value.trim(),
            area: s.querySelector('#icArea').value.trim(),
            postalCode: s.querySelector('#icPin').value.trim(),
          };
        });
      });

      backdrop.querySelector('#inPrivacyBtn').addEventListener('click', () => {
        openSub('Profile settings', `
          <div class="field">
            <label style="display:flex;align-items:center;gap:8px;font-weight:600;margin-bottom:8px;"><input type="radio" name="inPriv" value="OPT_IN" ${state.sourcingStatus === 'OPT_IN' ? 'checked' : ''} /> Employers can find you</label>
            <label style="display:flex;align-items:center;gap:8px;font-weight:600;"><input type="radio" name="inPriv" value="OPT_OUT" ${state.sourcingStatus === 'OPT_OUT' ? 'checked' : ''} /> Employers can't find you</label>
          </div>
        `, (s) => {
          state.sourcingStatus = s.querySelector('input[name="inPriv"]:checked')?.value || 'OPT_IN';
        });
      });

      if (activeTab === 'resume') {
        backdrop.querySelector('#inReplaceCvBtn').addEventListener('click', () => backdrop.querySelector('#inReplaceCvInput').click());
      } else {
        backdrop.querySelector('#inAddJobTitleBtn').addEventListener('click', () => {
          const titles = [...state.preferences.jobTitles];
          const sub = openSub('Add desired job titles', `
            <p class="muted" style="margin-bottom:8px;">Add up to 10 job titles</p>
            <div id="inJtChips" class="nk-chip-list" style="margin-bottom:10px;"></div>
            <div style="display:flex;gap:8px;">
              <input id="inJtInput" placeholder="Start typing for suggested job titles" style="flex:1;" />
              <button type="button" class="btn btn-sm" id="inJtAdd">Add</button>
            </div>
          `, () => {
            state.preferences.jobTitles = titles;
          });
          const drawJt = () => {
            sub.querySelector('#inJtChips').innerHTML = titles.map((t, i) => `<span class="nk-chip">${this.escapeHtml(t)} <a href="#" data-rm-jt="${i}" style="color:#be123c;text-decoration:none;font-weight:700;">&times;</a></span>`).join('');
            sub.querySelectorAll('[data-rm-jt]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); titles.splice(Number(a.dataset.rmJt), 1); drawJt(); }));
          };
          drawJt();
          sub.querySelector('#inJtAdd').addEventListener('click', () => {
            const v = sub.querySelector('#inJtInput').value.trim();
            if (!v) return;
            if (titles.length >= 10) return this.showToast('Max 10 desired job titles allowed');
            if (!titles.includes(v)) { titles.push(v); sub.querySelector('#inJtInput').value = ''; drawJt(); }
          });
        });

        backdrop.querySelector('#inEditPayBtn').addEventListener('click', () => {
          openSub('Edit pay preference', `
            <div class="grid-2" style="margin-bottom:0;">
              <div class="field"><label>Minimum base pay *</label><input id="ipPay" value="${this.escapeHtml(state.preferences.minBasePay || '')}" placeholder="e.g. 6,00,000" required /></div>
              <div class="field"><label>Pay period</label><select id="ipPer"><option ${state.preferences.payPeriod === 'per year' ? 'selected' : ''}>per year</option><option ${state.preferences.payPeriod === 'per month' ? 'selected' : ''}>per month</option><option ${state.preferences.payPeriod === 'per hour' ? 'selected' : ''}>per hour</option></select></div>
            </div>
          `, (s) => {
            state.preferences.minBasePay = s.querySelector('#ipPay').value.trim();
            state.preferences.payPeriod = s.querySelector('#ipPer').value;
          });
        });

        backdrop.querySelector('#inEditRemoteBtn').addEventListener('click', () => {
          openSub('Remote preference', `
            <div class="field"><label>Work setting</label><select id="ipRem"><option>Remote</option><option>Hybrid work</option><option>In-person</option></select></div>
          `, (s) => { state.preferences.remote = s.querySelector('#ipRem').value; });
        });

        backdrop.querySelector('#inEditJobTypeBtn').addEventListener('click', () => {
          const cur = new Set(state.preferences.jobTypes || []);
          openSub('Job types', `
            <div class="chip-grid">
              ${['Permanent', 'Full-time', 'Fresher', 'Internship', 'Contractual / Temporary', 'Part-time'].map((j) => `<label class="chip-check"><input type="checkbox" name="ipJT" value="${j}" ${cur.has(j) ? 'checked' : ''} /> ${j}</label>`).join('')}
            </div>
          `, (s) => { state.preferences.jobTypes = Array.from(s.querySelectorAll('input[name="ipJT"]:checked')).map((c) => c.value); });
        });

        backdrop.querySelector('#inEditSchedBtn').addEventListener('click', () => {
          openSub('Work schedule', `
            <div class="grid-2" style="margin-bottom:0;">
              <div class="field"><label>Days</label><select id="ipDays"><option>Monday to Friday</option><option>Weekend availability</option></select></div>
              <div class="field"><label>Shifts</label><select id="ipShift"><option>Morning shift</option><option>Day shift</option><option>Night shift</option><option>Rotational shift</option></select></div>
            </div>
          `, (s) => {
            state.preferences.workScheduleDays = s.querySelector('#ipDays').value;
            state.preferences.workScheduleShift = s.querySelector('#ipShift').value;
          });
        });

        backdrop.querySelector('#inEditRelocBtn').addEventListener('click', () => {
          openSub('Relocation', `
            <div class="field"><label>Relocation preference</label><select id="ipRel"><option>Willing to relocate anywhere</option><option>Willing to relocate to specific places</option><option>Not willing to relocate</option></select></div>
          `, (s) => { state.preferences.relocation = s.querySelector('#ipRel').value; });
        });

        backdrop.querySelector('#inAvailSwitch').addEventListener('change', (e) => {
          state.preferences.availableImmediately = e.target.checked;
          render();
        });
      }

      backdrop.querySelector('#inSaveProfileBtn').addEventListener('click', async () => {
        try {
          await this.api('/api/portal-setup/indeed/profile-save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ candidateId, indeedProfile: state }),
          });
          this.showToast('Indeed Stage 2 Profile saved & queued for sync!');
          if (typeof onDone === 'function') onDone();
          close();
        } catch (err) {
          this.showToast(err.message);
        }
      });
    };

    document.body.appendChild(backdrop);
    render();
  },
};
