'use client';

import {
  openOlderPassphraseSeal,
  openRecipientLetter,
  readRecipientLink,
  recipientCapsuleKey,
  replyThreadFromLink,
  type OpenedLetter,
  type ParsedLink,
} from '@tc/crypto/v2';
import { Button, DualClock, Hallmark, MeridianApproach, formatDuration } from '@tc/ui-web';
import { useEffect, useState } from 'react';
import type { RevealResponse } from '@tc/contracts';
import { revealApi } from '../../../../lib/api-client';
import { clearIdentityProof, loadIdentityProof, saveIdentityProof } from '../../../../lib/identity-proof-store';
import { loadReveal } from '../../../../lib/reveal-session';
import { useCorrectedNow } from '../../../../lib/use-corrected-now';
import { formatAbsoluteDate, horizonPhrase } from '../../../../lib/waiting';
import { SealStampsRow } from '../../../../components/reveal/SealStampsRow';
import { PlaceGate } from '../../../../components/reveal/PlaceGate';
import { PassphraseGate } from '../../../../components/reveal/PassphraseGate';
import { IdentityGate } from '../../../../components/reveal/IdentityGate';
import { RevealCeremony } from '../../../../components/reveal/RevealCeremony';
import { useRouteParam } from '../../../../lib/use-route-param';

type PageState = 'loading' | 'locked' | 'unlocked' | 'withdrawn' | 'expired' | '404' | 'unreachable' | 'rate-limited' | 'identity-needed';

/**
 * Terminal states on the recipient path.
 *
 * Rewritten to voice. V1 spoke in whimsy — *"Lost in time."*, *"Hold tight,
 * time traveler"* — which `07 §VIII` rules out directly: the register is
 * "closer to a shipping manifest or a land registry than to a greetings card",
 * and `07 §VIII.2` forbids apologising for the wait or dramatising its end.
 * These now state what happened, in the past tense (`09 §XVI`), and stop.
 */
function SystemPage({
  state,
  headline,
  body,
  cta,
}: {
  /** Hallmarked, so the page is legible as a reading and not as an error card. */
  state: string;
  headline: string;
  body: string;
  cta?: { label: string; href: string };
}) {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
      {/*
        The same frame the waiting screen wears: hallmark, rule, measure, and
        left-aligned. These pages used to be centred headline-and-button error
        cards — the copy was in voice, but nothing about the surface said which
        product it belonged to, and they sat one navigation away from a screen
        built entirely out of hallmarks and rules. `07 §VI.5`: the institution
        is static, and it is present in every state, including the ones that
        end badly.
      */}
      <header className="flex items-start justify-between gap-4 border-b border-[var(--color-rule)] pb-4">
        <Hallmark>TimelyCapsule</Hallmark>
        <Hallmark>{state}</Hallmark>
      </header>

      <div className="flex flex-col gap-3">
        <h1 className="text-[length:var(--text-title-s)] leading-[var(--lh-heading)] text-foreground">{headline}</h1>
        <p className="text-[length:var(--text-body-s)] text-secondary">{body}</p>
      </div>

      {cta ? (
        <div className="border-t border-[var(--color-rule)] pt-6">
          <a href={cta.href}>
            <Button variant="secondary">{cta.label}</Button>
          </a>
        </div>
      ) : null}
    </main>
  );
}

/**
 * **The waiting screen.** `03 §V.3` makes this the primary screen of the
 * product — "it gets the most craft in the product — more than the composer,
 * more than the reveal. If the waiting state looks like a placeholder, we've
 * said the wait is dead air."
 *
 * Four things carry it, and none of them is decoration:
 *
 * 1. **The Meridian** (`07 §III`, device 5) is the axis. The capsule sits at
 *    its distance from the line it will cross, warming as it closes — position
 *    and temperature, the two things `03 §V.5` names as having to be *visibly
 *    different* if you come back in six months.
 * 2. **The literal date leads** (`07 §VIII.1`, §VIII.4). V1's headline was
 *    "Sealed until the right moment", which is precisely the greetings-card
 *    register the voice rules exclude, and it withheld the one fact a person
 *    waiting actually wants.
 * 3. **The Dual Clock**, signature device 2 (`07 §III`) — the component that
 *    "carries more brand than the logo, because it is on every screen". It was
 *    absent here for one reason: `RevealLockedResponseSchema` carried no
 *    `sealedAt`, so this screen could state only what remained. That gap is
 *    now closed in the contract, and both figures are stated with the
 *    weighting `07 §XV.5` specifies. Elapsed is the figure that visibly
 *    accumulates — the reason a three-year wait reads as custody rather than
 *    as a still image.
 * 4. **Silence.** `07 §II.5` treats it as a design material. There is no
 *    reassurance copy, no progress language, nothing that fills the wait with
 *    talk about the wait.
 *
 * No motion is added here, and that is deliberate. Motion Constitution 5 —
 * "the mark never animates; institution is static" — and rule 3's ban on
 * anything that reads as loading leave no opening for ambient movement. The
 * page is already alive in the only way the instrument permits: the reading
 * changes because time actually passed, at the granularity
 * `useCorrectedNow` judges the figure needs.
 */
