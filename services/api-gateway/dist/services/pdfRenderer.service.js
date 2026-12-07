"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderCvHtml = renderCvHtml;
exports.swapCvTemplateStyle = swapCvTemplateStyle;
exports.renderHtmlToPdfBuffer = renderHtmlToPdfBuffer;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const playwright_1 = require("playwright");
function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
const TEMPLATE_STYLES = {
    'modern-tech': `
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 10pt;
      line-height: 1.5;
      color: #1e293b;
      background: #ffffff;
      padding: 20px 24px;
      max-width: 820px;
      margin: 0 auto;
    }
    header {
      background: #f8fafc;
      border-left: 5px solid #c2410c;
      border-radius: 6px;
      padding: 16px 20px;
      margin-bottom: 18px;
    }
    h1 { font-size: 22pt; font-weight: 800; letter-spacing: -0.4px; color: #0f172a; margin-bottom: 4px; }
    .headline { font-size: 11pt; font-weight: 600; color: #c2410c; margin-bottom: 6px; }
    .meta { font-size: 9.5pt; color: #475569; font-weight: 500; }
    section { margin-bottom: 16px; }
    h2 {
      font-size: 10pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;
      color: #0f172a; border-left: 3px solid #c2410c; padding-left: 8px; margin-bottom: 10px;
    }
    .summary-text { font-size: 10pt; color: #334155; line-height: 1.58; padding-left: 11px; }
    .skills-wrap { display: flex; flex-wrap: wrap; gap: 6px; padding-left: 11px; }
    .skill-pill {
      display: inline-block; padding: 4px 10px; border-radius: 5px;
      background: #fff7ed; border: 1px solid #fed7aa; font-size: 9pt; font-weight: 600; color: #9a3412;
    }
    .project-item {
      margin-bottom: 12px; padding: 10px 14px; border: 1px solid #e2e8f0;
      border-radius: 6px; background: #ffffff;
    }
    .project-title { font-size: 10.5pt; font-weight: 700; color: #0f172a; margin-bottom: 5px; }
    ul { padding-left: 18px; }
    li { margin-bottom: 3px; color: #334155; }
  `,
    'classic-ats': `
    body {
      font-family: "Georgia", "Times New Roman", serif;
      font-size: 10pt;
      line-height: 1.48;
      color: #111111;
      background: #ffffff;
      padding: 18px 24px;
      max-width: 820px;
      margin: 0 auto;
    }
    header {
      text-align: center;
      border-bottom: 2px solid #111111;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    h1 { font-size: 21pt; font-weight: 700; color: #000000; margin-bottom: 4px; letter-spacing: 0.3px; }
    .headline { font-size: 10.5pt; font-weight: 600; color: #222222; margin-bottom: 4px; }
    .meta { font-size: 9.5pt; color: #333333; }
    section { margin-bottom: 14px; }
    h2 {
      font-size: 10pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px;
      color: #000000; border-bottom: 1px solid #444444; padding-bottom: 3px; margin-bottom: 8px;
    }
    .summary-text { font-size: 10pt; color: #111111; line-height: 1.52; }
    .skills-wrap { display: flex; flex-wrap: wrap; gap: 4px 12px; }
    .skill-pill {
      display: inline-block; font-size: 9.5pt; font-weight: 600; color: #111111;
    }
    .skill-pill:not(:last-child)::after { content: " •"; color: #666666; margin-left: 10px; }
    .project-item { margin-bottom: 10px; }
    .project-title { font-size: 10.5pt; font-weight: 700; color: #000000; margin-bottom: 3px; }
    ul { padding-left: 18px; }
    li { margin-bottom: 2px; color: #111111; }
  `,
    'executive-minimal': `
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 9.5pt;
      line-height: 1.44;
      color: #1e293b;
      background: #ffffff;
      padding: 18px 22px;
      max-width: 820px;
      margin: 0 auto;
    }
    header {
      background: #0f172a;
      color: #f8fafc;
      padding: 16px 20px;
      border-radius: 4px;
      margin-bottom: 14px;
    }
    h1 { font-size: 20pt; font-weight: 700; letter-spacing: -0.3px; color: #ffffff; margin-bottom: 3px; }
    .headline { font-size: 10.5pt; font-weight: 500; color: #cbd5e1; margin-bottom: 5px; }
    .meta { font-size: 9pt; color: #94a3b8; }
    section { margin-bottom: 13px; }
    h2 {
      font-size: 9.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1.1px;
      color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-bottom: 8px;
    }
    .summary-text { font-size: 9.5pt; color: #334155; line-height: 1.5; }
    .skills-wrap { display: flex; flex-wrap: wrap; gap: 5px; }
    .skill-pill {
      display: inline-block; padding: 3px 8px; border-radius: 3px;
      background: #f1f5f9; border: 1px solid #cbd5e1; font-size: 8.5pt; font-weight: 600; color: #0f172a;
    }
    .project-item {
      margin-bottom: 9px; padding-left: 10px; border-left: 2px solid #94a3b8;
    }
    .project-title { font-size: 10pt; font-weight: 700; color: #0f172a; margin-bottom: 3px; }
    ul { padding-left: 16px; }
    li { margin-bottom: 2px; color: #334155; }
  `,
    'two-column': `
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 9.5pt;
      line-height: 1.46;
      color: #1e293b;
      background: #ffffff;
      padding: 16px 20px;
      max-width: 820px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: 225px 1fr;
      grid-template-rows: auto auto 1fr;
      column-gap: 20px;
      row-gap: 14px;
      align-items: start;
    }
    header {
      grid-column: 1;
      grid-row: 1;
      background: #1e293b;
      color: #ffffff;
      padding: 16px;
      border-radius: 6px;
    }
    h1 { font-size: 17pt; font-weight: 800; color: #ffffff; margin-bottom: 4px; line-height: 1.2; }
    .headline { font-size: 9.5pt; font-weight: 600; color: #fdba74; margin-bottom: 8px; }
    .meta { font-size: 8.5pt; color: #cbd5e1; word-break: break-word; }
    section:nth-of-type(1) { grid-column: 2; grid-row: 1; }
    section:nth-of-type(2) {
      grid-column: 1;
      grid-row: 2 / span 2;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 14px;
    }
    section:nth-of-type(3) { grid-column: 2; grid-row: 2 / span 2; }
    h2 {
      font-size: 9.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.9px;
      color: #0f172a; border-bottom: 2px solid #c2410c; padding-bottom: 4px; margin-bottom: 8px;
    }
    .summary-text { font-size: 9.5pt; color: #334155; line-height: 1.52; }
    .skills-wrap { display: flex; flex-wrap: wrap; gap: 5px; }
    .skill-pill {
      display: inline-block; padding: 3px 8px; border-radius: 4px;
      background: #ffffff; border: 1px solid #cbd5e1; font-size: 8.5pt; font-weight: 600; color: #0f172a;
    }
    .project-item { margin-bottom: 11px; padding-bottom: 9px; border-bottom: 1px solid #e2e8f0; }
    .project-title { font-size: 10pt; font-weight: 700; color: #0f172a; margin-bottom: 4px; }
    ul { padding-left: 16px; }
    li { margin-bottom: 2px; color: #334155; }
  `,
    'clean-emerald': `
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 10pt;
      line-height: 1.5;
      color: #1f2937;
      background: #ffffff;
      padding: 20px 24px;
      max-width: 820px;
      margin: 0 auto;
    }
    header {
      border-top: 5px solid #059669;
      padding: 14px 0 12px;
      border-bottom: 1px solid #d1fae5;
      margin-bottom: 16px;
    }
    h1 { font-size: 22pt; font-weight: 800; color: #064e3b; margin-bottom: 4px; }
    .headline { font-size: 11pt; font-weight: 600; color: #059669; margin-bottom: 5px; }
    .meta { font-size: 9.5pt; color: #4b5563; }
    section { margin-bottom: 15px; }
    h2 {
      font-size: 9.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;
      color: #065f46; margin-bottom: 8px;
    }
    .summary-text { font-size: 10pt; color: #374151; line-height: 1.55; }
    .skills-wrap { display: flex; flex-wrap: wrap; gap: 6px; }
    .skill-pill {
      display: inline-block; padding: 4px 10px; border-radius: 999px;
      background: #ecfdf5; border: 1px solid #a7f3d0; font-size: 8.8pt; font-weight: 600; color: #065f46;
    }
    .project-item { margin-bottom: 11px; padding: 10px 14px; border-left: 3px solid #10b981; background: #f9fafb; }
    .project-title { font-size: 10.5pt; font-weight: 700; color: #111827; margin-bottom: 4px; }
    ul { padding-left: 18px; }
    li { margin-bottom: 3px; color: #374151; }
  `,
    'compact-grid': `
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, Helvetica, sans-serif;
      font-size: 9pt;
      line-height: 1.4;
      color: #18181b;
      background: #ffffff;
      padding: 14px 18px;
      max-width: 820px;
      margin: 0 auto;
    }
    header {
      display: flex;
      flex-direction: column;
      border-bottom: 2px solid #27272a;
      padding-bottom: 8px;
      margin-bottom: 12px;
    }
    h1 { font-size: 18pt; font-weight: 800; color: #09090b; margin-bottom: 2px; }
    .headline { font-size: 10pt; font-weight: 600; color: #3f3f46; margin-bottom: 2px; }
    .meta { font-size: 8.5pt; color: #52525b; }
    section { margin-bottom: 11px; }
    h2 {
      font-size: 9pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.8px;
      color: #18181b; background: #f4f4f5; padding: 3px 8px; border-radius: 3px; margin-bottom: 7px;
    }
    .summary-text { font-size: 9pt; color: #27272a; line-height: 1.45; }
    .skills-wrap { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 10px; }
    .skill-pill {
      display: block; font-size: 8.5pt; font-weight: 600; color: #27272a;
      padding: 2px 0; border-bottom: 1px dashed #e4e4e7;
    }
    .project-item { margin-bottom: 8px; }
    .project-title { font-size: 9.5pt; font-weight: 700; color: #09090b; margin-bottom: 2px; }
    ul { padding-left: 16px; }
    li { margin-bottom: 2px; color: #27272a; }
  `,
};
function renderCvHtml(params) {
    const tpl = params.template && params.template in TEMPLATE_STYLES ? params.template : 'modern-tech';
    const skillsHtml = params.skills
        .map((s) => `<span class="skill-pill">${escapeHtml(s)}</span>`)
        .join('');
    const projectsHtml = params.projects
        .map((proj) => {
        const bullets = proj.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('');
        return `<div class="project-item"><div class="project-title">${escapeHtml(proj.title)}</div><ul>${bullets}</ul></div>`;
    })
        .join('');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    @page { size: A4; margin: 10mm 12mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    ${TEMPLATE_STYLES[tpl]}
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(params.fullName)}</h1>
    <div class="headline">${escapeHtml(params.headline)}</div>
    <div class="meta">${escapeHtml(params.email)} &nbsp;&bull;&nbsp; ${escapeHtml(params.location)}</div>
  </header>
  <section>
    <h2>Professional Summary</h2>
    <p class="summary-text">${escapeHtml(params.summary)}</p>
  </section>
  <section>
    <h2>Core Technical Skills</h2>
    <div class="skills-wrap">${skillsHtml}</div>
  </section>
  <section>
    <h2>Projects &amp; Experience</h2>
    ${projectsHtml}
  </section>
</body>
</html>`;
}
function swapCvTemplateStyle(existingHtml, template) {
    const tpl = template && template in TEMPLATE_STYLES ? template : 'modern-tech';
    const styleBlock = `<style>\n    @page { size: A4; margin: 10mm 12mm; }\n    * { box-sizing: border-box; margin: 0; padding: 0; }\n    ${TEMPLATE_STYLES[tpl]}\n  </style>`;
    if (/<style>[\s\S]*?<\/style>/i.test(existingHtml)) {
        return existingHtml.replace(/<style>[\s\S]*?<\/style>/i, styleBlock);
    }
    return existingHtml;
}
async function renderHtmlToPdfBuffer(html, jobId) {
    const safeJobId = jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const tmpPath = path_1.default.join('/tmp', `tailored_${safeJobId}.pdf`);
    const browser = await playwright_1.chromium.launch({ headless: true, args: ['--no-sandbox'] });
    try {
        const page = await browser.newPage();
        await page.setContent(html, { waitUntil: 'load' });
        await page.pdf({ path: tmpPath, format: 'A4', printBackground: true });
        return fs_1.default.readFileSync(tmpPath);
    }
    finally {
        await browser.close().catch(() => { });
        if (fs_1.default.existsSync(tmpPath)) {
            fs_1.default.unlinkSync(tmpPath);
        }
    }
}
//# sourceMappingURL=pdfRenderer.service.js.map