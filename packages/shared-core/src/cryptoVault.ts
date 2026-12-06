import { SupabaseClient } from '@supabase/supabase-js';

/**
 * Encrypts sensitive strings (Naukri/Indeed passwords, Playwright storageState)
 * using Supabase pgcrypto RPCs so plaintext never touches table columns.
 */
export async function encryptVaultText(
  supabase: SupabaseClient,
  plain: string | null | undefined,
  secret: string
): Promise<string | null> {
  if (!plain) return null;
  const { data, error } = await supabase.rpc('encrypt_vault_text', {
    p_plain: plain,
    p_secret: secret,
  });
  if (error) throw new Error(`Vault encryption failed: ${error.message}`);
  return (data as string) || null;
}

export async function decryptVaultText(
  supabase: SupabaseClient,
  cipher: string | null | undefined,
  secret: string
): Promise<string | null> {
  if (!cipher) return null;
  const { data, error } = await supabase.rpc('decrypt_vault_text', {
    p_cipher: cipher,
    p_secret: secret,
  });
  if (error) throw new Error(`Vault decryption failed: ${error.message}`);
  return (data as string) || null;
}

/**
 * Extracts a portal-specific password from decrypted vault text.
 * Supports both legacy plain string (Naukri) and JSON { naukri, indeed }.
 */
export function extractPortalPassword(
  decrypted: string | null,
  portal: 'naukri' | 'indeed'
): string | null {
  if (!decrypted) return null;
  if (decrypted.startsWith('{')) {
    try {
      const parsed = JSON.parse(decrypted) as Record<string, string | undefined>;
      return parsed[portal] || null;
    } catch {
      return null;
    }
  }
  return portal === 'naukri' ? decrypted : null;
}
