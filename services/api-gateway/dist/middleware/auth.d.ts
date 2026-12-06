import { Request, Response, NextFunction } from 'express';
import { SupabaseClient } from '@supabase/supabase-js';
import { AppEnv, PlatformRole, PlatformUserRow } from '@autoshortlist/shared-core';
export declare const SESSION_COOKIE_NAME = "as_l5_session";
export interface SessionPayload {
    uid: string;
    role: PlatformRole;
    exp: number;
}
export interface AuthedRequest extends Request {
    user?: PlatformUserRow;
    session?: SessionPayload;
}
export declare function signSessionToken(payload: Omit<SessionPayload, 'exp'>, secret: string): string;
export declare function verifySessionToken(token: string | undefined, secret: string): SessionPayload | null;
export declare function parseCookies(header?: string): Record<string, string>;
export declare function createAuthMiddleware(env: AppEnv, supabase: SupabaseClient): {
    requireAuth: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void | Response<any, Record<string, any>>>;
    requirePasswordResetCompleted: (req: AuthedRequest, res: Response, next: NextFunction) => void | Response<any, Record<string, any>>;
    requireRole: (...roles: PlatformRole[]) => (req: AuthedRequest, res: Response, next: NextFunction) => void | Response<any, Record<string, any>>;
    antiTamper: (req: AuthedRequest, res: Response, next: NextFunction) => void | Response<any, Record<string, any>>;
};
