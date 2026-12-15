import { z } from 'zod';
import { CapsuleTypeSchema } from './capsules';

/** Settings v1 (T-18, plan/02-UX-DESIGN.md §5.13) — Storage/Data/avatar-upload schemas not already owned by another module's contracts file. */

// --- Storage tab ---

export const LargestCapsuleSchema = z.object({
  id: z.string().uuid(),
  publicId: z.string(),
  title: z.string().nullable(),
  // Lets the client fall back to `capsuleName()`'s "For yourself"/"For
  // someone else" reading instead of a bare "Untitled capsule" placeholder
  // (CapsuleRow's `capsuleName()` doc comment explains why that placeholder
  // was removed everywhere else).
  type: CapsuleTypeSchema,
  sizeBytes: z.number(),
});
export type LargestCapsule = z.infer<typeof LargestCapsuleSchema>;

export const StorageResponseSchema = z.object({
  usedBytes: z.number(),
  quotaBytes: z.number().nullable(), // null = unlimited plan
  largest: z.array(LargestCapsuleSchema),
  /** M4 — bytes reclaimed from capsules whose storage term has ended. Stated as a fact of the account's history, not subtracted silently. */
  releasedBytes: z.number(),
  /** How many capsules hold at least one released enclosure. */
  releasedCapsuleCount: z.number(),
  /** The next capsule due to have its enclosures released, if any. Null when nothing is scheduled. */
  nextRelease: z
    .object({
      capsuleId: z.string().uuid(),
      title: z.string().nullable(),
      type: CapsuleTypeSchema,
      releaseAt: z.string(),
    })
    .nullable(),
});
export type StorageResponse = z.infer<typeof StorageResponseSchema>;

// --- Avatar upload ---

export const AvatarUploadRequestSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
});
export type AvatarUploadRequest = z.infer<typeof AvatarUploadRequestSchema>;

export const AvatarUploadResponseSchema = z.object({
  uploadUrl: z.string().url(),
  avatarKey: z.string(),
});
export type AvatarUploadResponse = z.infer<typeof AvatarUploadResponseSchema>;

// --- Data export (F-none, ticket text: "async zip job → email link") ---

export const ExportResponseSchema = z.object({
  /** The backing `scheduled_actions` row id — export state is tracked there like every other future/background action, not a bespoke table. */
  jobId: z.string().uuid(),
});
export type ExportResponse = z.infer<typeof ExportResponseSchema>;

// --- Account deletion (F8, 02-UX-DESIGN.md §7) ---

/** A capsule that will keep being delivered after the account is deleted. */
export const DeletionPreviewItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string().nullable(),
  type: CapsuleTypeSchema,
  cover: z
    .object({ kind: z.enum(['gradient', 'image']), value: z.string(), theme: z.string().optional() })
    .nullable(),
  recipientCount: z.number(),
});
export type DeletionPreviewItem = z.infer<typeof DeletionPreviewItemSchema>;

/**
 * What deleting the account does to the person's capsules. Sealed and already-opened capsules with at least one
 * recipient are kept and still delivered, with no owner. Everything else (drafts, capsules in the trash, withdrawn
 * or expired ones, and sealed capsules nobody can receive) is deleted with its files. No decision is asked of the
 * person; there is nothing to choose.
 */
export const DeletionPreviewResponseSchema = z.object({
  kept: z.array(DeletionPreviewItemSchema),
  deletedCount: z.number(),
});
export type DeletionPreviewResponse = z.infer<typeof DeletionPreviewResponseSchema>;

/** Re-authentication is a password, or, for an account that signs in with Google, a fresh Google token bound to the nonce. */
export const DeleteAccountRequestSchema = z.union([
  z.object({ password: z.string().min(1) }),
  z.object({ googleIdToken: z.string().min(1) }),
]);
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

export const DeletionNonceResponseSchema = z.object({ nonce: z.string() });
export type DeletionNonceResponse = z.infer<typeof DeletionNonceResponseSchema>;

/** The account is disabled until `scheduledFor`; signing in again before then cancels the deletion. */
export const DeleteAccountResponseSchema = z.object({ scheduledFor: z.string().datetime() });
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;
