import {
  ApiErrorSchema,
  AuthResponseSchema,
  CapsuleActivityResponseSchema,
  CapsuleListResponseSchema,
  CapsuleResponseSchema,
  SystemTimeResponseSchema,
  AddCollectionItemRequestSchema,
  AvatarUploadRequestSchema,
  AvatarUploadResponseSchema,
  BlocksListResponseSchema,
  ChangeEmailRequestSchema,
  ChangePasswordRequestSchema,
  CollectionResponseSchema,
  CollectionsListResponseSchema,
  CompleteMediaRequestSchema,
  ConfirmEmailChangeRequestSchema,
  ContactGroupResponseSchema,
  ContactGroupsListResponseSchema,
  ContactResponseSchema,
  ContactsListResponseSchema,
  CreateBlockRequestSchema,
  CreateCapsuleRequestSchema,
  CreateCollectionRequestSchema,
  CreateContactGroupRequestSchema,
  CreateContactRequestSchema,
  CreateMediaTicketRequestSchema,
  CreateMediaTicketResponseSchema,
  CreateRecipientRequestSchema,
  CreateRecipientResponseSchema,
  NewLinkResponseSchema,
  CreateTagRequestSchema,
  DeleteAccountRequestSchema,
  DeleteAccountResponseSchema,
  DeletionNonceResponseSchema,
  DeletionPreviewResponseSchema,
  ExportResponseSchema,
  ExtendCapsuleRequestSchema,
  ForgotPasswordRequestSchema,
  GoogleOAuthRequestSchema,
  CreateGuestCapsuleRequestSchema,
  GuestCapsuleResponseSchema,
  GuestSessionResponseSchema,
  PatchGuestCapsuleRequestSchema,
  LoginRequestSchema,
  MediaListResponseSchema,
  MediaResponseSchema,
  MediaViewResponseSchema,
  MeResponseSchema,
  NotificationPrefsResponseSchema,
  NotificationPrefsSchema,
  PatchCapsuleRequestSchema,
  PatchCollectionRequestSchema,
  PatchContactGroupRequestSchema,
  PatchContactRequestSchema,
  PatchMediaRequestSchema,
  PatchMeRequestSchema,
  PatchRecipientRequestSchema,
  PatchTagRequestSchema,
  PlaceCheckRequestSchema,
  PlaceCheckResponseSchema,
  ReverseGeocodeRequestSchema,
  ReverseGeocodeResponseSchema,
  PutCapsuleTagsRequestSchema,
  PutFavoriteRequestSchema,
  ReplyListResponseSchema,
  ReplySchema,
  ReplyThreadListResponseSchema,
  SenderWriteReplyRequestSchema,
  WriteReplyRequestSchema,
  ReceivedListResponseSchema,
  RecipientResponseSchema,
  RecipientsListResponseSchema,
  RemindRequestSchema,
  ReorderCollectionItemsRequestSchema,
  ReportRequestSchema,
  RequestIdentityCodeResponseSchema,
  RecoveryKeyRequestSchema,
  RecoveryKeyResponseSchema,
  ResetPasswordRequestSchema,
  RevealResponseSchema,
  SearchResponseSchema,
  SessionsResponseSchema,
  SetContactGroupMemberRequestSchema,
  SetInitialPasswordRequestSchema,
  SetOwnerKeyWrapRequestSchema,
  SignupRequestSchema,
  StorageResponseSchema,
  TagResponseSchema,
  TagsListResponseSchema,
  TzInferRequestSchema,
  VerifyEmailRequestSchema,
  VerifyIdentityRequestSchema,
  VerifyIdentityResponseSchema,
  type AddCollectionItemRequest,
  type AuthResponse,
  type AvatarUploadRequest,
  type ChangeEmailRequest,
  type ChangePasswordRequest,
  type CompleteMediaRequest,
  type ConfirmEmailChangeRequest,
  type CreateBlockRequest,
  type CreateCapsuleRequest,
  type CreateCollectionRequest,
  type CreateContactGroupRequest,
  type CreateContactRequest,
  type CreateMediaTicketRequest,
  type CreateRecipientRequest,
  type CreateTagRequest,
  type DeleteAccountRequest,
  type ExtendCapsuleRequest,
  type ForgotPasswordRequest,
  type GoogleOAuthRequest,
  type CreateGuestCapsuleRequest,
  type PatchGuestCapsuleRequest,
  type ListCapsulesQuery,
  type LoginRequest,
  type MeResponse,
  type NotificationPrefs,
  type PatchCapsuleRequest,
  type PatchCollectionRequest,
  type PatchContactGroupRequest,
  type PatchContactRequest,
  type PatchMediaRequest,
  type PatchMeRequest,
  type PatchRecipientRequest,
  type PatchTagRequest,
  type PlaceCheckRequest,
  type ReverseGeocodeRequest,
  type ReorderCollectionItemsRequest,
  type ReportRequest,
  type ResetPasswordRequest,
  type SetInitialPasswordRequest,
  type SignupRequest,
  type VerifyEmailRequest,
} from '@tc/contracts';
import { z } from 'zod';
import { ClaimGuestResponseSchema, KeyNonceResponseSchema, KeysetResponseSchema, PendingKeysetResponseSchema, PROTOCOL_HEADER, PROTOCOL_VERSION, CommitKeyChangeResponseSchema, type ClaimGuestRequest, type KeysetUploadWire } from '@tc/contracts';
import { API_URL } from './api-url';
import { refreshSession } from './session-refresh';
import type { KeysApi } from './v2/account-keys';
import { getTokens } from './token-store';

