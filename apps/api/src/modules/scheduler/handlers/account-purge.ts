import { audit } from '../../../db/audit.js';
import { purgeAccount } from '../../settings/index.js';
import type { ActionHandler } from './dispatch.js';

/**
 * The end of an account's 30-day grace period (see modules/settings/account-deletion.ts for the full contract).
 * It is a no-op when the account is already gone, when signing in cancelled the deletion, or when it is not yet due,
 * so redelivered or retried jobs are harmless. A failure throws, and the job is retried with nothing half-applied.
 */
export const accountPurgeHandler: ActionHandler = async ({ db, clock, subjectId: userId }) => {
  const outcome = await purgeAccount(db, userId, clock);
  if (outcome === 'not_due') throw new Error('account purge ran before its grace period ended');
  if (outcome !== 'purged') await audit(db, { actorType: 'system', action: `account.purge_${outcome}`, subjectType: 'user', subjectId: userId });
};
