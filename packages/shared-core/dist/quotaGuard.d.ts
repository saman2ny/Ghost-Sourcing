import { SupabaseClient } from '@supabase/supabase-js';
import { InstituteRow } from './supabase';
export declare function assertInstituteCanCreateCandidate(supabase: SupabaseClient, instituteId: string): Promise<InstituteRow>;
export declare function assertInstituteHasTokens(supabase: SupabaseClient, instituteId: string): Promise<void>;
