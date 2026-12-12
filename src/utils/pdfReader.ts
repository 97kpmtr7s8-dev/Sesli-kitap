import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Chapter } from "../types/book";
import {
  isGarbledPdfText,
  isPredominantlyArabic,
  normalizeArabicText,
} from "./arabicText";
import { postAppApi } from "./clientGeminiApi";
import { parseRawTextIntoChapters } from "./textParser";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedPdfResult {
  title: string;
  author: string;
  chapters: Chapter[];
  totalPages: number;
  usedOcr: boolean;
  ocrTruncatedPages?: number;
}

interface PdfTextItem {
  str: string;
  transform: number[];
  width?: number;
  hasEOL?: boolean;
}

function isStandalonePageNumber(line: string): boolean {
  const trimmed = line.trim();
  return /^(?:[-–—•]?\s*[\d٠-٩]{1,4}\s*[-–—•]?|sayfa\s+[\d٠-٩]{1,4}|page\s+[\d٠-٩]{1,4}|(?:صفحة|ص)\s*\.?\s*[\d٠-٩]{1,4})$/i.test(
    trimmed
  );
}

/**
 * Reconstructs clean lines and paragraphs from a PDF page's text items using Y/X coordinates.
 * Automatically handles RTL (Arabic) lines by ordering spatially separated runs right-to-left.
 */
function buildPageParagraphs(items: PdfTextItem[]): string[] {
  const lineGroups: Array<{
    y: number;
    runs: Array<{ x: number; str: string }>;
  }> = [];

  for (const item of items) {
    const str = normalizeArabicText(item.str);
    if (!str) continue;
    const x = item.transform?.[4] ?? 0;
    const y = Math.round((item.transform?.[5] ?? 0) * 10) / 10;
    const last = lineGroups[lineGroups.length - 1];

    if (last && Math.abs(last.y - y) <= 3.5) {
      last.runs.push({ x, str });
    } else {
      lineGroups.push({ y, runs: [{ x, str }] });
    }
  }

  const lines: Array<{ y: number; text: string }> = lineGroups.map((group) => {
    const rawJoined = group.runs.map((r) => r.str).join("");
    const rtlLine = isPredominantlyArabic(rawJoined);
    const orderedRuns =
      rtlLine && group.runs.length > 1
        ? [...group.runs].sort((a, b) => b.x - a.x)
        : group.runs;

    let text = "";
    for (const run of orderedRuns) {
      const needsSpace =
        text.length > 0 &&
        !text.endsWith(" ") &&
        !run.str.startsWith(" ") &&
        !text.endsWith("-");
      text += (needsSpace ? " " : "") + run.str;
    }

    return {
      y: group.y,
      text: text.replace(/\s+/g, " ").trim(),
    };
  });

  const cleanedLines = lines.filter(
    (l) => l.text.length > 0 && !isStandalonePageNumber(l.text)
  );

  if (cleanedLines.length === 0) return [];

  // Estimate normal line spacing to detect paragraph breaks
  const gaps: number[] = [];
  for (let i = 1; i < cleanedLines.length; i++) {
    const gap = Math.abs(cleanedLines[i - 1].y - cleanedLines[i].y);
    if (gap > 2 && gap < 60) gaps.push(gap);
  }
  gaps.sort((a, b) => a - b);
  const medianGap = gaps.length > 0 ? gaps[Math.floor(gaps.length / 2)] : 14;
  const paragraphGapThreshold = medianGap * 1.45;

  const paragraphs: string[] = [];
  let current = cleanedLines[0].text;

  for (let i = 1; i < cleanedLines.length; i++) {
    const prev = cleanedLines[i - 1];
    const curr = cleanedLines[i];
    const gap = Math.abs(prev.y - curr.y);
    const prevEndsSentence = /[.!?؟…۝"”’»):]$/.test(prev.text);
    const startsNewParagraph =
      gap > paragraphGapThreshold ||
      (prevEndsSentence && curr.text.length > 0 && gap > medianGap * 1.2);

    if (startsNewParagraph) {
      paragraphs.push(current.trim());
      current = curr.text;
    } else if (current.endsWith("-") && /^[a-zçğıöşü]/i.test(curr.text)) {
      // Rejoin Turkish hyphenated word across line break
      current = current.slice(0, -1) + curr.text;
    } else {
      current = `${current} ${curr.text}`;
    }
  }

  if (current.trim()) {
    paragraphs.push(current.trim());
  }

  // Ensure no single paragraph is excessively long for TTS
  const splitParagraphs: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= 700) {
      splitParagraphs.push(para);
    } else {
      const sentences = para.match(/[^.!?؟…]+[.!?؟…]+["”’'»)]?|\S.+$/g) ?? [
        para,
      ];
      let chunk = "";
      for (const s of sentences) {
        if (chunk.length + s.length > 560 && chunk.trim()) {
          splitParagraphs.push(chunk.trim());
          chunk = s.trim();
        } else {
          chunk = chunk ? `${chunk} ${s.trim()}` : s.trim();
        }
      }
      if (chunk.trim()) splitParagraphs.push(chunk.trim());
    }
  }

  return splitParagraphs;
}

