"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.encryptVaultText = encryptVaultText;
exports.decryptVaultText = decryptVaultText;
exports.extractPortalPassword = extractPortalPassword;
/**
 * Encrypts sensitive strings (Naukri/Indeed passwords, Playwright storageState)
 * using Supabase pgcrypto RPCs so plaintext never touches table columns.
 */
async function encryptVaultText(supabase, plain, secret) {
    if (!plain)
        return null;
    const { data, error } = await supabase.rpc('encrypt_vault_text', {
        p_plain: plain,
        p_secret: secret,
    });
    if (error)
        throw new Error(`Vault encryption failed: ${error.message}`);
    return data || null;
}
async function decryptVaultText(supabase, cipher, secret) {
    if (!cipher)
        return null;
    const { data, error } = await supabase.rpc('decrypt_vault_text', {
        p_cipher: cipher,
        p_secret: secret,
    });
    if (error)
        throw new Error(`Vault decryption failed: ${error.message}`);
    return data || null;
}
/**
 * Extracts a portal-specific password from decrypted vault text.
 * Supports both legacy plain string (Naukri) and JSON { naukri, indeed }.
 */
function extractPortalPassword(decrypted, portal) {
    if (!decrypted)
        return null;
    if (decrypted.startsWith('{')) {
        try {
            const parsed = JSON.parse(decrypted);
            return parsed[portal] || null;
        }
        catch {
            return null;
        }
    }
    return portal === 'naukri' ? decrypted : null;
}
//# sourceMappingURL=cryptoVault.js.map