/**
 * ============================================================================
 * Optional Done-For-You Concierge Add-On Routes (`concierge.routes.ts`)
 * ============================================================================
 * Strict isolation:
 * - `CONCIERGE_OPERATOR` can ONLY view/log against candidates assigned to them
 *   (`concierge_assignments.operator_user_id = req.user.id`); any access to an
 *   unassigned candidate or assignment returns HTTP 403.
 * - Candidates can view their own active Concierge status, accept/revoke
 *   explicit consent, and see weekly submitted-application counts.
 * - `FATHER_ADMIN` manages operator assignments (`POST /api/v1/concierge/assign`).
 * ============================================================================
 */

import { Router, RequestHandler } from 'express';
import { Pool } from 'pg';
import { AuthedRequest } from '../middleware/auth';
import { sanitizeText } from '../utils/jobSanitizer';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getPool(): Pool {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not configured');
  return new Pool({ connectionString: databaseUrl });
}

export function createConciergeRoutes(requireAuth: RequestHandler): Router {
  const router = Router();
  const pool = getPool();

  // 1. GET /api/v1/concierge/assignments
  //    - CONCIERGE_OPERATOR: strictly assigned candidates only
  //    - INDIVIDUAL_USER: own assignment status + weekly submitted count
  //    - FATHER_ADMIN: all assignments
  router.get('/assignments', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role;
      if (!userId || !role) return res.status(401).json({ error: 'Authentication required' });

      if (role === 'CONCIERGE_OPERATOR') {
        const rows = await pool.query(
          `SELECT a.*, u.email AS candidate_email,
                  (SELECT count(*)::int FROM concierge_activity_logs l
                   WHERE l.assignment_id = a.id AND l.created_at >= NOW() - INTERVAL '7 days') AS weekly_actions
           FROM concierge_assignments a
           JOIN platform_users u ON u.id = a.candidate_id
           WHERE a.operator_user_id = $1
           ORDER BY a.updated_at DESC`,
          [userId]
        );
        return res.json({ ok: true, role, assignments: rows.rows });
      }

      if (role === 'INDIVIDUAL_USER') {
        const rows = await pool.query(
          `SELECT a.id, a.status, a.alias_email, a.consent_accepted_at, a.consent_revoked_at,
                  a.daily_target_apps, a.updated_at,
                  (SELECT count(*)::int FROM concierge_activity_logs l
                   WHERE l.assignment_id = a.id AND l.created_at >= NOW() - INTERVAL '7 days') AS weekly_submitted
           FROM concierge_assignments a
           WHERE a.candidate_id = $1
           ORDER BY a.updated_at DESC
           LIMIT 5`,
          [userId]
        );
        return res.json({ ok: true, role, assignments: rows.rows });
      }

      if (role === 'FATHER_ADMIN') {
        const rows = await pool.query(
          `SELECT a.*, cu.email AS candidate_email, ou.email AS operator_email,
                  (SELECT count(*)::int FROM concierge_activity_logs l
                   WHERE l.assignment_id = a.id AND l.created_at >= NOW() - INTERVAL '7 days') AS weekly_actions
           FROM concierge_assignments a
           JOIN platform_users cu ON cu.id = a.candidate_id
           JOIN platform_users ou ON ou.id = a.operator_user_id
           ORDER BY a.updated_at DESC
           LIMIT 200`
        );
        return res.json({ ok: true, role, assignments: rows.rows });
      }

      return res.status(403).json({ error: 'Concierge access is restricted to assigned operators, candidates, or Super Admin' });
    } catch {
      return res.status(500).json({ error: 'Failed to load concierge assignments' });
    }
  });

  // 2. POST /api/v1/concierge/assign (FATHER_ADMIN only)
  router.post('/assign', requireAuth, async (req: AuthedRequest, res) => {
    try {
      if (req.user?.role !== 'FATHER_ADMIN') {
        return res.status(403).json({ error: 'Super Admin access required' });
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const candidateId = String(body.candidateId || '');
      const operatorUserId = String(body.operatorUserId || '');
      const aliasEmail = sanitizeText(body.aliasEmail || '', 160).toLowerCase() || null;
      const dailyTarget = Math.max(1, Math.min(100, Number(body.dailyTargetApps || 15)));

      if (!UUID_RE.test(candidateId) || !UUID_RE.test(operatorUserId)) {
        return res.status(400).json({ error: 'Valid candidateId and operatorUserId UUIDs are required' });
      }

      const ins = await pool.query(
        `INSERT INTO concierge_assignments (candidate_id, operator_user_id, alias_email, daily_target_apps, status)
         VALUES ($1, $2, $3, $4, 'active')
         ON CONFLICT (candidate_id, operator_user_id) DO UPDATE
           SET status = 'active',
               alias_email = COALESCE(EXCLUDED.alias_email, concierge_assignments.alias_email),
               daily_target_apps = EXCLUDED.daily_target_apps,
               updated_at = NOW()
         RETURNING *`,
        [candidateId, operatorUserId, aliasEmail, dailyTarget]
      );
      return res.status(201).json({ ok: true, assignment: ins.rows[0] });
    } catch {
      return res.status(500).json({ error: 'Failed to assign concierge operator' });
    }
  });

  // 3. POST /api/v1/concierge/assignments/:id/consent (Candidate accepts or revokes consent)
  router.post('/assignments/:id/consent', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const userId = req.user?.id;
      const assignmentId = String(req.params.id || '');
      if (!userId) return res.status(401).json({ error: 'Authentication required' });
      if (!UUID_RE.test(assignmentId)) return res.status(400).json({ error: 'Invalid assignment ID' });

      const action = String((req.body as Record<string, unknown>)?.action || 'accept').toLowerCase();
      if (action !== 'accept' && action !== 'revoke') {
        return res.status(400).json({ error: 'action must be accept or revoke' });
      }

      const upd =
        action === 'accept'
          ? await pool.query(
              `UPDATE concierge_assignments
               SET consent_accepted_at = NOW(), consent_revoked_at = NULL, status = 'active', updated_at = NOW()
               WHERE id = $1 AND candidate_id = $2
               RETURNING *`,
              [assignmentId, userId]
            )
          : await pool.query(
              `UPDATE concierge_assignments
               SET consent_revoked_at = NOW(), status = 'paused', updated_at = NOW()
               WHERE id = $1 AND candidate_id = $2
               RETURNING *`,
              [assignmentId, userId]
            );

      if (!upd.rows.length) {
        return res.status(403).json({ error: 'Assignment not found for your account' });
      }
      return res.json({ ok: true, assignment: upd.rows[0] });
    } catch {
      return res.status(500).json({ error: 'Failed to update concierge consent' });
    }
  });

  // 4. GET /api/v1/concierge/assignments/:id/logs (Strictly assigned operator, candidate, or Super Admin)
  router.get('/assignments/:id/logs', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role;
      const assignmentId = String(req.params.id || '');
      if (!userId || !role) return res.status(401).json({ error: 'Authentication required' });
      if (!UUID_RE.test(assignmentId)) return res.status(400).json({ error: 'Invalid assignment ID' });

      const check = await pool.query(
        `SELECT id, candidate_id, operator_user_id FROM concierge_assignments WHERE id = $1`,
        [assignmentId]
      );
      if (!check.rows.length) return res.status(404).json({ error: 'Assignment not found' });
      const row = check.rows[0];

      const isAllowed =
        role === 'FATHER_ADMIN' ||
        (role === 'CONCIERGE_OPERATOR' && row.operator_user_id === userId) ||
        (role === 'INDIVIDUAL_USER' && row.candidate_id === userId);
      if (!isAllowed) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this candidate' });
      }

      const logs = await pool.query(
        `SELECT * FROM concierge_activity_logs WHERE assignment_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [assignmentId]
      );
      return res.json({ ok: true, logs: logs.rows });
    } catch {
      return res.status(500).json({ error: 'Failed to load concierge activity logs' });
    }
  });

  // 5. POST /api/v1/concierge/assignments/:id/log (Strictly assigned operator only + requires active consent)
  router.post('/assignments/:id/log', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const userId = req.user?.id;
      const role = req.user?.role;
      const assignmentId = String(req.params.id || '');
      if (!userId || !role) return res.status(401).json({ error: 'Authentication required' });
      if (role !== 'CONCIERGE_OPERATOR' && role !== 'FATHER_ADMIN') {
        return res.status(403).json({ error: 'Concierge operator role required' });
      }
      if (!UUID_RE.test(assignmentId)) return res.status(400).json({ error: 'Invalid assignment ID' });

      const check = await pool.query(
        `SELECT id, operator_user_id, status, consent_accepted_at, consent_revoked_at
         FROM concierge_assignments WHERE id = $1`,
        [assignmentId]
      );
      if (!check.rows.length) return res.status(404).json({ error: 'Assignment not found' });
      const row = check.rows[0];
      if (role === 'CONCIERGE_OPERATOR' && row.operator_user_id !== userId) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this candidate' });
      }
      if (!row.consent_accepted_at || row.consent_revoked_at) {
        return res.status(403).json({ error: 'Candidate consent is required before logging operator actions' });
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const action = sanitizeText(body.action || '', 80);
      const portal = sanitizeText(body.portal || '', 40) || null;
      const jobRef = sanitizeText(body.jobRef || '', 200) || null;
      const notes = sanitizeText(body.notes || '', 500) || null;
      if (!action) return res.status(400).json({ error: 'action is required' });

      const ins = await pool.query(
        `INSERT INTO concierge_activity_logs (assignment_id, operator_user_id, action, portal, job_ref, notes)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [assignmentId, userId, action, portal, jobRef, notes]
      );
      return res.status(201).json({ ok: true, log: ins.rows[0] });
    } catch {
      return res.status(500).json({ error: 'Failed to record concierge activity' });
    }
  });

  return router;
}
