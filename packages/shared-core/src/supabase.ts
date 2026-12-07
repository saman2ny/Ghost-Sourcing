import { createClient, SupabaseClient } from '@supabase/supabase-js';
import Redis from 'ioredis';
import { AppEnv } from './env';

export type ModuleName = 'naukri' | 'indeed' | 'global';
export type TenantType = 'INSTITUTE' | 'INDIVIDUAL';
export type PlatformRole = 'FATHER_ADMIN' | 'INSTITUTE_ADMIN' | 'INDIVIDUAL_USER' | 'OPS_SUPPORT';
export type PortalStatus =
  | 'NOT_CONNECTED'
  | 'SETUP_IN_PROGRESS'
  | 'OTP_RELAY_PENDING'
  | 'ACTIVE'
  | 'OTP_REQUIRED'
  | 'PAUSED'
  | 'SETUP_FAILED';
export type WorkStatus = 'FRESHER' | 'EXPERIENCED';

export interface InstituteRow {
  id: string;
  name: string;
  admin_email: string;
  status: 'ACTIVE' | 'PAUSED' | 'REVOKED';
  granted_modules: ModuleName[];
  granted_regions: string[];
  max_candidates: number;
  candidates_created_count: number;
  token_limit: number;
  tokens_used: number;
  daily_apply_cap_per_candidate: number;
  created_at: string;
}

export interface CandidateRow {
  id: string;
  tenant_type: TenantType;
  institute_id: string | null;
  locked_full_name: string;
  email: string | null;
  phone: string | null;
  current_location: string | null;
  work_status?: WorkStatus;
  total_experience_years?: number;
  current_ctc?: string | null;
  expected_ctc?: string | null;
  notice_period?: string | null;
  granted_modules: ModuleName[];
  target_regions: string[];
  target_roles: string[];
  approved_keywords: string[];
  daily_apply_cap: number;
  base_cv_html: string | null;
  existing_cv_score: number | null;
  master_cv_score: number | null;
  cv_rating_breakdown: Record<string, unknown>;
  naukri_email?: string | null;
  encrypted_naukri_password?: string | null;
  encrypted_naukri_storage_state?: string | null;
  naukri_status?: PortalStatus;
  indeed_email?: string | null;
  encrypted_indeed_password?: string | null;
  encrypted_indeed_storage_state?: string | null;
  indeed_status?: PortalStatus;
  global_status?: string;
  encrypted_password: string | null;
  encrypted_storage_state: string | null;
  status: 'PENDING_SESSION' | 'ACTIVE' | 'VERIFICATION_REQUIRED' | 'OTP_REQUIRED' | 'PAUSED';
  name_mismatch_flag: boolean;
  mismatch_detected_name: string | null;
  auto_apply_paused: boolean;
  applied_history: unknown[];
  created_at: string;
}

export interface PlatformUserRow {
  id: string;
  email: string;
  password_hash: string;
  role: PlatformRole;
  institute_id: string | null;
  candidate_id: string | null;
  must_reset_password: boolean;
  is_active: boolean;
  is_login_revoked: boolean;
  created_at: string;
}

export function createSupabaseAdmin(env: AppEnv): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
}

export function createRedisClient(redisUrl: string): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}
