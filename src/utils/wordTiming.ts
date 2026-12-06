import { segmentByArabicScript } from "./arabicText";

export interface WordToken {
  text: string;
  isWord: boolean;
  isArabic: boolean;
  wordIndex: number; // -1 for pure whitespace tokens
  charStart: number;
  charEnd: number;
}

export interface WordTimingEntry {
  wordIndex: number;
  startSec: number;
  endSec: number;
}

/**
 * Splits a paragraph into renderable tokens (preserving whitespace and Arabic script runs)
 * while indexing every spoken word and tracking exact character offsets for Web Speech onboundary.
 */
export function tokenizeParagraphWords(paragraph: string): WordToken[] {
  const scriptSegments = segmentByArabicScript(paragraph);
  const tokens: WordToken[] = [];
  let charCursor = 0;
  let wordCounter = 0;

  for (const seg of scriptSegments) {
    // Split keeping whitespace delimiters intact
    const parts = seg.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      const start = charCursor;
      const end = charCursor + part.length;
      charCursor = end;

      const isWhitespace = /^\s+$/.test(part);
      if (isWhitespace) {
        tokens.push({
          text: part,
          isWord: false,
          isArabic: seg.isArabic,
          wordIndex: -1,
          charStart: start,
          charEnd: end,
        });
      } else {
        tokens.push({
          text: part,
          isWord: true,
          isArabic: seg.isArabic,
          wordIndex: wordCounter++,
          charStart: start,
          charEnd: end,
        });
      }
    }
  }

  return tokens;
}

/**
 * Estimates relative spoken weight for a word in Turkish or Arabic,
 * accounting for syllables/vowels, character length, and trailing punctuation pauses.
 */
