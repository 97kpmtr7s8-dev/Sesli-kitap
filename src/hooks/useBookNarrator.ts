import { useCallback, useEffect, useRef, useState } from "react";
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
  buildWordTimingsForWav,
  findWordIndexAtCharOffset,
  findWordIndexAtTime,
  tokenizeParagraphWords,
  type WordTimingEntry,
} from "../utils/wordTiming";

interface CachedClip {
  url: string;
  bytes: Uint8Array<ArrayBuffer>;
  prosody: ProsodyAnalysis | null;
}

type StudioFetchResult =
  | { kind: "audio"; clip: CachedClip }
  | { kind: "fallback"; prosody: ProsodyAnalysis | null; notice: string };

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

  // 1. Prefer Natural / Online / local explicitly male voices
  const maleMatches = langVoices.filter(
    (v) => malePattern.test(v.name) && !KNOWN_FEMALE_VOICE_PATTERN.test(v.name)
  );
  if (maleMatches.length > 0) {
    const naturalMale =
      maleMatches.find((v) => /natural|online|enhanced|premium/i.test(v.name)) ??
      maleMatches[0];
    return { voice: naturalMale, isNativeMale: true };
  }

  // 2. Otherwise pick any voice in that language that is NOT a known female voice
  const nonFemale = langVoices.find(
    (v) => !KNOWN_FEMALE_VOICE_PATTERN.test(v.name)
  );
  if (nonFemale) {
    return { voice: nonFemale, isNativeMale: false };
  }

  // 3. Only female voices installed on OS — return first and apply deep male pitch shift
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
  const playRequestIdRef = useRef(0);
  const isPlayingRef = useRef(false);
  const sleepModeRef = useRef<SleepTimerMode>(sleepTimerMode);

  useEffect(() => {
    sleepModeRef.current = sleepTimerMode;
  }, [sleepTimerMode]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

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

    // Warm up browser speech synthesis voice list early so male voices are ready immediately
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

  // 60fps word-by-word sync loop for Studio WAV playback
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      const timings = activeTimingsRef.current;
      if (
        activePlaybackModeRef.current === "studio" &&
        audio &&
        timings.length > 0 &&
        !audio.paused
      ) {
        const nextWord = findWordIndexAtTime(timings, audio.currentTime);
        if (nextWord !== activeWordRef.current) {
          activeWordRef.current = nextWord;
          setActiveWordIndex(nextWord);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying]);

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

  const getPreviousParagraphContext = useCallback(
    (cIdx: number, pIdx: number): string => {
      if (pIdx > 0) {
        return book.chapters[cIdx]?.paragraphs[pIdx - 1] ?? "";
      }
      if (cIdx > 0) {
        const prevCh = book.chapters[cIdx - 1];
        return prevCh?.paragraphs[prevCh.paragraphs.length - 1] ?? "";
      }
      return "";
    },
    [book]
  );

  const fetchStudioClip = useCallback(
    async (
      text: string,
      vId: VoiceId,
      tId: ToneId,
      isArabicAware: boolean,
      isEmotionalProsody: boolean,
      prevContext: string,
      chapterTitle: string
    ): Promise<StudioFetchResult> => {
      const cacheKey = `${vId}|${tId}|${isArabicAware ? "ar1" : "ar0"}|${
        isEmotionalProsody ? "em1" : "em0"
      }|${text}`;
      const existing = cacheRef.current.get(cacheKey);
      if (existing) return { kind: "audio", clip: existing };

      const inflight = inflightRef.current.get(cacheKey);
      if (inflight) return inflight;

      const promise: Promise<StudioFetchResult> = (async () => {
        const response = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text,
            voiceName: vId,
            style: getToneStyle(tId),
            arabicAware: isArabicAware,
            emotionalProsody: isEmotionalProsody,
            prevContext: isEmotionalProsody ? prevContext : "",
            chapterTitle: isEmotionalProsody ? chapterTitle : "",
          }),
        });

        const data = (await response.json().catch(() => ({}))) as {
          audioBase64?: string | null;
          prosody?: ProsodyAnalysis | null;
          fallbackToBrowser?: boolean;
          notice?: string;
          error?: string;
        };

        if (response.ok && data.fallbackToBrowser) {
          return {
            kind: "fallback" as const,
            prosody: data.prosody ?? null,
            notice:
              data.notice ||
              "Stüdyo Sesi ücretsiz kullanım kotasına ulaştı; duygusal tonlama korunarak Tarayıcı Sesi ile devam ediliyor.",
          };
        }

        if (!response.ok || !data.audioBase64) {
          throw new Error(
            data.error || "Stüdyo seslendirme şu anda yanıt vermiyor."
          );
        }

        const bytes = base64ToUint8Array(data.audioBase64);
        const blob = new Blob([bytes], { type: "audio/wav" });
        const url = URL.createObjectURL(blob);
        const clip: CachedClip = {
          url,
          bytes,
          prosody: data.prosody ?? null,
        };
        cacheRef.current.set(cacheKey, clip);
        return { kind: "audio" as const, clip };
      })();

      inflightRef.current.set(cacheKey, promise);
      try {
        return await promise;
      } finally {
        inflightRef.current.delete(cacheKey);
      }
    },
    [getToneStyle]
  );

  const getNextCoordinates = useCallback(
    (cIdx: number, pIdx: number): { cIdx: number; pIdx: number; crossedChapter: boolean } | null => {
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

  const playSegment = useCallback(
    async (targetChapter: number, targetParagraph: number) => {
      const chapter = book.chapters[targetChapter];
      const text = chapter?.paragraphs[targetParagraph];
      if (!text) {
        stopPlayback();
        return;
      }

      const reqId = ++playRequestIdRef.current;
      setErrorMessage(null);
      onPositionChange(targetChapter, targetParagraph);

      // Cancel any ongoing audio from either engine
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.onended = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }

      const handleSegmentEnded = () => {
        if (playRequestIdRef.current !== reqId) return;
        const next = getNextCoordinates(targetChapter, targetParagraph);
        if (!next) {
          setIsPlaying(false);
          return;
        }
        if (next.crossedChapter && sleepModeRef.current === "chapter") {
          setIsPlaying(false);
          onSleepTimerExpire();
          return;
        }
        void playSegment(next.cIdx, next.pIdx);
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
        setIsLoadingAudio(false);
        setIsPlaying(true);
        setCurrentTime(0);
        // Approximate duration for visual progress bar
        const approxWords = text.split(/\s+/).length;
        const estSec = Math.max(2, approxWords / 2.2 / speed);
        setDuration(estSec);

        const trPick = pickMaleBrowserVoice(voices, "tr");
        const arPick = pickMaleBrowserVoice(voices, "ar");

        const isArabicParagraph = isPredominantlyArabic(text);
        const rawSegments =
          arabicAware || isArabicParagraph
            ? segmentByArabicScript(text)
            : [{ text, isArabic: false }];

        const tokens = tokenizeParagraphWords(text);
        const fallbackTimings = buildWordTimingsForWav(text, null, estSec);
        activeTimingsRef.current = fallbackTimings;
        activeWordRef.current = 0;
        setActiveWordIndex(0);

        // Build character offsets for each non-empty script & sentence segment so punctuation prosody & onboundary align
        const segmentsWithOffset: Array<{
          text: string;
          isArabic: boolean;
          charOffset: number;
          punctuationKind: "normal" | "question" | "exclamation" | "ellipsis";
        }> = [];
        let runningOffset = 0;
        for (const seg of rawSegments) {
          if (emotionalProsody) {
            const sentenceMatches = seg.text.matchAll(
              /[^.!?؟…]+(?:[.!?؟…]+["”’'»﴾)\]]*)?/g
            );
            for (const m of sentenceMatches) {
              const part = m[0];
              const matchIndex = m.index ?? 0;
              const leadingSpaces = part.match(/^\s*/)?.[0].length ?? 0;
              const trimmed = part.trim();
              if (!trimmed) continue;
              let punctuationKind:
                | "normal"
                | "question"
                | "exclamation"
                | "ellipsis" = "normal";
              if (/(?:\.{3}|…)["”’'»﴾)\]]*$/.test(trimmed)) {
                punctuationKind = "ellipsis";
              } else if (/[?؟]["”’'»﴾)\]]*$/.test(trimmed)) {
                punctuationKind = "question";
              } else if (/!["”’'»﴾)\]]*$/.test(trimmed)) {
                punctuationKind = "exclamation";
              }
              segmentsWithOffset.push({
                text: trimmed,
                isArabic: seg.isArabic,
                charOffset: runningOffset + matchIndex + leadingSpaces,
                punctuationKind,
              });
            }
          } else {
            const leadingSpaces = seg.text.match(/^\s*/)?.[0].length ?? 0;
            const trimmed = seg.text.trim();
            if (trimmed.length > 0) {
              segmentsWithOffset.push({
                text: trimmed,
                isArabic: seg.isArabic,
                charOffset: runningOffset + leadingSpaces,
                punctuationKind: "normal",
              });
            }
          }
          runningOffset += seg.text.length;
        }

        // Compute emotion-level rate & pitch adjustments from serverProsody (if available)
        let moodRateFactor = 1.0;
        let moodPitchDelta = 0.0;
        if (emotionalProsody && serverProsody) {
          setActiveProsody(serverProsody);
          const label = serverProsody.emotionLabel.toLowerCase();
          if (/(hüzün|pişman|keder|melankol|düşünce|ağır|içli|yalnız)/.test(label)) {
            moodRateFactor = 0.93;
            moodPitchDelta = -0.04;
          } else if (/(gergin|dramatik|öfke|heyecan|coşku|korku|telaş)/.test(label)) {
            moodRateFactor = 1.04;
            moodPitchDelta = 0.05;
          } else if (/(sıcak|huzur|sevinç|şefkat|özlem)/.test(label)) {
            moodRateFactor = 0.97;
            moodPitchDelta = 0.02;
          }
        } else if (emotionalProsody) {
          const browserCues: string[] = [];
          if (/!/.test(text)) browserCues.push("Ünlem vurgusu");
          if (/[?؟]/.test(text)) browserCues.push("Soru tonlaması");
          if (/(?:\.{3}|…)/.test(text)) browserCues.push("Üç nokta duraksaması");
          setActiveProsody({
            emotionLabel: isArabicParagraph
              ? "Fasih Arapça Tonlama"
              : "Noktalama Duyarlı Okuma",
            intensity: /!/.test(text) ? "güçlü" : "dengeli",
            pacingCue: /(?:\.{3}|…)/.test(text)
              ? "Duraksamalı akış"
              : "Doğal cümle ritmi",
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
            const estWord = findWordIndexAtTime(fallbackTimings, elapsed);
            if (estWord !== activeWordRef.current) {
              activeWordRef.current = estWord;
              setActiveWordIndex(estWord);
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
            handleSegmentEnded();
            return;
          }

          const utterance = new SpeechSynthesisUtterance(seg.text);
          let segRate = Math.min(2.0, Math.max(0.65, speed * moodRateFactor));
          const activePick = seg.isArabic ? arPick : trPick;
          // Native male voices sound best around 0.94; non-male/female OS fallback voices are deeply pitched down into male baritone range
          let basePitch =
            (activePick.isNativeMale ? 0.94 : 0.62) + moodPitchDelta * 0.7;

          if (emotionalProsody) {
            if (seg.punctuationKind === "exclamation") {
              segRate = Math.min(2.0, segRate * 1.04);
              basePitch += activePick.isNativeMale ? 0.05 : 0.04;
            } else if (seg.punctuationKind === "question") {
              segRate = Math.max(0.65, segRate * 0.96);
              basePitch += activePick.isNativeMale ? 0.04 : 0.03;
            } else if (seg.punctuationKind === "ellipsis") {
              segRate = Math.max(0.65, segRate * 0.9);
              basePitch -= 0.03;
            }
          }

          utterance.rate = segRate;
          utterance.lang = seg.isArabic ? "ar-SA" : "tr-TR";
          if (activePick.voice) {
            utterance.voice = activePick.voice;
          }
          // Strictly clamp pitch so fallback voices stay firmly in deep male register and native male voices never sound shrill
          utterance.pitch = activePick.isNativeMale
            ? Math.min(1.02, Math.max(0.84, basePitch))
            : Math.min(0.7, Math.max(0.54, basePitch));

          utterance.onboundary = (ev) => {
            if (playRequestIdRef.current !== reqId) return;
            if (typeof ev.charIndex === "number") {
              nativeBoundaryReceived = true;
              const wordIdx = findWordIndexAtCharOffset(
                tokens,
                seg.charOffset + ev.charIndex
              );
              if (wordIdx !== activeWordRef.current) {
                activeWordRef.current = wordIdx;
                setActiveWordIndex(wordIdx);
              }
            }
          };

          utterance.onend = () => {
            if (playRequestIdRef.current !== reqId) return;
            const pauseMs =
              emotionalProsody && seg.punctuationKind === "ellipsis"
                ? 420
                : emotionalProsody &&
                  (seg.punctuationKind === "question" ||
                    seg.punctuationKind === "exclamation")
                ? 240
                : 0;
            if (pauseMs > 0 && idx + 1 < segmentsWithOffset.length) {
              window.setTimeout(() => speakSegmentAt(idx + 1), pauseMs);
            } else {
              speakSegmentAt(idx + 1);
            }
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

      // Studio TTS Engine (Gemini 3.8 TTS + Context & Punctuation Emotional Prosody)
      setIsLoadingAudio(true);
      setIsPlaying(true);
      setCurrentTime(0);
      setDuration(0);
      activeTimingsRef.current = [];
      activeWordRef.current = 0;
      setActiveWordIndex(0);

      try {
        const prevContext = getPreviousParagraphContext(
          targetChapter,
          targetParagraph
        );
        const result = await fetchStudioClip(
          text,
          voiceId,
          toneId,
          arabicAware,
          emotionalProsody,
          prevContext,
          chapter.title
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

        // Compute exact WAV duration immediately from 44-byte RIFF header + PCM bytes
        let wavDurSec = 0;
        if (clip.bytes.byteLength > 44) {
          const view = new DataView(
            clip.bytes.buffer,
            clip.bytes.byteOffset,
            clip.bytes.byteLength
          );
          const sampleRate = view.getUint32(24, true) || 24000;
          wavDurSec = (clip.bytes.byteLength - 44) / (sampleRate * 2);
        }

        activeTimingsRef.current = buildWordTimingsForWav(
          text,
          clip.bytes,
          wavDurSec
        );
        activeWordRef.current = 0;
        setActiveWordIndex(0);

        audio.src = clip.url;
        audio.playbackRate = speed;
        audio.currentTime = 0;
        audio.onended = () => {
          activeWordRef.current = -1;
          setActiveWordIndex(-1);
          handleSegmentEnded();
        };

        setIsLoadingAudio(false);
        await audio.play();
      } catch (err) {
        if (playRequestIdRef.current !== reqId) return;
        setIsLoadingAudio(false);
        setIsPlaying(false);
        activeWordRef.current = -1;
        setActiveWordIndex(-1);
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Seslendirme sırasında beklenmeyen bir hata oluştu."
        );
      }
    },
    [
      arabicAware,
      book,
      emotionalProsody,
      engine,
      fetchStudioClip,
      getNextCoordinates,
      getPreviousParagraphContext,
      onPositionChange,
      onSleepTimerExpire,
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

    // Resume paused studio audio if same paragraph is already loaded
    if (
      activePlaybackModeRef.current === "studio" &&
      engine === "studio" &&
      audioRef.current &&
      audioRef.current.src &&
      audioRef.current.currentTime > 0 &&
      !audioRef.current.ended
    ) {
      audioRef.current.playbackRate = speed;
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => void playSegment(chapterIndex, paragraphIndex));
      return;
    }

    void playSegment(chapterIndex, paragraphIndex);
  }, [
    chapterIndex,
    engine,
    isPlaying,
    paragraphIndex,
    playSegment,
    speed,
    stopPlayback,
  ]);

  const jumpToParagraph = useCallback(
    (cIdx: number, pIdx: number, autoPlay = true) => {
      if (autoPlay) {
        void playSegment(cIdx, pIdx);
      } else {
        stopPlayback();
        onPositionChange(cIdx, pIdx);
        setCurrentTime(0);
        setDuration(0);
      }
    },
    [onPositionChange, playSegment, stopPlayback]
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
    const next = getNextCoordinates(chapterIndex, paragraphIndex);
    if (next) {
      jumpToParagraph(next.cIdx, next.pIdx, isPlayingRef.current);
    }
  }, [chapterIndex, getNextCoordinates, jumpToParagraph, paragraphIndex]);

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
      if (activeTimingsRef.current.length > 0) {
        const nextWord = findWordIndexAtTime(activeTimingsRef.current, nextTime);
        activeWordRef.current = nextWord;
        setActiveWordIndex(nextWord);
      }
    },
    [duration]
  );

  const seekToTime = useCallback((time: number) => {
    if (activePlaybackModeRef.current !== "studio" || !audioRef.current) return;
    audioRef.current.currentTime = time;
    setCurrentTime(time);
    if (activeTimingsRef.current.length > 0) {
      const nextWord = findWordIndexAtTime(activeTimingsRef.current, time);
      activeWordRef.current = nextWord;
      setActiveWordIndex(nextWord);
    }
  }, []);

  const seekToWord = useCallback(
    (wordIndex: number) => {
      if (
        activePlaybackModeRef.current === "studio" &&
        audioRef.current &&
        audioRef.current.src &&
        activeTimingsRef.current.length > 0
      ) {
        const target = activeTimingsRef.current.find(
          (t) => t.wordIndex === wordIndex
        );
        if (target) {
          audioRef.current.currentTime = target.startSec;
          setCurrentTime(target.startSec);
          activeWordRef.current = wordIndex;
          setActiveWordIndex(wordIndex);
          if (audioRef.current.paused) {
            audioRef.current.playbackRate = speed;
            audioRef.current
              .play()
              .then(() => setIsPlaying(true))
              .catch(() => void playSegment(chapterIndex, paragraphIndex));
          }
          return;
        }
      }
      void playSegment(chapterIndex, paragraphIndex);
    },
    [chapterIndex, paragraphIndex, playSegment, speed]
  );

  // If user switches voice, tone, engine, Arabic sensitivity, or emotional prosody while playing, restart segment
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

    if (changed && isPlayingRef.current) {
      void playSegment(chapterIndex, paragraphIndex);
    }
  }, [
    engine,
    voiceId,
    toneId,
    arabicAware,
    emotionalProsody,
    chapterIndex,
    paragraphIndex,
    playSegment,
  ]);

  // Download entire active chapter as a merged .wav file
  const exportChapterWav = useCallback(async () => {
    const chapter = book.chapters[chapterIndex];
    if (!chapter || exportProgress.active) return;

    setErrorMessage(null);
    setExportProgress({
      active: true,
      current: 0,
      total: chapter.paragraphs.length,
    });

    try {
      const buffers: Uint8Array<ArrayBuffer>[] = [];
      for (let i = 0; i < chapter.paragraphs.length; i++) {
        const prevCtx = getPreviousParagraphContext(chapterIndex, i);
        const result = await fetchStudioClip(
          chapter.paragraphs[i],
          voiceId,
          toneId,
          arabicAware,
          emotionalProsody,
          prevCtx,
          chapter.title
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
          total: chapter.paragraphs.length,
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
    chapterIndex,
    emotionalProsody,
    exportProgress.active,
    fetchStudioClip,
    getPreviousParagraphContext,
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
