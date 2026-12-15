/**
 * What this app puts inside an encrypted letter beyond the text, and what it tells the server about a file.
 *
 * A file's real name, type and note are content, so they travel inside the letter. The server is given a fixed
 * name and only the broad kind of file.
 */
import type { LetterEnvelope } from '../letter-envelope';
import { readEnvelope } from '../letter-envelope';

export interface FileInfo {
  name: string;
  mime: string;
  caption?: string;
}
export type LetterFiles = Record<string, FileInfo>;

export interface SealableLetter extends LetterEnvelope {
  files?: LetterFiles;
}

export const NEUTRAL_NAME = 'attachment';

export function neutralMime(mime: string): string {
  if (mime.startsWith('image/')) return 'image/jpeg';
  if (mime.startsWith('video/')) return 'video/mp4';
  if (mime.startsWith('audio/')) return 'audio/webm';
  if (mime === 'application/pdf' || mime.startsWith('text/')) return 'application/pdf';
  return 'application/octet-stream';
}

export function readFiles(letter: unknown): LetterFiles {
  const files = (letter as { files?: unknown } | null)?.files;
  if (typeof files !== 'object' || files === null) return {};
  const out: LetterFiles = {};
  for (const [id, raw] of Object.entries(files)) {
    const file = raw as Partial<FileInfo> | null;
    if (typeof file?.name !== 'string' || typeof file.mime !== 'string') continue;
    out[id] = { name: file.name, mime: file.mime, ...(typeof file.caption === 'string' ? { caption: file.caption } : {}) };
  }
  return out;
}

export const sealableLetter = (contentDoc: unknown, files: LetterFiles): SealableLetter => ({ ...readEnvelope(contentDoc), files });

/** A served attachment shown with what the letter says it is. Older letters keep no such list. */
export function withFileInfo<T extends { id: string; originalName: string | null; mime: string | null; caption: string | null }>(
  item: T,
  files: LetterFiles,
): T {
  const info = files[item.id];
  return info ? { ...item, originalName: info.name, mime: info.mime, caption: info.caption ?? null } : item;
}

/** base64url SHA-256 of the stored bytes: how a write names the letter it replaces. */
export async function storedDigest(base64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
