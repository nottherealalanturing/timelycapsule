/**
 * Moving encrypted files to and from storage. `expo/fetch` hands bytes across natively; React Native's own `fetch`
 * converts large bodies through base64, which is slow for attachments.
 */
import { fetch } from 'expo/fetch';

export async function downloadBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not fetch enclosure: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Uploads one part to a presigned URL and returns its ETag. No headers: the URL is signed without a content type. */
export async function uploadPart(url: string, bytes: Uint8Array, partNumber: number): Promise<string> {
  const res = await fetch(url, { method: 'PUT', body: bytes as unknown as BodyInit });
  if (!res.ok) throw new Error(`Upload failed for part ${partNumber}: ${res.status}`);
  const eTag = res.headers.get('etag');
  if (!eTag) throw new Error(`Part ${partNumber} returned no ETag`);
  return eTag;
}
