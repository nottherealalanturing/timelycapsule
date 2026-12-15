'use client';

import { ProtocolStateSchema, type ProtocolState } from '@tc/contracts';
import { useQuery } from '@tanstack/react-query';
import { API_URL } from '../api-url';

/**
 * What the server says it accepts. A server without this endpoint is an older one: this app writes only the new
 * format, so there it reads and writes nothing. Nothing is assumed when the answer cannot be had.
 */
export type ServerProtocol = ProtocolState | { protocol: null; v2: false; creationPaused: false };

export async function fetchProtocol(fetcher: typeof fetch = fetch): Promise<ServerProtocol> {
  const res = await fetcher(`${API_URL}/system/protocol`, { cache: 'no-store' });
  if (res.status === 404) return { protocol: null, v2: false, creationPaused: false };
  if (!res.ok) throw new Error(`Protocol state unavailable (${res.status})`);
  return ProtocolStateSchema.parse(await res.json());
}

/** Why nothing new can be made right now, in words, or null when it can. */
export function creationBlocker(state: ServerProtocol | undefined): string | null {
  if (!state) return 'We can’t confirm that the server is ready. Check your connection and try again.';
  if (!state.v2) return 'Creating is not available yet while TimelyCapsule is being updated. Nothing is lost.';
  if (state.creationPaused) return 'Creating is paused for a short update. Nothing is lost; please try again soon.';
  return null;
}

export const PROTOCOL_QUERY_KEY = ['server-protocol'] as const;

export function useProtocol() {
  return useQuery({ queryKey: PROTOCOL_QUERY_KEY, queryFn: () => fetchProtocol(), staleTime: 30_000, retry: 1 });
}
