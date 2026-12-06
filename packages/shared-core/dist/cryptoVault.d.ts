import { SupabaseClient } from '@supabase/supabase-js';
/**
 * Encrypts sensitive strings (Naukri/Indeed passwords, Playwright storageState)
 * using Supabase pgcrypto RPCs so plaintext never touches table columns.
 */
export declare function encryptVaultText(supabase: SupabaseClient, plain: string | null | undefined, secret: string): Promise<string | null>;
export declare function decryptVaultText(supabase: SupabaseClient, cipher: string | null | undefined, secret: string): Promise<string | null>;
/**
 * Extracts a portal-specific password from decrypted vault text.
 * Supports both legacy plain string (Naukri) and JSON { naukri, indeed }.
 */
export declare function extractPortalPassword(decrypted: string | null, portal: 'naukri' | 'indeed'): string | null;
