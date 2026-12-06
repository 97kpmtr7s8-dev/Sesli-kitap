import {
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  List,
  Loader2,
  Play,
  Search,
  SlidersHorizontal,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NARRATION_TONES, NARRATOR_VOICES } from "../data/books";
import type {
  AudioEngine,
  Book,
  FontSizeOption,
  MarginNote,
  ProsodyAnalysis,
  ReadingTheme,
  ToneId,
  VoiceId,
} from "../types/book";
import { estimateReadingMinutes } from "../utils/textParser";
import {
  isPredominantlyArabic,
  segmentByArabicScript,
} from "../utils/arabicText";
import { tokenizeParagraphWords } from "../utils/wordTiming";

interface ReaderViewProps {
  book: Book;
  chapterIndex: number;
  paragraphIndex: number;
  activeWordIndex: number;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  engine: AudioEngine;
  onEngineChange: (engine: AudioEngine) => void;
  voiceId: VoiceId;
  onVoiceChange: (voice: VoiceId) => void;
  toneId: ToneId;
  onToneChange: (tone: ToneId) => void;
  arabicAware: boolean;
  onToggleArabicAware: () => void;
  emotionalProsody: boolean;
  onToggleEmotionalProsody: () => void;
  activeProsody: ProsodyAnalysis | null;
  wordHighlightEnabled: boolean;
  onToggleWordHighlight: () => void;
  theme: ReadingTheme;
  onThemeChange: (theme: ReadingTheme) => void;
  fontSize: FontSizeOption;
  onFontSizeChange: (size: FontSizeOption) => void;
  focusMode: boolean;
  onToggleFocusMode: () => void;
  onJumpToParagraph: (cIdx: number, pIdx: number, autoPlay?: boolean) => void;
  onSeekToWord: (wordIndex: number) => void;
  onResumeFromSaved: () => void;
  hasSavedProgress: boolean;
  onSelectChapter: (cIdx: number) => void;
  onExportChapterWav: () => void;
  exportProgress: { active: boolean; current: number; total: number };
  notes: MarginNote[];
  onAddNote: (chapterIdx: number, paragraphIdx: number, noteText: string) => void;
  onDeleteNote: (noteId: string) => void;
}

const FONT_SIZE_CLASSES: Record<FontSizeOption, string> = {
  sm: "text-[17px] leading-[1.8]",
  md: "text-[19px] leading-[1.85]",
  lg: "text-[22px] leading-[1.85]",
};

const ARABIC_FONT_SIZE_CLASSES: Record<FontSizeOption, string> = {
  sm: "text-[21px] leading-[2.05]",
  md: "text-[24px] leading-[2.1]",
  lg: "text-[28px] leading-[2.15]",
};

