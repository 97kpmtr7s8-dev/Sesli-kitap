import type { Book, Chapter } from "../types/book";
import {
  findWordIndexAtCharOffset,
  tokenizeParagraphWords,
  type WordToken,
} from "./wordTiming";

export const DEFAULT_TTS_CHUNK_SIZE = 3500;

export interface TextBlock {
  index: number;
  text: string;
  charStart: number;
  charEnd: number;
  length: number;
}

export interface ChunkParagraphSpan {
  paragraphIndex: number;
  text: string;
  /** Start/end character offsets of this span inside NarrationChunk.text */
  chunkCharStart: number;
  chunkCharEnd: number;
  /** Start/end character offsets of this span inside chapter.paragraphs[paragraphIndex] */
  paragraphCharStart: number;
  paragraphCharEnd: number;
  /** Starting word index inside NarrationChunk.text */
  chunkWordStart: number;
  /** Starting word index inside the original paragraph */
  paragraphWordStart: number;
  /** Number of spoken words in this span */
  wordCount: number;
}

export interface NarrationChunk {
  id: string;
  chapterIndex: number;
  chunkIndex: number;
  totalChunksInChapter: number;
  text: string;
  charLength: number;
  startParagraphIndex: number;
  endParagraphIndex: number;
  spans: ChunkParagraphSpan[];
}

const PARAGRAPH_JOINER = "\n\n";

function findBestSplitIndex(
  source: string,
  start: number,
  maxEnd: number
): number {
  const windowText = source.slice(start, maxEnd);
  const windowLen = windowText.length;
  const minPreferred = Math.floor(windowLen * 0.55);

  // 1. Prefer paragraph boundary (\n\n)
  const paraBreak = windowText.lastIndexOf("\n\n");
  if (paraBreak >= minPreferred) {
    return start + paraBreak + 2;
  }

  // 2. Prefer sentence boundary (Turkish & Arabic punctuation + optional closing quotes/brackets)
  const sentenceEndRegex = /[.!?؟…۝]["”’'»﴾)\]]*(?:\s+|$)/g;
  let lastSentenceEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = sentenceEndRegex.exec(windowText)) !== null) {
    const candidate = match.index + match[0].length;
    if (candidate >= minPreferred) {
      lastSentenceEnd = candidate;
    }
  }
  if (lastSentenceEnd > 0) {
    return start + lastSentenceEnd;
  }

  // 3. Single newline boundary
  const lineBreak = windowText.lastIndexOf("\n");
  if (lineBreak >= minPreferred) {
    return start + lineBreak + 1;
  }

  // 4. Clause punctuation (; ؛ : , ، — –) followed by whitespace
  const clauseRegex = /[;؛:,،—–]\s+/g;
  let lastClauseEnd = -1;
  while ((match = clauseRegex.exec(windowText)) !== null) {
    const candidate = match.index + match[0].length;
    if (candidate >= minPreferred) {
      lastClauseEnd = candidate;
    }
  }
  if (lastClauseEnd > 0) {
    return start + lastClauseEnd;
  }

  // 5. Any word boundary (whitespace)
  for (let i = windowLen - 1; i >= Math.floor(windowLen * 0.3); i--) {
    if (/\s/.test(windowText[i])) {
      return start + i + 1;
    }
  }

  // 6. Hard fallback if an unbroken token exceeds maxChars
  return maxEnd;
}

/**
 * Splits an arbitrary text string into natural blocks up to `maxChars` characters (default 3500),
 * preferring paragraph, sentence, clause, and word boundaries without cutting mid-sentence when possible.
 */
export function chunkText(
  text: string,
  maxChars: number = DEFAULT_TTS_CHUNK_SIZE
): TextBlock[] {
  const safeMax = Math.max(200, Math.floor(maxChars));
  const totalLen = text.length;
  const blocks: TextBlock[] = [];
  let cursor = 0;

  while (cursor < totalLen) {
    while (cursor < totalLen && /\s/.test(text[cursor])) {
      cursor++;
    }
    if (cursor >= totalLen) break;

    let rawEnd: number;
    if (totalLen - cursor <= safeMax) {
      rawEnd = totalLen;
    } else {
      rawEnd = findBestSplitIndex(text, cursor, cursor + safeMax);
      if (rawEnd <= cursor) {
        rawEnd = Math.min(totalLen, cursor + safeMax);
      }
    }

    let trimmedEnd = rawEnd;
    while (trimmedEnd > cursor && /\s/.test(text[trimmedEnd - 1])) {
      trimmedEnd--;
    }

    if (trimmedEnd > cursor) {
      const slice = text.slice(cursor, trimmedEnd);
      blocks.push({
        index: blocks.length,
        text: slice,
        charStart: cursor,
        charEnd: trimmedEnd,
        length: slice.length,
      });
    }

    cursor = rawEnd;
  }

  return blocks;
}

