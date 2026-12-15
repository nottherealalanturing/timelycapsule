import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { users } from '../../db/schema/index.js';
import { accountAccessError, v2Enabled } from '../protocol/index.js';
import { ApiError } from '../../lib/errors.js';
import { isSessionActive } from './sessions.js';
import { verifyAccessToken } from './tokens.js';

/** Verifies `Authorization: Bearer <accessToken>`, checks its session is not revoked, populates
 * `req.user`, and applies the account's permissions (modules/protocol/gate.ts). */
export function requireAuth() {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const header = req.header('Authorization');
    const token = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;

    if (!token) {
      next(ApiError.unauthorized('Missing bearer token'));
      return;
    }

    let payload;
    try {
      payload = await verifyAccessToken(token);
    } catch {
      next(ApiError.unauthorized('Invalid or expired access token'));
      return;
    }

    try {
      // A database fault is a 500, never a 401: clients sign the user out on 401.
      if (!(await isSessionActive(req.app.locals.db as Database, payload.userId, payload.sessionId))) {
        next(ApiError.unauthorized('Session is no longer active'));
        return;
      }
    } catch (err) {
      next(err);
      return;
    }
    req.user = { id: payload.userId, sessionId: payload.sessionId };

    // Every signed-in request passes here, so this is where older and keyless accounts are limited.
    if (v2Enabled()) {
      try {
        const [account] = await (req.app.locals.db as Database)
          .select({ cryptoVersion: users.cryptoVersion })
          .from(users)
          .where(eq(users.id, payload.userId))
          .limit(1);
        const refusal = accountAccessError(req, account?.cryptoVersion ?? 'none');
        if (refusal) {
          next(refusal);
          return;
        }
      } catch (err) {
        next(err);
        return;
      }
    }
    next();
  };
}
