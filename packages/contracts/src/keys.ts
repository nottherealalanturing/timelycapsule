import { z } from 'zod';

/**
 * New-format account key material (packages/crypto/V2.md). Every value here is public or
 * was encrypted on the user's device; the server can open none of it. Binary values are
 * unpadded base64url.
 */

/** Sent by current clients on every request. Compatibility signalling, not a security control. */
export const PROTOCOL_HEADER = 'TC-Protocol';
export const PROTOCOL_VERSION = '2';

export const CryptoVersionSchema = z.enum(['none', 'legacy', 'v2']);
export type CryptoVersion = z.infer<typeof CryptoVersionSchema>;

const B64 = z.string().min(1).max(1024).regex(/^[A-Za-z0-9_-]+$/);

export const SignedStateSchema = z.object({ state: B64, tag: B64 }).strict();

export const KeysetBundleSchema = z.object({
  userId: z.string().uuid(),
  /** Oldest first, ending with the current state. */
  chain: z.array(SignedStateSchema).min(1),
  envelope: B64,
  wrappedAuthKey: B64,
});
export type KeysetBundleWire = z.infer<typeof KeysetBundleSchema>;

export const KeysetResponseSchema = z.object({ keyset: KeysetBundleSchema.nullable() });

export const KeyNonceRequestSchema = z.object({ purpose: z.enum(['register', 'change']) }).strict();
export const KeyNonceResponseSchema = z.object({ userId: z.string().uuid(), nonce: B64 });

export const KeysetUploadSchema = z.object({ envelope: B64, wrappedAuthKey: B64, state: B64, tag: B64 }).strict();
export type KeysetUploadWire = z.infer<typeof KeysetUploadSchema>;

export const RegisterKeysetRequestSchema = z.object({ upload: KeysetUploadSchema, signature: B64 }).strict();

/** A key change needs a fresh sign-in and an emailed code; a session alone is not enough. */
export const ReauthSchema = z.union([
  z.object({ password: z.string().min(1).max(256) }).strict(),
  z.object({ googleIdToken: z.string().min(1).max(4096) }).strict(),
]);
export const StageKeyChangeRequestSchema = z
  .object({ upload: KeysetUploadSchema, reauth: ReauthSchema, emailCode: z.string().min(1).max(12) })
  .strict();
export const PendingKeysetResponseSchema = z.object({
  pending: z.object({ upload: KeysetUploadSchema, expiresAt: z.string() }).nullable(),
});
/** Signatures travel only with the commit, so only the client that verified the pending data can commit it. */
export const CommitKeyChangeRequestSchema = z.object({ signature: B64, newKeySignature: B64.nullable() }).strict();
export const CommitKeyChangeResponseSchema = z.object({ epoch: z.number().int().positive() });

/** Claiming a guest capsule into a new-format account: ownership and the owner's key wraps move together. */
export const ClaimGuestRequestSchema = z
  .object({
    guestToken: z.string().min(1).max(512),
    wraps: z.array(z.object({ capsuleId: z.string().uuid(), ownerKeyWrap: z.string().min(1).max(256) }).strict()).max(10),
  })
  .strict();
export type ClaimGuestRequest = z.infer<typeof ClaimGuestRequestSchema>;
export const ClaimGuestResponseSchema = z.object({ claimed: z.array(z.string().uuid()) });

/** Public: what a client must know before it chooses a format. */
export const ProtocolStateSchema = z.object({
  protocol: z.literal(PROTOCOL_VERSION),
  v2: z.boolean(),
  creationPaused: z.boolean(),
});
export type ProtocolState = z.infer<typeof ProtocolStateSchema>;
