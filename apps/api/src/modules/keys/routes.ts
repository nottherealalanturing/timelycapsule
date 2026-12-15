import {
  CommitKeyChangeRequestSchema,
  KeyNonceRequestSchema,
  RegisterKeysetRequestSchema,
  StageKeyChangeRequestSchema,
} from '@tc/contracts';
import { and, eq } from 'drizzle-orm';
import { Router } from 'express';
import type { Database } from '../../db/client.js';
import { oauthAccounts, users } from '../../db/schema/index.js';
import { ApiError } from '../../lib/errors.js';
import { rateLimit } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import {
  consumeKeyChangeCode,
  issueKeyChangeCode,
  requireAuth,
  verifyGoogleIdToken,
  verifyPassword,
  type GoogleIdTokenPayload,
} from '../auth/index.js';
import { sendKeysChangedNotice } from '../email/index.js';
import { assertV2Enabled, requireCreationOpen } from '../protocol/index.js';
import * as service from './service.js';

const FRESH_GOOGLE_SECONDS = 5 * 60;

/** A key change is not authorized by a session alone. */
export async function assertFreshSignIn(
  db: Database,
  userId: string,
  reauth: { password: string } | { googleIdToken: string },
  verify: (token: string) => Promise<GoogleIdTokenPayload> = verifyGoogleIdToken,
): Promise<void> {
  if ('password' in reauth) {
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, reauth.password))) throw ApiError.invalidCredentials();
    return;
  }
  const nonce = await service.activeNonce(db, userId, 'change');
  const payload = await verify(reauth.googleIdToken).catch(() => null);
  const [linked] = payload
    ? await db
        .select()
        .from(oauthAccounts)
        .where(and(eq(oauthAccounts.provider, 'google'), eq(oauthAccounts.providerUserId, payload.sub)))
        .limit(1)
    : [];
  const age = payload?.issuedAt ? Date.now() / 1000 - payload.issuedAt : Number.POSITIVE_INFINITY;
  if (!payload || linked?.userId !== userId || payload.nonce !== nonce.nonce.toString('base64url') || age > FRESH_GOOGLE_SECONDS) {
    throw ApiError.invalidCredentials();
  }
}

export function keysRouter(db: Database): Router {
  const router = Router();
  router.use('/keys', requireAuth(), (_req, _res, next) => {
    try {
      assertV2Enabled();
      next();
    } catch (err) {
      next(err);
    }
  });
  const limited = (max: number) =>
    rateLimit({ windowMs: 15 * 60 * 1000, max, keyFn: (r) => r.user?.id ?? (r.ip ?? 'unknown') });

  router.get('/keys', async (req, res, next) => {
    try {
      const since = Number(req.query.since);
      res.json({ keyset: await service.getKeyset(db, req.user!.id, Number.isInteger(since) ? since : undefined) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/keys/nonce', limited(30), validate({ body: KeyNonceRequestSchema }), async (req, res, next) => {
    try {
      const nonce = await service.issueNonce(db, req.user!.id, req.body.purpose);
      res.status(201).json({ userId: req.user!.id, nonce: nonce.toString('base64url') });
    } catch (err) {
      next(err);
    }
  });

  router.post('/keys', requireCreationOpen, limited(10), validate({ body: RegisterKeysetRequestSchema }), async (req, res, next) => {
    try {
      await service.registerKeyset(db, req.user!.id, req.body.upload, req.body.signature);
      res.status(201).json({ keyset: await service.getKeyset(db, req.user!.id) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/keys/email-code', limited(5), async (req, res, next) => {
    try {
      await issueKeyChangeCode(db, req.user!.id);
      res.status(202).json({});
    } catch (err) {
      next(err);
    }
  });

  router.post('/keys/pending', limited(10), validate({ body: StageKeyChangeRequestSchema }), async (req, res, next) => {
    try {
      await assertFreshSignIn(db, req.user!.id, req.body.reauth);
      await consumeKeyChangeCode(db, req.user!.id, req.body.emailCode);
      await service.stagePending(db, req.user!.id, req.body.upload);
      res.status(201).json({});
    } catch (err) {
      next(err);
    }
  });

  router.get('/keys/pending', async (req, res, next) => {
    try {
      res.json({ pending: await service.getPending(db, req.user!.id) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/keys/pending', async (req, res, next) => {
    try {
      await service.cancelPending(db, req.user!.id);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.post('/keys/pending/commit', limited(10), validate({ body: CommitKeyChangeRequestSchema }), async (req, res, next) => {
    try {
      const epoch = await service.commitPending(db, req.user!.id, req.body.signature, req.body.newKeySignature);
      const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, req.user!.id)).limit(1);
      if (user) await sendKeysChangedNotice(db, user.email);
      res.status(200).json({ epoch });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