function LockedWait({
  token,
  data,
  onPlaceGate,
  onIdentityGate,
}: {
  token: string;
  data: Extract<RevealResponse, { status: 'locked' }>;
  onPlaceGate: (gateToken: string) => void;
  onIdentityGate: (gateToken: string) => void;
}) {
  const [remindEnabled, setRemindEnabled] = useState(false);
  const [remindBusy, setRemindBusy] = useState(false);

  const unlockDate = data.unlockAt ? new Date(data.unlockAt) : null;
  const nowMs = useCorrectedNow(unlockDate);
  const remainingMs = unlockDate && nowMs !== null ? Math.max(0, unlockDate.getTime() - nowMs) : null;
  const sealedMs = data.sealedAt ? new Date(data.sealedAt).getTime() : null;

  const placeSeal = data.seals.find((s) => s.type === 'place' && !s.satisfied);
  const identitySeal = data.seals.find((s) => s.type === 'identity' && !s.satisfied);

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-10 px-6 py-16">
      <header className="flex items-start justify-between gap-4">
        <Hallmark>{data.publicId}</Hallmark>
        <Hallmark>Sealed</Hallmark>
      </header>

      <div className="flex flex-col gap-3">
        <p className="text-[length:var(--text-title-s)] leading-[var(--lh-heading)] text-foreground">
          {data.senderName} sealed this for you.
        </p>
        {data.teaser ? (
          <p className="text-[length:var(--text-body)] text-secondary">{data.teaser}</p>
        ) : null}
      </div>

      {remainingMs !== null && unlockDate ? (
        <section className="flex flex-col gap-5" aria-label="The wait">
          <MeridianApproach remainingMs={remainingMs} />

          <div className="flex flex-col gap-1">
            {/* The ramp never carries text (05 §Two rules) — the date does. */}
            <p className="text-[length:var(--text-body)] text-foreground">
              Sealed until {formatAbsoluteDate(unlockDate.toISOString())}
            </p>
            <p className="text-[length:var(--text-body-s)] text-secondary">{horizonPhrase(remainingMs)}</p>
          </div>

          {/*
            Both figures, weighted by where the capsule is in its life — the
            refinement `07 §XV.5` specifies and `clockEmphasis` implements.
            Elapsed is the figure that visibly accumulates, and it is what
            makes a long wait read as something happening rather than nothing
            happening (`07 §XI`'s acceptance test). Where the sender never
            sealed through the normal path there is no elapsed to state, so
            the reading falls back to remaining alone rather than inventing a
            zero — `07 §XV.5` is explicit that a fabricated day-one elapsed is
            worse than none.
          */}
          <div className="border-t border-[var(--color-rule)] pt-4">
            {sealedMs !== null ? (
              <DualClock elapsedMs={Math.max(0, nowMs! - sealedMs)} remainingMs={remainingMs} size="lg" />
            ) : (
              <div className="flex flex-col gap-0.5">
                <Hallmark>Remaining</Hallmark>
                <span className="whitespace-nowrap font-[family-name:var(--font-mono)] text-[length:var(--text-display-s)] leading-none tabular-nums text-foreground">
                  {formatDuration(remainingMs)}
                </span>
              </div>
            )}
          </div>
        </section>
      ) : data.unlockLocal ? (
        <section className="flex flex-col gap-1" aria-label="The wait">
          <p className="text-[length:var(--text-body)] text-foreground">
            Sealed until {formatAbsoluteDate(`${data.unlockLocal.date}T${data.unlockLocal.time}:00`)}
          </p>
          <p className="text-[length:var(--text-body-s)] text-secondary">Opens in your own timezone.</p>
        </section>
      ) : null}

      <SealStampsRow seals={data.seals} passphraseUnlocked={false} />

      {placeSeal && placeSeal.type === 'place' ? (
        <PlaceGate token={token} name={placeSeal.name} radiusM={placeSeal.radiusM} onSatisfied={onPlaceGate} />
      ) : identitySeal ? (
        <IdentityGate token={token} onSatisfied={onIdentityGate} />
      ) : null}

      {/*
        Recipient-requested, not re-engagement. `07 §XVI` bans anniversary
        nudges and re-engagement notification; this is the sanctioned
        "Approach" notification, asked for by the person waiting. Preserved
        exactly — only the copy is brought into voice (no tick-mark flourish,
        no exclamation).
      */}
      <div className="flex flex-wrap items-center gap-4 border-t border-[var(--color-rule)] pt-6">
        <Button
          variant="ghost"
          size="sm"
          loading={remindBusy}
          onClick={async () => {
            setRemindBusy(true);
            try {
              await revealApi.remind(token, !remindEnabled);
              setRemindEnabled((v) => !v);
            } finally {
              setRemindBusy(false);
            }
          }}
        >
          {remindEnabled ? 'You will be told when it opens' : 'Tell me when it opens'}
        </Button>
        {data.unlockAt ? (
          <a
            href={icsDataUrl(data.unlockAt, data.senderName)}
            download="timelycapsule.ics"
            className="text-[length:var(--text-body-s)] text-[var(--color-interactive)] underline underline-offset-4"
          >
            Add to calendar
          </a>
        ) : null}
      </div>
    </main>
  );
}

