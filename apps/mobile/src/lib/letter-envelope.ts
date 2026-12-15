/**
 * The shape of a letter once it has been opened: the same envelope the website writes. Nothing here encrypts or
 * decrypts; that is all in `@tc/crypto/v2`.
 */

/**
 * What a capsule's encrypted blob actually contains — mirrors
 * apps/web/src/lib/letter-envelope.ts's `LetterEnvelope`/`PlaceMemory`
 * exactly (same shape, same tolerant-never-throws `readEnvelope` behavior).
 * Ported rather than imported: `apps/web/src/lib` isn't a shared package
 * apps/mobile can reach, and this logic has no DOM/React dependency of its
 * own, so duplicating these ~15 lines here is smaller and more honest than
 * inventing a new shared package boundary for one leaf file, which is out
 * of this ticket's scope. Full rendering of `doc` (the TipTap document) is
 * E1.3.8's concern, not this utility's — this only gets the envelope
 * *shape* right, matching the one other client that already reads it.
 */
export interface PlaceMemory {
  name: string;
  lat: number;
  lng: number;
}

export interface LetterEnvelope {
  doc: unknown;
  writtenAt: PlaceMemory | null;
}

export const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

function isTipTapDoc(value: unknown): boolean {
  return typeof value === 'object' && value !== null && (value as { type?: string }).type === 'doc';
}

/** Accepts either an envelope or a legacy bare document. Never throws — matches web's own tolerance exactly. */
export function readEnvelope(value: unknown): LetterEnvelope {
  if (isTipTapDoc(value)) return { doc: value, writtenAt: null };
  if (typeof value === 'object' && value !== null && 'doc' in value) {
    const env = value as Partial<LetterEnvelope>;
    return { doc: isTipTapDoc(env.doc) ? env.doc : EMPTY_DOC, writtenAt: env.writtenAt ?? null };
  }
  return { doc: EMPTY_DOC, writtenAt: null };
}

/**
 * Plain text of a letter, for surfaces that render a reading rather than an
 * editor (capsule detail and the recipient reveal). Blocks are separated by a
 * blank line. Lists and block quotes, which web's editor can write, are walked
 * down to their text; web's own `envelopeText` reads one level only.
 * Deliberately tolerant: an unrecognized block contributes nothing rather
 * than throwing — a reader must never meet a crash because a node type
 * failed to parse.
 */
export function envelopeText(envelope: LetterEnvelope): string {
  const doc = envelope.doc as LetterNode | null;
  return (doc?.content ?? []).map(blockText).filter((block) => block.length > 0).join('\n\n');
}

interface LetterNode {
  type?: string;
  text?: string;
  attrs?: { start?: number };
  content?: LetterNode[];
}

function blockText(node: LetterNode): string {
  if (node.type === 'hardBreak') return '\n';
  if (typeof node.text === 'string') return node.text;
  const children = node.content ?? [];
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    const start = node.attrs?.start ?? 1;
    return children
      .map((item, i) => `${node.type === 'orderedList' ? `${start + i}.` : '•'} ${blockText(item)}`)
      .join('\n');
  }
  if (node.type === 'listItem' || node.type === 'blockquote') {
    return children.map(blockText).filter((line) => line.length > 0).join('\n');
  }
  return children.map(blockText).join('');
}

/** A freshly-started letter — one empty paragraph, matching web's own `emptyEnvelope()` exactly. */
export function emptyEnvelope(): LetterEnvelope {
  return { doc: EMPTY_DOC, writtenAt: null };
}

/**
 * The write-side counterpart to `envelopeText`, for Compose's (E1.4.3) plain
 * multiline text field — not used by the read-only detail screen, which only
 * ever needs `envelopeText`'s display join. One `\n` is one paragraph break,
 * matching TipTap's own per-Enter paragraph creation on web (a soft line
 * break within a paragraph needs Shift+Enter there, which this ticket has no
 * need to reproduce on a plain `TextInput`). `envelopeToText` is this
 * function's exact inverse, so reopening Compose reads back precisely what
 * was typed — not `envelopeText`'s own double-newline *display* convention,
 * which is a separate, already-established, unrelated rendering choice.
 */
export function textToEnvelope(text: string, writtenAt: PlaceMemory | null = null): LetterEnvelope {
  const doc = {
    type: 'doc',
    content: text
      .split('\n')
      .map((line) => (line.length > 0 ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
  };
  return { doc, writtenAt };
}

/** The exact inverse of `textToEnvelope`, for loading existing content back into Compose's editable field. */
export function envelopeToText(envelope: LetterEnvelope): string {
  const node = envelope.doc as { content?: { content?: { text?: string }[] }[] } | null;
  if (!node?.content) return '';
  return node.content.map((block) => (block.content ?? []).map((leaf) => leaf.text ?? '').join('')).join('\n');
}
