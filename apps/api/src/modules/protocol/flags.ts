import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/**
 * The two rollout switches (read on each use, so tests and a restart pick them up).
 *
 * `TC_V2=on`: the new format is in force. Older clients are told to update and accounts
 * holding older keys are limited to the housekeeping list in gate.ts. Off (default):
 * behaviour is as before and new-format keys cannot be registered.
 *
 * `TC_PAUSE_CREATION=on`: nothing new is created, whatever `TC_V2` says.
 *
 * `TC_PAUSE_EXEMPT_IPS`: exact client addresses (comma separated) the pause does not apply to,
 * so a release can be checked in production without opening creation to the public. Honoured
 * only for requests, and only meaningful behind the proxy that writes the client address.
 */
export const v2Enabled = (): boolean => process.env.TC_V2 === 'on';
export const creationPaused = (): boolean => process.env.TC_PAUSE_CREATION === 'on' && exemptRequest.getStore() !== true;

const exemptRequest = new AsyncLocalStorage<boolean>();

function isExempt(ip: string | undefined): boolean {
  const list = (process.env.TC_PAUSE_EXEMPT_IPS ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  return ip !== undefined && list.includes(ip);
}

/** Mounted after the body parser: stream callbacks there would not carry the context. */
export function markPauseExemption(req: Request, _res: Response, next: NextFunction): void {
  exemptRequest.run(isExempt(req.ip), next);
}
