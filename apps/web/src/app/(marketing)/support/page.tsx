import type { Metadata } from 'next';
import Link from 'next/link';
import { Hallmark } from '@tc/ui-web';

export const metadata: Metadata = {
  title: 'Support — TimelyCapsule',
  description: 'How to get help with TimelyCapsule.',
};

/**
 * Public support page, linked from the app store listings. It uses only the contact address already published on the
 * legal pages and the existing help articles; response times and hours are deliberately not promised.
 */
export default function SupportPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-4 py-16 sm:px-6">
      <header className="flex flex-col gap-2">
        <Hallmark>Support</Hallmark>
        <h1 className="text-[length:var(--text-display-s)] leading-[var(--lh-heading)]">Help with TimelyCapsule</h1>
      </header>

      <div className="flex max-w-[44rem] flex-col gap-4 text-[length:var(--text-body)] text-secondary">
        <p>
          Most questions about sealing, delivery, encryption and recovery are answered in the{' '}
          <Link href="/help" className="underline underline-offset-4">
            help articles
          </Link>
          .
        </p>
        <p>
          For anything else, write to{' '}
          <a href="mailto:hello@timelycapsule.com" className="underline underline-offset-4">
            hello@timelycapsule.com
          </a>
          . Please do not send recipient links, recovery keys or passphrases: they open capsules, and we never need them.
        </p>
      </div>
    </main>
  );
}
