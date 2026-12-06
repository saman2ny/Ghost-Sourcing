"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderCvHtml = renderCvHtml;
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
function renderCvHtml(params) {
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
    h1 {
      font-size: 22pt;
      font-weight: 800;
      letter-spacing: -0.4px;
      color: #0f172a;
      margin-bottom: 4px;
    }
    .headline {
      font-size: 11pt;
      font-weight: 600;
      color: #c2410c;
      margin-bottom: 6px;
    }
    .meta {
      font-size: 9.5pt;
      color: #475569;
      font-weight: 500;
    }
    section { margin-bottom: 16px; }
    h2 {
      font-size: 10pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: #0f172a;
      border-left: 3px solid #c2410c;
      padding-left: 8px;
      margin-bottom: 10px;
    }
    .summary-text {
      font-size: 10pt;
      color: #334155;
      line-height: 1.58;
      padding-left: 11px;
    }
    .skills-wrap {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding-left: 11px;
    }
    .skill-pill {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 5px;
      background: #fff7ed;
      border: 1px solid #fed7aa;
      font-size: 9pt;
      font-weight: 600;
      color: #9a3412;
    }
    .project-item {
      margin-bottom: 12px;
      padding: 10px 14px;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      background: #ffffff;
    }
    .project-title {
      font-size: 10.5pt;
      font-weight: 700;
      color: #0f172a;
      margin-bottom: 5px;
    }
    ul { padding-left: 18px; }
    li { margin-bottom: 3px; color: #334155; }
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