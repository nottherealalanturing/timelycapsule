import { ApiError } from '../../lib/errors.js';

/** 426 on purpose: 400, 401 and 403 make some clients discard their session. */
export const updateRequired = () =>
  new ApiError(
    'client_upgrade_required',
    'This version of TimelyCapsule is out of date. Reload the page or update the app. ' +
      'Updating does not delete your capsules. Don’t choose Log out in an old app: ' +
      'it removes unfinished drafts saved on that phone.',
    426,
  );
export const accountUpgradeRequired = () =>
  new ApiError('account_upgrade_required', 'This account uses older encryption, so this can no longer be changed.', 409);
export const keysRequired = () => new ApiError('keys_required', 'Set up your encryption keys first.', 409);
export const v2NotEnabled = () => new ApiError('v2_not_enabled', 'This is not available yet. Please try again soon.', 503);
export const creationPausedError = () =>
  new ApiError('creation_paused', 'Creating is paused for a short update. Nothing is lost; please try again soon.', 503);
export const contentFormatRejected = () =>
  new ApiError('content_format_rejected', 'This was not encrypted in the current format. Reload the page and try again.', 422);
export const staleWrite = () =>
  new ApiError('stale_write', 'This capsule changed somewhere else. Reload it before saving.', 409);
