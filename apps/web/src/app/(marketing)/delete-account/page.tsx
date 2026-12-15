import type { Metadata } from 'next';
import { Hallmark } from '@tc/ui-web';

export const metadata: Metadata = {
  title: 'Delete your account — TimelyCapsule',
  description: 'How deleting a TimelyCapsule account works, and what happens to your capsules.',
};

/**
 * Public account-deletion page, linked from the app store listings. It describes the process exactly as implemented
 * (apps/api/src/modules/settings/account-deletion.ts). It states no legal retention periods: none have been set.
 */
export default function DeleteAccountPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-4 py-16 sm:px-6">
      <header className="flex flex-col gap-2">
        <Hallmark>Your account</Hallmark>
        <h1 className="text-[length:var(--text-display-s)] leading-[var(--lh-heading)]">Delete your account</h1>
      </header>

      <div className="flex max-w-[44rem] flex-col gap-6 text-[length:var(--text-body)] text-secondary">
        <section className="flex flex-col gap-2">
          <h2 className="text-[length:var(--text-body)] font-medium text-foreground">How to ask</h2>
          <p>
            Sign in, then go to Settings, Data on the website, or Profile, Delete account in the app. You confirm with
            your password and see what will stay and what will go before you confirm. If you sign in with Google, you confirm
            with Google instead, on the website (Settings, Data).
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-[length:var(--text-body)] font-medium text-foreground">The 30 days</h2>
          <p>
            Your account is disabled straight away: you are signed out everywhere and cannot use it. Nothing is erased for
            30 days, and you stop receiving notices about your capsules from the moment you ask. To change your mind, sign in
            again before the date shown (with your password or with Google). That cancels the deletion and your account
            is as you left it.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-[length:var(--text-body)] font-medium text-foreground">What is deleted after 30 days</h2>
          <ul className="list-disc pl-5">
            <li>Your profile, email address, password and sign-ins.</li>
            <li>Your keys. Your recovery key and device passphrase stop working.</li>
            <li>Your notifications and push-notification details.</li>
            <li>Drafts and capsules in the trash, with their files.</li>
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-[length:var(--text-body)] font-medium text-foreground">What stays</h2>
          <p>
            Capsules you have already sealed, or that have already been opened, are kept so they can still be delivered and
            read. They are no longer linked to you. The encrypted content, the
            files it needs, the recipients&apos; details and links, and the scheduled unlock all remain. Recipients are
            not told that your account was deleted. They can still read replies already sent, but cannot send new ones.
          </p>
          <p>
            A minimal record that an account was deleted, with its internal identifier and the date, is also kept. We do
            not yet publish fixed retention periods for these records.
          </p>
          <p>
            Because those capsules stay, you cannot withdraw them after deleting. To stop a capsule being delivered, do it
            before you delete your account.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-[length:var(--text-body)] font-medium text-foreground">Questions</h2>
          <p>
            Write to{' '}
            <a href="mailto:hello@timelycapsule.com" className="underline underline-offset-4">
              hello@timelycapsule.com
            </a>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
