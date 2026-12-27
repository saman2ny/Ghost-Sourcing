import crypto from 'crypto';
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';

const PASSWORD_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
const PEPPER_PREFIX = 'pepper:v1$';

function getPepper(): string {
  return (process.env.PASSWORD_PEPPER || '').trim();
}

function applyPepper(plain: string, pepper: string): string {
  return crypto.createHmac('sha256', pepper).update(plain, 'utf8').digest('hex');
}

/**
 * Generates a cryptographically random 12-character temporary password.
 */
export function generateTempPassword(length = 12): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += PASSWORD_CHARSET[bytes[i] % PASSWORD_CHARSET.length];
  }
  return out;
}

/**
 * Hashes passwords with HMAC-SHA256 Server Pepper + Argon2id (64 MiB RAM, 3 iterations).
 */
export async function hashPassword(plain: string): Promise<string> {
  const pepper = getPepper();
  const input = pepper ? applyPepper(plain, pepper) : plain;
  const hash = await argon2.hash(input, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
  return pepper ? `${PEPPER_PREFIX}${hash}` : hash;
}

/**
 * Verifies Peppered Argon2id, plain Argon2id, and legacy bcrypt ($2a$/$2b$) hashes.
 */
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  if (!hash) return false;
  if (hash.startsWith(PEPPER_PREFIX)) {
    const pepper = getPepper();
    if (!pepper) return false;
    const rawHash = hash.slice(PEPPER_PREFIX.length);
    return argon2.verify(rawHash, applyPepper(plain, pepper)).catch(() => false);
  }
  if (hash.startsWith('$argon2')) {
    return argon2.verify(hash, plain).catch(() => false);
  }
  return bcrypt.compare(plain, hash);
}

/**
 * Returns true if a stored hash should be silently upgraded to Peppered Argon2id on login.
 */
export function needsPasswordRehash(hash: string): boolean {
  const pepper = getPepper();
  if (pepper) return !hash.startsWith(PEPPER_PREFIX);
  return !hash.startsWith('$argon2id$');
}