/**
 * What the address says about the key. It is read once, in the browser, and never sent anywhere. A link made by an
 * older version of the app is under `/c/`; a new one under `/o/`.
 */
function linkFromAddress(): ParsedLink | null {
  if (typeof window === 'undefined' || !window.location.hash) return null;
  try {
    const parsed = readRecipientLink(window.location.hash);
    // A new address never accepts an older key, and the other way round.
    const isNewPath = window.location.pathname.startsWith('/o/');
    return parsed && (parsed.format !== 'legacy') === isNewPath ? parsed : null;
  } catch {
    return null;
  }
}

interface Opened {
  opened: OpenedLetter;
  thread: ReturnType<typeof replyThreadFromLink>;
}

async function openWith(link: ParsedLink, key: Uint8Array, data: Extract<RevealResponse, { status: 'unlocked' }>): Promise<Opened> {
  const served = data.media.map((m) => ({ id: m.id, released: m.released }));
  const opened = await openRecipientLetter(link, key, data.contentDocEnc!, served);
  return { opened, thread: replyThreadFromLink(link, key) };
}

function icsDataUrl(unlockAt: string, senderName: string): string {
  const dt = new Date(unlockAt).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TimelyCapsule//Reveal//EN',
    'BEGIN:VEVENT',
    `DTSTART:${dt}`,
    `SUMMARY:A TimelyCapsule from ${senderName} opens`,
    'DESCRIPTION:Your capsule unlocks today.',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}

