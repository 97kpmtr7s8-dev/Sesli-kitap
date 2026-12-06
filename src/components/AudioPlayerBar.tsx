import {
  AlertCircle,
  Loader2,
  Moon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { useState } from "react";
import type { AudioEngine, Book, SleepTimerMode } from "../types/book";
import { formatTimeClock } from "../utils/textParser";
import { BookCover } from "./BookCover";

interface AudioPlayerBarProps {
  book: Book;
  chapterIndex: number;
  paragraphIndex: number;
  isPlaying: boolean;
  isLoadingAudio: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  speedFeedback?: string | null;
  onSpeedChange: (speed: number) => void;
  engine: AudioEngine;
  onSwitchToBrowserEngine: () => void;
  sleepTimerMode: SleepTimerMode;
  sleepRemainingSec: number | null;
  onSleepTimerChange: (mode: SleepTimerMode) => void;
  errorMessage: string | null;
  onClearError: () => void;
  fallbackNotice?: string | null;
  onClearFallbackNotice?: () => void;
  onRetry: () => void;
  onTogglePlay: () => void;
  onPrevParagraph: () => void;
  onNextParagraph: () => void;
  onSeekDelta: (delta: number) => void;
  onSeekTo: (time: number) => void;
  onOpenReader: () => void;
}

const SPEED_OPTIONS = [0.75, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];

const SLEEP_OPTIONS: Array<{ id: SleepTimerMode; label: string }> = [
  { id: "off", label: "Kapalı" },
  { id: "5", label: "5 dakika" },
  { id: "15", label: "15 dakika" },
  { id: "30", label: "30 dakika" },
  { id: "chapter", label: "Bölüm sonu" },
];

export function AudioPlayerBar({
  book,
  chapterIndex,
  paragraphIndex,
  isPlaying,
  isLoadingAudio,
  currentTime,
  duration,
  speed,
  speedFeedback,
  onSpeedChange,
  engine,
  onSwitchToBrowserEngine,
  sleepTimerMode,
  sleepRemainingSec,
  onSleepTimerChange,
  errorMessage,
  onClearError,
  fallbackNotice,
  onClearFallbackNotice,
  onRetry,
  onTogglePlay,
  onPrevParagraph,
  onNextParagraph,
  onSeekDelta,
  onSeekTo,
  onOpenReader,
}: AudioPlayerBarProps) {
  const [showSleepMenu, setShowSleepMenu] = useState(false);

  const chapter = book.chapters[chapterIndex];
  const totalParagraphs = chapter?.paragraphs.length ?? 0;

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(speed);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    onSpeedChange(next);
  };

  return (
    <div className="fixed bottom-0 inset-x-0 z-40">
      {/* Brief Keyboard Shortcut Speed Feedback */}
      {speedFeedback && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none flex justify-center pb-2"
        >
          <span className="px-3.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-[#FBF9F5]/95 dark:bg-stone-900/95 shadow-sm text-xs font-mono font-medium tabular-nums text-stone-900 dark:text-stone-100">
            {speedFeedback}
          </span>
        </div>
      )}

      {/* Calm non-blocking notice when Studio TTS seamlessly falls back to Browser TTS */}
      {!errorMessage && fallbackNotice && (
        <div
          role="status"
          aria-live="polite"
          className="bg-stone-100/95 dark:bg-stone-900/95 border-t border-stone-200 dark:border-stone-800 px-4 sm:px-8 py-2"
        >
          <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-stone-700 dark:text-stone-300">
            <span className="min-w-0">{fallbackNotice}</span>
            <div className="flex items-center gap-2 shrink-0">
              {engine === "studio" && (
                <button
                  type="button"
                  onClick={onSwitchToBrowserEngine}
                  className="px-2.5 py-1 rounded-md border border-stone-300 dark:border-stone-700 hover:bg-stone-200/70 dark:hover:bg-stone-800 font-medium whitespace-nowrap cursor-pointer"
                >
                  Tarayıcı Sesini Sabitle
                </button>
              )}
              {onClearFallbackNotice && (
                <button
                  type="button"
                  onClick={onClearFallbackNotice}
                  aria-label="Bilgi mesajını kapat"
                  className="p-1 text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Honest error notification bar when TTS fails */}
      {errorMessage && (
        <div
          role="alert"
          className="bg-amber-50 dark:bg-stone-900 border-t border-amber-200 dark:border-amber-800/70 px-4 sm:px-8 py-2.5"
        >
          <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
              <span className="truncate sm:whitespace-normal">{errorMessage}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onRetry}
                className="px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40 font-medium whitespace-nowrap cursor-pointer"
              >
                Tekrar Dene
              </button>
              {engine === "studio" && (
                <button
                  type="button"
                  onClick={onSwitchToBrowserEngine}
                  className="px-2.5 py-1 rounded-md bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900 font-medium whitespace-nowrap cursor-pointer"
                >
                  Tarayıcı Sesine Geç
                </button>
              )}
              <button
                type="button"
                onClick={onClearError}
                aria-label="Hata bildirimini kapat"
                className="p-1 text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Sticky Audiobook Console */}
      <div className="border-t border-stone-200/90 dark:border-stone-800 bg-[#FBF9F5]/95 dark:bg-[#161514]/95 backdrop-blur-md">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 h-16 sm:h-[76px] flex items-center justify-between gap-4">
          {/* Left: Active Book Info */}
          <button
            type="button"
            onClick={onOpenReader}
            className="flex items-center gap-3 min-w-0 max-w-[200px] sm:max-w-[280px] text-left cursor-pointer group"
          >
            <div className="hidden sm:block shrink-0">
              <BookCover book={book} size="sm" />
            </div>
            <div className="min-w-0">
              <p className="font-serif text-sm font-semibold text-stone-900 dark:text-stone-100 truncate group-hover:text-[#1E3A8A] dark:group-hover:text-[#93C5FD] transition-colors">
                {book.title}
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
                {chapter?.title ?? "Bölüm"} · {paragraphIndex + 1}/{totalParagraphs}
              </p>
            </div>
          </button>

          {/* Center: Transport + Scrubber */}
          <div className="flex flex-col items-center flex-1 max-w-xl">
            <div className="flex items-center gap-1.5 sm:gap-3">
              <button
                type="button"
                onClick={onPrevParagraph}
                aria-label="Önceki paragraf"
                title="Önceki paragraf"
                className="w-9 h-9 flex items-center justify-center rounded-lg text-stone-600 hover:text-stone-950 hover:bg-stone-200/60 dark:text-stone-300 dark:hover:text-white dark:hover:bg-stone-800 transition-colors cursor-pointer"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              {engine === "studio" && (
                <button
                  type="button"
                  onClick={() => onSeekDelta(-10)}
                  aria-label="10 saniye geri sar"
                  title="10 saniye geri"
                  className="hidden sm:flex w-9 h-9 items-center justify-center rounded-lg text-stone-600 hover:text-stone-950 hover:bg-stone-200/60 dark:text-stone-300 dark:hover:text-white dark:hover:bg-stone-800 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? "Duraklat" : "Sesli Oku"}
                className="w-11 h-11 flex items-center justify-center rounded-full bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white transition-transform duration-150 active:scale-95 cursor-pointer shrink-0"
              >
                {isLoadingAudio ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-5 h-5" />
                ) : (
                  <Play className="w-5 h-5 translate-x-[1px]" />
                )}
              </button>

              {engine === "studio" && (
                <button
                  type="button"
                  onClick={() => onSeekDelta(10)}
                  aria-label="10 saniye ileri sar"
                  title="10 saniye ileri"
                  className="hidden sm:flex w-9 h-9 items-center justify-center rounded-lg text-stone-600 hover:text-stone-950 hover:bg-stone-200/60 dark:text-stone-300 dark:hover:text-white dark:hover:bg-stone-800 transition-colors cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={onNextParagraph}
                aria-label="Sonraki paragraf"
                title="Sonraki paragraf"
                className="w-9 h-9 flex items-center justify-center rounded-lg text-stone-600 hover:text-stone-950 hover:bg-stone-200/60 dark:text-stone-300 dark:hover:text-white dark:hover:bg-stone-800 transition-colors cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            {/* Scrubber Row (Desktop & Tablet) */}
            <div className="hidden md:flex items-center gap-2.5 w-full mt-1">
              <span className="font-mono text-[11px] tabular-nums text-stone-500 dark:text-stone-400 w-10 text-right">
                {formatTimeClock(currentTime)}
              </span>
              <input
                type="range"
                aria-label="Ses konumu"
                min={0}
                max={duration > 0 ? duration : 1}
                step={0.1}
                value={Math.min(currentTime, duration > 0 ? duration : 1)}
                disabled={engine !== "studio" || duration <= 0}
                onChange={(e) => onSeekTo(Number(e.target.value))}
                className="audio-range flex-1 h-4 disabled:opacity-50"
              />
              <span className="font-mono text-[11px] tabular-nums text-stone-500 dark:text-stone-400 w-10">
                {formatTimeClock(duration)}
              </span>
            </div>
          </div>

          {/* Right: Speed & Sleep Timer */}
          <div className="flex items-center gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={cycleSpeed}
              title="Okuma hızını değiştir (Klavye: + ve -)"
              className="h-9 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700 text-xs font-mono font-medium tabular-nums text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              {speed.toFixed(2).replace(/\.00$/, "")}x
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowSleepMenu((v) => !v)}
                aria-label="Uyku zamanlayıcısı"
                title="Uyku zamanlayıcısı"
                className={`h-9 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  sleepTimerMode !== "off"
                    ? "border-[#1E3A8A] text-[#1E3A8A] bg-[#1E3A8A]/5 dark:border-[#93C5FD] dark:text-[#93C5FD] dark:bg-[#93C5FD]/10"
                    : "border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline tabular-nums">
                  {sleepTimerMode === "off"
                    ? "Uyku"
                    : sleepTimerMode === "chapter"
                    ? "Bölüm sonu"
                    : sleepRemainingSec !== null
                    ? formatTimeClock(sleepRemainingSec)
                    : `${sleepTimerMode} dk`}
                </span>
              </button>

              {showSleepMenu && (
                <div className="absolute right-0 bottom-12 w-44 rounded-xl border border-stone-200 dark:border-stone-700 bg-[#FBF9F5] dark:bg-stone-900 shadow-lg py-1.5 z-50">
                  <div className="px-3 py-1.5 text-xs font-medium text-stone-500 dark:text-stone-400 border-b border-stone-200/80 dark:border-stone-800">
                    Uyku Zamanlayıcısı
                  </div>
                  {SLEEP_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onSleepTimerChange(opt.id);
                        setShowSleepMenu(false);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer flex items-center justify-between ${
                        sleepTimerMode === opt.id
                          ? "font-semibold text-[#1E3A8A] dark:text-[#93C5FD] bg-stone-100/80 dark:bg-stone-800/70"
                          : "text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {sleepTimerMode === opt.id && <span>Seçili</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