function countWords(text: string): number {
  return tokenizeParagraphWords(text).filter((t) => t.isWord).length;
}

/**
 * Packs a chapter's paragraphs into ~3500-character narration blocks so the TTS engine
 * reads long continuous passages instead of choppy sentence-by-sentence or short-paragraph clips.
 * Maintains exact paragraph and word offset mappings for live word-by-word highlighting & seeking.
 */
export function buildChapterNarrationChunks(
  chapter: Chapter,
  chapterIndex: number,
  maxChars: number = DEFAULT_TTS_CHUNK_SIZE
): NarrationChunk[] {
  const safeMax = Math.max(200, Math.floor(maxChars));
  const chunks: NarrationChunk[] = [];

  type PendingSpan = {
    paragraphIndex: number;
    text: string;
    paragraphCharStart: number;
    paragraphCharEnd: number;
    paragraphWordStart: number;
    wordCount: number;
  };

  let pending: PendingSpan[] = [];
  let pendingCharLen = 0;

  const flushPending = () => {
    if (pending.length === 0) return;

    const spans: ChunkParagraphSpan[] = [];
    const textParts: string[] = [];
    let chunkCharCursor = 0;
    let chunkWordCursor = 0;

    for (let i = 0; i < pending.length; i++) {
      const item = pending[i];
      if (i > 0) {
        chunkCharCursor += PARAGRAPH_JOINER.length;
      }
      const chunkCharStart = chunkCharCursor;
      const chunkCharEnd = chunkCharStart + item.text.length;

      spans.push({
        paragraphIndex: item.paragraphIndex,
        text: item.text,
        chunkCharStart,
        chunkCharEnd,
        paragraphCharStart: item.paragraphCharStart,
        paragraphCharEnd: item.paragraphCharEnd,
        chunkWordStart: chunkWordCursor,
        paragraphWordStart: item.paragraphWordStart,
        wordCount: item.wordCount,
      });

      textParts.push(item.text);
      chunkCharCursor = chunkCharEnd;
      chunkWordCursor += item.wordCount;
    }

    const combinedText = textParts.join(PARAGRAPH_JOINER);
    const chunkIndex = chunks.length;

    chunks.push({
      id: `${chapter.id}-chunk-${chunkIndex}`,
      chapterIndex,
      chunkIndex,
      totalChunksInChapter: 0, // filled once chapter packing finishes
      text: combinedText,
      charLength: combinedText.length,
      startParagraphIndex: spans[0].paragraphIndex,
      endParagraphIndex: spans[spans.length - 1].paragraphIndex,
      spans,
    });

    pending = [];
    pendingCharLen = 0;
  };

  for (let pIdx = 0; pIdx < chapter.paragraphs.length; pIdx++) {
    const rawParagraph = chapter.paragraphs[pIdx] ?? "";
    const trimmed = rawParagraph.trim();
    if (!trimmed) continue;

    // If a single paragraph exceeds maxChars, split it cleanly into <= maxChars sub-blocks
    if (trimmed.length > safeMax) {
      flushPending();
      const paragraphTokens = tokenizeParagraphWords(rawParagraph);
      const subBlocks = chunkText(rawParagraph, safeMax);

      for (const sub of subBlocks) {
        const subWordCount = countWords(sub.text);
        const paragraphWordStart = findWordIndexAtCharOffset(
          paragraphTokens,
          sub.charStart
        );
        pending.push({
          paragraphIndex: pIdx,
          text: sub.text,
          paragraphCharStart: sub.charStart,
          paragraphCharEnd: sub.charEnd,
          paragraphWordStart,
          wordCount: subWordCount,
        });
        pendingCharLen = sub.text.length;
        flushPending();
      }
      continue;
    }

    const leadingSpaces = rawParagraph.match(/^\s*/)?.[0].length ?? 0;
    const joinCost = pending.length > 0 ? PARAGRAPH_JOINER.length : 0;

    if (pending.length > 0 && pendingCharLen + joinCost + trimmed.length > safeMax) {
      flushPending();
    }

    pending.push({
      paragraphIndex: pIdx,
      text: trimmed,
      paragraphCharStart: leadingSpaces,
      paragraphCharEnd: leadingSpaces + trimmed.length,
      paragraphWordStart: 0,
      wordCount: countWords(trimmed),
    });
    pendingCharLen += (pending.length > 1 ? PARAGRAPH_JOINER.length : 0) + trimmed.length;
  }

  flushPending();

  const total = chunks.length;
  for (const chunk of chunks) {
    chunk.totalChunksInChapter = total;
  }

  return chunks;
}

/**
 * Finds the NarrationChunk and specific ChunkParagraphSpan covering a given paragraph (and optional word index).
 */
