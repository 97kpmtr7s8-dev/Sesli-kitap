import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const VALID_VOICES = new Set(["Charon", "Fenrir", "Puck"]);
const VALID_OCR_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

// Shared module-scope Gemini clients (server-side only)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// Dedicated v1beta client for Gemini 3.8 TTS (speechMetadata / speechConfig)
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
] as const;

interface CachedServerTts {
  audioBase64: string;
  prosody: {
    emotionLabel: string;
    intensity: "hafif" | "dengeli" | "güçlü";
    pacingCue: string;
    punctuationCues: string[];
  } | null;
}

const MAX_TTS_CACHE_ENTRIES = 60;
const ttsAudioCache = new Map<string, CachedServerTts>();
const MAX_OCR_CACHE_ENTRIES = 30;
const ocrResultCache = new Map<
  string,
  { title: string; author: string; chapters: Array<{ title: string; paragraphs: string[] }> }
>();
const modelCooldownUntil = new Map<string, number>();

function isQuotaExhaustedError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes("RESOURCE_EXHAUSTED") ||
    raw.includes("429") ||
    /too many requests/i.test(raw) ||
    /quota/i.test(raw)
  );
}

function parseRetryDelaySeconds(err: unknown): number {
  const raw = err instanceof Error ? err.message : String(err);
  const retryDelayMatch = raw.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (retryDelayMatch?.[1]) {
    return Math.max(15, Number(retryDelayMatch[1]));
  }
  const humanMatch = raw.match(
    /Please retry in (?:(\d+)h)?(?:(\d+)m)?(\d+)(?:\.\d+)?s/i
  );
  if (humanMatch) {
    const h = Number(humanMatch[1] || 0);
    const m = Number(humanMatch[2] || 0);
    const s = Number(humanMatch[3] || 0);
    return Math.max(15, h * 3600 + m * 60 + s);
  }
  if (/PerDay/i.test(raw)) {
    return 3600;
  }
  return 65;
}

function isModelInCooldown(model: string): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

function getSoonestRetryAfterSec(models: readonly string[]): number {
  const now = Date.now();
  let soonestMs = Infinity;
  for (const model of models) {
    const until = modelCooldownUntil.get(model);
    if (until && until > now) {
      soonestMs = Math.min(soonestMs, until - now);
    }
  }
  return Number.isFinite(soonestMs) ? Math.max(1, Math.ceil(soonestMs / 1000)) : 60;
}

function getCachedTts(key: string): CachedServerTts | undefined {
  const hit = ttsAudioCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU order
  ttsAudioCache.delete(key);
  ttsAudioCache.set(key, hit);
  return hit;
}

function setCachedTts(key: string, value: CachedServerTts): void {
  if (ttsAudioCache.has(key)) {
    ttsAudioCache.delete(key);
  } else if (ttsAudioCache.size >= MAX_TTS_CACHE_ENTRIES) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey !== undefined) {
      ttsAudioCache.delete(oldestKey);
    }
  }
  ttsAudioCache.set(key, value);
}

function getCachedOcr(key: string) {
  const hit = ocrResultCache.get(key);
  if (!hit) return undefined;
  ocrResultCache.delete(key);
  ocrResultCache.set(key, hit);
  return hit;
}

function setCachedOcr(
  key: string,
  value: { title: string; author: string; chapters: Array<{ title: string; paragraphs: string[] }> }
): void {
  if (ocrResultCache.has(key)) {
    ocrResultCache.delete(key);
  } else if (ocrResultCache.size >= MAX_OCR_CACHE_ENTRIES) {
    const oldestKey = ocrResultCache.keys().next().value;
    if (oldestKey !== undefined) {
      ocrResultCache.delete(oldestKey);
    }
  }
  ocrResultCache.set(key, value);
}

