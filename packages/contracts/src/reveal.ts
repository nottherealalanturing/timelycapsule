import { z } from 'zod';
import { CoverSchema } from './capsules';

/**
 * Recipient (token-auth, no account) reveal experience — T-15,
 * plan/03-ARCHITECTURE.md §14 "RECIPIENT". `/r/:token` is the API path;
 * the web page lives at `/c/:token#k=...` (reserved since T-06).
 */

export const RevealStatusSchema = z.enum(['locked', 'unlocked', 'withdrawn', 'expired']);
export type RevealStatus = z.infer<typeof RevealStatusSchema>;

/** Public (non-secret) view of a seal on the locked page — never includes the passphrase itself, only its already-wrapped key blob. */
export const SealStatusSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('place'), satisfied: z.boolean(), name: z.string(), radiusM: z.number() }),
  z.object({ type: z.literal('passphrase'), satisfied: z.boolean(), hint: z.string(), wrappedKeyB64: z.string() }),
  z.object({ type: z.literal('identity'), satisfied: z.boolean() }),
]);
export type SealStatus = z.infer<typeof SealStatusSchema>;

export const RevealLockedResponseSchema = z.object({
  status: z.literal('locked'),
  publicId: z.string(),
  senderName: z.string(),
  cover: CoverSchema.nullable(),
  teaser: z.string().nullable(),
  unlockAt: z.string().nullable(),
  unlockLocal: z.object({ date: z.string(), time: z.string(), tz: z.string() }).nullable(),
  seals: z.array(SealStatusSchema),
  recipientDisplayName: z.string().nullable(),
  /**
   * When the sender sealed it — the elapsed half of the Dual Clock.
   *
   * Without this the recipient's waiting screen could only state what
   * remained, so the product's second signature device (`07 §III`, "carries
   * more brand than the logo, because it is on every screen") was missing from
   * the one screen `03 §V.3` calls the primary screen of the product. Faking
   * elapsed as zero was not an option — that renders exactly the demoralising
   * day-one case `07 §XV.5` exists to prevent — so the figure was omitted and
   * the gap recorded until the contract could carry it.
   *
   * Nullable because a capsule can be locked without having been sealed
   * through the normal path.
   */
  sealedAt: z.string().nullable(),
});
export type RevealLockedResponse = z.infer<typeof RevealLockedResponseSchema>;

const RevealMediaSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['image', 'video', 'audio', 'voice', 'document', 'archive', 'link', 'location']),
  caption: z.string().nullable(),
  position: z.number(),
  encMeta: z.record(z.string(), z.unknown()).nullable(),
  /**
   * Null when the enclosure has been released (M4) — there is no object
   * left to sign a URL for. Previously a required string, which is why the
   * reveal could only handle media it could serve, and why released
   * enclosures had to be filtered out of the letter entirely to avoid a
   * contract violation. A recipient should be told something was here and
   * is no longer, not shown a letter with a hole in it.
   */
  viewUrl: z.string().nullable(),
  released: z.boolean(),
  releasedAt: z.string().nullable(),
  mime: z.string().nullable(),
  originalName: z.string().nullable(),
});
export type RevealMedia = z.infer<typeof RevealMediaSchema>;

export const RevealUnlockedResponseSchema = z.object({
  status: z.literal('unlocked'),
  publicId: z.string(),
  senderName: z.string(),
  cover: CoverSchema.nullable(),
  contentDocEnc: z.string().nullable(), // base64 iv‖ciphertext — client decrypts with the fragment/passphrase-derived key
  media: z.array(RevealMediaSchema),
  location: z.object({ lat: z.number(), lng: z.number(), name: z.string() }).nullable(),
  replyPrompt: z.string().nullable(),
  /** True when the owner's account was deleted: existing replies can be read but new ones are refused. */
  repliesClosed: z.boolean().optional(),
  passphraseSeal: z.object({ hint: z.string(), wrappedKeyB64: z.string() }).nullable(),
  allowDownload: z.boolean(),
  recipientsVisible: z.boolean(),
  requireIdentityVerification: z.boolean(),
  identityVerified: z.boolean(),
  alreadyOpened: z.boolean(), // true on return visits — skip the ceremony replay
});
export type RevealUnlockedResponse = z.infer<typeof RevealUnlockedResponseSchema>;

export const RevealWithdrawnResponseSchema = z.object({ status: z.literal('withdrawn') });
export const RevealExpiredResponseSchema = z.object({ status: z.literal('expired') });

export const RevealResponseSchema = z.discriminatedUnion('status', [
  RevealLockedResponseSchema,
  RevealUnlockedResponseSchema,
  RevealWithdrawnResponseSchema,
  RevealExpiredResponseSchema,
]);
export type RevealResponse = z.infer<typeof RevealResponseSchema>;

// --- Actions ---

export const VerifyIdentityRequestSchema = z.object({ code: z.string().length(6) });
export type VerifyIdentityRequest = z.infer<typeof VerifyIdentityRequestSchema>;

export const VerifyIdentityResponseSchema = z.object({ gateToken: z.string() });
export type VerifyIdentityResponse = z.infer<typeof VerifyIdentityResponseSchema>;

export const RequestIdentityCodeResponseSchema = z.object({ sent: z.boolean() });

export const PlaceCheckRequestSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export type PlaceCheckRequest = z.infer<typeof PlaceCheckRequestSchema>;

export const PlaceCheckResponseSchema = z.object({
  withinRange: z.boolean(),
  distanceM: z.number(),
  bearingDeg: z.number(),
  gateToken: z.string().nullable(), // present only when withinRange
});
export type PlaceCheckResponse = z.infer<typeof PlaceCheckResponseSchema>;

export const RemindRequestSchema = z.object({ enabled: z.boolean() });
export type RemindRequest = z.infer<typeof RemindRequestSchema>;

export const ReactRequestSchema = z.object({
  // `max(8)` was sized for a literal emoji glyph; the reveal ceremony has
  // sent named phrases ("This landed", 11 chars) since the reaction chips
  // moved off emoji, so every real reaction was silently rejected client
  // -side before ever reaching the network. 40 comfortably fits the current
  // five phrases plus headroom, without inviting a free-text field.
  emoji: z.string().min(1).max(40),
  note: z.string().max(500).optional(),
});
export type ReactRequest = z.infer<typeof ReactRequestSchema>;

export const ReportRequestSchema = z.object({
  reason: z.enum(['spam', 'harassment', 'inappropriate', 'other']),
  details: z.string().max(1000).optional(),
});
export type ReportRequest = z.infer<typeof ReportRequestSchema>;

export const TzInferRequestSchema = z.object({ tz: z.string().min(1).max(100) });
export type TzInferRequest = z.infer<typeof TzInferRequestSchema>;
