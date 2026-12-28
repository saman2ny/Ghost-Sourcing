-- 013_portal_account_atomic_guards.sql
-- 1. Normalizes phone digits for atomic active-phone uniqueness per portal.
-- 2. Enforces atomic unique ACTIVE (portal, email) and ACTIVE (portal, phone)
--    so parallel requests from Institute Admin + Candidate never duplicate.
-- 3. Enforces an atomic DB-level lifetime cap of 3 creations per (candidate_id, portal)
--    using a transactional advisory lock so parallel requests can never bypass 3.

ALTER TABLE public.candidate_portal_accounts
  ADD COLUMN IF NOT EXISTS account_phone_norm TEXT NULL;

UPDATE public.candidate_portal_accounts
SET account_phone_norm = NULLIF(regexp_replace(COALESCE(account_phone, ''), '[^0-9]', '', 'g'), '')
WHERE account_phone IS NOT NULL AND account_phone_norm IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cpa_active_portal_email
  ON public.candidate_portal_accounts (portal, LOWER(account_email))
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_cpa_active_portal_phone
  ON public.candidate_portal_accounts (portal, account_phone_norm)
  WHERE status = 'ACTIVE' AND account_phone_norm IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_portal_account_limit_3()
RETURNS TRIGGER AS $$
DECLARE
  v_total INTEGER;
BEGIN
  -- Serialize concurrent inserts for the same (candidate_id, portal) across Institute + Candidate
  PERFORM pg_advisory_xact_lock(hashtext(NEW.candidate_id::text || ':' || NEW.portal));

  SELECT COUNT(*) INTO v_total
  FROM public.candidate_portal_accounts
  WHERE candidate_id = NEW.candidate_id
    AND portal = NEW.portal;

  IF v_total >= 3 THEN
    RAISE EXCEPTION 'PORTAL_LIMIT_3_EXCEEDED: Maximum 3 lifetime % accounts allowed per candidate', NEW.portal
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_portal_account_limit_3 ON public.candidate_portal_accounts;
CREATE TRIGGER trg_enforce_portal_account_limit_3
  BEFORE INSERT ON public.candidate_portal_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_portal_account_limit_3();
