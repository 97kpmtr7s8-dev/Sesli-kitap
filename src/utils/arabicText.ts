const ARABIC_CHAR_REGEX =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

// Matches contiguous runs of Arabic script (including harakat, tatweel, Arabic-Indic digits, Quranic markers, and Arabic punctuation)
const ARABIC_RUN_REGEX =
  /([\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\uFD3E\uFD3F][\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\u0640\u0660-\u0669\uFD3E\uFD3F\s،؛؟!.:«»()\-–—]*[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\uFD3E\uFD3F]|[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF])/g;

export interface TextScriptSegment {
  text: string;
  isArabic: boolean;
}

export function hasArabicScript(text: string): boolean {
  return ARABIC_CHAR_REGEX.test(text);
}

export function isPredominantlyArabic(text: string): boolean {
  const arabicMatches = text.match(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g
  );
  const latinMatches = text.match(/[A-Za-zÇĞİÖŞÜçğıöşüÂÎÛâîû]/g);
  const arabicCount = arabicMatches?.length ?? 0;
  const latinCount = latinMatches?.length ?? 0;
  return arabicCount > 0 && arabicCount >= latinCount;
}

/**
 * Normalizes Arabic Presentation Forms (FB50-FEFF) to standard Arabic Unicode
 * while preserving diacritics (harakat) and stripping invisible bidi garbage.
 */
export function normalizeArabicText(raw: string): string {
  let out = raw;
  if (/[\uFB50-\uFDFF\uFE70-\uFEFF]/.test(out)) {
    out = out.normalize("NFKC");
  }
  // Remove stray zero-width BOM/control markers that interfere with TTS or word tokenization
  out = out.replace(/[\uFEFF\u200E\u200F\u202A-\u202E]/g, "");
  return out;
}

/**
 * Decodes raw file bytes supporting UTF-8, UTF-16LE/BE (BOM), and legacy Windows-1256 (CP1256)
 * commonly used by Arabic .txt books and Shamela exports.
 */
export function decodeTextBufferWithArabicSupport(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2) {
    // UTF-16LE BOM
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return normalizeArabicText(new TextDecoder("utf-16le").decode(bytes.subarray(2)));
    }
    // UTF-16BE BOM
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return normalizeArabicText(new TextDecoder("utf-16be").decode(bytes.subarray(2)));
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return normalizeArabicText(new TextDecoder("utf-8").decode(bytes.subarray(3)));
  }

  // Try strict UTF-8 first
  try {
    const utf8 = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return normalizeArabicText(utf8);
  } catch {
    // Non-UTF-8 byte stream — try Windows-1256 (Arabic ANSI) before falling back to permissive UTF-8
    try {
      const win1256 = new TextDecoder("windows-1256").decode(bytes);
      if (hasArabicScript(win1256)) {
        return normalizeArabicText(win1256);
      }
    } catch {
      // Browser doesn't support windows-1256 decoder; fall back
    }
    // Try Turkish ANSI (windows-1254) as secondary fallback for legacy Turkish .txt files
    try {
      const win1254 = new TextDecoder("windows-1254").decode(bytes);
      return normalizeArabicText(win1254);
    } catch {
      return normalizeArabicText(new TextDecoder("utf-8").decode(bytes));
    }
  }
}

/**
 * Detects whether extracted PDF text is severely corrupted (Private Use Area glyphs,
 * replacement characters, or unmapped legacy Arabic font encodings) so OCR fallback can trigger.
 */
export function isGarbledPdfText(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  if (compact.length < 20) return false;
  const badChars = compact.match(/[\uFFFD\uE000-\uF8FF\u0000-\u0008\u000B\u000C\u000E-\u001F]/g)?.length ?? 0;
  if (badChars / compact.length > 0.12) {
    return true;
  }
  const readableLetters =
    compact.match(
      /[A-Za-zÇĞİÖŞÜçğıöşüÂÎÛâîû\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF0-9٠-٩]/g
    )?.length ?? 0;
  return readableLetters / compact.length < 0.35;
}

export function segmentByArabicScript(text: string): TextScriptSegment[] {
  if (!hasArabicScript(text)) {
    return [{ text, isArabic: false }];
  }

  const segments: TextScriptSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(ARABIC_RUN_REGEX)) {
    const start = match.index ?? 0;
    const matchedText = match[0];

    if (start > lastIndex) {
      segments.push({
        text: text.slice(lastIndex, start),
        isArabic: false,
      });
    }

    segments.push({
      text: matchedText,
      isArabic: true,
    });

    lastIndex = start + matchedText.length;
  }

  if (lastIndex < text.length) {
    segments.push({
      text: text.slice(lastIndex),
      isArabic: false,
    });
  }

  return segments.filter((s) => s.text.length > 0);
}