function formatGeminiError(
  err: unknown,
  context: "tts" | "extract" = "tts"
): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const serviceLabel =
    context === "extract" ? "Metin okuma servisi" : "Seslendirme servisi";

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message:
        context === "extract"
          ? "Görselden metin okuma için API anahtarı yapılandırılmamış."
          : "Stüdyo seslendirme servisi için API anahtarı yapılandırılmamış. Tarayıcı sesini kullanabilirsiniz.",
    };
  }
  if (
    raw.includes("PERMISSION_DENIED") ||
    raw.includes("API_KEY_INVALID") ||
    raw.includes("403")
  ) {
    return {
      status: 403,
      message:
        "API anahtarı doğrulanamadı. Lütfen Ayarlar > Sırlar (Settings > Secrets) bölümünden anahtarınızı kontrol edin.",
    };
  }
  if (isQuotaExhaustedError(err)) {
    return {
      status: 429,
      message:
        context === "extract"
          ? "Metin okuma isteği kota sınırına ulaştı. Birkaç saniye sonra tekrar deneyin."
          : "Seslendirme isteği kota sınırına ulaştı. Birkaç saniye sonra tekrar deneyebilir veya Tarayıcı Sesi moduna geçebilirsiniz.",
    };
  }
  return {
    status: 500,
    message: `${serviceLabel} geçici bir hata verdi: ${raw.slice(0, 180)}`,
  };
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Never immediately retry 429 / RESOURCE_EXHAUSTED quota errors
      if (isQuotaExhaustedError(err)) {
        throw err;
      }
      const retryable =
        msg.includes("500") ||
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("DEADLINE_EXCEEDED");
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
    }
  }
  throw lastError;
}

function parsePlainExtractedText(raw: string, fallbackTitle: string) {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  let title = fallbackTitle;
  let author = "Kişisel Arşiv";
  let body = normalized;

  const titleMatch = normalized.match(/^BAŞLIK:\s*(.+)$/im);
  if (titleMatch?.[1]?.trim()) {
    title = titleMatch[1].trim();
  }
  const authorMatch = normalized.match(/^YAZAR:\s*(.+)$/im);
  if (authorMatch?.[1]?.trim()) {
    author = authorMatch[1].trim();
  }
  const bodyIdx = normalized.search(/^METİN:\s*$/im);
  if (bodyIdx >= 0) {
    body = normalized.slice(bodyIdx).replace(/^METİN:\s*\n?/i, "").trim();
  } else {
    body = normalized
      .replace(/^BAŞLIK:.*$/gim, "")
      .replace(/^YAZAR:.*$/gim, "")
      .trim();
  }

  const paragraphs = body
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\n+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  return {
    title,
    author,
    chapters:
      paragraphs.length > 0
        ? [{ title: "01. Sayfa Metni", paragraphs }]
        : [],
  };
}

interface ProsodyPlan {
  emotionLabel: string;
  intensity: "hafif" | "dengeli" | "güçlü";
  pacingCue: string;
  punctuationCues: string[];
  ttsDirection: string;
}

function isPredominantlyArabicText(text: string): boolean {
  const arabicMatches = text.match(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g
  );
  const latinMatches = text.match(/[A-Za-zÇĞİÖŞÜçğıöşüÂÎÛâîû]/g);
  const arabicCount = arabicMatches?.length ?? 0;
  const latinCount = latinMatches?.length ?? 0;
  return arabicCount > 0 && arabicCount >= latinCount;
}

