import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NARRATION_TONES } from "../data/books";
import type {
  AudioEngine,
  Book,
  ProsodyAnalysis,
  SleepTimerMode,
  ToneId,
  VoiceId,
} from "../types/book";
import { base64ToUint8Array, mergeWavBuffers } from "../utils/wavExport";
import {
  isPredominantlyArabic,
  segmentByArabicScript,
} from "../utils/arabicText";
import {
  loadCachedAudioBlock,
  saveCachedAudioBlock,
} from "../utils/audioCacheStorage";
import { postAppApi } from "../utils/clientGeminiApi";
import {
  buildChapterNarrationChunks,
  DEFAULT_TTS_CHUNK_SIZE,
  findChunkForPosition,
  mapChunkCharOffsetToPosition,
  mapChunkWordToPosition,
  type NarrationChunk,
} from "../utils/textChunker";
import {
  buildWordTimingsForWav,
  findWordIndexAtTime,
  type WordTimingEntry,
  type WordToken,
} from "../utils/wordTiming";

interface CachedClip {
  url: string;
  bytes: Uint8Array<ArrayBuffer>;
  prosody: ProsodyAnalysis | null;
}

type StudioFetchResult =
  | { kind: "audio"; clip: CachedClip }
  | {
      kind: "fallback";
      prosody: ProsodyAnalysis | null;
      notice: string;
      retryAfterSec?: number;
    };

const MAX_CLIENT_CACHE_CLIPS = 20;

const TR_MALE_VOICE_PATTERN =
  /ahmet|tolga|cem|mehmet|emre|kerem|murat|burak|kemal|mustafa|ali|ömer|omer|hakan|serkan|kaan|eren|arda|yusuf|onur|barış|baris|gökhan|gokhan|mert|sinan|taha|erkek|male|man\b|tr-tr-x-tmf/i;

const AR_MALE_VOICE_PATTERN =
  /maged|majed|tarik|tariq|naayf|hamid|hamed|shakir|bassel|omar|fahed|jamal|salman|bader|abdullah|rami|laith|hani|taim|ameer|amir|ibrahim|hassan|kareem|karim|walid|sami|fadi|nabil|nizar|mazen|adel|mansour|male|man\b|ar-xa-x-ard|ar-xa-x-are/i;

const KNOWN_FEMALE_VOICE_PATTERN =
  /yelda|emel|seda|filiz|elif|ayşe|ayse|zeynep|merve|selin|defne|aslı|asli|hülya|hulya|esra|melis|laila|leila|mariam|salma|zariyah|fatima|noor|amira|rana|sana|reem|lana|amina|hoda|zeina|female|kadın|kadin|woman|tr-tr-x-ama|tr-tr-x-efu|tr-tr-x-mfm|ar-xa-x-arz|ar-xa-x-arc/i;

function pickMaleBrowserVoice(
  voices: SpeechSynthesisVoice[],
  langPrefix: "tr" | "ar"
): { voice: SpeechSynthesisVoice | null; isNativeMale: boolean } {
  const langVoices = voices.filter((v) =>
    v.lang.toLowerCase().startsWith(langPrefix)
  );
  if (langVoices.length === 0) {
    return { voice: null, isNativeMale: false };
  }

  const malePattern =
    langPrefix === "ar" ? AR_MALE_VOICE_PATTERN : TR_MALE_VOICE_PATTERN;

  const maleMatches = langVoices.filter(
    (v) => malePattern.test(v.name) && !KNOWN_FEMALE_VOICE_PATTERN.test(v.name)
  );
  if (maleMatches.length > 0) {
    const naturalMale =
      maleMatches.find((v) => /natural|online|enhanced|premium/i.test(v.name)) ??
      maleMatches[0];
    return { voice: naturalMale, isNativeMale: true };
  }

  const nonFemale = langVoices.find(
    (v) => !KNOWN_FEMALE_VOICE_PATTERN.test(v.name)
  );
  if (nonFemale) {
    return { voice: nonFemale, isNativeMale: false };
  }

  return { voice: langVoices[0], isNativeMale: false };
}

function getLoadedBrowserVoices(): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return Promise.resolve([]);
  }
  const existing = window.speechSynthesis.getVoices();
  if (existing.length > 0) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener("voiceschanged", finish);
      resolve(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.addEventListener("voiceschanged", finish);
    window.setTimeout(finish, 350);
  });
}

function computeWavDurationSec(bytes: Uint8Array<ArrayBuffer>): number {
  if (bytes.byteLength <= 44) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleRate = view.getUint32(24, true) || 24000;
  return (bytes.byteLength - 44) / (sampleRate * 2);
}

async function loadSeekAndPlayAudio(
  audio: HTMLAudioElement,
  url: string,
  startSec: number,
  speed: number,
  isStillValid: () => boolean
): Promise<void> {
  audio.src = url;
  audio.playbackRate = speed;

  if (startSec > 0.05) {
    if (audio.readyState < 1) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          audio.removeEventListener("loadedmetadata", finish);
          audio.removeEventListener("error", finish);
          resolve();
        };
        audio.addEventListener("loadedmetadata", finish, { once: true });
        audio.addEventListener("error", finish, { once: true });
        window.setTimeout(finish, 1200);
      });
    }
    if (!isStillValid()) return;
    try {
      const clamped =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? Math.min(Math.max(0, startSec), Math.max(0, audio.duration - 0.1))
          : Math.max(0, startSec);
      audio.currentTime = clamped;
    } catch {
      // Ignore if media isn't seekable yet
    }
  } else {
    audio.currentTime = 0;
  }

  if (!isStillValid()) return;
  await audio.play();
}

