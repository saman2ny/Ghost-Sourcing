'use strict';

/**
 * Local ATS resume HTML injection, plain-text extraction, and Playwright PDF rendering.
 * Renders PDFs to /tmp, reads the buffer, and deletes the temp file immediately.
 */

const fs = require('fs');
const path = require('path');
const { CONFIG } = require('./config');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Extracts readable plain text from stored HTML CV so Groq can read the candidate's initial CV.
 */
function extractPlainTextFromHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Populates an ATS HTML template (containing {{PLACEHOLDERS}}) with tailored JD content.
 */
function buildTailoredHtml(candidate, tailored) {
  let template =
    candidate.base_cv_html && candidate.base_cv_html.includes('{{HEADLINE}}')
      ? candidate.base_cv_html
      : null;

  if (!template && fs.existsSync(CONFIG.defaultCvTemplatePath)) {
    template = fs.readFileSync(CONFIG.defaultCvTemplatePath, 'utf8');
  }
  if (!template) {
    throw new Error('No base_cv_html template with placeholders available.');
  }

  const skillsHtml = tailored.orderedSkills.map(escapeHtml).join(' &bull; ');

  const projectsHtml = tailored.tailoredProjects
    .map((proj) => {
      const bullets = (Array.isArray(proj.bullets) ? proj.bullets : [])
        .map((b) => `<li>${escapeHtml(b)}</li>`)
        .join('');
      return `<div class="project-item"><div class="project-title">${escapeHtml(proj.title)}</div><ul>${bullets}</ul></div>`;
    })
    .join('');

  return template
    .replace(/\{\{FULL_NAME\}\}/g, escapeHtml(candidate.full_name))
    .replace(/\{\{EMAIL\}\}/g, escapeHtml(candidate.email))
    .replace(/\{\{LOCATION\}\}/g, escapeHtml(candidate.current_location || ''))
    .replace(/\{\{HEADLINE\}\}/g, escapeHtml(tailored.tailoredHeadline))
    .replace(/\{\{SUMMARY\}\}/g, escapeHtml(tailored.tailoredSummary))
    .replace(/\{\{SKILLS\}\}/g, skillsHtml)
    .replace(/\{\{PROJECTS\}\}/g, projectsHtml);
}

/**
 * Renders HTML to an A4 PDF in /tmp using the active Playwright context and cleans up immediately.
 */
async function renderTailoredPdfBuffer(context, htmlContent, candidateId, naukriJobId) {
  const safeId = `${candidateId}_${naukriJobId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  const tmpPdfPath = path.join('/tmp', `cv_${safeId}_${Date.now()}.pdf`);
  const pdfPage = await context.newPage();

  try {
    await pdfPage.setContent(htmlContent, { waitUntil: 'load' });
    await pdfPage.pdf({
      path: tmpPdfPath,
      format: 'A4',
      printBackground: true,
      margin: { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
    });
    return fs.readFileSync(tmpPdfPath);
  } finally {
    await pdfPage.close().catch(() => {});
    if (fs.existsSync(tmpPdfPath)) {
      fs.unlinkSync(tmpPdfPath);
    }
  }
}

module.exports = { extractPlainTextFromHtml, buildTailoredHtml, renderTailoredPdfBuffer };