export function ReaderView({
  book,
  chapterIndex,
  paragraphIndex,
  activeWordIndex,
  isPlaying,
  isLoadingAudio,
  engine,
  onEngineChange,
  voiceId,
  onVoiceChange,
  toneId,
  onToneChange,
  arabicAware,
  onToggleArabicAware,
  emotionalProsody,
  onToggleEmotionalProsody,
  activeProsody,
  wordHighlightEnabled,
  onToggleWordHighlight,
  theme,
  onThemeChange,
  fontSize,
  onFontSizeChange,
  focusMode,
  onToggleFocusMode,
  onJumpToParagraph,
  onSeekToWord,
  onResumeFromSaved,
  hasSavedProgress,
  onSelectChapter,
  onExportChapterWav,
  exportProgress,
  notes,
  onAddNote,
  onDeleteNote,
}: ReaderViewProps) {
  const [annotatingParagraph, setAnnotatingParagraph] = useState<number | null>(
    null
  );
  const [noteDraft, setNoteDraft] = useState("");
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocSearch, setTocSearch] = useState("");

  const paragraphRefs = useRef<Array<HTMLDivElement | null>>([]);
  const tocRef = useRef<HTMLDivElement | null>(null);
  const chapter = book.chapters[chapterIndex] ?? book.chapters[0];

  const chapterMeta = useMemo(
    () =>
      book.chapters.map((ch) => {
        const words = ch.paragraphs.reduce(
          (sum, p) => sum + p.split(/\s+/).filter(Boolean).length,
          0
        );
        return {
          words,
          minutes: estimateReadingMinutes(words),
        };
      }),
    [book.chapters]
  );

  const totalBookMinutes = useMemo(
    () => chapterMeta.reduce((sum, m) => sum + m.minutes, 0),
    [chapterMeta]
  );

  const filteredTocChapters = useMemo(() => {
    const q = tocSearch.trim().toLowerCase();
    return book.chapters
      .map((ch, idx) => ({ ch, idx, meta: chapterMeta[idx] }))
      .filter(({ ch }) => !q || ch.title.toLowerCase().includes(q));
  }, [book.chapters, chapterMeta, tocSearch]);

  useEffect(() => {
    if (!tocOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (tocRef.current && !tocRef.current.contains(e.target as Node)) {
        setTocOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTocOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [tocOpen]);

  const chapterWords = chapterMeta[chapterIndex]?.words ?? 0;
  const chapterMinutes = chapterMeta[chapterIndex]?.minutes ?? 1;
  const chapterNotes = notes.filter(
    (n) => n.bookId === book.id && n.chapterIndex === chapterIndex
  );

  // Smoothly keep the actively spoken or resumed paragraph comfortably visible
  useEffect(() => {
    if (!isPlaying && paragraphIndex === 0) return;
    const el = paragraphRefs.current[paragraphIndex];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [book.id, paragraphIndex, chapterIndex, isPlaying]);

  const progressPercent =
    chapter.paragraphs.length > 0
      ? ((paragraphIndex + 1) / chapter.paragraphs.length) * 100
      : 0;

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (annotatingParagraph === null || !noteDraft.trim()) return;
    onAddNote(chapterIndex, annotatingParagraph, noteDraft.trim());
    setNoteDraft("");
    setAnnotatingParagraph(null);
  };

  const renderSidebarContent = () => (
    <div className="space-y-8">
      {/* Voice & Narration Style */}
      <section>
        <h3 className="text-xs font-semibold tracking-wider uppercase text-stone-500 dark:text-stone-400 mb-3">
          Seslendirme Motoru
        </h3>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-stone-200/70 dark:bg-stone-800/80 mb-4">
          <button
            type="button"
            onClick={() => onEngineChange("studio")}
            className={`py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              engine === "studio"
                ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
            }`}
          >
            Stüdyo Sesi
          </button>
          <button
            type="button"
            onClick={() => onEngineChange("browser")}
            className={`py-1.5 px-2.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              engine === "browser"
                ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
            }`}
          >
            Tarayıcı Sesi
          </button>
        </div>

        {engine === "studio" ? (
          <div className="space-y-4">
            <div>
              <p className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2">
                Anlatıcı Seçimi
              </p>
              <div className="space-y-1.5">
                {NARRATOR_VOICES.map((voice) => {
                  const selected = voice.id === voiceId;
                  return (
                    <button
                      key={voice.id}
                      type="button"
                      onClick={() => onVoiceChange(voice.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                        selected
                          ? "border-[#1E3A8A] bg-[#1E3A8A]/5 dark:border-[#93C5FD] dark:bg-[#93C5FD]/10"
                          : "border-stone-200/80 dark:border-stone-800 hover:bg-stone-100/70 dark:hover:bg-stone-800/50"
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          {voice.name}
                        </span>
                        <span className="text-[11px] text-stone-500 dark:text-stone-400">
                          {voice.role}
                        </span>
                      </div>
                      <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 leading-snug">
                        {voice.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-stone-500 dark:text-stone-400 mb-2">
                Okuma Üslubu
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {NARRATION_TONES.map((tone) => {
                  const active = tone.id === toneId;
                  return (
                    <button
                      key={tone.id}
                      type="button"
                      onClick={() => onToneChange(tone.id)}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? "border-[#1E3A8A] bg-[#1E3A8A] text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950"
                          : "border-stone-200 dark:border-stone-800 text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                      }`}
                    >
                      {tone.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
            Cihazınızın yerleşik Türkçe ve Arapça ses sentezleyicileriyle anında okur. Doğal tonlama ve ses kaydı indirme için Stüdyo Sesi’ne geçebilirsiniz.
          </p>
        )}

        {/* Context & Punctuation Emotional Prosody Toggle */}
        <div className="mt-4 pt-4 border-t border-stone-200/80 dark:border-stone-800 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-stone-800 dark:text-stone-200">
              Duygusal Tonlama
            </p>
            <p className="text-[11px] leading-relaxed text-stone-500 dark:text-stone-400 mt-0.5">
              Noktalama işaretlerini (?, !, …) ve bağlamı analiz ederek ses tonu, vurgu ve nefes aralarını uyarlar.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={emotionalProsody}
            aria-label="Bağlam ve noktalama duyarlı duygusal tonlamayı aç veya kapat"
            onClick={onToggleEmotionalProsody}
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              emotionalProsody
                ? "bg-[#1E3A8A] dark:bg-[#93C5FD]"
                : "bg-stone-300 dark:bg-stone-700"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-stone-950 transition-transform ${
                emotionalProsody ? "translate-x-[18px]" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {/* Word-by-Word Highlight Toggle */}
        <div className="mt-4 pt-4 border-t border-stone-200/80 dark:border-stone-800 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-stone-800 dark:text-stone-200">
              Kelime Takibi
            </p>
            <p className="text-[11px] leading-relaxed text-stone-500 dark:text-stone-400 mt-0.5">
              O an seslendirilen kelimeyi paragraf içinde anlık vurgular; kelimeye tıklayıp o noktadan dinleyebilirsiniz.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={wordHighlightEnabled}
            aria-label="Kelime takibi vurgusunu aç veya kapat"
            onClick={onToggleWordHighlight}
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              wordHighlightEnabled
                ? "bg-[#1E3A8A] dark:bg-[#93C5FD]"
                : "bg-stone-300 dark:bg-stone-700"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-stone-950 transition-transform ${
                wordHighlightEnabled ? "translate-x-[18px]" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {/* Arabic Pronunciation Sensitivity Toggle */}
        <div className="mt-4 pt-4 border-t border-stone-200/80 dark:border-stone-800 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-stone-800 dark:text-stone-200">
              Arapça Kelime Hassasiyeti
            </p>
            <p className="text-[11px] leading-relaxed text-stone-500 dark:text-stone-400 mt-0.5">
              Arapça harfli ibareleri, harekeli kelimeleri ve şapkalı (â, î, û) uzatmaları özgün telaffuzuyla seslendirir.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={arabicAware}
            aria-label="Arapça kelime hassasiyetini aç veya kapat"
            onClick={onToggleArabicAware}
            className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              arabicAware
                ? "bg-[#1E3A8A] dark:bg-[#93C5FD]"
                : "bg-stone-300 dark:bg-stone-700"
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-stone-950 transition-transform ${
                arabicAware ? "translate-x-[18px]" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      </section>

      <hr className="border-stone-200/80 dark:border-stone-800" />

      {/* Chapter Index */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-semibold tracking-wider uppercase text-stone-500 dark:text-stone-400">
            İçindekiler
          </h3>
          <span className="text-xs tabular-nums text-stone-400">
            {book.chapters.length} Bölüm · ~{totalBookMinutes} dk
          </span>
        </div>
        <ol className="space-y-1 max-h-72 overflow-y-auto pr-1">
          {book.chapters.map((ch, idx) => {
            const isCurrent = idx === chapterIndex;
            const meta = chapterMeta[idx];
            return (
              <li key={ch.id}>
                <button
                  type="button"
                  onClick={() => {
                    onSelectChapter(idx);
                    setMobilePanelOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    isCurrent
                      ? "bg-[#1E3A8A]/10 dark:bg-[#93C5FD]/15 text-[#1E3A8A] dark:text-[#93C5FD] font-medium"
                      : "text-stone-600 dark:text-stone-400 hover:text-stone-950 dark:hover:text-stone-100 hover:bg-stone-100/80 dark:hover:bg-stone-800/40"
                  }`}
                >
                  <span dir="auto" className="truncate">
                    {ch.title}
                  </span>
                  <span className="text-[11px] tabular-nums text-stone-400 shrink-0">
                    ~{meta?.minutes ?? 1} dk
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      <hr className="border-stone-200/80 dark:border-stone-800" />

      {/* Chapter Margin Notes */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-semibold tracking-wider uppercase text-stone-500 dark:text-stone-400">
            Bölüm Kenar Notları
          </h3>
          <span className="text-xs tabular-nums text-stone-400">
            {chapterNotes.length}
          </span>
        </div>

        {annotatingParagraph !== null && (
          <form
            onSubmit={handleSaveNote}
            className="mb-4 p-3.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 space-y-2.5"
          >
            <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
              <span>Paragraf {annotatingParagraph + 1} için not</span>
              <button
                type="button"
                onClick={() => setAnnotatingParagraph(null)}
                className="hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
              >
                İptal
              </button>
            </div>
            <textarea
              rows={3}
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Bu bölümle ilgili düşüncenizi veya alıntı notunuzu yazın..."
              autoFocus
              className="w-full text-sm bg-transparent border border-stone-200 dark:border-stone-700 rounded-lg p-2.5 text-stone-900 dark:text-stone-100 placeholder:text-stone-400 resize-none"
            />
            <button
              type="submit"
              disabled={!noteDraft.trim()}
              className="w-full py-2 rounded-lg text-xs font-medium bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 disabled:opacity-50 transition-colors cursor-pointer"
            >
              Notu Kaydet
            </button>
          </form>
        )}

        {chapterNotes.length === 0 ? (
          <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
            Henüz bu bölümde kenar notu yok. Herhangi bir paragrafın üzerindeki not simgesine tıklayarak satır arası not ekleyebilirsiniz.
          </p>
        ) : (
          <div className="space-y-3">
            {chapterNotes.map((note) => (
              <div
                key={note.id}
                className="p-3.5 rounded-xl border border-stone-200/80 dark:border-stone-800 bg-white/70 dark:bg-stone-900/50 space-y-2"
              >
                <div className="flex items-center justify-between text-[11px] text-stone-400">
                  <button
                    type="button"
                    onClick={() =>
                      onJumpToParagraph(note.chapterIndex, note.paragraphIndex, false)
                    }
                    className="hover:text-[#1E3A8A] dark:hover:text-[#93C5FD] transition-colors cursor-pointer tabular-nums"
                  >
                    Paragraf {note.paragraphIndex + 1}’e git
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteNote(note.id)}
                    aria-label="Notu sil"
                    className="text-stone-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="font-serif italic text-xs text-stone-500 dark:text-stone-400 line-clamp-2">
                  “{note.excerpt}”
                </p>
                <p className="text-xs leading-relaxed text-stone-800 dark:text-stone-200">
                  {note.noteText}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );

  return (
    <div className="w-full pb-28">
      {/* Hairline Reading Depth Progress */}
      <div className="w-full h-[2px] bg-stone-200/70 dark:bg-stone-800">
        <div
          className="h-full bg-[#1E3A8A] dark:bg-[#93C5FD] transition-all duration-300"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Workspace Reader Toolbar (below Top Bar) */}
      <div className="border-b border-stone-200/80 dark:border-stone-800/80 bg-[#F7F4EE]/70 dark:bg-[#161514]/80">
        <div className="max-w-[1280px] mx-auto px-5 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
          {/* Left: Quick Table of Contents Dropdown + Book Metadata */}
          <div className="flex items-center gap-3 min-w-0">
            <div ref={tocRef} className="relative shrink-0">
              <button
                type="button"
                aria-expanded={tocOpen}
                aria-haspopup="true"
                onClick={() => setTocOpen((v) => !v)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tocOpen
                    ? "border-[#1E3A8A] bg-[#1E3A8A]/8 text-[#1E3A8A] dark:border-[#93C5FD] dark:bg-[#93C5FD]/15 dark:text-[#93C5FD]"
                    : "border-stone-200 dark:border-stone-700 bg-white/70 dark:bg-stone-900/70 text-stone-800 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <List className="w-3.5 h-3.5 shrink-0" />
                <span>İçindekiler</span>
                <span className="text-stone-400 dark:text-stone-500 tabular-nums">
                  {chapterIndex + 1}/{book.chapters.length}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-stone-400 transition-transform duration-150 ${
                    tocOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {tocOpen && (
                <div
                  role="menu"
                  aria-label="Kitap bölümleri"
                  className="absolute left-0 top-11 z-40 w-[min(22rem,calc(100vw-2.5rem))] sm:w-96 rounded-xl border border-stone-200 dark:border-stone-700 bg-[#FBF9F5] dark:bg-[#171615] shadow-xl overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-stone-200/80 dark:border-stone-800 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-serif text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                        {book.title}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                        {book.chapters.length} Bölüm · ~{totalBookMinutes} dk toplam dinleme
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTocOpen(false)}
                      aria-label="İçindekiler menüsünü kapat"
                      className="p-1 rounded-md text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {book.chapters.length > 5 && (
                    <div className="px-3 py-2.5 border-b border-stone-200/80 dark:border-stone-800">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={tocSearch}
                          onChange={(e) => setTocSearch(e.target.value)}
                          placeholder="Bölüm veya sayfa ara..."
                          className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs text-stone-900 dark:text-stone-100 placeholder:text-stone-400"
                        />
                      </div>
                    </div>
                  )}

                  <ol className="max-h-[55vh] overflow-y-auto p-1.5 space-y-0.5">
                    {filteredTocChapters.length === 0 ? (
                      <li className="px-3 py-6 text-center text-xs text-stone-500 dark:text-stone-400">
                        Aramanızla eşleşen bölüm bulunamadı.
                      </li>
                    ) : (
                      filteredTocChapters.map(({ ch, idx, meta }) => {
                        const isCurrent = idx === chapterIndex;
                        return (
                          <li key={ch.id}>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                onSelectChapter(idx);
                                setTocOpen(false);
                                setTocSearch("");
                              }}
                              className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                                isCurrent
                                  ? "bg-[#1E3A8A]/10 dark:bg-[#93C5FD]/15 text-[#1E3A8A] dark:text-[#93C5FD]"
                                  : "text-stone-700 dark:text-stone-200 hover:bg-stone-200/60 dark:hover:bg-stone-800/70"
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="font-mono text-[11px] tabular-nums text-stone-400 shrink-0 w-5">
                                  {String(idx + 1).padStart(2, "0")}
                                </span>
                                <span
                                  dir="auto"
                                  className={`text-sm truncate ${
                                    isCurrent ? "font-semibold" : "font-normal"
                                  }`}
                                >
                                  {ch.title}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[11px] tabular-nums text-stone-400">
                                  {ch.paragraphs.length} p. · ~{meta?.minutes ?? 1} dk
                                </span>
                                {isCurrent && (
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                )}
                              </div>
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ol>
                </div>
              )}
            </div>

            <div className="hidden sm:flex items-center gap-2 text-xs sm:text-sm text-stone-600 dark:text-stone-400 min-w-0">
              <BookOpen className="w-4 h-4 text-stone-400 shrink-0" />
              <span className="font-medium text-stone-900 dark:text-stone-100 truncate max-w-[160px] md:max-w-[220px]">
                {book.title}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate hidden md:inline">{book.author}</span>
              {book.isUserAdded && (
                <>
                  <span aria-hidden="true" className="hidden xl:inline">·</span>
                  <span className="hidden xl:inline text-xs text-stone-500 dark:text-stone-400 whitespace-nowrap">
                    Kayıtlı Dosya
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right: Functional Reading Controls */}
          <div className="flex items-center flex-wrap gap-2">
            {/* Resume from Saved Position Button */}
            {!isPlaying && (
              <button
                type="button"
                onClick={onResumeFromSaved}
                title={`Bölüm ${chapterIndex + 1}, Paragraf ${paragraphIndex + 1} konumundan sesli okumaya devam et`}
                className="px-3 py-1.5 rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="tabular-nums">
                  {hasSavedProgress && (chapterIndex > 0 || paragraphIndex > 0)
                    ? `Kaldığı Yerden Devam Et (B${chapterIndex + 1}·P${paragraphIndex + 1})`
                    : "Kaldığı Yerden Devam Et"}
                </span>
              </button>
            )}
            {/* Theme Selector */}
            <div
              role="group"
              aria-label="Okuma teması"
              className="flex items-center gap-0.5 p-0.5 rounded-lg bg-stone-200/70 dark:bg-stone-800"
            >
              {(
                [
                  { id: "paper", label: "Kağıt" },
                  { id: "sepia", label: "Akşam" },
                  { id: "night", label: "Gece" },
                ] as Array<{ id: ReadingTheme; label: string }>
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onThemeChange(t.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    theme === t.id
                      ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                      : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Font Size Selector */}
            <div
              role="group"
              aria-label="Yazı boyutu"
              className="flex items-center gap-0.5 p-0.5 rounded-lg bg-stone-200/70 dark:bg-stone-800"
            >
              {(
                [
                  { id: "sm", label: "A-" },
                  { id: "md", label: "A" },
                  { id: "lg", label: "A+" },
                ] as Array<{ id: FontSizeOption; label: string }>
              ).map((sz) => (
                <button
                  key={sz.id}
                  type="button"
                  onClick={() => onFontSizeChange(sz.id)}
                  className={`px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    fontSize === sz.id
                      ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                      : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                  }`}
                >
                  {sz.label}
                </button>
              ))}
            </div>

            {/* Focus Mode */}
            <button
              type="button"
              onClick={onToggleFocusMode}
              title="Aktif paragraf dışındaki metni yumuşatır"
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                focusMode
                  ? "border-[#1E3A8A] bg-[#1E3A8A] text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950"
                  : "border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Odak</span>
            </button>

            {/* Download Chapter WAV (Studio Mode) */}
            {engine === "studio" && (
              <button
                type="button"
                onClick={onExportChapterWav}
                disabled={exportProgress.active}
                title="Bu bölümün tamamını WAV ses dosyası olarak indir"
                className="px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60 cursor-pointer"
              >
                {exportProgress.active ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span className="tabular-nums">
                      Hazırlanıyor ({exportProgress.current}/{exportProgress.total})
                    </span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Bölümü İndir</span>
                  </>
                )}
              </button>
            )}

            {/* Mobile Sidebar Trigger */}
            <button
              type="button"
              onClick={() => setMobilePanelOpen(true)}
              className="lg:hidden px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Ses ve Bölümler</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Asymmetric Editorial Layout (70% Reading Canvas / 30% Margin Rail) */}
      <div className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-10 lg:pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
          {/* Main Book Reading Column */}
          <article className="lg:col-span-8">
            <div className="max-w-[66ch] mx-auto">
              {/* Editorial Chapter Header */}
              <header className="pb-7 mb-8 border-b border-stone-200 dark:border-stone-800">
                <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                  <span>{book.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Bölüm {chapterIndex + 1} / {book.chapters.length}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{chapterWords} kelime</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">~{chapterMinutes} dk dinleme</span>
                </div>
                <h1
                  dir={isPredominantlyArabic(chapter.title) ? "rtl" : "ltr"}
                  className={`text-3xl sm:text-4xl font-semibold tracking-tight text-stone-950 dark:text-stone-50 mt-3 [text-wrap:balance] ${
                    isPredominantlyArabic(chapter.title)
                      ? "font-arabic text-right"
                      : "font-serif"
                  }`}
                >
                  {chapter.title}
                </h1>
                <p className="text-sm text-stone-500 dark:text-stone-400 mt-3">
                  Dinlemek istediğiniz herhangi bir paragrafa tıklayarak okumayı o satırdan başlatabilirsiniz.
                </p>
                {emotionalProsody && activeProsody && (
                  <div className="mt-3 pt-3 border-t border-stone-200/70 dark:border-stone-800/70 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
                    <span className="font-medium text-stone-800 dark:text-stone-200">
                      Tonlama: {activeProsody.emotionLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeProsody.pacingCue}</span>
                    {activeProsody.punctuationCues.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeProsody.punctuationCues.join(", ")}</span>
                      </>
                    )}
                  </div>
                )}
              </header>

              {/* Interactive Book Paragraphs */}
              <div className="space-y-6 font-serif">
                {chapter.paragraphs.map((paragraph, pIdx) => {
                  const isActive = pIdx === paragraphIndex;
                  const hasNote = chapterNotes.some(
                    (n) => n.paragraphIndex === pIdx
                  );
                  const dimmed = focusMode && !isActive;

                  return (
                    <div
                      key={`${chapter.id}-${pIdx}`}
                      ref={(el) => {
                        paragraphRefs.current[pIdx] = el;
                      }}
                      className={`group relative rounded-xl transition-all duration-200 ${
                        isActive
                          ? "bg-[#EFEAE0]/90 dark:bg-stone-800/75 px-5 py-4 -mx-5"
                          : "px-5 py-2 -mx-5 hover:bg-stone-200/40 dark:hover:bg-stone-800/35"
                      } ${dimmed ? "opacity-35 hover:opacity-80" : "opacity-100"}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        {(() => {
                          const rtlParagraph = isPredominantlyArabic(paragraph);
                          const showWordHighlight =
                            isActive &&
                            wordHighlightEnabled &&
                            (isPlaying || activeWordIndex >= 0);

                          if (showWordHighlight) {
                            const tokens = tokenizeParagraphWords(paragraph);
                            return (
                              <p
                                dir={rtlParagraph ? "rtl" : "ltr"}
                                className={`flex-1 text-stone-900 dark:text-stone-100 ${
                                  rtlParagraph
                                    ? `font-arabic text-right ${ARABIC_FONT_SIZE_CLASSES[fontSize]}`
                                    : FONT_SIZE_CLASSES[fontSize]
                                } ${pIdx === 0 && !rtlParagraph ? "drop-cap" : ""}`}
                              >
                                {tokens.map((token, tIdx) => {
                                  if (!token.isWord) {
                                    return <span key={tIdx}>{token.text}</span>;
                                  }
                                  const isCurrentWord =
                                    token.wordIndex === activeWordIndex;
                                  return (
                                    <span
                                      key={tIdx}
                                      dir={token.isArabic ? "rtl" : undefined}
                                      lang={token.isArabic ? "ar" : undefined}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onSeekToWord(token.wordIndex);
                                      }}
                                      className={`cursor-pointer ${
                                        token.isArabic && !rtlParagraph
                                          ? "font-arabic"
                                          : ""
                                      } ${
                                        isCurrentWord
                                          ? "word-active-highlight"
                                          : "hover:underline hover:decoration-stone-400/60 hover:underline-offset-4"
                                      }`}
                                    >
                                      {token.text}
                                    </span>
                                  );
                                })}
                              </p>
                            );
                          }

                          const segments = segmentByArabicScript(paragraph);
                          return (
                            <p
                              dir={rtlParagraph ? "rtl" : "ltr"}
                              onClick={() =>
                                onJumpToParagraph(chapterIndex, pIdx, true)
                              }
                              className={`cursor-pointer flex-1 text-stone-900 dark:text-stone-100 ${
                                rtlParagraph
                                  ? `font-arabic text-right ${ARABIC_FONT_SIZE_CLASSES[fontSize]}`
                                  : FONT_SIZE_CLASSES[fontSize]
                              } ${pIdx === 0 && !rtlParagraph ? "drop-cap" : ""}`}
                            >
                              {segments.length === 1 && !segments[0].isArabic
                                ? paragraph
                                : segments.map((seg, sIdx) =>
                                    seg.isArabic ? (
                                      <span
                                        key={sIdx}
                                        dir="rtl"
                                        lang="ar"
                                        className="font-arabic mx-0.5"
                                      >
                                        {seg.text}
                                      </span>
                                    ) : (
                                      <span key={sIdx}>{seg.text}</span>
                                    )
                                  )}
                            </p>
                          );
                        })()}

                        {/* Quiet Functional Actions on Hover / Active */}
                        <div
                          className={`flex flex-col items-center gap-1 pt-1 shrink-0 transition-opacity duration-150 ${
                            isActive || hasNote
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onJumpToParagraph(chapterIndex, pIdx, true)}
                            aria-label={`Paragraf ${pIdx + 1}’i sesli oku`}
                            title="Bu paragraftan sesli oku"
                            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                              isActive && isPlaying
                                ? "bg-[#1E3A8A] text-white dark:bg-stone-100 dark:text-stone-950"
                                : "text-stone-500 hover:text-stone-950 hover:bg-stone-200/80 dark:text-stone-400 dark:hover:text-white dark:hover:bg-stone-700"
                            }`}
                          >
                            {isActive && isLoadingAudio ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Volume2 className="w-3.5 h-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setAnnotatingParagraph(pIdx);
                              setMobilePanelOpen(true);
                            }}
                            aria-label={`Paragraf ${pIdx + 1}’e kenar notu ekle`}
                            title="Kenar notu ekle"
                            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                              hasNote
                                ? "text-[#1E3A8A] dark:text-[#93C5FD]"
                                : "text-stone-400 hover:text-stone-900 hover:bg-stone-200/80 dark:hover:text-white dark:hover:bg-stone-700"
                            }`}
                          >
                            <BookmarkPlus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Chapter Footer Navigation */}
              <nav
                aria-label="Bölüm geçişi"
                className="mt-14 pt-8 border-t border-stone-200 dark:border-stone-800 flex items-center justify-between gap-4"
              >
                {chapterIndex > 0 ? (
                  <button
                    type="button"
                    onClick={() => onSelectChapter(chapterIndex - 1)}
                    className="flex items-center gap-2 text-sm font-medium text-stone-700 dark:text-stone-300 hover:text-[#1E3A8A] dark:hover:text-[#93C5FD] transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4 shrink-0" />
                    <span className="truncate max-w-[200px]">
                      {book.chapters[chapterIndex - 1].title}
                    </span>
                  </button>
                ) : (
                  <div />
                )}

                {chapterIndex + 1 < book.chapters.length ? (
                  <button
                    type="button"
                    onClick={() => onSelectChapter(chapterIndex + 1)}
                    className="flex items-center gap-2 text-sm font-medium text-stone-700 dark:text-stone-300 hover:text-[#1E3A8A] dark:hover:text-[#93C5FD] transition-colors cursor-pointer"
                  >
                    <span className="truncate max-w-[200px]">
                      {book.chapters[chapterIndex + 1].title}
                    </span>
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  </button>
                ) : (
                  <span className="text-xs text-stone-400 dark:text-stone-500">
                    Kitabın son bölümü
                  </span>
                )}
              </nav>
            </div>
          </article>

          {/* Desktop Right Margin Sidebar */}
          <aside className="hidden lg:block lg:col-span-4 pl-6 border-l border-stone-200/80 dark:border-stone-800">
            {renderSidebarContent()}
          </aside>
        </div>
      </div>

      {/* Mobile Drawer for Voice Settings, Outline & Notes */}
      {mobilePanelOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex justify-end bg-black/50 backdrop-blur-[1px]">
          <div className="w-full max-w-sm h-full bg-[#FBF9F5] dark:bg-[#171615] border-l border-stone-200 dark:border-stone-800 p-6 overflow-y-auto">
            <div className="flex items-center justify-between pb-4 mb-6 border-b border-stone-200 dark:border-stone-800">
              <h2 className="font-serif text-lg font-semibold text-stone-900 dark:text-stone-100">
                Seslendirme ve Bölümler
              </h2>
              <button
                type="button"
                onClick={() => setMobilePanelOpen(false)}
                aria-label="Paneli kapat"
                className="w-9 h-9 rounded-lg flex items-center justify-center text-stone-500 hover:bg-stone-200/60 dark:hover:bg-stone-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderSidebarContent()}
          </div>
        </div>
      )}
    </div>
  );
}
