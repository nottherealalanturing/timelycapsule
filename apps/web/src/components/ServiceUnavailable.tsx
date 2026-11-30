'use client';

import { Button } from '@tc/ui-web';

/** Shown instead of the login page when the session may well be fine but the server cannot be reached. */
export function ServiceUnavailable({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="status" className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-[length:var(--text-title)] leading-[var(--lh-heading)] text-foreground">We can’t reach the server</h1>
      <p className="text-[length:var(--text-body-s)] text-secondary">
        You are still signed in. We will keep trying.
      </p>
      <Button type="button" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
