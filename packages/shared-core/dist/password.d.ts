/**
 * Generates a cryptographically random 12-character temporary password.
 */
export declare function generateTempPassword(length?: number): string;
export declare function hashPassword(plain: string): Promise<string>;
export declare function verifyPassword(plain: string, hash: string): Promise<boolean>;