function estimateWordSpeechWeight(word: string, isArabic: boolean): {
  speakWeight: number;
  pauseWeight: number;
} {
  const stripped = word.replace(
    /^[\s"“”'‘’«»﴿(\[{–—-]+|[\s"“”'‘’«»﴾)\]}.,;:!?؟،؛…–—-]+$/g,
    ""
  );
  const len = Math.max(1, stripped.length);

  let speakWeight: number;
  if (isArabic) {
    // Count Arabic base letters (excluding diacritics/harakat)
    const baseLetters = stripped.replace(/[\u064B-\u065F\u0670\u0640]/g, "").length;
    speakWeight = Math.max(1.4, baseLetters * 0.58 + 0.7);
  } else {
    // Turkish is syllable-timed: vowels + elongated circumflex vowels strongly predict spoken duration
    const vowels = stripped.match(/[aeıioöuüâîûAEIİOÖUÜÂÎÛ]/g)?.length ?? 0;
    const elongated = stripped.match(/[âîûÂÎÛ]/g)?.length ?? 0;
    speakWeight = Math.max(1.1, vowels * 0.85 + elongated * 0.35 + len * 0.16 + 0.45);
  }

  let pauseWeight = 0.08;
  if (/[.!?؟…۝]["”’'»﴾)\]]*$/.test(word)) {
    pauseWeight = 1.65;
  } else if (/[,;:،؛—–]["”’'»﴾)\]]*$/.test(word)) {
    pauseWeight = 0.85;
  }

  return { speakWeight, pauseWeight };
}

/**
 * Analyzes 16-bit mono 24kHz PCM WAV bytes to find exact active speech boundaries
 * (trimming leading/trailing silence) and significant internal pause valleys.
 */
function analyzeWavSpeechEnvelope(
  wavBytes: Uint8Array<ArrayBuffer>,
  fallbackDurationSec: number
): {
  speechStartSec: number;
  speechEndSec: number;
  silenceMidpointsSec: number[];
} {
  const HEADER_SIZE = 44;
  if (wavBytes.byteLength <= HEADER_SIZE + 480) {
    return {
      speechStartSec: 0,
      speechEndSec: Math.max(0.1, fallbackDurationSec),
      silenceMidpointsSec: [],
    };
  }

  const view = new DataView(
    wavBytes.buffer,
    wavBytes.byteOffset,
    wavBytes.byteLength
  );
  const sampleRate = view.getUint32(24, true) || 24000;
  const pcmBytes = wavBytes.byteLength - HEADER_SIZE;
  const totalSamples = Math.floor(pcmBytes / 2);
  const wavDuration = totalSamples / sampleRate;
  const effectiveDuration =
    fallbackDurationSec > 0 ? fallbackDurationSec : wavDuration;

  const frameMs = 20;
  const samplesPerFrame = Math.max(1, Math.floor((sampleRate * frameMs) / 1000));
  const frameCount = Math.floor(totalSamples / samplesPerFrame);
  const rms = new Float32Array(frameCount);
  let maxRms = 0;

  for (let f = 0; f < frameCount; f++) {
    let sumSq = 0;
    const baseOffset = HEADER_SIZE + f * samplesPerFrame * 2;
    for (let s = 0; s < samplesPerFrame; s++) {
      const sample = view.getInt16(baseOffset + s * 2, true) / 32768;
      sumSq += sample * sample;
    }
    const val = Math.sqrt(sumSq / samplesPerFrame);
    rms[f] = val;
    if (val > maxRms) maxRms = val;
  }

  if (maxRms < 0.002) {
    return {
      speechStartSec: 0,
      speechEndSec: effectiveDuration,
      silenceMidpointsSec: [],
    };
  }

  const activeThreshold = Math.max(0.008, maxRms * 0.065);
  let firstActive = 0;
  while (firstActive < frameCount && rms[firstActive] < activeThreshold) {
    firstActive++;
  }
  let lastActive = frameCount - 1;
  while (lastActive > firstActive && rms[lastActive] < activeThreshold) {
    lastActive--;
  }

  const frameToSec = (frameIdx: number) =>
    Math.min(effectiveDuration, (frameIdx * samplesPerFrame) / sampleRate);

  const speechStartSec = frameToSec(Math.max(0, firstActive - 1));
  const speechEndSec = Math.max(
    speechStartSec + 0.1,
    frameToSec(Math.min(frameCount, lastActive + 2))
  );

  // Detect internal silence valleys >= 140ms (7 frames) for sentence pause alignment
  const silenceThreshold = Math.max(0.006, maxRms * 0.045);
  const silenceMidpointsSec: number[] = [];
  let runStart = -1;

  for (let f = firstActive; f <= lastActive; f++) {
    if (rms[f] < silenceThreshold) {
      if (runStart === -1) runStart = f;
    } else if (runStart !== -1) {
      const runLen = f - runStart;
      if (runLen >= 7) {
        silenceMidpointsSec.push(frameToSec((runStart + f) / 2));
      }
      runStart = -1;
    }
  }

  return { speechStartSec, speechEndSec, silenceMidpointsSec };
}

/**
 * Builds an accurate per-word timeline aligned to the WAV audio's active speech envelope
 * and snapped at sentence boundaries to detected silence pauses.
 */
export function buildWordTimingsForWav(
  paragraph: string,
  wavBytes: Uint8Array<ArrayBuffer> | null,
  durationSec: number
): WordTimingEntry[] {
  const tokens = tokenizeParagraphWords(paragraph);
  const words = tokens.filter((t) => t.isWord);
  if (words.length === 0 || durationSec <= 0) return [];

  const envelope = wavBytes
    ? analyzeWavSpeechEnvelope(wavBytes, durationSec)
    : {
        speechStartSec: 0,
        speechEndSec: durationSec,
        silenceMidpointsSec: [],
      };

  const weights = words.map((w) => estimateWordSpeechWeight(w.text, w.isArabic));
  const totalWeight = weights.reduce(
    (sum, item, idx) =>
      sum + item.speakWeight + (idx < weights.length - 1 ? item.pauseWeight : 0),
    0
  );

  const activeSpan = Math.max(0.1, envelope.speechEndSec - envelope.speechStartSec);

  // Compute initial proportional timeline over the active speech window
  const rawEnds: number[] = [];
  const rawStarts: number[] = [];
  let acc = 0;

  for (let i = 0; i < words.length; i++) {
    const startSec = envelope.speechStartSec + (acc / totalWeight) * activeSpan;
    acc += weights[i].speakWeight;
    const endSec = envelope.speechStartSec + (acc / totalWeight) * activeSpan;
    rawStarts.push(startSec);
    rawEnds.push(endSec);
    if (i < words.length - 1) {
      acc += weights[i].pauseWeight;
    }
  }

  // Gently warp sentence break anchors onto nearby detected WAV silence valleys
  const sentenceBreakIndices: number[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    if (/[.!?؟…۝]["”’'»﴾)\]]*$/.test(words[i].text)) {
      sentenceBreakIndices.push(i);
    }
  }

  if (
    sentenceBreakIndices.length > 0 &&
    envelope.silenceMidpointsSec.length > 0
  ) {
    const anchors: Array<{ wordIdx: number; targetSec: number }> = [];
    let lastTarget = envelope.speechStartSec;

    for (const wIdx of sentenceBreakIndices) {
      const estMid = (rawEnds[wIdx] + rawStarts[wIdx + 1]) / 2;
      // Search for a detected silence valley within +-1.35s of estimated sentence break
      let bestValley: number | null = null;
      let bestDist = 1.35;
      for (const valley of envelope.silenceMidpointsSec) {
        if (valley <= lastTarget + 0.2 || valley >= envelope.speechEndSec - 0.15) {
          continue;
        }
        const dist = Math.abs(valley - estMid);
        if (dist < bestDist) {
          bestDist = dist;
          bestValley = valley;
        }
      }
      if (bestValley !== null) {
        anchors.push({ wordIdx: wIdx, targetSec: bestValley });
        lastTarget = bestValley;
      }
    }

    if (anchors.length > 0) {
      // Piece-wise rescale each sentence span between matched silence anchors
      const spans: Array<{
        startWord: number;
        endWord: number;
        tStart: number;
        tEnd: number;
      }> = [];

      let prevWord = 0;
      let prevTime = envelope.speechStartSec;
      for (const anchor of anchors) {
        spans.push({
          startWord: prevWord,
          endWord: anchor.wordIdx,
          tStart: prevTime,
          tEnd: anchor.targetSec,
        });
        prevWord = anchor.wordIdx + 1;
        prevTime = anchor.targetSec;
      }
      spans.push({
        startWord: prevWord,
        endWord: words.length - 1,
        tStart: prevTime,
        tEnd: envelope.speechEndSec,
      });

      const refined: WordTimingEntry[] = [];
      for (const span of spans) {
        let spanWeight = 0;
        for (let i = span.startWord; i <= span.endWord; i++) {
          spanWeight +=
            weights[i].speakWeight +
            (i < span.endWord ? weights[i].pauseWeight : 0);
        }
        const spanDur = Math.max(0.05, span.tEnd - span.tStart);
        let cursor = 0;
        for (let i = span.startWord; i <= span.endWord; i++) {
          const s = span.tStart + (cursor / spanWeight) * spanDur;
          cursor += weights[i].speakWeight;
          const e = span.tStart + (cursor / spanWeight) * spanDur;
          refined.push({
            wordIndex: words[i].wordIndex,
            startSec: s,
            endSec: e,
          });
          if (i < span.endWord) cursor += weights[i].pauseWeight;
        }
      }
      return refined;
    }
  }

  return words.map((w, i) => ({
    wordIndex: w.wordIndex,
    startSec: rawStarts[i],
    endSec: rawEnds[i],
  }));
}

/**
 * Finds the active word index at a given playback timestamp using binary search.
 */
export function findWordIndexAtTime(
  timings: WordTimingEntry[],
  timeSec: number
): number {
  if (timings.length === 0) return -1;
  if (timeSec < timings[0].startSec) return 0;

  let lo = 0;
  let hi = timings.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const item = timings[mid];
    if (timeSec < item.startSec) {
      hi = mid - 1;
    } else if (timeSec > item.endSec) {
      lo = mid + 1;
    } else {
      return item.wordIndex;
    }
  }

  // During inter-word pauses, keep highlighting the word just completed or next imminent word
  const clamped = Math.max(0, Math.min(timings.length - 1, hi));
  return timings[clamped].wordIndex;
}

/**
 * Maps a character index (from SpeechSynthesisEvent.charIndex) to the corresponding wordIndex.
 */
export function findWordIndexAtCharOffset(
  tokens: WordToken[],
  charOffset: number
): number {
  let fallbackWord = 0;
  for (const t of tokens) {
    if (!t.isWord) continue;
    if (charOffset >= t.charStart && charOffset < t.charEnd) {
      return t.wordIndex;
    }
    if (t.charStart <= charOffset) {
      fallbackWord = t.wordIndex;
    } else {
      break;
    }
  }
  return fallbackWord;
}