function detectPunctuationAndLexicalCues(text: string): {
  cues: string[];
  instructionParts: string[];
  fallbackEmotion: string;
  fallbackIntensity: "hafif" | "dengeli" | "güçlü";
  fallbackPacing: string;
} {
  const cues: string[] = [];
  const instructionParts: string[] = [];

  const hasExclamation = /!/.test(text);
  const hasQuestion = /[?؟]/.test(text);
  const hasEllipsis = /(?:\.{3}|…)/.test(text);
  const hasDialogue = /[“”"«»]|(?:^|\s)[—–-]\s+/.test(text);
  const hasDashOrColon = /[—–:;؛]/.test(text);

  if (hasExclamation) {
    cues.push("Ünlem vurgusu");
    instructionParts.push(
      "deliver exclamation sentences with heightened emotional conviction and expressive emphasis"
    );
  }
  if (hasQuestion) {
    cues.push("Soru tonlaması");
    instructionParts.push(
      "use natural curious or contemplative rising intonation on questions"
    );
  }
  if (hasEllipsis) {
    cues.push("Üç nokta duraksaması");
    instructionParts.push(
      "linger softly with thoughtful trailing pauses on ellipses"
    );
  }
  if (hasDialogue) {
    cues.push("Diyalog geçişi");
    instructionParts.push(
      "subtly distinguish spoken dialogue lines with an intimate, alive shift in cadence"
    );
  }
  if (hasDashOrColon) {
    cues.push("Cümle içi es");
    instructionParts.push(
      "honor colons, semicolons, and dashes with clean breath pauses"
    );
  }

  // Deterministic Turkish & Arabic literary sentiment fallback
  let fallbackEmotion = "Dengeli ve Akıcı Anlatım";
  let fallbackIntensity: "hafif" | "dengeli" | "güçlü" = "dengeli";
  let fallbackPacing = "Doğal edebi akış";

  if (
    /(hüzün|pişman|ağla|hıçkır|kırgın|yalnız|sessiz|gölge|solgun|öksüz|keder|حزن|بكاء|دموع|ألم|وداع|وحدة|غربة|أسى|فراق)/i.test(
      text
    )
  ) {
    fallbackEmotion = "Hüzünlü ve İçli";
    fallbackPacing = "Yavaş, yumuşak duraksamalarla";
  } else if (
    /(korku|ürper|titrey|öfke|bağır|tehlike|karanlık|bunal|çözül|خوف|غضب|خطر|عاصفة|ظلام|صرخ|قتال|ثورة)/i.test(
      text
    )
  ) {
    fallbackEmotion = "Gergin ve Dramatik";
    fallbackIntensity = "güçlü";
    fallbackPacing = "Vurgulu, gerilimli ritimle";
  } else if (
    /(sevinç|güneş|bahçe|sabah|zevk|parıl|gülümse|huzur|sıcak|şefkat|فرح|نور|سلام|رحمة|محبة|صباح|شمس|ابتسم|سكينة|أمل)/i.test(
      text
    )
  ) {
    fallbackEmotion = "Sıcak ve Huzurlu";
    fallbackPacing = "Ferah ve yumuşak akışla";
  } else if (
    /(düşün|felsefe|hayat|zaman|hafıza|özgürlük|hakikat|soru|acaba|حكمة|تفكر|حقيقة|علم|معرفة|زمن|حياة|تأمل|فلسفة)/i.test(
      text
    )
  ) {
    fallbackEmotion = "Düşünceli ve Felsefi";
    fallbackPacing = "Ağırbaşlı ve tane tane";
  }

  return {
    cues,
    instructionParts,
    fallbackEmotion,
    fallbackIntensity,
    fallbackPacing,
  };
}

/**
 * Builds rich audiobook prosody and voice-acting directions locally in zero API calls
 * so TTS completes in a single Gemini API request with natural emotional intonation.
 */
function buildSingleRequestProsodyPlan(
  text: string,
  baseStyle: string,
  isArabicBlock: boolean
): ProsodyPlan {
  const local = detectPunctuationAndLexicalCues(text);
  const languageActorCue = isArabicBlock
    ? "Perform as a seasoned male Classical Arabic (Fusha) audiobook narrator: naturally mirror the emotional context of each passage, vary warmth and cadence between narration and dialogue, and pause organically at punctuation and paragraph breaks."
    : "Perform as a seasoned male Turkish literary audiobook narrator: naturally mirror the emotional context of each passage, vary warmth and cadence between narration and dialogue, and pause organically at punctuation and paragraph breaks.";

  const punctuationSegment =
    local.instructionParts.length > 0
      ? ` Punctuation prosody: ${local.instructionParts.join("; ")}.`
      : "";

  return {
    emotionLabel: local.fallbackEmotion,
    intensity: local.fallbackIntensity,
    pacingCue: local.fallbackPacing,
    punctuationCues: local.cues,
    ttsDirection: `${baseStyle}. ${languageActorCue} Dominant mood: ${local.fallbackEmotion} (${local.fallbackPacing}).${punctuationSegment}`.slice(
      0,
      540
    ),
  };
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: "30mb" }));

  // Return clean JSON error if request payload exceeds size limit or JSON is malformed
  app.use(
    (
      err: { type?: string; status?: number },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err?.type === "entity.too.large" || err?.status === 413) {
        res.status(413).json({
          error:
            "Yüklenen dosya boyutu sunucu sınırını aşıyor. Daha küçük bir görsel veya PDF deneyin.",
        });
        return;
      }
      if (err?.type === "entity.parse.failed") {
        res.status(400).json({ error: "Gönderilen veri okunamadı." });
        return;
      }
      next(err);
    }
  );

  // Studio TTS narration endpoint using gemini-3.8-flash-lite-tts (returns complete WAV base64 + prosody analysis)
  app.post("/api/tts", async (req, res) => {
    try {
      const {
        text,
        voiceName = "Charon",
        style,
        arabicAware = true,
        emotionalProsody = true,
      } = req.body ?? {};

      if (typeof text !== "string" || !text.trim()) {
        res.status(400).json({ error: "Okunacak metin boş olamaz." });
        return;
      }

      const trimmedText = text.trim();
      if (trimmedText.length > 4000) {
        res.status(400).json({
          error:
            "Tek seferde okunacak metin bloğu en fazla 4000 karakter olabilir.",
        });
        return;
      }

      const safeVoice = VALID_VOICES.has(voiceName) ? voiceName : "Charon";
      const predominantlyArabic = isPredominantlyArabicText(trimmedText);
      const rawStyle =
        typeof style === "string" && style.trim()
          ? style.trim().slice(0, 220)
          : "";

      const baseStyle = predominantlyArabic
        ? rawStyle
          ? rawStyle
              .replace(/Turkish/gi, "Classical Arabic (Fusha)")
              .concat(
                ". Native eloquent male Classical Arabic (Fusha) audiobook narrator with crystal-clear makharij, accurate diacritics (harakat), and natural vowel elongation (madd)"
              )
              .slice(0, 280)
          : "Warm, deep, resonant male Classical Arabic (Fusha) literary audiobook narrator with crystal-clear makharij, accurate diacritics, and unhurried eloquent pacing"
        : rawStyle ||
          "Warm, deep, natural male Turkish literary audiobook narrator with clear diction and unhurried pacing";

      const cacheKey = `male-v2|${safeVoice}|${baseStyle}|ar:${arabicAware ? "1" : "0"}|em:${
        emotionalProsody ? "1" : "0"
      }|${trimmedText}`;
      const cached = getCachedTts(cacheKey);
      if (cached) {
        res.json({
          audioBase64: cached.audioBase64,
          mimeType: "audio/wav",
          prosody: cached.prosody,
          cached: true,
        });
        return;
      }

      let prosody: {
        emotionLabel: string;
        intensity: "hafif" | "dengeli" | "güçlü";
        pacingCue: string;
        punctuationCues: string[];
      } | null = null;

      let finalStyle = baseStyle;

      if (emotionalProsody) {
        const plan = buildSingleRequestProsodyPlan(
          trimmedText,
          baseStyle,
          predominantlyArabic
        );
        finalStyle = plan.ttsDirection;
        prosody = {
          emotionLabel: plan.emotionLabel,
          intensity: plan.intensity,
          pacingCue: plan.pacingCue,
          punctuationCues: plan.punctuationCues,
        };
      }

      // If API key is missing, immediately hand off to browser TTS with prosody intact
      if (!process.env.GEMINI_API_KEY) {
        res.json({
          audioBase64: null,
          mimeType: "audio/wav",
          prosody,
          fallbackToBrowser: true,
          fallbackReason: "missing_key",
          notice:
            "Stüdyo Sesi yapılandırılmamış; duygusal tonlama korunarak Tarayıcı Sesi ile okunuyor.",
        });
        return;
      }

      const containsArabicScript =
        /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
          trimmedText
        );
      const containsArabicLoanOrCircumflex =
        /[âîûÂÎÛ]|(?:inşallah|maşallah|bismillah|elhamdülillah|sübhanallah|estağfirullah|aleyhisselam|sallallahu|radıyallahu|rahmetullahi|celle\s+celaluhu|esselamu|selamün|kur['’]?an|tevekkül|hakikat|kâinat|duâ|ilm-i|ehli\s+sünnet|hadis-i|âyet)/i.test(
          trimmedText
        );

      if (predominantlyArabic) {
        finalStyle = `${finalStyle} Read strictly in fluent, authentic Classical/Modern Standard Arabic (Fusha) with accurate i'rab, crisp makharij, proper vowel elongation (madd), and natural pauses on Arabic punctuation (، ؛ ؟ .).`;
      } else if (arabicAware) {
        if (containsArabicScript) {
          finalStyle = `${finalStyle} Bilingual Turkish and Classical Arabic (Fusha) pronunciation: read Arabic script words, verses, and phrases with authentic, respectful Classical Arabic phonetics, accurate makharij, proper elongated vowels (madd), and smooth natural transitions with Turkish.`;
        } else if (containsArabicLoanOrCircumflex) {
          finalStyle = `${finalStyle} Pay careful attention to Arabic-origin words, religious expressions, and Turkish circumflex elongations (â, î, û) with authentic, refined classical Turkish and Arabic pronunciation.`;
        } else {
          finalStyle = `${finalStyle} Pronounce any Arabic words, Arabic-origin loanwords, and elongated vowels (â, î, û) accurately and naturally.`;
        }
      }

      // Lock adult male baritone voice consistency and natural paragraph breathing across the 3500-char block
      finalStyle = `${finalStyle} Honor paragraph breaks with brief, unhurried breath pauses. Strictly maintain a deep, warm adult male baritone voice throughout the entire reading — never switch to a female voice.`;

      let audioBase64: string | undefined;
      let hitQuotaOnAllModels = true;

      for (const model of TTS_MODELS) {
        if (isModelInCooldown(model)) {
          continue;
        }
        try {
          const response = await withRetry(() =>
            ttsAi.models.generateContent({
              model,
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      text: trimmedText,
                      speechMetadata: {
                        style: finalStyle,
                      },
                    },
                  ],
                },
              ],
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: safeVoice },
                  },
                },
              },
            })
          );

          audioBase64 =
            response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          hitQuotaOnAllModels = false;
          if (audioBase64) {
            break;
          }
        } catch (modelErr) {
          if (isQuotaExhaustedError(modelErr)) {
            const retrySec = parseRetryDelaySeconds(modelErr);
            modelCooldownUntil.set(model, Date.now() + retrySec * 1000);
            console.warn(
              `[/api/tts] ${model} quota reached; cooling down for ${retrySec}s.`
            );
            continue;
          }
          throw modelErr;
        }
      }

      if (!audioBase64 && hitQuotaOnAllModels) {
        const retryAfterSec = getSoonestRetryAfterSec(TTS_MODELS);
        res.json({
          audioBase64: null,
          mimeType: "audio/wav",
          prosody,
          fallbackToBrowser: true,
          fallbackReason: "quota",
          retryAfterSec,
          notice:
            "Stüdyo Sesi ücretsiz kullanım kotasına ulaştı; duygusal tonlama korunarak Tarayıcı Sesi ile kesintisiz devam ediliyor.",
        });
        return;
      }

      if (!audioBase64) {
        res.status(502).json({
          error: "Ses dosyası oluşturulamadı. Lütfen tekrar deneyin.",
        });
        return;
      }

      setCachedTts(cacheKey, { audioBase64, prosody });

      res.json({
        audioBase64,
        mimeType: "audio/wav",
        prosody,
      });
    } catch (err) {
      if (isQuotaExhaustedError(err)) {
        const retryAfterSec = parseRetryDelaySeconds(err);
        res.json({
          audioBase64: null,
          mimeType: "audio/wav",
          prosody: null,
          fallbackToBrowser: true,
          fallbackReason: "quota",
          retryAfterSec,
          notice:
            "Stüdyo Sesi ücretsiz kullanım kotasına ulaştı; Tarayıcı Sesi ile kesintisiz devam ediliyor.",
        });
        return;
      }
      console.error("[/api/tts] Error:", err);
      const { status, message } = formatGeminiError(err, "tts");
      res.status(status).json({ error: message });
    }
  });

  // Extract clean readable book text from photographed book pages or batched scanned PDF pages (1 API call per batch)
  app.post("/api/extract-text", async (req, res) => {
    try {
      const { fileBase64, mimeType, fileName, pages } = req.body ?? {};

      const isBatchRequest = Array.isArray(pages) && pages.length > 0;
      const fallbackTitle =
        typeof fileName === "string" && fileName
          ? fileName.replace(/\.[^.]+$/, "")
          : "Aktarılan Kitap";

      if (isBatchRequest) {
        const safePages = pages
          .slice(0, 6)
          .filter(
            (p: unknown): p is { fileBase64: string; mimeType: string; pageNum?: number } =>
              Boolean(
                p &&
                  typeof p === "object" &&
                  typeof (p as { fileBase64?: unknown }).fileBase64 === "string" &&
                  (p as { fileBase64: string }).fileBase64.trim().length > 0 &&
                  typeof (p as { mimeType?: unknown }).mimeType === "string" &&
                  VALID_OCR_MIMES.has((p as { mimeType: string }).mimeType)
              )
          );

        if (safePages.length === 0) {
          res.status(400).json({ error: "Geçerli sayfa görseli bulunamadı." });
          return;
        }

        const hash = crypto.createHash("sha256");
        for (const p of safePages) {
          hash.update(p.mimeType).update(p.fileBase64);
        }
        const ocrCacheKey = `batch-${hash.digest("hex")}`;
        const cachedBatch = getCachedOcr(ocrCacheKey);
        if (cachedBatch) {
          res.json({ ...cachedBatch, cached: true });
          return;
        }

        const parts: Array<
          { inlineData: { mimeType: string; data: string } } | { text: string }
        > = [];
        for (let i = 0; i < safePages.length; i++) {
          const p = safePages[i];
          const labelNum = typeof p.pageNum === "number" ? p.pageNum : i + 1;
          parts.push({ text: `--- SAYFA ${labelNum} ---` });
          parts.push({
            inlineData: {
              mimeType: p.mimeType,
              data: p.fileBase64,
            },
          });
        }
        parts.push({
          text:
            "Yukarıda sırayla verilen kitap sayfalarındaki (Türkçe veya tamamen Arapça olabilir) tüm okunabilir metni eksiksiz çıkar. " +
            "Türkçe metinlerde şapkalı harfleri (â, î, û) ve kesme işaretlerini koru. " +
            "Arapça sayfalarda veya metin içindeki Arapça kelimelerde sağdan sola doğal okuma sırasını, harekeleri (تشكيل) ve Arapça noktalama işaretlerini (، ؛ ؟) koru. " +
            "Satır sonlarındaki tireyle bölünmüş kelimeleri birleştir, sayfa numaralarını ve üst/alt başlıkları atla. " +
            "Yanıtı kesinlikle aşağıdaki düz metin şablonunda ver (ek açıklama veya markdown kodu yazma):\n" +
            "BAŞLIK: <Kitap başlığı>\n" +
            "YAZAR: <Yazar adı, görünmüyorsa Taranmış PDF>\n" +
            "METİN:\n" +
            "Her sayfa için ===SAYFA:<sayfa_no>=== satırıyla başla ve ardından o sayfanın paragraflarını aralarında bir boş satır bırakarak yaz.",
        });

        const response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: { parts },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          })
        );

        const rawOutput = (response.text ?? "").trim();
        const normalized = rawOutput.replace(/\r\n/g, "\n");
        let title = fallbackTitle;
        let author = "Taranmış PDF";
        const titleMatch = normalized.match(/^BAŞLIK:\s*(.+)$/im);
        if (titleMatch?.[1]?.trim()) title = titleMatch[1].trim();
        const authorMatch = normalized.match(/^YAZAR:\s*(.+)$/im);
        if (authorMatch?.[1]?.trim()) author = authorMatch[1].trim();

        const bodyIdx = normalized.search(/^METİN:\s*$/im);
        const body =
          bodyIdx >= 0
            ? normalized.slice(bodyIdx).replace(/^METİN:\s*\n?/i, "").trim()
            : normalized
                .replace(/^BAŞLIK:.*$/gim, "")
                .replace(/^YAZAR:.*$/gim, "")
                .trim();

        const pageSections = body.split(/^===SAYFA:\s*([^=\n]+)===$/im);
        const chapters: Array<{ title: string; paragraphs: string[] }> = [];

        if (pageSections.length >= 3) {
          for (let i = 1; i < pageSections.length; i += 2) {
            const pageLabel = (pageSections[i] || "").trim();
            const sectionBody = (pageSections[i + 1] || "").trim();
            const paragraphs = sectionBody
              .split(/\n\s*\n+/)
              .map((p) => p.replace(/\n+/g, " ").replace(/\s+/g, " ").trim())
              .filter(Boolean);
            if (paragraphs.length > 0) {
              const numeric = Number(pageLabel);
              const padded = Number.isFinite(numeric)
                ? String(numeric).padStart(2, "0")
                : pageLabel;
              chapters.push({
                title: `${padded}. Sayfa ${pageLabel}`,
                paragraphs,
              });
            }
          }
        }

        if (chapters.length === 0) {
          const fallbackParsed = parsePlainExtractedText(rawOutput, fallbackTitle);
          if (fallbackParsed.chapters.length === 0) {
            res.status(422).json({
              error:
                "Bu sayfalarda okunabilir metin bulunamadı. Daha net bir belge deneyin.",
            });
            return;
          }
          setCachedOcr(ocrCacheKey, fallbackParsed);
          res.json(fallbackParsed);
          return;
        }

        const resultPayload = { title, author, chapters };
        setCachedOcr(ocrCacheKey, resultPayload);
        res.json(resultPayload);
        return;
      }

      if (typeof fileBase64 !== "string" || !fileBase64.trim()) {
        res.status(400).json({ error: "Dosya içeriği eksik." });
        return;
      }
      if (typeof mimeType !== "string" || !VALID_OCR_MIMES.has(mimeType)) {
        res.status(400).json({
          error: "Desteklenmeyen dosya türü. Lütfen PDF, JPEG, PNG veya WEBP yükleyin.",
        });
        return;
      }

      const singleCacheKey = `single-${crypto
        .createHash("sha256")
        .update(mimeType)
        .update(fileBase64)
        .digest("hex")}`;
      const cachedSingle = getCachedOcr(singleCacheKey);
      if (cachedSingle) {
        res.json({ ...cachedSingle, cached: true });
        return;
      }

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: fileBase64,
                },
              },
              {
                text:
                  "Bu kitap sayfasındaki veya belgedeki (Türkçe veya tamamen Arapça olabilir) tüm okunabilir metni eksiksiz çıkar. " +
                  "Türkçe metinlerde şapkalı harfleri (â, î, û) ve kesme işaretlerini koru. " +
                  "Arapça sayfalarda veya metin içindeki Arapça kelimelerde, ayetlerde, hadislerde ve dualarda sağdan sola doğal okuma sırasını, harekeleri (تشكيل) ve Arapça noktalama işaretlerini (، ؛ ؟) kesinlikle atlamadan özgün Arapça yazımıyla koru. " +
                  "Satır sonlarındaki tireyle bölünmüş kelimeleri birleştir, sayfa numaralarını ve üst/alt başlıkları atla. " +
                  "Yanıtı kesinlikle aşağıdaki düz metin şablonunda ver (ek açıklama veya markdown kodu yazma):\n" +
                  "BAŞLIK: <Kitap veya sayfa başlığı (belgenin özgün dilinde)>\n" +
                  "YAZAR: <Yazar adı, görünmüyorsa Kişisel Arşiv>\n" +
                  "METİN:\n" +
                  "<Paragrafları aralarında bir boş satır bırakarak yaz>",
              },
            ],
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        })
      );

      const rawOutput = (response.text ?? "").trim();
      const parsed = parsePlainExtractedText(rawOutput, fallbackTitle);

      if (parsed.chapters.length === 0) {
        res.status(422).json({
          error:
            "Bu görselde okunabilir metin bulunamadı. Daha net ve aydınlık bir sayfa fotoğrafı deneyin.",
        });
        return;
      }

      setCachedOcr(singleCacheKey, parsed);
      res.json(parsed);
    } catch (err) {
      console.error("[/api/extract-text] Error:", err);
      const { status, message } = formatGeminiError(err, "extract");
      res.status(status).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Sesli Sayfa sunucusu http://0.0.0.0:${PORT} üzerinde çalışıyor`);
  });
}

createServer().catch((err) => {
  console.error("Sunucu başlatılamadı:", err);
  process.exit(1);
});