export default function RevealPage({ base = '/c' }: { base?: '/c' | '/o' }) {
  const token = useRouteParam(`${base}/:token`);

  const [state, setState] = useState<PageState>('loading');
  const [data, setData] = useState<RevealResponse | null>(null);
  const [placeGate, setPlaceGate] = useState<string | null>(null);
  const [identityGate, setIdentityGate] = useState<string | null>(null);
  const [content, setContent] = useState<Opened | null>(null);
  // Decryption can fail: a truncated or edited link, or altered ciphertext. It is stated, never left loading.
  const [decryptFailed, setDecryptFailed] = useState(false);
  const [link] = useState(() => linkFromAddress());

  // A proof kept by an earlier load of this tab (sessionStorage) is restored before the first
  // request, so a refresh does not send the recipient back through the emailed code. Expired,
  // malformed or other-link proofs are removed by `loadIdentityProof`.
  const [proofRestored, setProofRestored] = useState(false);
  useEffect(() => {
    if (!token) return;
    const timer = setTimeout(() => {
      const kept = loadIdentityProof(token);
      if (kept) setIdentityGate(kept);
      setProofRestored(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [token]);

  function acceptIdentityGate(gateToken: string) {
    saveIdentityProof(token, gateToken);
    setIdentityGate(gateToken);
  }

  async function load() {
    const outcome = await loadReveal(
      token,
      { placeGate: placeGate ?? undefined, identityGate: identityGate ?? undefined },
      revealApi.get,
    );
    if (outcome.kind === 'loaded') {
      setData(outcome.response);
      setState(outcome.response.status as PageState);
      return;
    }
    if (outcome.kind === 'identity-needed') {
      // The server wants a proof we do not have or that it refused: drop ours and ask again.
      clearIdentityProof();
      setIdentityGate(null);
      setState('identity-needed');
      return;
    }
    // A re-check the server cannot answer must not replace a waiting capsule's screen.
    setState((current) =>
      outcome.kind === 'unreachable' && current === 'locked' ? current : outcome.kind === 'not-found' ? '404' : outcome.kind,
    );
  }

  useEffect(() => {
    if (!proofRestored) return;
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when gates advance, not on every render
  }, [proofRestored, placeGate, identityGate]);

  // At T-0 the page flips live into the reveal without a manual refresh.
  useEffect(() => {
    if (state !== 'locked' || data?.status !== 'locked' || !data.unlockAt) return;
    const ms = new Date(data.unlockAt).getTime() - Date.now();
    if (ms <= 0) return;
    const timer = setTimeout(() => void load(), Math.min(ms + 1000, 2_147_000_000));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, data]);

  // recipient_local unlock mode resolves wall-clock time per recipient timezone — report it once.
  useEffect(() => {
    if (state !== 'locked' || data?.status !== 'locked' || !data.unlockLocal) return;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const timer = setTimeout(() => void revealApi.tzInfer(token, tz), 0);
    return () => clearTimeout(timer);
  }, [state, data, token]);

  // The completed-reading signal for `expiry_strict` capsules goes out only once the letter has opened.
  function onOpened(next: Opened) {
    setContent(next);
    void revealApi.confirmRead(token);
  }

  // A link that carries its own key opens as soon as the content is there. A protected one waits for the passphrase.
  useEffect(() => {
    if (state !== 'unlocked' || data?.status !== 'unlocked' || !data.contentDocEnc || content) return;
    if (data.requireIdentityVerification && !data.identityVerified) return;
    if (!link || link.format === 'v2-passphrase' || (link.format === 'legacy' && data.passphraseSeal)) return;
    let live = true;
    recipientCapsuleKey(link, null)
      .then((key) => openWith(link, key, data))
      .then((next) => live && onOpened(next))
      .catch(() => live && setDecryptFailed(true));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onOpened` only records the result
  }, [state, data, content, link, token]);

  if (state === 'loading') {
    return (
      // `07 §II.8` — never simulate what we can state, and `07 §XVI` bans
      // spinners and skeleton shimmer outright. A held line is the honest
      // form: it says what is happening once, and then is quiet.
      //
      // Held in the same frame the resolved page uses, so the line does not
      // sit dead-centre and then jump to a left-aligned instrument a moment
      // later. `07 §XI` asks for layout-stable placeholders; the measure and
      // the hallmark rule are what make it stable.
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
        <header className="flex items-start justify-between gap-4 border-b border-[var(--color-rule)] pb-4">
          <Hallmark>TimelyCapsule</Hallmark>
        </header>
        <p className="text-[length:var(--text-body-s)] text-secondary">Retrieving this capsule.</p>
      </main>
    );
  }

  if (state === 'identity-needed') {
    // The capsule is open; this recipient has to prove who they are first. Asking sends nothing:
    // the code is only emailed when they press the button.
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
        <header className="flex items-start justify-between gap-4 border-b border-[var(--color-rule)] pb-4">
          <Hallmark>TimelyCapsule</Hallmark>
        </header>
        <IdentityGate token={token} onSatisfied={acceptIdentityGate} />
      </main>
    );
  }

  if (state === '404') {
    return (
      <SystemPage
        state="Not found"
        headline="No capsule at this link."
        body="The link may be incomplete or mistyped. Ask the sender for the full one."
        cta={{ label: 'Go to TimelyCapsule', href: '/' }}
      />
    );
  }

  if (state === 'unreachable') {
    return (
      <SystemPage
        state="Offline"
        headline="We couldn’t reach TimelyCapsule."
        body="Check your connection and try again. Nothing has happened to the capsule."
        cta={{ label: 'Try again', href: `${base}/${token}${typeof window === 'undefined' ? '' : window.location.hash}` }}
      />
    );
  }

  if (state === 'withdrawn') {
    return (
      <SystemPage
        state="Withdrawn"
        headline="This capsule was withdrawn."
        body="The sender withdrew it before it opened. Its contents were never shown."
        cta={{ label: 'Go to TimelyCapsule', href: '/' }}
      />
    );
  }

  if (state === 'expired') {
    return (
      <SystemPage
        state="Expired"
        headline="This capsule has expired."
        body="It opened, and its contents were removed on the schedule the sender set."
        cta={{ label: 'Go to TimelyCapsule', href: '/' }}
      />
    );
  }

  if (state === 'rate-limited') {
    /*
      The one state that used to stop rather than conclude: it named the
      problem and then offered nothing — no way to retry, no sense of how
      long, and no way onward, on a page reached by someone who has done
      nothing wrong but reload. Retrying is the whole of what they want, so
      it is the action; the sentence says plainly that waiting is what
      resolves it, without inventing a countdown we cannot honour.
    */
    return (
      <SystemPage
        state="Paused"
        headline="Too many attempts."
        body="This link is being opened too often. Give it a minute, then try again — nothing has happened to the capsule."
        cta={{ label: 'Try again', href: `${base}/${token}${typeof window === 'undefined' ? '' : window.location.hash}` }}
      />
    );
  }

  if (state === 'locked' && data?.status === 'locked') {
    return (
      <LockedWait
        token={token}
        data={data}
        onPlaceGate={(gateToken) => setPlaceGate(gateToken)}
        onIdentityGate={acceptIdentityGate}
      />
    );
  }

  if (state === 'unlocked' && data?.status === 'unlocked') {
    if (data.requireIdentityVerification && !data.identityVerified && !identityGate) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-6 text-center">
          <IdentityGate token={token} onSatisfied={acceptIdentityGate} />
        </main>
      );
    }

    // An older capsule kept its passphrase-protected key on the server; a new link carries it itself.
    if (!content && data.passphraseSeal && link?.format !== 'v2') {
      const seal = data.passphraseSeal;
      if (!link || link.format === 'legacy') {
        return (
          <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-6 text-center">
            <PassphraseGate
              hint={seal.hint}
              open={async (passphrase) => {
                const key = await openOlderPassphraseSeal(passphrase, seal.wrappedKeyB64);
                onOpened(await openWith({ format: 'legacy', capsuleKey: key }, key, data));
              }}
            />
          </main>
        );
      }
    }

    if (!content && link?.format === 'v2-passphrase') {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-6 px-6 text-center">
          <PassphraseGate
            hint={link.hint}
            open={async (passphrase) => onOpened(await openWith(link, await recipientCapsuleKey(link, passphrase), data))}
          />
        </main>
      );
    }

    // The likeliest failure here: a link forwarded or copied without the part after the #.
    if (!link) {
      return (
        <SystemPage
          state="Key missing"
          headline="This link is missing its key."
          body="The part after the # carries the key that opens this capsule, and some apps drop it when a link is forwarded. Ask the sender for the original link."
        />
      );
    }

    // A key was supplied and it did not open this capsule.
    if (decryptFailed) {
      return (
        <SystemPage
          state="Key mismatch"
          headline="This link did not open the capsule."
          body="The key it carries does not match, or what was stored has changed since it was sealed. Ask the sender for the original link."
        />
      );
    }

    if (!content) {
      return (
        <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6 py-16">
          <header className="flex items-start justify-between gap-4 border-b border-[var(--color-rule)] pb-4">
            <Hallmark>{data.publicId}</Hallmark>
            <Hallmark>Opening</Hallmark>
          </header>
          <p className="text-[length:var(--text-body-s)] text-secondary">Decrypting this capsule.</p>
        </main>
      );
    }

    return (
      <RevealCeremony
        token={token}
        publicId={data.publicId}
        senderName={data.senderName}
        opened={content.opened}
        thread={content.thread}
        media={data.media}
        location={data.location}
        replyPrompt={data.replyPrompt}
        repliesClosed={data.repliesClosed === true}
        allowDownload={data.allowDownload}
        alreadyOpened={data.alreadyOpened}
      />
    );
  }

  return null;
}
