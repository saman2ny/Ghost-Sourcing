import { Router } from 'express';
import multer from 'multer';
import { SupabaseClient } from '@supabase/supabase-js';
import {
  AppEnv,
  CandidateRow,
  assertInstituteHasTokens,
  verifyCandidateNameMatch,
} from '@autoshortlist/shared-core';
import { AuthedRequest, SESSION_COOKIE_NAME } from '../middleware/auth';
import { extractCvText } from '../services/cvParser.service';
import { buildMasterCv, scoreExistingCv } from '../services/cvStudio.service';
import { renderCvHtml, renderHtmlToPdfBuffer } from '../services/pdfRenderer.service';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

export function createCvRoutes(env: AppEnv, supabase: SupabaseClient): Router {
  const router = Router();

  router.post('/score', upload.single('cvFile'), async (req: AuthedRequest, res) => {
    const candidateId = (req.body?.candidateId as string) || req.user?.candidate_id;
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const { data: candData, error: candErr } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', candidateId)
      .single();

    if (candErr || !candData) return res.status(404).json({ error: 'Candidate not found' });
    const candidate = candData as CandidateRow;
    if (candidate.name_mismatch_flag || candidate.auto_apply_paused) {
      return res.status(403).json({ error: 'CV edits are locked while paused or flagged for name mismatch' });
    }

    try {
      if (candidate.institute_id) {
        await assertInstituteHasTokens(supabase, candidate.institute_id);
      }

      const rawText = req.file
        ? await extractCvText(req.file.buffer, req.file.originalname, req.file.mimetype)
        : String(req.body?.cvText || '');

      if (!rawText) return res.status(400).json({ error: 'CV file or cvText is required' });

      if (candidate.tenant_type === 'INDIVIDUAL') {
        const match = verifyCandidateNameMatch(rawText, candidate.locked_full_name);
        if (!match.matched) {
          await supabase
            .from('candidates')
            .update({
              name_mismatch_flag: true,
              mismatch_detected_name: match.detectedHeaderLine,
              auto_apply_paused: true,
            })
            .eq('id', candidate.id);

          if (req.user?.role === 'INDIVIDUAL_USER') {
            await supabase.from('platform_users').update({ is_login_revoked: true }).eq('id', req.user.id);
            res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
          }

          return res.status(403).json({
            error: 'Uploaded CV name does not match locked_full_name.',
            detectedName: match.detectedHeaderLine,
          });
        }
      }

      const audit = await scoreExistingCv(env, rawText, candidate.target_roles, candidate.approved_keywords);

      if (candidate.institute_id) {
        await supabase.rpc('increment_institute_tokens', {
          p_institute_id: candidate.institute_id,
          p_tokens: audit.tokensUsed,
        });
      }

      await supabase
        .from('candidates')
        .update({
          existing_cv_score: audit.score,
          cv_rating_breakdown: audit.breakdown,
        })
        .eq('id', candidate.id);

      return res.json({ existingCvScore: audit.score, breakdown: audit.breakdown });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.post('/recook', upload.single('cvFile'), async (req: AuthedRequest, res) => {
    const candidateId = (req.body?.candidateId as string) || req.user?.candidate_id;
    let sourceCvText = String(req.body?.sourceCvText || '').trim();
    if (!sourceCvText && req.file) {
      sourceCvText = await extractCvText(req.file.buffer, req.file.originalname, req.file.mimetype);
    }
    if (!candidateId) {
      return res.status(400).json({ error: 'candidateId is required' });
    }

    const { data: candData, error: candErr } = await supabase
      .from('candidates')
      .select('*')
      .eq('id', candidateId)
      .single();

    if (candErr || !candData) return res.status(404).json({ error: 'Candidate not found' });
    const candidate = candData as CandidateRow;
    if (candidate.name_mismatch_flag || candidate.auto_apply_paused) {
      return res.status(403).json({ error: 'CV edits are locked while paused or flagged for name mismatch' });
    }

    const effectiveSource = sourceCvText || [
      `Target Roles: ${(candidate.target_roles || []).join(', ')}`,
      `Approved Skills: ${(candidate.approved_keywords || []).join(', ')}`,
      `Location: ${candidate.current_location || 'India'}`,
    ].join('\n');

    try {
      if (candidate.institute_id) {
        await assertInstituteHasTokens(supabase, candidate.institute_id);
      }

      const master = await buildMasterCv(env, candidate, effectiveSource);
      const masterHtml = renderCvHtml({
        fullName: candidate.locked_full_name,
        email: candidate.email || '',
        location: candidate.current_location || 'India',
        headline: master.headline,
        summary: master.summary,
        skills: master.orderedSkills,
        projects: master.projects,
      });

      const plainMasterText = [
        candidate.locked_full_name,
        master.headline,
        master.summary,
        `Skills: ${master.orderedSkills.join(', ')}`,
        ...master.projects.map((p) => `${p.title}\n${p.bullets.join('\n')}`),
      ].join('\n\n');

      // Score the generated Master CV with the exact same ATS auditor (no self-grading or hardcoded fallback)
      const masterAudit = await scoreExistingCv(
        env,
        plainMasterText,
        candidate.target_roles,
        candidate.approved_keywords
      );

      if (candidate.institute_id) {
        await supabase.rpc('increment_institute_tokens', {
          p_institute_id: candidate.institute_id,
          p_tokens: master.tokensUsed + masterAudit.tokensUsed,
        });
      }

      await supabase
        .from('candidates')
        .update({
          base_cv_html: masterHtml,
          master_cv_score: masterAudit.score,
        })
        .eq('id', candidate.id);

      return res.json({ masterCvScore: masterAudit.score, masterHtml, breakdown: masterAudit.breakdown });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  router.get('/download/:candidateId?', async (req: AuthedRequest, res) => {
    const candidateId = req.params.candidateId || req.user?.candidate_id;
    if (!candidateId) return res.status(400).json({ error: 'candidateId is required' });

    const { data: candData, error } = await supabase
      .from('candidates')
      .select('id, institute_id, locked_full_name, target_roles, base_cv_html')
      .eq('id', candidateId)
      .single();

    if (error || !candData) return res.status(404).json({ error: 'Candidate not found' });

    if (req.user?.role === 'INSTITUTE_ADMIN' && candData.institute_id !== req.user.institute_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (req.user?.role === 'INDIVIDUAL_USER' && candData.id !== req.user.candidate_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    if (!candData.base_cv_html) {
      return res.status(400).json({ error: 'Master CV has not been generated yet' });
    }

    try {
      const pdfBuffer = await renderHtmlToPdfBuffer(candData.base_cv_html, `master_${candData.id}`);
      const cleanToken = (val: string) =>
        val.trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      const safeName = cleanToken(String(candData.locked_full_name || 'Candidate'));
      const primaryDomain = Array.isArray(candData.target_roles) && candData.target_roles[0]
        ? String(candData.target_roles[0])
        : 'Resume';
      const safeDomain = cleanToken(primaryDomain);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}_${safeDomain}.pdf"`);
      return res.send(pdfBuffer);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
