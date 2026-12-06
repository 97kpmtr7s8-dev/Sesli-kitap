import { useCallback, useEffect, useMemo, useState } from "react";
import { AudioPlayerBar } from "./components/AudioPlayerBar";
import { Header } from "./components/Header";
import { ImportBookModal } from "./components/ImportBookModal";
import { LibraryView } from "./components/LibraryView";
import { NotesView } from "./components/NotesView";
import { ReaderView } from "./components/ReaderView";
import { CURATED_BOOKS } from "./data/books";
import { useBookNarrator } from "./hooks/useBookNarrator";
import type {
  AppView,
  AudioEngine,
  Book,
  FontSizeOption,
  MarginNote,
  ReadingProgress,
  ReadingTheme,
  SleepTimerMode,
  ToneId,
  VoiceId,
} from "./types/book";

import {
  deleteStoredBook,
  loadStoredBooks,
  saveStoredBook,
} from "./utils/bookStorage";

const STORAGE_KEYS = {
  notes: "seslisayfa.notes.v1",
  progress: "seslisayfa.progress.v1",
  prefs: "seslisayfa.prefs.v1",
};

const SPEED_STEPS = [0.75, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];

interface SavedPrefs {
  activeBookId: string;
  engine: AudioEngine;
  voiceId: VoiceId;
  toneId: ToneId;
  arabicAware?: boolean;
  emotionalProsody?: boolean;
  wordHighlightEnabled?: boolean;
  speed: number;
  theme: ReadingTheme;
  fontSize: FontSizeOption;
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [userBooks, setUserBooks] = useState<Book[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [notes, setNotes] = useState<MarginNote[]>(() =>
    readLocalJson<MarginNote[]>(STORAGE_KEYS.notes, [])
  );
  const [progressMap, setProgressMap] = useState<
    Record<string, ReadingProgress>
  >(() => readLocalJson<Record<string, ReadingProgress>>(STORAGE_KEYS.progress, {}));

  const savedPrefs = useMemo(() => {
    const raw = readLocalJson<SavedPrefs>(STORAGE_KEYS.prefs, {
      activeBookId: CURATED_BOOKS[0].id,
      engine: "studio",
      voiceId: "Charon",
      toneId: "literary",
      arabicAware: true,
      emotionalProsody: true,
      wordHighlightEnabled: true,
      speed: 1.0,
      theme: "paper",
      fontSize: "md",
    });
    const maleVoices: VoiceId[] = ["Charon", "Fenrir", "Puck"];
    const normalizedVoice: VoiceId = maleVoices.includes(raw.voiceId)
      ? raw.voiceId
      : "Charon";
    return {
      ...raw,
      voiceId: normalizedVoice,
      arabicAware: raw.arabicAware ?? true,
      emotionalProsody: raw.emotionalProsody ?? true,
      wordHighlightEnabled: raw.wordHighlightEnabled ?? true,
    };
  }, []);

  const [activeView, setActiveView] = useState<AppView>("reader");
  const [activeBookId, setActiveBookId] = useState<string>(
    savedPrefs.activeBookId
  );
  const [engine, setEngine] = useState<AudioEngine>(savedPrefs.engine);
  const [voiceId, setVoiceId] = useState<VoiceId>(savedPrefs.voiceId);
  const [toneId, setToneId] = useState<ToneId>(savedPrefs.toneId);
  const [arabicAware, setArabicAware] = useState<boolean>(
    savedPrefs.arabicAware ?? true
  );
  const [emotionalProsody, setEmotionalProsody] = useState<boolean>(
    savedPrefs.emotionalProsody ?? true
  );
  const [wordHighlightEnabled, setWordHighlightEnabled] = useState<boolean>(
    savedPrefs.wordHighlightEnabled ?? true
  );
  const [speed, setSpeed] = useState<number>(savedPrefs.speed);
  const [theme, setTheme] = useState<ReadingTheme>(savedPrefs.theme);
  const [fontSize, setFontSize] = useState<FontSizeOption>(savedPrefs.fontSize);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [sleepTimerMode, setSleepTimerMode] = useState<SleepTimerMode>("off");
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [speedFeedback, setSpeedFeedback] = useState<string | null>(null);

  const allBooks = useMemo(
    () => [...userBooks, ...CURATED_BOOKS],
    [userBooks]
  );

  const activeBook = useMemo(
    () => allBooks.find((b) => b.id === activeBookId) ?? allBooks[0],
    [allBooks, activeBookId]
  );

  const currentPos = progressMap[activeBook.id] ?? {
    bookId: activeBook.id,
    chapterIndex: 0,
    paragraphIndex: 0,
    updatedAt: 0,
  };

  const chapterIndex = Math.min(
    currentPos.chapterIndex,
    Math.max(0, activeBook.chapters.length - 1)
  );
  const paragraphIndex = Math.min(
    currentPos.paragraphIndex,
    Math.max(0, (activeBook.chapters[chapterIndex]?.paragraphs.length ?? 1) - 1)
  );

  // Hydrate persisted uploaded books from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    loadStoredBooks()
      .then((loaded) => {
        if (!cancelled) {
          setUserBooks(loaded);
          setStorageReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) setStorageReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync theme classes to <html> for Tailwind v4 @custom-variant dark and sepia mode
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "night");
    root.classList.toggle("sepia-paper", theme === "sepia");
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.notes, JSON.stringify(notes));
    } catch {
      // Ignore
    }
  }, [notes]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.progress,
        JSON.stringify(progressMap)
      );
    } catch {
      // Ignore
    }
  }, [progressMap]);

  // Only persist prefs after IndexedDB hydration completes so activeBookId for uploaded books is never overwritten
  useEffect(() => {
    if (!storageReady) return;
    try {
      const prefs: SavedPrefs = {
        activeBookId: activeBook.id,
        engine,
        voiceId,
        toneId,
        arabicAware,
        emotionalProsody,
        wordHighlightEnabled,
        speed,
        theme,
        fontSize,
      };
      window.localStorage.setItem(STORAGE_KEYS.prefs, JSON.stringify(prefs));
    } catch {
      // Ignore
    }
  }, [
    storageReady,
    activeBook.id,
    engine,
    voiceId,
    toneId,
    arabicAware,
    emotionalProsody,
    wordHighlightEnabled,
    speed,
    theme,
    fontSize,
  ]);

  const handlePositionChange = useCallback(
    (cIdx: number, pIdx: number) => {
      setProgressMap((prev) => ({
        ...prev,
        [activeBook.id]: {
          bookId: activeBook.id,
          chapterIndex: cIdx,
          paragraphIndex: pIdx,
          updatedAt: Date.now(),
        },
      }));
    },
    [activeBook.id]
  );

  const handleSleepTimerExpire = useCallback(() => {
    setSleepTimerMode("off");
  }, []);

  const narrator = useBookNarrator({
    book: activeBook,
    chapterIndex,
    paragraphIndex,
    onPositionChange: handlePositionChange,
    engine,
    voiceId,
    toneId,
    arabicAware,
    emotionalProsody,
    speed,
    sleepTimerMode,
    onSleepTimerExpire: handleSleepTimerExpire,
  });

  // Clear brief speed shortcut feedback after 1.4s
  useEffect(() => {
    if (!speedFeedback) return;
    const timer = window.setTimeout(() => setSpeedFeedback(null), 1400);
    return () => window.clearTimeout(timer);
  }, [speedFeedback]);

  const stepSpeed = useCallback((direction: 1 | -1) => {
    setSpeed((current) => {
      let idx = SPEED_STEPS.findIndex((s) => Math.abs(s - current) < 0.01);
      if (idx === -1) {
        idx = SPEED_STEPS.findIndex((s) => s >= current);
        if (idx === -1) idx = SPEED_STEPS.length - 1;
      }
      const nextIdx = Math.max(
        0,
        Math.min(SPEED_STEPS.length - 1, idx + direction)
      );
      const nextSpeed = SPEED_STEPS[nextIdx];
      const formatted = nextSpeed.toFixed(2).replace(/\.00$/, "");
      setSpeedFeedback(`Okuma hızı: ${formatted}x`);
      return nextSpeed;
    });
  }, []);

  // Keyboard shortcuts for hands-free reading (Space = Play/Pause, + / - = Speed)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isInput || importModalOpen) return;

      // Never intercept browser zoom or system shortcuts
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.code === "Space") {
        e.preventDefault();
        narrator.togglePlayPause();
        return;
      }

      if (e.key === "+" || e.code === "NumpadAdd") {
        e.preventDefault();
        stepSpeed(1);
        return;
      }

      if (e.key === "-" || e.code === "NumpadSubtract") {
        e.preventDefault();
        stepSpeed(-1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [importModalOpen, narrator, stepSpeed]);

  const [pendingAutoPlay, setPendingAutoPlay] = useState<{
    bookId: string;
    chapterIndex: number;
    paragraphIndex: number;
    expectedEngine?: AudioEngine;
  } | null>(null);

  useEffect(() => {
    if (!pendingAutoPlay) return;
    if (pendingAutoPlay.bookId !== activeBook.id) return;
    if (pendingAutoPlay.expectedEngine && pendingAutoPlay.expectedEngine !== engine) {
      return;
    }
    const { chapterIndex: cIdx, paragraphIndex: pIdx } = pendingAutoPlay;
    setPendingAutoPlay(null);
    narrator.jumpToParagraph(cIdx, pIdx, true);
  }, [pendingAutoPlay, activeBook.id, engine, narrator]);

  const handleSelectBook = (bookId: string, autoPlay = false) => {
    const targetBook = allBooks.find((b) => b.id === bookId) ?? activeBook;
    const saved = progressMap[targetBook.id];
    const cIdx = saved?.chapterIndex ?? 0;
    const pIdx = saved?.paragraphIndex ?? 0;

    if (bookId !== activeBook.id) {
      narrator.stopPlayback();
      setActiveBookId(bookId);
    }
    setActiveView("reader");
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (autoPlay) {
      if (bookId === activeBook.id) {
        narrator.jumpToParagraph(cIdx, pIdx, true);
      } else {
        setPendingAutoPlay({ bookId, chapterIndex: cIdx, paragraphIndex: pIdx });
      }
    }
  };

  const handleAddBook = (newBook: Book) => {
    narrator.stopPlayback();
    void saveStoredBook(newBook);
    setUserBooks((prev) => [newBook, ...prev]);
    setActiveBookId(newBook.id);
    setProgressMap((prev) => ({
      ...prev,
      [newBook.id]: {
        bookId: newBook.id,
        chapterIndex: 0,
        paragraphIndex: 0,
        updatedAt: Date.now(),
      },
    }));
    setActiveView("reader");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleDeleteBook = (bookId: string) => {
    void deleteStoredBook(bookId);
    if (bookId === activeBook.id) {
      narrator.stopPlayback();
      const remainingUser = userBooks.filter((b) => b.id !== bookId);
      setActiveBookId(remainingUser[0]?.id ?? CURATED_BOOKS[0].id);
    }
    setUserBooks((prev) => prev.filter((b) => b.id !== bookId));
    setNotes((prev) => prev.filter((n) => n.bookId !== bookId));
    setProgressMap((prev) => {
      const next = { ...prev };
      delete next[bookId];
      return next;
    });
  };

  const handleResumeCurrentBook = () => {
    const saved = progressMap[activeBook.id];
    const cIdx = Math.min(
      saved?.chapterIndex ?? chapterIndex,
      Math.max(0, activeBook.chapters.length - 1)
    );
    const pIdx = Math.min(
      saved?.paragraphIndex ?? paragraphIndex,
      Math.max(0, (activeBook.chapters[cIdx]?.paragraphs.length ?? 1) - 1)
    );
    setActiveView("reader");
    narrator.jumpToParagraph(cIdx, pIdx, true);
  };

  const handleAddNote = (
    cIdx: number,
    pIdx: number,
    noteText: string
  ) => {
    const excerpt = activeBook.chapters[cIdx]?.paragraphs[pIdx] ?? "";
    const newNote: MarginNote = {
      id: `note-${Date.now()}`,
      bookId: activeBook.id,
      chapterIndex: cIdx,
      paragraphIndex: pIdx,
      excerpt: excerpt.length > 220 ? `${excerpt.slice(0, 220)}…` : excerpt,
      noteText,
      createdAt: Date.now(),
    };
    setNotes((prev) => [newNote, ...prev]);
  };

  const handleDeleteNote = (noteId: string) => {
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
  };

  const handleJumpToNote = (
    bookId: string,
    cIdx: number,
    pIdx: number
  ) => {
    if (bookId !== activeBook.id) {
      narrator.stopPlayback();
      setActiveBookId(bookId);
    }
    setProgressMap((prev) => ({
      ...prev,
      [bookId]: {
        bookId,
        chapterIndex: cIdx,
        paragraphIndex: pIdx,
        updatedAt: Date.now(),
      },
    }));
    setActiveView("reader");
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Header
        activeView={activeView}
        onNavigate={(view) => {
          setActiveView(view);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        onOpenImport={() => setImportModalOpen(true)}
        notesCount={notes.length}
      />

      <main className="flex-1">
        {activeView === "library" && (
          <LibraryView
            books={allBooks}
            activeBookId={activeBook.id}
            progressMap={progressMap}
            onSelectBook={handleSelectBook}
            onDeleteBook={handleDeleteBook}
            onOpenImport={() => setImportModalOpen(true)}
          />
        )}

        {activeView === "reader" && (
          <ReaderView
            book={activeBook}
            chapterIndex={chapterIndex}
            paragraphIndex={paragraphIndex}
            activeWordIndex={narrator.activeWordIndex}
            isPlaying={narrator.isPlaying}
            isLoadingAudio={narrator.isLoadingAudio}
            engine={engine}
            onEngineChange={setEngine}
            voiceId={voiceId}
            onVoiceChange={setVoiceId}
            toneId={toneId}
            onToneChange={setToneId}
            arabicAware={arabicAware}
            onToggleArabicAware={() => setArabicAware((v) => !v)}
            emotionalProsody={emotionalProsody}
            onToggleEmotionalProsody={() => setEmotionalProsody((v) => !v)}
            activeProsody={narrator.activeProsody}
            wordHighlightEnabled={wordHighlightEnabled}
            onToggleWordHighlight={() => setWordHighlightEnabled((v) => !v)}
            theme={theme}
            onThemeChange={setTheme}
            fontSize={fontSize}
            onFontSizeChange={setFontSize}
            focusMode={focusMode}
            onToggleFocusMode={() => setFocusMode((v) => !v)}
            onJumpToParagraph={narrator.jumpToParagraph}
            onSeekToWord={narrator.seekToWord}
            onResumeFromSaved={handleResumeCurrentBook}
            hasSavedProgress={Boolean(progressMap[activeBook.id])}
            onSelectChapter={(cIdx) => {
              narrator.jumpToParagraph(cIdx, 0, narrator.isPlaying);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            onExportChapterWav={narrator.exportChapterWav}
            exportProgress={narrator.exportProgress}
            notes={notes}
            onAddNote={handleAddNote}
            onDeleteNote={handleDeleteNote}
          />
        )}

        {activeView === "notes" && (
          <NotesView
            books={allBooks}
            notes={notes}
            onJumpToNote={handleJumpToNote}
            onDeleteNote={handleDeleteNote}
            onOpenReader={() => setActiveView("reader")}
          />
        )}
      </main>

      <AudioPlayerBar
        book={activeBook}
        chapterIndex={chapterIndex}
        paragraphIndex={paragraphIndex}
        isPlaying={narrator.isPlaying}
        isLoadingAudio={narrator.isLoadingAudio}
        currentTime={narrator.currentTime}
        duration={narrator.duration}
        speed={speed}
        speedFeedback={speedFeedback}
        onSpeedChange={setSpeed}
        engine={engine}
        onSwitchToBrowserEngine={() => {
          narrator.clearError();
          narrator.clearFallbackNotice();
          setEngine("browser");
          setPendingAutoPlay({
            bookId: activeBook.id,
            chapterIndex,
            paragraphIndex,
            expectedEngine: "browser",
          });
        }}
        sleepTimerMode={sleepTimerMode}
        sleepRemainingSec={narrator.sleepRemainingSec}
        onSleepTimerChange={setSleepTimerMode}
        errorMessage={narrator.errorMessage}
        onClearError={narrator.clearError}
        fallbackNotice={narrator.fallbackNotice}
        onClearFallbackNotice={narrator.clearFallbackNotice}
        onRetry={() => narrator.jumpToParagraph(chapterIndex, paragraphIndex, true)}
        onTogglePlay={narrator.togglePlayPause}
        onPrevParagraph={narrator.goPreviousParagraph}
        onNextParagraph={narrator.goNextParagraph}
        onSeekDelta={narrator.seekBySeconds}
        onSeekTo={narrator.seekToTime}
        onOpenReader={() => setActiveView("reader")}
      />

      <ImportBookModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onAddBook={handleAddBook}
      />
    </div>
  );
}