/**
 * Renders a PDF page onto an offscreen canvas and encodes as a compact JPEG base64 string.
 */
async function renderPdfPageToJpegBase64(
  page: pdfjsLib.PDFPageProxy
): Promise<string> {
  const baseViewport = page.getViewport({ scale: 1 });
  const targetMaxDim = 1600;
  const scale = Math.min(
    2,
    targetMaxDim / Math.max(baseViewport.width, baseViewport.height, 1)
  );
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Tarayıcı sayfa görseli oluşturamadı.");
  }

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  const commaIdx = dataUrl.indexOf(",");
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

/**
 * Compresses a user-uploaded book page photo to a crisp <= 1800px JPEG base64 string
 * so phone camera photos upload quickly and never hit body size limits.
 */
export async function compressImageFileToJpegBase64(
  file: File
): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxDim = 1800;
        const ratio = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
        const width = Math.max(1, Math.round(img.width * ratio));
        const height = Math.max(1, Math.round(img.height * ratio));

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error("Görsel işlenemedi.");
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL("image/jpeg", 0.84);
        const commaIdx = dataUrl.indexOf(",");
        resolve({
          base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
          mimeType: "image/jpeg",
        });
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Görsel dosyası açılamadı."));
    };
    img.src = url;
  });
}

async function ocrImageBatch(
  pages: Array<{ fileBase64: string; mimeType: string; pageNum: number }>,
  fileName: string
): Promise<{
  title?: string;
  author?: string;
  chapters: Array<{ title: string; paragraphs: string[] }>;
}> {
  const res = await postAppApi("/api/extract-text", {
    pages,
    fileName,
  });

  const data = (await res.json().catch(() => ({}))) as {
    title?: string;
    author?: string;
    chapters?: Array<{ title: string; paragraphs: string[] }>;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || "Sayfa metni çıkarılamadı.");
  }

  return {
    title: data.title,
    author: data.author,
    chapters: data.chapters ?? [],
  };
}

/**
 * Extracts readable chapters from any PDF file directly in the browser using PDF.js.
 * Automatically falls back to page-by-page OCR via /api/extract-text for scanned (image-only) PDFs.
 */
