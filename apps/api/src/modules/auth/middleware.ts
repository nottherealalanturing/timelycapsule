import type { NextFunction, Request, Response } from 'express';
import type { Database } from '../../db/client.js';
import { ApiError } from '../../lib/errors.js';
import { isSessionActive } from './sessions.js';
import { verifyAccessToken } from './tokens.js';

/** Verifies `Authorization: Bearer <accessToken>`, checks its session is not revoked, and populates `req.user`. */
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
    next();
  };
}