export class ApiClientError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    /** The envelope's `details`, when the API sent one (for example `{ sealType }` on `seal_not_satisfied`). */
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  /** A guest session token (T-15b) — mutually exclusive with `auth`, no refresh flow. */
  bearer?: string;
  /** internal: prevents infinite retry loops on the refresh call itself */
  _retried?: boolean;
}

async function request<T>(path: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = false, bearer, _retried = false } = options;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', [PROTOCOL_HEADER]: PROTOCOL_VERSION };

  if (auth) {
    const tokens = getTokens();
    if (tokens) headers.Authorization = `Bearer ${tokens.accessToken}`;
  } else if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && auth && !_retried) {
    const outcome = await refreshSession(API_URL);
    if (outcome === 'refreshed') {
      return request(path, schema, { ...options, _retried: true });
    }
    if (outcome === 'unavailable') {
      // Not a 401: the session was never judged, so nothing may sign the user out.
      throw new ApiClientError('service_unavailable', 'We can’t reach the server right now. Please try again.', 503);
    }
  }

  if (!res.ok) {
    const raw = await res.json().catch(() => null);
    const parsed = ApiErrorSchema.safeParse(raw);
    if (parsed.success) {
      throw new ApiClientError(parsed.data.error.code, parsed.data.error.message, res.status, parsed.data.error.details);
    }
    // Strict parsing alone was too brittle to be the only path. `requestId`
    // was going out as a number against a schema declaring a string, which
    // failed the whole envelope and erased the `code`/`message` from every
    // error in the app — the fault is fixed at the source, but a single
    // unrelated field drifting should never again cost us the two fields the
    // interface actually speaks to people with. So: if the parts we need are
    // present and well-typed, use them, whatever else the envelope carries.
    const loose = raw as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null;
    if (typeof loose?.error?.code === 'string' && typeof loose.error.message === 'string') {
      throw new ApiClientError(loose.error.code, loose.error.message, res.status, loose.error.details);
    }
    throw new ApiClientError('internal_error', 'Something went wrong', res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return schema.parse(await res.json());
}

export const authApi = {
  signup: (input: SignupRequest) =>
    request('/auth/signup', AuthResponseSchema, { method: 'POST', body: SignupRequestSchema.parse(input) }),

  login: (input: LoginRequest) =>
    request('/auth/login', AuthResponseSchema, { method: 'POST', body: LoginRequestSchema.parse(input) }),

  googleOAuth: (input: GoogleOAuthRequest) =>
    request('/auth/oauth/google', AuthResponseSchema, {
      method: 'POST',
      body: GoogleOAuthRequestSchema.parse(input),
    }),

  logout: () => request('/auth/logout', z.void(), { method: 'POST', auth: true, body: {} }),

  verifyEmail: (input: VerifyEmailRequest) =>
    request('/auth/verify-email', MeResponseSchema, {
      method: 'POST',
      auth: true,
      body: VerifyEmailRequestSchema.parse(input),
    }),

  resendVerifyEmail: () => request('/auth/verify-email/resend', z.unknown(), { method: 'POST', auth: true }),

  forgotPassword: (input: ForgotPasswordRequest) =>
    request('/auth/password/forgot', z.unknown(), {
      method: 'POST',
      body: ForgotPasswordRequestSchema.parse(input),
    }),

  /** Step 1 of a reset that keeps capsules openable: returns only the recovery-code wrap. Does not consume the token. */
  getResetRecoveryKey: (token: string) =>
    request('/auth/password/reset/recovery-key', RecoveryKeyResponseSchema, {
      method: 'POST',
      body: RecoveryKeyRequestSchema.parse({ token }),
    }),

  resetPassword: (input: ResetPasswordRequest) =>
    request('/auth/password/reset', z.unknown(), {
      method: 'POST',
      body: ResetPasswordRequestSchema.parse(input),
    }),

  getMe: () => request('/me', MeResponseSchema, { auth: true }),

  patchMe: (input: PatchMeRequest) =>
    request('/me', MeResponseSchema, { method: 'PATCH', auth: true, body: PatchMeRequestSchema.parse(input) }),

  changePassword: (input: ChangePasswordRequest) =>
    request('/auth/password/change', z.void(), { method: 'POST', auth: true, body: ChangePasswordRequestSchema.parse(input) }),

  setInitialPassword: (input: SetInitialPasswordRequest) =>
    request('/auth/password/set-initial', MeResponseSchema, {
      method: 'POST',
      auth: true,
      body: SetInitialPasswordRequestSchema.parse(input),
    }),

  requestEmailChange: (input: ChangeEmailRequest) =>
    request('/me/email/change', z.unknown(), { method: 'POST', auth: true, body: ChangeEmailRequestSchema.parse(input) }),

  confirmEmailChange: (input: ConfirmEmailChangeRequest) =>
    request('/me/email/confirm', MeResponseSchema, {
      method: 'POST',
      auth: true,
      body: ConfirmEmailChangeRequestSchema.parse(input),
    }),
};

export const systemApi = {
  time: () => request('/system/time', SystemTimeResponseSchema),
};

export const capsulesApi = {
  create: (input: CreateCapsuleRequest) =>
    request('/capsules', CapsuleResponseSchema, { method: 'POST', auth: true, body: CreateCapsuleRequestSchema.parse(input) }),

  list: (query: Partial<ListCapsulesQuery> = {}) => {
    const entries = Object.entries(query).filter(([, v]) => v !== undefined) as [string, string | number][];
    const params = new URLSearchParams(entries.map(([k, v]) => [k, String(v)]));
    return request(`/capsules?${params}`, CapsuleListResponseSchema, { auth: true });
  },

  get: (id: string) => request(`/capsules/${id}`, CapsuleResponseSchema, { auth: true }),

  patch: (id: string, input: PatchCapsuleRequest) =>
    request(`/capsules/${id}`, CapsuleResponseSchema, {
      method: 'PATCH',
      auth: true,
      body: PatchCapsuleRequestSchema.partial().parse(input),
    }),

  setOwnerKeyWrap: (id: string, ownerKeyWrap: string) =>
    request(`/capsules/${id}/owner-key-wrap`, CapsuleResponseSchema, {
      method: 'PATCH',
      auth: true,
      body: SetOwnerKeyWrapRequestSchema.parse({ ownerKeyWrap }),
    }),

  /** `baseContentSha256` names the letter being sealed, so another device's draft cannot be sealed instead. */
  seal: (id: string, baseContentSha256: string) =>
    request(`/capsules/${id}/seal`, CapsuleResponseSchema, { method: 'POST', auth: true, body: { baseContentSha256 } }),

  duplicate: (id: string) =>
    request(`/capsules/${id}/duplicate`, CapsuleResponseSchema, { method: 'POST', auth: true, body: {} }),

  archive: (id: string) => request(`/capsules/${id}/archive`, CapsuleResponseSchema, { method: 'POST', auth: true, body: {} }),

  unarchive: (id: string) =>
    request(`/capsules/${id}/unarchive`, CapsuleResponseSchema, { method: 'POST', auth: true, body: {} }),

  trash: (id: string) => request(`/capsules/${id}/trash`, CapsuleResponseSchema, { method: 'POST', auth: true, body: {} }),

  restore: (id: string) => request(`/capsules/${id}/restore`, CapsuleResponseSchema, { method: 'POST', auth: true, body: {} }),

  withdraw: (id: string) => request(`/capsules/${id}/withdraw`, CapsuleResponseSchema, { method: 'POST', auth: true, body: {} }),

  extend: (id: string, input: ExtendCapsuleRequest) =>
    request(`/capsules/${id}/extend`, CapsuleResponseSchema, {
      method: 'POST',
      auth: true,
      body: ExtendCapsuleRequestSchema.parse(input),
    }),

  activity: (id: string) => request(`/capsules/${id}/activity`, CapsuleActivityResponseSchema, { auth: true }),

  replies: (id: string) => request(`/capsules/${id}/replies`, ReplyThreadListResponseSchema, { auth: true }),

  reply: (id: string, recipientId: string, message: { messageId: string; bodyEnc: string }) =>
    request(`/capsules/${id}/replies`, z.object({ reply: ReplySchema }), {
      method: 'POST',
      auth: true,
      body: SenderWriteReplyRequestSchema.parse({ recipientId, ...message }),
    }),

  purge: (id: string) => request(`/capsules/${id}/purge`, z.void(), { method: 'POST', auth: true, body: {} }),
};

export const recipientsApi = {
  list: (capsuleId: string) => request(`/capsules/${capsuleId}/recipients`, RecipientsListResponseSchema, { auth: true }),

  create: (capsuleId: string, input: CreateRecipientRequest) =>
    request(`/capsules/${capsuleId}/recipients`, CreateRecipientResponseSchema, {
      method: 'POST',
      auth: true,
      body: CreateRecipientRequestSchema.parse(input),
    }),

  patch: (capsuleId: string, recipientId: string, input: PatchRecipientRequest) =>
    request(`/capsules/${capsuleId}/recipients/${recipientId}`, RecipientResponseSchema, {
      method: 'PATCH',
      auth: true,
      body: PatchRecipientRequestSchema.parse(input),
    }),

  delete: (capsuleId: string, recipientId: string) =>
    request(`/capsules/${capsuleId}/recipients/${recipientId}`, z.void(), { method: 'DELETE', auth: true }),

  /**
   * Asks the server to email a notice that something is waiting. No body: the recipient's link holds the
   * capsule key, so it never leaves this browser except by the owner's own hand.
   */
  announce: (capsuleId: string, recipientId: string) =>
    request(`/capsules/${capsuleId}/recipients/${recipientId}/announce`, z.object({}), {
      method: 'POST',
      auth: true,
    }),

  /**
   * Replaces the recipient's link (the previous one stops working). Sends nothing: no body, and never a key.
   * The one-time token comes back once and is turned into a link in the browser.
   */
  newLink: (capsuleId: string, recipientId: string) =>
    request(`/capsules/${capsuleId}/recipients/${recipientId}/new-link`, NewLinkResponseSchema, {
      method: 'POST',
      auth: true,
    }),

  resendInvite: (capsuleId: string, recipientId: string) =>
    request(`/capsules/${capsuleId}/recipients/${recipientId}/resend-invite`, z.object({}), {
      method: 'POST',
      auth: true,
    }),
};

export const mediaApi = {
  list: (capsuleId: string) => request(`/capsules/${capsuleId}/media`, MediaListResponseSchema, { auth: true }),

  createTicket: (capsuleId: string, input: CreateMediaTicketRequest) =>
    request(`/capsules/${capsuleId}/media/tickets`, CreateMediaTicketResponseSchema, {
      method: 'POST',
      auth: true,
      body: CreateMediaTicketRequestSchema.parse(input),
    }),

  complete: (mediaId: string, input: CompleteMediaRequest) =>
    request(`/media/${mediaId}/complete`, MediaResponseSchema, {
      method: 'POST',
      auth: true,
      body: CompleteMediaRequestSchema.parse(input),
    }),

  patch: (mediaId: string, input: PatchMediaRequest) =>
    request(`/media/${mediaId}`, MediaResponseSchema, {
      method: 'PATCH',
      auth: true,
      body: PatchMediaRequestSchema.parse(input),
    }),

  delete: (mediaId: string) => request(`/media/${mediaId}`, z.void(), { method: 'DELETE', auth: true }),

  view: (mediaId: string) => request(`/media/${mediaId}/view`, MediaViewResponseSchema, { auth: true }),

  /**
   * Releases every enclosure this capsule still holds in storage (M4).
   * Capsule-level and irreversible: the letter, the record and the replies
   * survive, the files do not.
   */
  release: (capsuleId: string) =>
    request(
      `/capsules/${capsuleId}/media/release`,
      z.object({ released: z.number(), alreadyReleased: z.number(), bytesReclaimed: z.number() }),
      { method: 'POST', auth: true },
    ),
};

export const revealApi = {
  get: (token: string, gates: { placeGate?: string; identityGate?: string } = {}) => {
    const query = new URLSearchParams();
    if (gates.placeGate) query.set('placeGate', gates.placeGate);
    if (gates.identityGate) query.set('identityGate', gates.identityGate);
    const qs = query.toString();
    return request(`/r/${token}${qs ? `?${qs}` : ''}`, RevealResponseSchema);
  },

  requestIdentityCode: (token: string) =>
    request(`/r/${token}/verify/request`, RequestIdentityCodeResponseSchema, { method: 'POST', body: {} }),

  verifyIdentity: (token: string, code: string) =>
    request(`/r/${token}/verify`, VerifyIdentityResponseSchema, {
      method: 'POST',
      body: VerifyIdentityRequestSchema.parse({ code }),
    }),

  placeCheck: (token: string, input: PlaceCheckRequest) =>
    request(`/r/${token}/place-check`, PlaceCheckResponseSchema, {
      method: 'POST',
      body: PlaceCheckRequestSchema.parse(input),
    }),

  remind: (token: string, enabled: boolean) =>
    request(`/r/${token}/remind`, z.void(), { method: 'POST', body: RemindRequestSchema.parse({ enabled }) }),

  /**
   * The completed-reading signal for `expiry_strict` capsules — call once,
   * right after the letter has actually been decrypted client-side (not on
   * page load, not on ceremony completion). A no-op server-side for every
   * non-strict capsule, so calling it unconditionally on every successful
   * decrypt is safe and correct.
   */
  confirmRead: (token: string) => request(`/r/${token}/confirm-read`, z.void(), { method: 'POST', body: {} }),

  listReplies: (token: string) => request(`/r/${token}/replies`, ReplyListResponseSchema),

  reply: (token: string, message: { messageId: string; bodyEnc: string }) =>
    request(`/r/${token}/replies`, z.object({ reply: ReplySchema }), {
      method: 'POST',
      body: WriteReplyRequestSchema.parse(message),
    }),

  report: (token: string, input: ReportRequest) =>
    request(`/r/${token}/report`, z.void(), { method: 'POST', body: ReportRequestSchema.parse(input) }),

  tzInfer: (token: string, tz: string) =>
    request(`/r/${token}/tz-infer`, z.void(), { method: 'POST', body: TzInferRequestSchema.parse({ tz }) }),

  save: (token: string) => request(`/r/${token}/save`, z.void(), { method: 'POST', auth: true, body: {} }),
};

export const guestApi = {
  createSession: () => request('/guest/sessions', GuestSessionResponseSchema, { method: 'POST', body: {} }),

  createCapsule: (guestToken: string, input: CreateGuestCapsuleRequest) =>
    request('/guest/capsules', GuestCapsuleResponseSchema, {
      method: 'POST',
      bearer: guestToken,
      body: CreateGuestCapsuleRequestSchema.parse(input),
    }),

  patchCapsule: (guestToken: string, capsuleId: string, input: PatchGuestCapsuleRequest) =>
    request(`/guest/capsules/${capsuleId}`, GuestCapsuleResponseSchema, {
      method: 'PATCH',
      bearer: guestToken,
      body: PatchGuestCapsuleRequestSchema.parse(input),
    }),

  sealCapsule: (guestToken: string, capsuleId: string, baseContentSha256: string) =>
    request(`/guest/capsules/${capsuleId}/seal`, GuestCapsuleResponseSchema, {
      method: 'POST',
      bearer: guestToken,
      body: { baseContentSha256 },
    }),

  /** Signed in with new-format keys: ownership and the owner's key wraps move together. */
  claim: (input: ClaimGuestRequest) =>
    request('/guest/claim', ClaimGuestResponseSchema, { method: 'POST', auth: true, body: input }),

  replies: (guestToken: string, capsuleId: string) =>
    request(`/guest/capsules/${capsuleId}/replies`, ReplyThreadListResponseSchema, { bearer: guestToken }),

  getCapsule: (guestToken: string, capsuleId: string) =>
    request(`/guest/capsules/${capsuleId}`, GuestCapsuleResponseSchema, { bearer: guestToken }),

  /**
   * M5 — the same request/response shapes `mediaApi` uses (guest media is
   * the identical pipeline, just scoped to a guest session instead of an
   * account), each carrying the guest bearer token as its first argument to
   * match every other function in this object.
   */
  media: {
    list: (guestToken: string, capsuleId: string) =>
      request(`/guest/capsules/${capsuleId}/media`, MediaListResponseSchema, { bearer: guestToken }),

    createTicket: (guestToken: string, capsuleId: string, input: CreateMediaTicketRequest) =>
      request(`/guest/capsules/${capsuleId}/media/tickets`, CreateMediaTicketResponseSchema, {
        method: 'POST',
        bearer: guestToken,
        body: CreateMediaTicketRequestSchema.parse(input),
      }),

    complete: (guestToken: string, mediaId: string, input: CompleteMediaRequest) =>
      request(`/guest/media/${mediaId}/complete`, MediaResponseSchema, {
        method: 'POST',
        bearer: guestToken,
        body: CompleteMediaRequestSchema.parse(input),
      }),

    patch: (guestToken: string, mediaId: string, input: PatchMediaRequest) =>
      request(`/guest/media/${mediaId}`, MediaResponseSchema, {
        method: 'PATCH',
        bearer: guestToken,
        body: PatchMediaRequestSchema.parse(input),
      }),

    delete: (guestToken: string, mediaId: string) =>
      request(`/guest/media/${mediaId}`, z.void(), { method: 'DELETE', bearer: guestToken }),

    view: (guestToken: string, mediaId: string) =>
      request(`/guest/media/${mediaId}/view`, MediaViewResponseSchema, { bearer: guestToken }),
  },
};

export const receivedApi = {
  list: () => request('/received', ReceivedListResponseSchema, { auth: true }),

  report: (recipientId: string, input: ReportRequest) =>
    request(`/received/${recipientId}/report`, z.void(), { method: 'POST', auth: true, body: ReportRequestSchema.parse(input) }),
};

export const blocksApi = {
  list: () => request('/blocks', BlocksListResponseSchema, { auth: true }),

  create: (input: CreateBlockRequest) =>
    request('/blocks', z.object({ block: z.unknown() }), { method: 'POST', auth: true, body: CreateBlockRequestSchema.parse(input) }),

  delete: (email: string) => request(`/blocks/${encodeURIComponent(email)}`, z.void(), { method: 'DELETE', auth: true }),
};

export const contactsApi = {
  list: () => request('/contacts', ContactsListResponseSchema, { auth: true }),

  create: (input: CreateContactRequest) =>
    request('/contacts', ContactResponseSchema, { method: 'POST', auth: true, body: CreateContactRequestSchema.parse(input) }),

  patch: (id: string, input: PatchContactRequest) =>
    request(`/contacts/${id}`, ContactResponseSchema, { method: 'PATCH', auth: true, body: PatchContactRequestSchema.parse(input) }),

  delete: (id: string) => request(`/contacts/${id}`, z.void(), { method: 'DELETE', auth: true }),
};

export const contactGroupsApi = {
  list: () => request('/contact-groups', ContactGroupsListResponseSchema, { auth: true }),

  create: (input: CreateContactGroupRequest) =>
    request('/contact-groups', ContactGroupResponseSchema, {
      method: 'POST',
      auth: true,
      body: CreateContactGroupRequestSchema.parse(input),
    }),

  patch: (id: string, input: PatchContactGroupRequest) =>
    request(`/contact-groups/${id}`, ContactGroupResponseSchema, {
      method: 'PATCH',
      auth: true,
      body: PatchContactGroupRequestSchema.parse(input),
    }),

  delete: (id: string) => request(`/contact-groups/${id}`, z.void(), { method: 'DELETE', auth: true }),

  addMember: (groupId: string, contactId: string) =>
    request(`/contact-groups/${groupId}/members`, z.void(), {
      method: 'POST',
      auth: true,
      body: SetContactGroupMemberRequestSchema.parse({ contactId }),
    }),

  removeMember: (groupId: string, contactId: string) =>
    request(`/contact-groups/${groupId}/members/${contactId}`, z.void(), { method: 'DELETE', auth: true }),
};

export const tagsApi = {
  list: () => request('/tags', TagsListResponseSchema, { auth: true }),

  create: (input: CreateTagRequest) =>
    request('/tags', TagResponseSchema, { method: 'POST', auth: true, body: CreateTagRequestSchema.parse(input) }),

  patch: (id: string, input: PatchTagRequest) =>
    request(`/tags/${id}`, TagResponseSchema, { method: 'PATCH', auth: true, body: PatchTagRequestSchema.parse(input) }),

  delete: (id: string) => request(`/tags/${id}`, z.void(), { method: 'DELETE', auth: true }),

  putForCapsule: (capsuleId: string, tagIds: string[]) =>
    request(`/capsules/${capsuleId}/tags`, z.void(), {
      method: 'PUT',
      auth: true,
      body: PutCapsuleTagsRequestSchema.parse({ tagIds }),
    }),
};

export const favoritesApi = {
  set: (capsuleId: string, value: boolean) =>
    request(`/capsules/${capsuleId}/favorite`, z.void(), {
      method: 'PUT',
      auth: true,
      body: PutFavoriteRequestSchema.parse({ value }),
    }),
};

export const collectionsApi = {
  list: () => request('/collections', CollectionsListResponseSchema, { auth: true }),

  create: (input: CreateCollectionRequest) =>
    request('/collections', CollectionResponseSchema, { method: 'POST', auth: true, body: CreateCollectionRequestSchema.parse(input) }),

  patch: (id: string, input: PatchCollectionRequest) =>
    request(`/collections/${id}`, CollectionResponseSchema, {
      method: 'PATCH',
      auth: true,
      body: PatchCollectionRequestSchema.parse(input),
    }),

  delete: (id: string) => request(`/collections/${id}`, z.void(), { method: 'DELETE', auth: true }),

  addItem: (collectionId: string, input: AddCollectionItemRequest) =>
    request(`/collections/${collectionId}/items`, z.void(), {
      method: 'POST',
      auth: true,
      body: AddCollectionItemRequestSchema.parse(input),
    }),

  removeItem: (collectionId: string, capsuleId: string) =>
    request(`/collections/${collectionId}/items/${capsuleId}`, z.void(), { method: 'DELETE', auth: true }),

  reorderItems: (collectionId: string, input: ReorderCollectionItemsRequest) =>
    request(`/collections/${collectionId}/items`, z.void(), {
      method: 'PUT',
      auth: true,
      body: ReorderCollectionItemsRequestSchema.parse(input),
    }),
};

export const searchApi = {
  query: (q: string) => request(`/search?q=${encodeURIComponent(q)}`, SearchResponseSchema, { auth: true }),
};

export const sessionsApi = {
  list: () => request('/auth/sessions', SessionsResponseSchema, { auth: true }),

  revoke: (id: string) => request(`/auth/sessions/${id}`, z.void(), { method: 'DELETE', auth: true }),
};

export const notificationPrefsApi = {
  get: () => request('/me/notification-prefs', NotificationPrefsResponseSchema, { auth: true }),

  put: (input: NotificationPrefs) =>
    request('/me/notification-prefs', NotificationPrefsResponseSchema, {
      method: 'PUT',
      auth: true,
      body: NotificationPrefsSchema.parse(input),
    }),
};

export const settingsApi = {
  getStorage: () => request('/me/storage', StorageResponseSchema, { auth: true }),

  createAvatarUpload: (input: AvatarUploadRequest) =>
    request('/me/avatar', AvatarUploadResponseSchema, { method: 'POST', auth: true, body: AvatarUploadRequestSchema.parse(input) }),

  requestExport: () => request('/me/export', ExportResponseSchema, { method: 'POST', auth: true, body: {} }),

  getDeletionPreview: () => request('/me/deletion-preview', DeletionPreviewResponseSchema, { auth: true }),

  getDeletionNonce: () => request('/me/deletion-nonce', DeletionNonceResponseSchema, { method: 'POST', auth: true, body: {} }),

  deleteAccount: (input: DeleteAccountRequest) =>
    request('/me', DeleteAccountResponseSchema, { method: 'DELETE', auth: true, body: DeleteAccountRequestSchema.parse(input) }),
};

/**
 * A single, explicit action (PlaceMemoryDialog's "Look up this place"
 * button) — never called just because coordinates exist. See
 * packages/contracts/src/places.ts for why this is stateless server-side.
 */
export const placesApi = {
  reverseGeocode: (input: ReverseGeocodeRequest) =>
    request('/places/reverse-geocode', ReverseGeocodeResponseSchema, {
      method: 'POST',
      auth: true,
      body: ReverseGeocodeRequestSchema.parse(input),
    }),
};

export const keysApi: KeysApi = {
  get: async (sinceEpoch) =>
    (await request(`/keys${sinceEpoch ? `?since=${sinceEpoch}` : ''}`, KeysetResponseSchema, { auth: true })).keyset,
  nonce: (purpose) => request('/keys/nonce', KeyNonceResponseSchema, { method: 'POST', auth: true, body: { purpose } }),
  register: async (upload: KeysetUploadWire, signature) => {
    const { keyset } = await request('/keys', KeysetResponseSchema, { method: 'POST', auth: true, body: { upload, signature } });
    if (!keyset) throw new ApiClientError('internal_error', 'Something went wrong', 500);
    return keyset;
  },
  emailCode: async () => void (await request('/keys/email-code', z.object({}), { method: 'POST', auth: true, body: {} })),
  stage: async (upload, reauth, emailCode) =>
    void (await request('/keys/pending', z.object({}), { method: 'POST', auth: true, body: { upload, reauth, emailCode } })),
  pending: async () => (await request('/keys/pending', PendingKeysetResponseSchema, { auth: true })).pending?.upload ?? null,
  cancel: () => request('/keys/pending', z.void(), { method: 'DELETE', auth: true }),
  commit: async (signature, newKeySignature) =>
    void (await request('/keys/pending/commit', CommitKeyChangeResponseSchema, {
      method: 'POST',
      auth: true,
      body: { signature, newKeySignature },
    })),
};

export type { AuthResponse, MeResponse };