export async function extractPdfBook(
  file: File,
  onProgress?: (status: string) => void
): Promise<ExtractedPdfResult> {
  const arrayBuffer = await file.arrayBuffer();
  let pdf: pdfjsLib.PDFDocumentProxy;

  try {
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    pdf = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/password/i.test(msg)) {
      throw new Error(
        "Bu PDF dosyası şifre korumalı olduğu için okunamıyor."
      );
    }
    throw new Error(
      "PDF dosyası açılamadı. Dosyanın bozuk olmadığından emin olun."
    );
  }

  const totalPages = pdf.numPages;
  let metaTitle = "";
  let metaAuthor = "";

  try {
    const metadata = await pdf.getMetadata();
    const info = metadata.info as Record<string, unknown> | undefined;
    if (typeof info?.Title === "string" && info.Title.trim()) {
      metaTitle = info.Title.trim();
    }
    if (typeof info?.Author === "string" && info.Author.trim()) {
      metaAuthor = info.Author.trim();
    }
  } catch {
    // Ignore optional metadata errors
  }

  const fallbackTitle = file.name.replace(/\.pdf$/i, "").trim() || "PDF Kitap";

  // Pass 1: Extract embedded text layer directly in the browser (fast, unlimited size)
  const pageParagraphs: Array<{ pageNum: number; paragraphs: string[] }> = [];
  let totalChars = 0;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    if (pageNum === 1 || pageNum % 5 === 0 || pageNum === totalPages) {
      onProgress?.(`PDF sayfaları okunuyor: ${pageNum} / ${totalPages}...`);
    }
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const it of content.items) {
      if ("str" in it && typeof it.str === "string" && Array.isArray(it.transform)) {
        items.push({ str: it.str, transform: it.transform, hasEOL: it.hasEOL });
      }
    }
    const paras = buildPageParagraphs(items);
    if (paras.length > 0) {
      pageParagraphs.push({ pageNum, paragraphs: paras });
      totalChars += paras.reduce((sum, p) => sum + p.length, 0);
    }
  }

  // If readable digital text exists (and isn't corrupted legacy Arabic font encoding), structure cleanly into chapters
  const combinedSample = pageParagraphs
    .slice(0, 5)
    .flatMap((p) => p.paragraphs)
    .join(" ");

  if (totalChars >= 40 && !isGarbledPdfText(combinedSample)) {
    const allText = pageParagraphs
      .map((p) => p.paragraphs.join("\n\n"))
      .join("\n\n");

    const parsedChapters = parseRawTextIntoChapters(allText);

    // If parser found natural chapters or the PDF is compact, use them directly
    if (parsedChapters.length > 1 || totalPages <= 12) {
      return {
        title: metaTitle || fallbackTitle,
        author: metaAuthor || "PDF Belgesi",
        chapters: parsedChapters,
        totalPages,
        usedOcr: false,
      };
    }

    // For long single-stream PDFs without explicit headings, split every 8 pages for smooth navigation
    const PAGES_PER_SECTION = 8;
    const pagedChapters: Chapter[] = [];
    for (let i = 0; i < pageParagraphs.length; i += PAGES_PER_SECTION) {
      const slice = pageParagraphs.slice(i, i + PAGES_PER_SECTION);
      const startPage = slice[0].pageNum;
      const endPage = slice[slice.length - 1].pageNum;
      const idx = pagedChapters.length + 1;
      pagedChapters.push({
        id: `pdf-sec-${Date.now()}-${idx}`,
        title: `${String(idx).padStart(2, "0")}. Sayfa ${startPage}–${endPage}`,
        paragraphs: slice.flatMap((s) => s.paragraphs),
      });
    }

    return {
      title: metaTitle || fallbackTitle,
      author: metaAuthor || "PDF Belgesi",
      chapters: pagedChapters,
      totalPages,
      usedOcr: false,
    };
  }

  // Pass 2: Scanned / image-only PDF fallback (batch up to 5 compact JPEGs per single OCR API call)
  const MAX_OCR_PAGES = 10;
  const OCR_BATCH_SIZE = 5;
  const pagesToOcr = Math.min(totalPages, MAX_OCR_PAGES);
  const ocrChapters: Chapter[] = [];
  let ocrTitle = metaTitle;
  let ocrAuthor = metaAuthor;

  for (let batchStart = 1; batchStart <= pagesToOcr; batchStart += OCR_BATCH_SIZE) {
    const batchEnd = Math.min(pagesToOcr, batchStart + OCR_BATCH_SIZE - 1);
    onProgress?.(
      `Taranmış PDF tespit edildi — Sayfa ${batchStart}–${batchEnd} / ${pagesToOcr} toplu okunuyor...`
    );

    const batchPages: Array<{
      fileBase64: string;
      mimeType: string;
      pageNum: number;
    }> = [];
    for (let pageNum = batchStart; pageNum <= batchEnd; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const jpegBase64 = await renderPdfPageToJpegBase64(page);
      batchPages.push({
        fileBase64: jpegBase64,
        mimeType: "image/jpeg",
        pageNum,
      });
    }

    const result = await ocrImageBatch(batchPages, `${fallbackTitle}.pdf`);

    if (batchStart === 1) {
      if (!ocrTitle && result.title) ocrTitle = result.title;
      if (!ocrAuthor && result.author) ocrAuthor = result.author;
    }

    for (let i = 0; i < result.chapters.length; i++) {
      const ch = result.chapters[i];
      if (ch.paragraphs.length > 0) {
        ocrChapters.push({
          id: `pdf-ocr-${Date.now()}-${batchStart + i}`,
          title: ch.title,
          paragraphs: ch.paragraphs,
        });
      }
    }
  }

  if (ocrChapters.length === 0) {
    throw new Error(
      "Bu PDF dosyasından okunabilir metin çıkarılamadı. Sayfaların boş veya çok düşük çözünürlüklü olmadığından emin olun."
    );
  }

  return {
    title: ocrTitle || fallbackTitle,
    author: ocrAuthor || "Taranmış PDF",
    chapters: ocrChapters,
    totalPages,
    usedOcr: true,
    ocrTruncatedPages: totalPages > MAX_OCR_PAGES ? MAX_OCR_PAGES : undefined,
  };
}