interface UseBookNarratorArgs {
  book: Book;
  chapterIndex: number;
  paragraphIndex: number;
  onPositionChange: (chapterIdx: number, paragraphIdx: number) => void;
  engine: AudioEngine;
  voiceId: VoiceId;
  toneId: ToneId;
  arabicAware: boolean;
  emotionalProsody: boolean;
  speed: number;
  sleepTimerMode: SleepTimerMode;
  onSleepTimerExpire: () => void;
}

export function useBookNarrator({
  book,
  chapterIndex,
  paragraphIndex,
  onPositionChange,
  engine,
  voiceId,
  toneId,
  arabicAware,
  emotionalProsody,
  speed,
  sleepTimerMode,
  onSleepTimerExpire,
}: UseBookNarratorArgs) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [activeWordIndex, setActiveWordIndex] = useState<number>(-1);
  const [activeProsody, setActiveProsody] = useState<ProsodyAnalysis | null>(
    null
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<{
    active: boolean;
    current: number;
    total: number;
  }>({ active: false, current: 0, total: 0 });
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cacheRef = useRef<Map<string, CachedClip>>(new Map());
  const inflightRef = useRef<Map<string, Promise<StudioFetchResult>>>(new Map());
  const activeTimingsRef = useRef<WordTimingEntry[]>([]);
  const activeWordRef = useRef<number>(-1);
  const activePlaybackModeRef = useRef<"studio" | "browser">(engine);
  const loadedChunkRef = useRef<{
    bookId: string;
    cacheKey: string;
    chunk: NarrationChunk;
    durationSec: number;
  } | null>(null);
  const currentPositionRef = useRef<{
    chapterIndex: number;
    paragraphIndex: number;
  }>({ chapterIndex, paragraphIndex });
  const onPositionChangeRef = useRef(onPositionChange);
  const studioQuotaPausedUntilRef = useRef<number>(0);
  const playRequestIdRef = useRef(0);
  const isPlayingRef = useRef(false);
  const sleepModeRef = useRef<SleepTimerMode>(sleepTimerMode);

  // Precompute 3500-character narration blocks for every chapter in the active book
  const bookChunks = useMemo(
    () =>
      book.chapters.map((chapter, cIdx) =>
        buildChapterNarrationChunks(chapter, cIdx, DEFAULT_TTS_CHUNK_SIZE)
      ),
    [book]
  );

  useEffect(() => {
    onPositionChangeRef.current = onPositionChange;
  }, [onPositionChange]);

  useEffect(() => {
    currentPositionRef.current = { chapterIndex, paragraphIndex };
  }, [chapterIndex, paragraphIndex]);

  useEffect(() => {
    sleepModeRef.current = sleepTimerMode;
  }, [sleepTimerMode]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // Clear loaded chunk reference when switching books
  useEffect(() => {
    if (loadedChunkRef.current && loadedChunkRef.current.bookId !== book.id) {
      loadedChunkRef.current = null;
    }
  }, [book.id]);

  // Setup persistent Audio element once
  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    audioRef.current = audio;

    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
    };
    const onLoadedMetadata = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
    }

    return () => {
      audio.pause();
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      for (const clip of cacheRef.current.values()) {
        URL.revokeObjectURL(clip.url);
      }
      cacheRef.current.clear();
    };
  }, []);

  // Keep playbackRate synced live
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Sleep timer countdown
  useEffect(() => {
    if (sleepTimerMode === "off" || sleepTimerMode === "chapter") {
      setSleepRemainingSec(null);
      return;
    }
    const totalSeconds = Number(sleepTimerMode) * 60;
    setSleepRemainingSec(totalSeconds);
  }, [sleepTimerMode]);

  const syncPositionFromChunkTime = useCallback((timeSec: number) => {
    const loaded = loadedChunkRef.current;
    const timings = activeTimingsRef.current;
    if (!loaded || timings.length === 0) return;

    const chunkWordIdx = findWordIndexAtTime(timings, timeSec);
    const mapped = mapChunkWordToPosition(loaded.chunk, chunkWordIdx);

    if (
      mapped.paragraphIndex !== currentPositionRef.current.paragraphIndex ||
      loaded.chunk.chapterIndex !== currentPositionRef.current.chapterIndex
    ) {
      currentPositionRef.current = {
        chapterIndex: loaded.chunk.chapterIndex,
        paragraphIndex: mapped.paragraphIndex,
      };
      onPositionChangeRef.current(
        loaded.chunk.chapterIndex,
        mapped.paragraphIndex
      );
    }

    if (mapped.wordIndex !== activeWordRef.current) {
      activeWordRef.current = mapped.wordIndex;
      setActiveWordIndex(mapped.wordIndex);
    }
  }, []);

  // 60fps word-by-word & paragraph sync loop across the active 3500-char Studio WAV block
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (
        activePlaybackModeRef.current === "studio" &&
        audio &&
        !audio.paused &&
        activeTimingsRef.current.length > 0
      ) {
        syncPositionFromChunkTime(audio.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, syncPositionFromChunkTime]);

  const stopPlayback = useCallback(() => {
    playRequestIdRef.current += 1;
    setIsPlaying(false);
    setIsLoadingAudio(false);
    activeWordRef.current = -1;
    setActiveWordIndex(-1);
    if (audioRef.current) {
      audioRef.current.pause();
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  useEffect(() => {
    if (sleepRemainingSec === null || !isPlaying) return;
    if (sleepRemainingSec <= 0) {
      stopPlayback();
      onSleepTimerExpire();
      return;
    }
    const timer = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          stopPlayback();
          onSleepTimerExpire();
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sleepRemainingSec, isPlaying, stopPlayback, onSleepTimerExpire]);

  const getToneStyle = useCallback((tid: ToneId) => {
    return (
      NARRATION_TONES.find((t) => t.id === tid)?.stylePrompt ??
      NARRATION_TONES[0].stylePrompt
    );
  }, []);

  const buildClipCacheKey = useCallback(
    (
      text: string,
      vId: VoiceId,
      tId: ToneId,
      isArabicAware: boolean,
      isEmotionalProsody: boolean
    ) =>
      `${vId}|${tId}|${isArabicAware ? "ar1" : "ar0"}|${
        isEmotionalProsody ? "em1" : "em0"
      }|${text}`,
    []
  );

  const getCachedClip = useCallback((key: string): CachedClip | undefined => {
    const hit = cacheRef.current.get(key);
    if (!hit) return undefined;
    // Refresh LRU order
    cacheRef.current.delete(key);
    cacheRef.current.set(key, hit);
    return hit;
  }, []);

  const setCachedClip = useCallback((key: string, clip: CachedClip): void => {
    if (cacheRef.current.has(key)) {
      cacheRef.current.delete(key);
    } else if (cacheRef.current.size >= MAX_CLIENT_CACHE_CLIPS) {
      const activeSrc = audioRef.current?.src ?? "";
      for (const [oldKey, oldClip] of cacheRef.current.entries()) {
        if (oldClip.url !== activeSrc) {
          URL.revokeObjectURL(oldClip.url);
          cacheRef.current.delete(oldKey);
          break;
        }
      }
    }
    cacheRef.current.set(key, clip);
  }, []);

  const fetchStudioClip = useCallback(
    async (
      text: string,
      vId: VoiceId,
      tId: ToneId,
      isArabicAware: boolean,
      isEmotionalProsody: boolean
    ): Promise<StudioFetchResult> => {
      const cacheKey = buildClipCacheKey(
        text,
        vId,
        tId,
        isArabicAware,
        isEmotionalProsody
      );
      const existing = getCachedClip(cacheKey);
      if (existing) return { kind: "audio", clip: existing };

      const inflight = inflightRef.current.get(cacheKey);
      if (inflight) return inflight;

      const promise: Promise<StudioFetchResult> = (async () => {
        // Tier 2: Check persistent IndexedDB cache before ever calling the Gemini API
        const persisted = await loadCachedAudioBlock(cacheKey);
        if (persisted) {
          const blob = new Blob([persisted.bytes], { type: "audio/wav" });
          const url = URL.createObjectURL(blob);
          const clip: CachedClip = {
            url,
            bytes: persisted.bytes,
            prosody: persisted.prosody,
          };
          setCachedClip(cacheKey, clip);
          return { kind: "audio" as const, clip };
        }

        const response = await postAppApi("/api/tts", {
          text,
          voiceName: vId,
          style: getToneStyle(tId),
          arabicAware: isArabicAware,
          emotionalProsody: isEmotionalProsody,
        });

        const data = (await response.json().catch(() => ({}))) as {
          audioBase64?: string | null;
          prosody?: ProsodyAnalysis | null;
          fallbackToBrowser?: boolean;
          retryAfterSec?: number;
          notice?: string;
          error?: string;
        };

        const isQuotaResponse =
          (response.ok && data.fallbackToBrowser) ||
          response.status === 429 ||
          /429|too many requests|quota|resource_exhausted/i.test(
            data.error || ""
          );

        if (isQuotaResponse) {
          const pauseSec = Math.min(data.retryAfterSec ?? 90, 180);
          studioQuotaPausedUntilRef.current = Date.now() + pauseSec * 1000;
          return {
            kind: "fallback" as const,
            prosody: data.prosody ?? null,
            retryAfterSec: data.retryAfterSec,
            notice:
              data.notice ||
              "Gemini API kullanım kotası dolduğu için ücretsiz Tarayıcı Sesi ile kesintisiz devam ediliyor.",
          };
        }

        if (!response.ok || !data.audioBase64) {
          throw new Error(
            data.error || "Stüdyo seslendirme şu anda yanıt vermiyor."
          );
        }

        studioQuotaPausedUntilRef.current = 0;
        const bytes = base64ToUint8Array(data.audioBase64);
        const blob = new Blob([bytes], { type: "audio/wav" });
        const url = URL.createObjectURL(blob);
        const clip: CachedClip = {
          url,
          bytes,
          prosody: data.prosody ?? null,
        };
        setCachedClip(cacheKey, clip);
        void saveCachedAudioBlock(cacheKey, bytes, clip.prosody);
        return { kind: "audio" as const, clip };
      })();

      inflightRef.current.set(cacheKey, promise);
      try {
        return await promise;
      } finally {
        inflightRef.current.delete(cacheKey);
      }
    },
    [buildClipCacheKey, getCachedClip, getToneStyle, setCachedClip]
  );

  const getNextChunkTarget = useCallback(
    (
      cIdx: number,
      chunkIdx: number
    ): { cIdx: number; chunkIdx: number; crossedChapter: boolean } | null => {
      const currentChapterChunks = bookChunks[cIdx] ?? [];
      if (chunkIdx + 1 < currentChapterChunks.length) {
        return { cIdx, chunkIdx: chunkIdx + 1, crossedChapter: false };
      }
      for (let nextC = cIdx + 1; nextC < bookChunks.length; nextC++) {
        if ((bookChunks[nextC]?.length ?? 0) > 0) {
          return { cIdx: nextC, chunkIdx: 0, crossedChapter: true };
        }
      }
      return null;
    },
    [bookChunks]
  );

  // Pre-fetch strictly the single next 3500-char block in the background for gapless playback
  const prefetchNextChunk = useCallback(
    (cIdx: number, chunkIdx: number) => {
      if (engine !== "studio") return;
      if (Date.now() < studioQuotaPausedUntilRef.current) return;

      const next = getNextChunkTarget(cIdx, chunkIdx);
      if (!next) return;
      if (next.crossedChapter && sleepModeRef.current === "chapter") return;

      const nextChapterChunks = bookChunks[next.cIdx] ?? [];
      const nextChunk = nextChapterChunks[next.chunkIdx];
      if (!nextChunk) return;

      const cacheKey = buildClipCacheKey(
        nextChunk.text,
        voiceId,
        toneId,
        arabicAware,
        emotionalProsody
      );
      if (cacheRef.current.has(cacheKey) || inflightRef.current.has(cacheKey)) {
        return;
      }

      void fetchStudioClip(
        nextChunk.text,
        voiceId,
        toneId,
        arabicAware,
        emotionalProsody
      ).catch(() => {
        // Silent background pre-fetch failure; active playback is never interrupted
      });
    },
    [
      arabicAware,
      bookChunks,
      buildClipCacheKey,
      emotionalProsody,
      engine,
      fetchStudioClip,
      getNextChunkTarget,
      toneId,
      voiceId,
    ]
  );

  const getNextParagraphCoordinates = useCallback(
    (
      cIdx: number,
      pIdx: number
    ): { cIdx: number; pIdx: number; crossedChapter: boolean } | null => {
      const currentChapter = book.chapters[cIdx];
      if (!currentChapter) return null;
      if (pIdx + 1 < currentChapter.paragraphs.length) {
        return { cIdx, pIdx: pIdx + 1, crossedChapter: false };
      }
      if (cIdx + 1 < book.chapters.length) {
        return { cIdx: cIdx + 1, pIdx: 0, crossedChapter: true };
      }
      return null;
    },
    [book]
  );

  const playPosition = useCallback(
    async (
      targetChapter: number,
      targetParagraph: number,
      targetWordIndex = 0
    ) => {
      const chapter = book.chapters[targetChapter];
      const chapterChunks = bookChunks[targetChapter] ?? [];
      if (!chapter || chapterChunks.length === 0) {
        stopPlayback();
        return;
      }

      const located = findChunkForPosition(
        chapterChunks,
        targetParagraph,
        targetWordIndex
      );
      if (!located) {
        stopPlayback();
        return;
      }

      const { chunk, span } = located;
      const desiredLocalWordOffset = Math.max(
        0,
        Math.min(
          Math.max(0, span.wordCount - 1),
          targetWordIndex - span.paragraphWordStart
        )
      );
      const desiredChunkWordIdx = span.chunkWordStart + desiredLocalWordOffset;
      const targetAbsoluteWordIdx =
        span.paragraphWordStart + desiredLocalWordOffset;

      const cacheKey = buildClipCacheKey(
        chunk.text,
        voiceId,
        toneId,
        arabicAware,
        emotionalProsody
      );

      // Fast path: if this exact 3500-char block is already loaded in Studio audio, seek directly with zero reload
      if (
        engine === "studio" &&
        activePlaybackModeRef.current === "studio" &&
        loadedChunkRef.current &&
        loadedChunkRef.current.bookId === book.id &&
        loadedChunkRef.current.cacheKey === cacheKey &&
        audioRef.current &&
        audioRef.current.src &&
        activeTimingsRef.current.length > 0
      ) {
        const audio = audioRef.current;
        const timingEntry =
          activeTimingsRef.current.find(
            (t) => t.wordIndex === desiredChunkWordIdx
          ) ?? activeTimingsRef.current[0];
        const targetSec = timingEntry ? timingEntry.startSec : 0;

        setErrorMessage(null);
        currentPositionRef.current = {
          chapterIndex: targetChapter,
          paragraphIndex: span.paragraphIndex,
        };
        onPositionChange(targetChapter, span.paragraphIndex);
        activeWordRef.current = targetAbsoluteWordIdx;
        setActiveWordIndex(targetAbsoluteWordIdx);
        audio.currentTime = targetSec;
        setCurrentTime(targetSec);
        audio.playbackRate = speed;

        if (audio.paused) {
          try {
            await audio.play();
          } catch {
            // Fall through to full load below if direct resume failed
          }
        }
        if (!audio.paused) {
          setIsPlaying(true);
          setIsLoadingAudio(false);
          prefetchNextChunk(targetChapter, chunk.chunkIndex);
          return;
        }
      }

      const reqId = ++playRequestIdRef.current;
      setErrorMessage(null);
      currentPositionRef.current = {
        chapterIndex: targetChapter,
        paragraphIndex: span.paragraphIndex,
      };
      onPositionChange(targetChapter, span.paragraphIndex);

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.onended = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      const handleChunkEnded = () => {
        if (playRequestIdRef.current !== reqId) return;
        const next = getNextChunkTarget(chunk.chapterIndex, chunk.chunkIndex);
        if (!next) {
          setIsPlaying(false);
          return;
        }
        if (next.crossedChapter && sleepModeRef.current === "chapter") {
          setIsPlaying(false);
          onSleepTimerExpire();
          return;
        }
        const nextChunk = bookChunks[next.cIdx]?.[next.chunkIdx];
        if (!nextChunk) {
          setIsPlaying(false);
          return;
        }
        void playPosition(next.cIdx, nextChunk.startParagraphIndex, 0);
      };

      const speakWithBrowserEngine = async (
        serverProsody: ProsodyAnalysis | null = null
      ) => {
        if (typeof window === "undefined" || !("speechSynthesis" in window)) {
          setIsLoadingAudio(false);
          setIsPlaying(false);
          setErrorMessage(
            "Bu tarayıcı yerleşik sesli okumayı desteklemiyor."
          );
          return;
        }

        const voices = await getLoadedBrowserVoices();
        if (playRequestIdRef.current !== reqId) return;

        activePlaybackModeRef.current = "browser";
        loadedChunkRef.current = null;
        setIsLoadingAudio(false);
        setIsPlaying(true);
        setCurrentTime(0);

        // Slice the 3500-char block starting from the requested paragraph's offset
        const sliceStartOffset = span.chunkCharStart;
        const spokenText = chunk.text.slice(sliceStartOffset);
        const approxWords = spokenText.split(/\s+/).filter(Boolean).length;
        const estSec = Math.max(2, approxWords / 2.2 / speed);
        setDuration(estSec);

        const trPick = pickMaleBrowserVoice(voices, "tr");
        const arPick = pickMaleBrowserVoice(voices, "ar");

        const isArabicBlock = isPredominantlyArabic(spokenText);
        // Speak the 3500-char block continuously (only splitting on Arabic/Turkish script switches)
        const rawSegments =
          arabicAware || isArabicBlock
            ? segmentByArabicScript(spokenText)
            : [{ text: spokenText, isArabic: false }];

        const segmentsWithOffset: Array<{
          text: string;
          isArabic: boolean;
          chunkCharOffset: number;
        }> = [];
        let runningOffset = sliceStartOffset;
        for (const seg of rawSegments) {
          const leadingSpaces = seg.text.match(/^\s*/)?.[0].length ?? 0;
          const trimmed = seg.text.trim();
          if (trimmed.length > 0) {
            segmentsWithOffset.push({
              text: trimmed,
              isArabic: seg.isArabic,
              chunkCharOffset: runningOffset + leadingSpaces,
            });
          }
          runningOffset += seg.text.length;
        }

        const fallbackTimings = buildWordTimingsForWav(spokenText, null, estSec);
        const spanTokensCache = new Map<number, WordToken[]>();
        activeTimingsRef.current = fallbackTimings;
        activeWordRef.current = targetAbsoluteWordIdx;
        setActiveWordIndex(targetAbsoluteWordIdx);

        // Emotion-level rate & pitch tuning for the 3500-char block
        let moodRateFactor = 1.0;
        let moodPitchDelta = 0.0;
        if (emotionalProsody && serverProsody) {
          setActiveProsody(serverProsody);
          const label = serverProsody.emotionLabel.toLowerCase();
          if (
            /(hüzün|pişman|keder|melankol|düşünce|ağır|içli|yalnız)/.test(label)
          ) {
            moodRateFactor = 0.93;
            moodPitchDelta = -0.04;
          } else if (
            /(gergin|dramatik|öfke|heyecan|coşku|korku|telaş)/.test(label)
          ) {
            moodRateFactor = 1.04;
            moodPitchDelta = 0.05;
          } else if (/(sıcak|huzur|sevinç|şefkat|özlem)/.test(label)) {
            moodRateFactor = 0.97;
            moodPitchDelta = 0.02;
          }
        } else if (emotionalProsody) {
          const browserCues: string[] = [];
          if (/!/.test(spokenText)) browserCues.push("Ünlem vurgusu");
          if (/[?؟]/.test(spokenText)) browserCues.push("Soru tonlaması");
          if (/(?:\.{3}|…)/.test(spokenText)) {
            browserCues.push("Üç nokta duraksaması");
          }
          setActiveProsody({
            emotionLabel: isArabicBlock
              ? "Fasih Arapça Tonlama"
              : "Blok Akışlı Okuma",
            intensity: /!/.test(spokenText) ? "güçlü" : "dengeli",
            pacingCue: /(?:\.{3}|…)/.test(spokenText)
              ? "Duraksamalı akış"
              : "Doğal edebi ritim",
            punctuationCues: browserCues,
          });
        } else {
          setActiveProsody(null);
        }

        let nativeBoundaryReceived = false;
        const startTime = performance.now();
        const progressTimer = window.setInterval(() => {
          if (playRequestIdRef.current !== reqId) {
            window.clearInterval(progressTimer);
            return;
          }
          const elapsed = (performance.now() - startTime) / 1000;
          setCurrentTime(Math.min(estSec, elapsed));
          if (!nativeBoundaryReceived && elapsed > 0.35) {
            const relWordIdx = findWordIndexAtTime(fallbackTimings, elapsed);
            const mapped = mapChunkWordToPosition(
              chunk,
              span.chunkWordStart + relWordIdx
            );
            if (mapped.paragraphIndex !== currentPositionRef.current.paragraphIndex) {
              currentPositionRef.current = {
                chapterIndex: chunk.chapterIndex,
                paragraphIndex: mapped.paragraphIndex,
              };
              onPositionChangeRef.current(
                chunk.chapterIndex,
                mapped.paragraphIndex
              );
            }
            if (mapped.wordIndex !== activeWordRef.current) {
              activeWordRef.current = mapped.wordIndex;
              setActiveWordIndex(mapped.wordIndex);
            }
          }
        }, 90);

        const speakSegmentAt = (idx: number) => {
          if (playRequestIdRef.current !== reqId) {
            window.clearInterval(progressTimer);
            return;
          }
          const seg = segmentsWithOffset[idx];
          if (!seg) {
            window.clearInterval(progressTimer);
            activeWordRef.current = -1;
            setActiveWordIndex(-1);
            handleChunkEnded();
            return;
          }

          const utterance = new SpeechSynthesisUtterance(seg.text);
          const activePick = seg.isArabic ? arPick : trPick;
          const basePitch =
            (activePick.isNativeMale ? 0.94 : 0.62) + moodPitchDelta * 0.7;

          utterance.rate = Math.min(2.0, Math.max(0.65, speed * moodRateFactor));
          utterance.lang = seg.isArabic ? "ar-SA" : "tr-TR";
          if (activePick.voice) {
            utterance.voice = activePick.voice;
          }
          utterance.pitch = activePick.isNativeMale
            ? Math.min(1.02, Math.max(0.84, basePitch))
            : Math.min(0.7, Math.max(0.54, basePitch));

          utterance.onboundary = (ev) => {
            if (playRequestIdRef.current !== reqId) return;
            if (typeof ev.charIndex === "number") {
              nativeBoundaryReceived = true;
              const mapped = mapChunkCharOffsetToPosition(
                chunk,
                seg.chunkCharOffset + ev.charIndex,
                spanTokensCache
              );
              if (
                mapped.paragraphIndex !==
                currentPositionRef.current.paragraphIndex
              ) {
                currentPositionRef.current = {
                  chapterIndex: chunk.chapterIndex,
                  paragraphIndex: mapped.paragraphIndex,
                };
                onPositionChangeRef.current(
                  chunk.chapterIndex,
                  mapped.paragraphIndex
                );
              }
              if (mapped.wordIndex !== activeWordRef.current) {
                activeWordRef.current = mapped.wordIndex;
                setActiveWordIndex(mapped.wordIndex);
              }
            }
          };

          utterance.onend = () => {
            if (playRequestIdRef.current !== reqId) return;
            speakSegmentAt(idx + 1);
          };

          utterance.onerror = (ev) => {
            window.clearInterval(progressTimer);
            if (ev.error === "canceled" || ev.error === "interrupted") return;
            setIsPlaying(false);
            activeWordRef.current = -1;
            setActiveWordIndex(-1);
            setErrorMessage(
              "Tarayıcı seslendirmesi başlatılamadı. Lütfen tekrar deneyin."
            );
          };

          window.speechSynthesis.speak(utterance);
        };

        speakSegmentAt(0);
      };

      if (engine === "browser") {
        setFallbackNotice(null);
        await speakWithBrowserEngine(null);
        return;
      }

      // Studio TTS Engine: 3500-char block playback + background pre-fetching of the next block
      const alreadyCached = Boolean(getCachedClip(cacheKey));
      setIsLoadingAudio(!alreadyCached);
      setIsPlaying(true);
      setCurrentTime(0);
      setDuration(0);
      activeTimingsRef.current = [];
      activeWordRef.current = targetAbsoluteWordIdx;
      setActiveWordIndex(targetAbsoluteWordIdx);

      try {
        const result = await fetchStudioClip(
          chunk.text,
          voiceId,
          toneId,
          arabicAware,
          emotionalProsody
        );
        if (playRequestIdRef.current !== reqId) return;

        if (result.kind === "fallback") {
          setFallbackNotice(result.notice);
          await speakWithBrowserEngine(result.prosody);
          return;
        }

        const { clip } = result;
        setFallbackNotice(null);
        activePlaybackModeRef.current = "studio";
        setActiveProsody(clip.prosody);

        const audio = audioRef.current;
        if (!audio) return;

        const wavDurSec = computeWavDurationSec(clip.bytes);
        const timings = buildWordTimingsForWav(chunk.text, clip.bytes, wavDurSec);
        activeTimingsRef.current = timings;
        loadedChunkRef.current = {
          bookId: book.id,
          cacheKey,
          chunk,
          durationSec: wavDurSec,
        };

        let startSec = 0;
        if (desiredChunkWordIdx > 0 && timings.length > 0) {
          const entry = timings.find((t) => t.wordIndex === desiredChunkWordIdx);
          if (entry) {
            startSec = entry.startSec;
          }
        }

        setDuration(wavDurSec);
        setCurrentTime(startSec);
        activeWordRef.current = targetAbsoluteWordIdx;
        setActiveWordIndex(targetAbsoluteWordIdx);

        audio.onended = () => {
          activeWordRef.current = -1;
          setActiveWordIndex(-1);
          handleChunkEnded();
        };

        // Immediately pre-fetch strictly the next single 3500-char block while this block plays
        prefetchNextChunk(targetChapter, chunk.chunkIndex);

        setIsLoadingAudio(false);
        await loadSeekAndPlayAudio(
          audio,
          clip.url,
          startSec,
          speed,
          () => playRequestIdRef.current === reqId
        );
      } catch (err) {
        if (playRequestIdRef.current !== reqId) return;
        const msg = err instanceof Error ? err.message : "";
        if (/429|too many requests|quota|resource_exhausted/i.test(msg)) {
          setFallbackNotice(
            "Gemini API kullanım kotası dolduğu için ücretsiz Tarayıcı Sesi ile kesintisiz devam ediliyor."
          );
          await speakWithBrowserEngine(null);
          return;
        }
        setIsLoadingAudio(false);
        setIsPlaying(false);
        activeWordRef.current = -1;
        setActiveWordIndex(-1);
        setErrorMessage(
          msg || "Seslendirme sırasında beklenmeyen bir hata oluştu."
        );
      }
    },
    [
      arabicAware,
      book,
      bookChunks,
      buildClipCacheKey,
      emotionalProsody,
      engine,
      fetchStudioClip,
      getCachedClip,
      getNextChunkTarget,
      onPositionChange,
      onSleepTimerExpire,
      prefetchNextChunk,
      speed,
      stopPlayback,
      toneId,
      voiceId,
    ]
  );

  const togglePlayPause = useCallback(() => {
    if (isPlaying) {
      if (
        activePlaybackModeRef.current === "studio" &&
        audioRef.current &&
        audioRef.current.src
      ) {
        audioRef.current.pause();
        setIsPlaying(false);
        return;
      }
      stopPlayback();
      return;
    }

    // Resume paused studio audio seamlessly if the loaded 3500-char block covers the current paragraph
    const loaded = loadedChunkRef.current;
    if (
      activePlaybackModeRef.current === "studio" &&
      engine === "studio" &&
      loaded &&
      loaded.bookId === book.id &&
      loaded.chunk.chapterIndex === chapterIndex &&
      paragraphIndex >= loaded.chunk.startParagraphIndex &&
      paragraphIndex <= loaded.chunk.endParagraphIndex &&
      audioRef.current &&
      audioRef.current.src &&
      audioRef.current.currentTime > 0 &&
      !audioRef.current.ended
    ) {
      audioRef.current.playbackRate = speed;
      audioRef.current
        .play()
        .then(() => {
          setIsPlaying(true);
          prefetchNextChunk(loaded.chunk.chapterIndex, loaded.chunk.chunkIndex);
        })
        .catch(() => void playPosition(chapterIndex, paragraphIndex, 0));
      return;
    }

    void playPosition(chapterIndex, paragraphIndex, 0);
  }, [
    book.id,
    chapterIndex,
    engine,
    isPlaying,
    paragraphIndex,
    playPosition,
    prefetchNextChunk,
    speed,
    stopPlayback,
  ]);

  const jumpToParagraph = useCallback(
    (cIdx: number, pIdx: number, autoPlay = true) => {
      if (autoPlay) {
        void playPosition(cIdx, pIdx, 0);
      } else {
        stopPlayback();
        loadedChunkRef.current = null;
        onPositionChange(cIdx, pIdx);
        setCurrentTime(0);
        setDuration(0);
      }
    },
    [onPositionChange, playPosition, stopPlayback]
  );

  const goPreviousParagraph = useCallback(() => {
    if (paragraphIndex > 0) {
      jumpToParagraph(chapterIndex, paragraphIndex - 1, isPlayingRef.current);
      return;
    }
    if (chapterIndex > 0) {
      const prevChapter = book.chapters[chapterIndex - 1];
      jumpToParagraph(
        chapterIndex - 1,
        Math.max(0, prevChapter.paragraphs.length - 1),
        isPlayingRef.current
      );
    }
  }, [book.chapters, chapterIndex, jumpToParagraph, paragraphIndex]);

  const goNextParagraph = useCallback(() => {
    const next = getNextParagraphCoordinates(chapterIndex, paragraphIndex);
    if (next) {
      jumpToParagraph(next.cIdx, next.pIdx, isPlayingRef.current);
    }
  }, [chapterIndex, getNextParagraphCoordinates, jumpToParagraph, paragraphIndex]);

  const seekBySeconds = useCallback(
    (delta: number) => {
      if (
        activePlaybackModeRef.current !== "studio" ||
        !audioRef.current ||
        !duration
      ) {
        return;
      }
      const nextTime = Math.max(
        0,
        Math.min(duration, audioRef.current.currentTime + delta)
      );
      audioRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
      syncPositionFromChunkTime(nextTime);
    },
    [duration, syncPositionFromChunkTime]
  );

  const seekToTime = useCallback(
    (time: number) => {
      if (activePlaybackModeRef.current !== "studio" || !audioRef.current) return;
      audioRef.current.currentTime = time;
      setCurrentTime(time);
      syncPositionFromChunkTime(time);
    },
    [syncPositionFromChunkTime]
  );

  const seekToWord = useCallback(
    (wordIndex: number) => {
      void playPosition(chapterIndex, paragraphIndex, wordIndex);
    },
    [chapterIndex, paragraphIndex, playPosition]
  );

  // If user switches voice, tone, engine, Arabic sensitivity, or emotional prosody while playing, restart cleanly
  const prevSettingsRef = useRef({
    engine,
    voiceId,
    toneId,
    arabicAware,
    emotionalProsody,
  });
  useEffect(() => {
    const prev = prevSettingsRef.current;
    const changed =
      prev.engine !== engine ||
      prev.voiceId !== voiceId ||
      prev.toneId !== toneId ||
      prev.arabicAware !== arabicAware ||
      prev.emotionalProsody !== emotionalProsody;
    prevSettingsRef.current = {
      engine,
      voiceId,
      toneId,
      arabicAware,
      emotionalProsody,
    };

    if (!emotionalProsody) {
      setActiveProsody(null);
    }

    if (changed) {
      loadedChunkRef.current = null;
      if (isPlayingRef.current) {
        void playPosition(chapterIndex, paragraphIndex, 0);
      }
    }
  }, [
    engine,
    voiceId,
    toneId,
    arabicAware,
    emotionalProsody,
    chapterIndex,
    paragraphIndex,
    playPosition,
  ]);

  // Download entire active chapter as a merged .wav file using 3500-char blocks (reusing cached/pre-fetched audio)
  const exportChapterWav = useCallback(async () => {
    const chapter = book.chapters[chapterIndex];
    const chapterChunks = bookChunks[chapterIndex] ?? [];
    if (!chapter || chapterChunks.length === 0 || exportProgress.active) return;

    setErrorMessage(null);
    setExportProgress({
      active: true,
      current: 0,
      total: chapterChunks.length,
    });

    try {
      const buffers: Uint8Array<ArrayBuffer>[] = [];
      for (let i = 0; i < chapterChunks.length; i++) {
        const chunk = chapterChunks[i];
        const result = await fetchStudioClip(
          chunk.text,
          voiceId,
          toneId,
          arabicAware,
          emotionalProsody
        );
        if (result.kind === "fallback") {
          throw new Error(
            "Stüdyo Sesi ücretsiz kullanım kotası dolduğu için WAV dışa aktarma şu anda yapılamıyor. Kota yenilendiğinde tekrar deneyebilirsiniz."
          );
        }
        buffers.push(result.clip.bytes);
        setExportProgress({
          active: true,
          current: i + 1,
          total: chapterChunks.length,
        });
      }

      const mergedBlob = mergeWavBuffers(buffers);
      const url = URL.createObjectURL(mergedBlob);
      const safeTitle = `${book.title}-${chapter.title}`
        .toLowerCase()
        .replace(/[^a-z0-9çğıöşü]+/gi, "-")
        .replace(/^-|-$/g, "");
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeTitle || "sesli-bolum"}.wav`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Bölüm ses dosyası dışa aktarılamadı."
      );
    } finally {
      setExportProgress({ active: false, current: 0, total: 0 });
    }
  }, [
    arabicAware,
    book,
    bookChunks,
    chapterIndex,
    emotionalProsody,
    exportProgress.active,
    fetchStudioClip,
    toneId,
    voiceId,
  ]);

  return {
    isPlaying,
    isLoadingAudio,
    currentTime,
    duration,
    activeWordIndex,
    activeProsody,
    errorMessage,
    clearError: () => setErrorMessage(null),
    fallbackNotice,
    clearFallbackNotice: () => setFallbackNotice(null),
    exportProgress,
    sleepRemainingSec,
    togglePlayPause,
    stopPlayback,
    jumpToParagraph,
    goPreviousParagraph,
    goNextParagraph,
    seekBySeconds,
    seekToTime,
    seekToWord,
    exportChapterWav,
  };
}