export function findChunkForPosition(
  chunks: NarrationChunk[],
  paragraphIndex: number,
  wordIndex = 0
): { chunk: NarrationChunk; span: ChunkParagraphSpan } | null {
  let fallbackMatch: { chunk: NarrationChunk; span: ChunkParagraphSpan } | null = null;

  for (const chunk of chunks) {
    if (
      paragraphIndex < chunk.startParagraphIndex ||
      paragraphIndex > chunk.endParagraphIndex
    ) {
      continue;
    }
    for (const span of chunk.spans) {
      if (span.paragraphIndex !== paragraphIndex) continue;
      if (!fallbackMatch) {
        fallbackMatch = { chunk, span };
      }
      const spanWordEnd = span.paragraphWordStart + Math.max(1, span.wordCount);
      if (wordIndex >= span.paragraphWordStart && wordIndex < spanWordEnd) {
        return { chunk, span };
      }
    }
  }

  return fallbackMatch ?? (chunks[0]?.spans[0] ? { chunk: chunks[0], span: chunks[0].spans[0] } : null);
}

/**
 * Maps a word index inside `chunk.text` back to `{ paragraphIndex, wordIndex }` relative to the original paragraph.
 */
export function mapChunkWordToPosition(
  chunk: NarrationChunk,
  chunkWordIndex: number
): { paragraphIndex: number; wordIndex: number } {
  if (chunk.spans.length === 0) {
    return { paragraphIndex: chunk.startParagraphIndex, wordIndex: -1 };
  }
  if (chunkWordIndex < 0) {
    return { paragraphIndex: chunk.spans[0].paragraphIndex, wordIndex: -1 };
  }

  for (let i = 0; i < chunk.spans.length; i++) {
    const span = chunk.spans[i];
    const spanEndWord = span.chunkWordStart + span.wordCount;
    if (chunkWordIndex < spanEndWord || i === chunk.spans.length - 1) {
      const localOffset = Math.max(
        0,
        Math.min(Math.max(0, span.wordCount - 1), chunkWordIndex - span.chunkWordStart)
      );
      return {
        paragraphIndex: span.paragraphIndex,
        wordIndex: span.paragraphWordStart + localOffset,
      };
    }
  }

  const last = chunk.spans[chunk.spans.length - 1];
  return {
    paragraphIndex: last.paragraphIndex,
    wordIndex: last.paragraphWordStart + Math.max(0, last.wordCount - 1),
  };
}

/**
 * Maps a character offset inside `chunk.text` (e.g. from SpeechSynthesis `onboundary`)
 * back to `{ paragraphIndex, wordIndex }` in the active chapter.
 */
export function mapChunkCharOffsetToPosition(
  chunk: NarrationChunk,
  charOffset: number,
  spanTokensCache: Map<number, WordToken[]>
): { paragraphIndex: number; wordIndex: number } {
  if (chunk.spans.length === 0) {
    return { paragraphIndex: chunk.startParagraphIndex, wordIndex: 0 };
  }

  let matchedIdx = 0;
  for (let i = 0; i < chunk.spans.length; i++) {
    const span = chunk.spans[i];
    if (charOffset >= span.chunkCharStart && charOffset <= span.chunkCharEnd) {
      matchedIdx = i;
      break;
    }
    if (charOffset > span.chunkCharEnd) {
      matchedIdx = i;
    }
  }

  const span = chunk.spans[matchedIdx];
  let tokens = spanTokensCache.get(matchedIdx);
  if (!tokens) {
    tokens = tokenizeParagraphWords(span.text);
    spanTokensCache.set(matchedIdx, tokens);
  }

  const localCharOffset = Math.max(0, charOffset - span.chunkCharStart);
  const localWordIdx = findWordIndexAtCharOffset(tokens, localCharOffset);

  return {
    paragraphIndex: span.paragraphIndex,
    wordIndex: span.paragraphWordStart + localWordIdx,
  };
}

/**
 * Returns up to ~450 characters of preceding book context before a NarrationChunk
 * so emotional prosody maintains narrative continuity across block boundaries.
 */
export function getPreviousChunkContext(
  book: Book,
  chapterChunks: NarrationChunk[],
  chapterIndex: number,
  chunkIndex: number
): string {
  if (chunkIndex > 0) {
    const prevChunk = chapterChunks[chunkIndex - 1];
    return prevChunk ? prevChunk.text.slice(-450) : "";
  }
  if (chapterIndex > 0) {
    const prevChapter = book.chapters[chapterIndex - 1];
    if (!prevChapter || prevChapter.paragraphs.length === 0) return "";
    const tail = prevChapter.paragraphs.slice(-2).join("\n\n");
    return tail.slice(-450);
  }
  return "";
}
