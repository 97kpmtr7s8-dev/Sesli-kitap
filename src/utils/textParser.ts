import type { Book, Chapter } from "../types/book";
import { isPredominantlyArabic, normalizeArabicText } from "./arabicText";

const CHAPTER_HEADING_REGEX =
  /^(?:#{1,3}\s+.+|(?:bölüm|bolum|kısım|kisim|chapter|part)\s+[\dIVXLCDM]+.*|(?:الفصل|الباب|القسم|المبحث|الدرس|الجزء|سورة|كتاب|المقدمة|الخاتمة|المقال|حكاية|قصة)(?:\s+.{0,70})?|[IVXLCDM]+\.\s+.+|[\d٠-٩]{1,2}\.\s+[A-ZÇĞİÖŞÜ\u0600-\u06FF].{2,70})$/i;

export function parseRawTextIntoChapters(rawText: string): Chapter[] {
  const normalized = normalizeArabicText(rawText)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (!normalized) return [];

  const blocks = normalized
    .split(/\n\s*\n+/)
    .map((b) => b.replace(/\n+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  if (blocks.length === 0) return [];

  const arabicBook = isPredominantlyArabic(normalized);
  const defaultIntroTitle = arabicBook ? "٠١. المقدمة" : "01. Giriş";
  const defaultTextTitle = arabicBook ? "٠١. النص" : "01. Metin";

  const chapters: Chapter[] = [];
  let currentTitle = defaultIntroTitle;
  let currentParagraphs: string[] = [];

  for (const block of blocks) {
    const isShortHeading =
      block.length <= 90 && CHAPTER_HEADING_REGEX.test(block);

    if (isShortHeading) {
      if (currentParagraphs.length > 0) {
        chapters.push({
          id: `ch-${chapters.length + 1}-${Date.now()}`,
          title: currentTitle,
          paragraphs: currentParagraphs,
        });
        currentParagraphs = [];
      }
      currentTitle = block.replace(/^#{1,3}\s+/, "").trim();
    } else {
      // Split overly long paragraphs (> 700 chars) on Turkish or Arabic sentence boundaries for smooth TTS pacing
      if (block.length > 700) {
        const sentences = block.match(/[^.!?؟…]+[.!?؟…]+["”’'»)]?|\S.+$/g) ?? [
          block,
        ];
        let chunk = "";
        for (const s of sentences) {
          if (chunk.length + s.length > 560 && chunk.trim()) {
            currentParagraphs.push(chunk.trim());
            chunk = s.trim();
          } else {
            chunk = chunk ? `${chunk} ${s.trim()}` : s.trim();
          }
        }
        if (chunk.trim()) currentParagraphs.push(chunk.trim());
      } else {
        currentParagraphs.push(block);
      }
    }
  }

  if (currentParagraphs.length > 0) {
    chapters.push({
      id: `ch-${chapters.length + 1}-${Date.now()}`,
      title:
        chapters.length === 0 && currentTitle === defaultIntroTitle
          ? defaultTextTitle
          : currentTitle,
      paragraphs: currentParagraphs,
    });
  }

  return chapters;
}

export function countBookWords(book: Book): number {
  let total = 0;
  for (const ch of book.chapters) {
    for (const p of ch.paragraphs) {
      total += p.split(/\s+/).filter(Boolean).length;
    }
  }
  return total;
}

export function estimateReadingMinutes(wordCount: number): number {
  // Natural Turkish/Arabic audiobook pacing ~135 words/min
  return Math.max(1, Math.round(wordCount / 135));
}

export function formatTimeClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
