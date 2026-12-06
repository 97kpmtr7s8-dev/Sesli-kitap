import { Camera, CheckCircle2, FileText, Loader2, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import type { Book, Chapter } from "../types/book";
import {
  decodeTextBufferWithArabicSupport,
  isPredominantlyArabic,
} from "../utils/arabicText";
import {
  compressImageFileToJpegBase64,
  extractPdfBook,
} from "../utils/pdfReader";
import { parseRawTextIntoChapters } from "../utils/textParser";

interface ImportBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddBook: (book: Book) => void;
}

type ImportTab = "paste" | "file" | "scan";

const COVER_ACCENTS = ["#1E3A8A", "#2F3A40", "#5C4738", "#14532D", "#4A2C2A"];

export function ImportBookModal({
  isOpen,
  onClose,
  onAddBook,
}: ImportBookModalProps) {
  const [activeTab, setActiveTab] = useState<ImportTab>("paste");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [rawText, setRawText] = useState("");
  const [isExtracting, setIsExtracting] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extractedChapters, setExtractedChapters] = useState<Chapter[] | null>(
    null
  );
  const [sourceFileName, setSourceFileName] = useState<string | undefined>(
    undefined
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const resetForm = () => {
    setTitle("");
    setAuthor("");
    setRawText("");
    setStatusNote(null);
    setError(null);
    setExtractedChapters(null);
    setSourceFileName(undefined);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleFileUpload = async (file: File, mode: "file" | "scan") => {
    setError(null);
    setStatusNote(null);
    setSourceFileName(file.name);

    const lowerName = file.name.toLowerCase();
    const isTxtOrMd =
      file.type === "text/plain" ||
      lowerName.endsWith(".txt") ||
      lowerName.endsWith(".md");
    const isPdf =
      file.type === "application/pdf" ||
      file.type === "application/x-pdf" ||
      lowerName.endsWith(".pdf");
    const isImage =
      file.type.startsWith("image/") ||
      /\.(jpe?g|png|webp)$/i.test(lowerName);

    // 1. Native instant plain text / markdown reading (supports UTF-8, UTF-16 & Windows-1256 Arabic files)
    if (mode === "file" && isTxtOrMd) {
      try {
        const buffer = await file.arrayBuffer();
        const content = decodeTextBufferWithArabicSupport(buffer);
        if (!content.trim()) {
          setError("Seçilen metin dosyası boş.");
          return;
        }
        setRawText(content);
        setExtractedChapters(null);
        if (!title.trim()) {
          setTitle(file.name.replace(/\.[^.]+$/, ""));
        }
        if (!author.trim()) {
          setAuthor("Kişisel Arşiv");
        }
        setStatusNote(
          `"${file.name}" başarıyla yüklendi. Aşağıda inceleyip kitaplığa ekleyebilirsiniz.`
        );
        setActiveTab("paste");
      } catch {
        setError("Metin dosyası okunamadı.");
      }
      return;
    }

    // 2. Native browser PDF parsing via PDF.js (handles large multi-page PDFs + auto OCR fallback for scanned PDFs)
    if (mode === "file" && isPdf) {
      if (file.size > 120 * 1024 * 1024) {
        setError("PDF dosyası 120 MB sınırını aşıyor.");
        return;
      }

      setIsExtracting(true);
      setStatusNote("PDF dosyası açılıyor...");

      try {
        const result = await extractPdfBook(file, (progressMsg) => {
          setStatusNote(progressMsg);
        });

        setTitle(result.title);
        setAuthor(result.author);
        setExtractedChapters(result.chapters);

        const totalParagraphs = result.chapters.reduce(
          (sum, c) => sum + c.paragraphs.length,
          0
        );

        // Populate editable textarea preview for compact books, or keep structured chapters directly for long books
        const previewStr = result.chapters
          .map((c) => `${c.title}\n\n${c.paragraphs.join("\n\n")}`)
          .join("\n\n");

        if (previewStr.length <= 40000) {
          setRawText(previewStr);
        } else {
          setRawText("");
        }

        const extraNote = result.ocrTruncatedPages
          ? ` (Taranmış PDF’in ilk ${result.ocrTruncatedPages} sayfası aktarıldı.)`
          : "";

        setStatusNote(
          `${result.totalPages} sayfalık PDF başarıyla okundu: ${result.chapters.length} bölüm, ${totalParagraphs} paragraf hazır.${extraNote}`
        );
        setActiveTab("paste");
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "PDF belgesi okunurken bir hata oluştu."
        );
        setStatusNote(null);
      } finally {
        setIsExtracting(false);
      }
      return;
    }

    // 3. Book Page Photo OCR (compress image in browser first so large camera photos never hit limits)
    if (mode === "scan" && isImage) {
      setIsExtracting(true);
      setStatusNote("Sayfa fotoğrafı hazırlanıyor ve metin okunuyor...");

      try {
        const { base64, mimeType } = await compressImageFileToJpegBase64(file);
        const res = await fetch("/api/extract-text", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileBase64: base64,
            mimeType,
            fileName: file.name,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          title?: string;
          author?: string;
          chapters?: Array<{ title: string; paragraphs: string[] }>;
          error?: string;
        };

        if (!res.ok || !data.chapters || data.chapters.length === 0) {
          throw new Error(
            data.error || "Sayfa fotoğrafından okunabilir metin çıkarılamadı."
          );
        }

        const chapters: Chapter[] = data.chapters.map((ch, idx) => ({
          id: `scan-${Date.now()}-${idx}`,
          title: ch.title,
          paragraphs: ch.paragraphs,
        }));

        setTitle(data.title || file.name.replace(/\.[^.]+$/, ""));
        setAuthor(data.author || "Kişisel Arşiv");
        setExtractedChapters(chapters);

        const previewText = chapters
          .map((ch) => `${ch.title}\n\n${ch.paragraphs.join("\n\n")}`)
          .join("\n\n");
        setRawText(previewText);
        setStatusNote(
          `${chapters.reduce(
            (acc, c) => acc + c.paragraphs.length,
            0
          )} paragraf başarıyla çıkarıldı. İsterseniz metni düzenleyip dinlemeye geçebilirsiniz.`
        );
        setActiveTab("paste");
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Fotoğraf okunurken bir hata oluştu."
        );
        setStatusNote(null);
      } finally {
        setIsExtracting(false);
      }
      return;
    }

    setError(
      mode === "scan"
        ? "Lütfen JPEG, PNG veya WEBP formatında bir sayfa fotoğrafı seçin."
        : "Lütfen TXT, MD veya PDF formatında bir belge seçin."
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedTitle = title.trim();
    const trimmedText = rawText.trim();

    if (!trimmedTitle) {
      setError("Lütfen kitabınız veya metniniz için bir başlık girin.");
      return;
    }

    const chapters =
      extractedChapters && !trimmedText
        ? extractedChapters
        : parseRawTextIntoChapters(trimmedText);

    if (chapters.length === 0) {
      setError("Lütfen sesli okunacak en az bir paragraf metin ekleyin.");
      return;
    }

    const firstParagraph = chapters[0].paragraphs[0] ?? "";
    const isArabicBook = isPredominantlyArabic(
      `${trimmedTitle} ${firstParagraph}`
    );
    const newBook: Book = {
      id: `user-book-${Date.now()}`,
      title: trimmedTitle,
      author: author.trim() || "Kişisel Arşiv",
      year: String(new Date().getFullYear()),
      category: isArabicBook ? "Arapça Eserler" : "Kişisel Arşiv",
      description:
        firstParagraph.slice(0, 150) +
        (firstParagraph.length > 150 ? "…" : ""),
      coverAccent:
        COVER_ACCENTS[Math.floor(Math.random() * COVER_ACCENTS.length)],
      chapters,
      isUserAdded: true,
      sourceFileName,
      addedAt: Date.now(),
    };

    onAddBook(newBook);
    resetForm();
    onClose();
  };

  const hasLongStructuredPdf = Boolean(extractedChapters && !rawText.trim());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-stone-200 dark:border-stone-800 bg-[#FBF9F5] dark:bg-[#171615] shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-5 border-b border-stone-200/90 dark:border-stone-800 flex items-center justify-between gap-4">
          <div>
            <h2
              id="import-modal-title"
              className="font-serif text-2xl font-semibold text-stone-900 dark:text-stone-100"
            >
              Kitaplığa Yeni Eser Ekle
            </h2>
            <p className="text-sm text-stone-500 dark:text-stone-400 mt-0.5">
              Metin yapıştırın, PDF/TXT yükleyin veya basılı kitap sayfası fotoğrafını taratın.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Kapat"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 dark:hover:text-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Segmented Control */}
        <div className="px-6 pt-5">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-stone-200/70 dark:bg-stone-800/80">
            <button
              type="button"
              onClick={() => setActiveTab("paste")}
              className={`py-2 px-3 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === "paste"
                  ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                  : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>Metin Yapıştır</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("file")}
              className={`py-2 px-3 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === "file"
                  ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                  : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
              }`}
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>PDF / TXT Yükle</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("scan")}
              className={`py-2 px-3 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === "scan"
                  ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                  : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
              }`}
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>Sayfa Fotoğrafı</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1">
          {error && (
            <div className="mb-4 p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-red-800 dark:text-red-300">
              {error}
            </div>
          )}

          {statusNote && (
            <div className="mb-4 p-3.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-100/80 dark:bg-stone-800/60 text-sm text-stone-700 dark:text-stone-200 flex items-center gap-2.5">
              {isExtracting ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              )}
              <span>{statusNote}</span>
            </div>
          )}

          {activeTab === "file" && (
            <div className="py-8 px-6 rounded-xl border border-dashed border-stone-300 dark:border-stone-700 bg-stone-100/50 dark:bg-stone-900/40 text-center">
              <Upload className="w-8 h-8 mx-auto text-stone-400 mb-3" />
              <h3 className="font-serif text-lg font-medium text-stone-900 dark:text-stone-100">
                Türkçe veya Arapça PDF, TXT, Markdown Seçin
              </h3>
              <p className="text-sm text-stone-500 dark:text-stone-400 mt-1 max-w-md mx-auto">
                Türkçe ve Arapça (UTF-8 / Windows-1256) metin ve PDF dosyaları otomatik algılanır; taranmış veya bozuk fontlu PDF’ler görselden okunur.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md,application/pdf,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileUpload(file, "file");
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={isExtracting}
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 px-5 py-2.5 rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
              >
                {isExtracting ? "PDF Okunuyor..." : "Dosya Seç"}
              </button>
            </div>
          )}

          {activeTab === "scan" && (
            <div className="py-8 px-6 rounded-xl border border-dashed border-stone-300 dark:border-stone-700 bg-stone-100/50 dark:bg-stone-900/40 text-center">
              <Camera className="w-8 h-8 mx-auto text-stone-400 mb-3" />
              <h3 className="font-serif text-lg font-medium text-stone-900 dark:text-stone-100">
                Basılı Kitap Sayfasını Fotoğraflayın veya Yükleyin
              </h3>
              <p className="text-sm text-stone-500 dark:text-stone-400 mt-1 max-w-md mx-auto">
                Türkçe ve Arapça sayfa fotoğraflarındaki metin harekeleriyle birlikte temizlenir ve sesli dinlemeye hazır hâle getirilir.
              </p>
              <input
                ref={scanInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileUpload(file, "scan");
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={isExtracting}
                onClick={() => scanInputRef.current?.click()}
                className="mt-5 px-5 py-2.5 rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
              >
                {isExtracting ? "Sayfa Okunuyor..." : "Sayfa Fotoğrafı Seç"}
              </button>
            </div>
          )}

          {activeTab === "paste" && (
            <form id="import-book-form" onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="book-title-input"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1.5"
                  >
                    Kitap veya Metin Başlığı
                  </label>
                  <input
                    id="book-title-input"
                    type="text"
                    dir="auto"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Örn. Kürk Mantolu Madonna veya رسالة الغفران"
                    className={`w-full px-3.5 py-2.5 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 ${
                      isPredominantlyArabic(title) ? "font-arabic text-right" : ""
                    }`}
                  />
                </div>
                <div>
                  <label
                    htmlFor="book-author-input"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1.5"
                  >
                    Yazar (İsteğe bağlı)
                  </label>
                  <input
                    id="book-author-input"
                    type="text"
                    dir="auto"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="Örn. Sabahattin Ali veya الإمام الغزالي"
                    className={`w-full px-3.5 py-2.5 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 ${
                      isPredominantlyArabic(author) ? "font-arabic text-right" : ""
                    }`}
                  />
                </div>
              </div>

              {hasLongStructuredPdf && extractedChapters ? (
                <div className="p-4 rounded-xl border border-stone-200 dark:border-stone-800 bg-white/70 dark:bg-stone-900/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                      Uzun PDF Kitabı Dinlemeye Hazır
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setExtractedChapters(null);
                        setStatusNote(null);
                      }}
                      className="text-xs text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
                    >
                      Temizle
                    </button>
                  </div>
                  <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                    {extractedChapters.length} bölüm ·{" "}
                    {extractedChapters.reduce(
                      (acc, c) => acc + c.paragraphs.length,
                      0
                    )}{" "}
                    paragraf başarıyla ayrıştırıldı.
                  </p>
                  <p
                    dir={
                      isPredominantlyArabic(
                        extractedChapters[0]?.paragraphs[0] ?? ""
                      )
                        ? "rtl"
                        : "ltr"
                    }
                    className={`text-sm text-stone-700 dark:text-stone-300 line-clamp-3 pt-1 ${
                      isPredominantlyArabic(
                        extractedChapters[0]?.paragraphs[0] ?? ""
                      )
                        ? "font-arabic text-right"
                        : "font-serif italic"
                    }`}
                  >
                    “{extractedChapters[0]?.paragraphs[0] ?? ""}”
                  </p>
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="book-text-input"
                      className="block text-xs font-medium text-stone-600 dark:text-stone-400"
                    >
                      Kitap Metni
                    </label>
                    <span className="text-xs text-stone-400 dark:text-stone-500">
                      Türkçe ve Arapça paragraflar otomatik algılanır
                    </span>
                  </div>
                  <textarea
                    id="book-text-input"
                    rows={9}
                    dir={isPredominantlyArabic(rawText) ? "rtl" : "ltr"}
                    value={rawText}
                    onChange={(e) => {
                      setRawText(e.target.value);
                      setExtractedChapters(null);
                    }}
                    placeholder={
                      "Bölüm 1: Başlangıç\n\nSesli dinlemek istediğiniz Türkçe veya Arapça kitap metinlerini buraya yapıştırabilirsiniz..."
                    }
                    className={`w-full px-3.5 py-3 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-y ${
                      isPredominantlyArabic(rawText)
                        ? "font-arabic text-right text-lg leading-[2]"
                        : "font-serif text-base leading-relaxed"
                    }`}
                  />
                </div>
              )}
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-stone-200/90 dark:border-stone-800 flex items-center justify-end gap-3 bg-stone-100/50 dark:bg-stone-900/40">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-200/70 dark:hover:bg-stone-800 transition-colors cursor-pointer"
          >
            Vazgeç
          </button>
          <button
            type="submit"
            form="import-book-form"
            disabled={activeTab !== "paste" || isExtracting}
            className="px-5 py-2 rounded-lg text-sm font-medium bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white transition-colors disabled:opacity-50 cursor-pointer"
          >
            Kitaplığa Ekle ve Oku
          </button>
        </div>
      </div>
    </div>
  );
}
