import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export const GEMINI_KEY_STORAGE = "seslisayfa.gemini_api_key.v1";
export const OPEN_API_KEY_MODAL_EVENT = "seslisayfa:open-api-key-modal";

const VALID_VOICES = new Set(["Kore", "Charon", "Zephyr", "Fenrir", "Puck"]);
const TTS_MODELS = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
] as const;

const modelCooldownUntil = new Map<string, number>();

export function getStoredGeminiApiKey(): string {
  try {
    return (window.localStorage.getItem(GEMINI_KEY_STORAGE) || "").trim();
  } catch {
    return "";
  }
}

export function setStoredGeminiApiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      window.localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
    window.dispatchEvent(new Event("storage"));
  } catch {
    // Ignore storage errors
  }
}

export function requestOpenApiKeyModal(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_API_KEY_MODAL_EVENT));
  }
}

function isQuotaExhaustedError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes("RESOURCE_EXHAUSTED") ||
    raw.includes("429") ||
    raw.includes("Quota exceeded")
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

function isPredominantlyArabicText(text: string): boolean {
  const arabicMatches = text.match(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g
  );
  const latinMatches = text.match(/[A-Za-zÇĞİÖŞÜçğıöşüÂÎÛâîû]/g);
  const arabicCount = arabicMatches?.length ?? 0;
  const latinCount = latinMatches?.length ?? 0;
  return arabicCount > 0 && arabicCount >= latinCount;
}

function detectPunctuationAndLexicalCues(text: string) {
  const cues: string[] = [];
  const instructionParts: string[] = [];

  if (/!/.test(text)) {
    cues.push("Ünlem vurgusu");
    instructionParts.push(
      "deliver exclamation sentences with heightened emotional conviction and expressive emphasis"
    );
  }
  if (/[?؟]/.test(text)) {
    cues.push("Soru tonlaması");
    instructionParts.push(
      "use natural curious or contemplative rising intonation on questions"
    );
  }
  if (/(?:\.{3}|…)/.test(text)) {
    cues.push("Üç nokta duraksaması");
    instructionParts.push(
      "linger softly with thoughtful trailing pauses on ellipses"
    );
  }
  if (/[“”"«»]|(?:^|\s)[—–-]\s+/.test(text)) {
    cues.push("Diyalog geçişi");
    instructionParts.push(
      "subtly distinguish spoken dialogue lines with an intimate, alive shift in cadence"
    );
  }
  if (/[—–:;؛]/.test(text)) {
    cues.push("Cümle içi es");
    instructionParts.push(
      "honor colons, semicolons, and dashes with clean breath pauses"
    );
  }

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

async function analyzeEmotionalProsodyClient(
  ai: GoogleGenAI,
  text: string,
  prevContext: string,
  chapterTitle: string,
  baseStyle: string
) {
  const local = detectPunctuationAndLexicalCues(text);
  const fallbackPlan = {
    emotionLabel: local.fallbackEmotion,
    intensity: local.fallbackIntensity,
    pacingCue: local.fallbackPacing,
    punctuationCues: local.cues,
    ttsDirection:
      local.instructionParts.length > 0
        ? `${baseStyle}. Emotional mood: ${local.fallbackEmotion}. Punctuation prosody: ${local.instructionParts.join("; ")}.`
        : `${baseStyle}. Emotional mood: ${local.fallbackEmotion}, natural expressive cadence.`,
  };

  if (isModelInCooldown("gemini-4-hydrogen")) {
    return fallbackPlan;
  }

  const isArabicParagraph = isPredominantlyArabicText(text);

  try {
    const prompt = [
      chapterTitle ? `Bölüm: ${chapterTitle}` : "",
      prevContext ? `Önceki paragraf bağlamı: ${prevContext.slice(-450)}` : "",
      `Seslendirilecek aktif paragraf:\n"""\n${text}\n"""`,
      isArabicParagraph
        ? "Görev: Bu Arapça edebi/klasik paragrafın duygusal bağlamını ve noktalama işaretlerini (!, ؟, ..., ،, ؛, «» tırnak içi diyaloglar) analiz et. Fasih Arapça (Fusha) konuşan erkek sesli kitap anlatıcısının bu paragrafı hangi duygu, tempo ve noktalama vurgusuyla okuması gerektiğini belirle."
        : "Görev: Bu Türkçe edebi paragrafın duygusal bağlamını ve noktalama işaretlerini (!, ?, ..., —, :, tırnak içi diyaloglar) analiz et. Erkek sesli kitap anlatıcısının bu paragrafı hangi duygu, tempo ve noktalama vurgusuyla okuması gerektiğini belirle.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const analysisPromise = ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            emotionLabel: { type: Type.STRING },
            intensity: { type: Type.STRING },
            pacingCue: { type: Type.STRING },
            ttsDirection: { type: Type.STRING },
          },
          required: ["emotionLabel", "intensity", "pacingCue", "ttsDirection"],
        },
      },
    });

    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), 3800)
    );

    const response = await Promise.race([analysisPromise, timeoutPromise]);
    if (!response || !response.text) {
      return fallbackPlan;
    }

    const parsed = JSON.parse(response.text.trim()) as {
      emotionLabel?: string;
      intensity?: string;
      pacingCue?: string;
      ttsDirection?: string;
    };

    const validIntensity: "hafif" | "dengeli" | "güçlü" =
      parsed.intensity === "hafif" || parsed.intensity === "güçlü"
        ? parsed.intensity
        : "dengeli";

    const punctuationSuffix =
      local.instructionParts.length > 0
        ? ` Punctuation cues: ${local.instructionParts.join("; ")}.`
        : "";

    return {
      emotionLabel: parsed.emotionLabel?.trim() || fallbackPlan.emotionLabel,
      intensity: validIntensity,
      pacingCue: parsed.pacingCue?.trim() || fallbackPlan.pacingCue,
      punctuationCues: local.cues,
      ttsDirection: `${baseStyle}. ${parsed.ttsDirection?.trim() || ""}${punctuationSuffix}`.slice(
        0,
        460
      ),
    };
  } catch (err) {
    if (isQuotaExhaustedError(err)) {
      const retrySec = parseRetryDelaySeconds(err);
      modelCooldownUntil.set("gemini-4-hydrogen", Date.now() + retrySec * 1000);
    }
    return fallbackPlan;
  }
}

function parsePlainExtractedText(raw: string, fallbackTitle: string) {
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  let title = fallbackTitle;
  let author = "Kişisel Arşiv";
  let body = normalized;

  const titleMatch = normalized.match(/^BAŞLIK:\s*(.+)$/im);
  if (titleMatch?.[1]?.trim()) title = titleMatch[1].trim();
  const authorMatch = normalized.match(/^YAZAR:\s*(.+)$/im);
  if (authorMatch?.[1]?.trim()) author = authorMatch[1].trim();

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

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function handleClientTts(body: Record<string, unknown>): Promise<Response> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    requestOpenApiKeyModal();
    return jsonResponse(
      {
        error:
          "Stüdyo Sesi için sağ üstteki 'API Anahtarı' butonundan Gemini API anahtarınızı girin.",
      },
      401
    );
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return jsonResponse({ error: "Okunacak metin boş olamaz." }, 400);
  }

  const voiceName = typeof body.voiceName === "string" ? body.voiceName : "Charon";
  const safeVoice = VALID_VOICES.has(voiceName) ? voiceName : "Charon";
  const arabicAware = body.arabicAware !== false;
  const emotionalProsody = body.emotionalProsody !== false;
  const prevContext =
    typeof body.prevContext === "string" ? body.prevContext.trim().slice(-500) : "";
  const chapterTitle =
    typeof body.chapterTitle === "string" ? body.chapterTitle.trim().slice(0, 120) : "";
  const rawStyle =
    typeof body.style === "string" && body.style.trim()
      ? body.style.trim().slice(0, 220)
      : "";

  const predominantlyArabic = isPredominantlyArabicText(text);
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

  const ai = new GoogleGenAI({ apiKey });
  const ttsAi = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });

  let prosody: {
    emotionLabel: string;
    intensity: "hafif" | "dengeli" | "güçlü";
    pacingCue: string;
    punctuationCues: string[];
  } | null = null;
  let finalStyle = baseStyle;

  if (emotionalProsody) {
    const plan = await analyzeEmotionalProsodyClient(
      ai,
      text,
      prevContext,
      chapterTitle,
      baseStyle
    );
    finalStyle = plan.ttsDirection;
    prosody = {
      emotionLabel: plan.emotionLabel,
      intensity: plan.intensity,
      pacingCue: plan.pacingCue,
      punctuationCues: plan.punctuationCues,
    };
  }

  const containsArabicScript =
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
      text
    );
  const containsArabicLoanOrCircumflex =
    /[âîûÂÎÛ]|(?:inşallah|maşallah|bismillah|elhamdülillah|sübhanallah|estağfirullah|aleyhisselam|sallallahu|radıyallahu|rahmetullahi|celle\s+celaluhu|esselamu|selamün|kur['’]?an|tevekkül|hakikat|kâinat|duâ|ilm-i|ehli\s+sünnet|hadis-i|âyet)/i.test(
      text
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

  let audioBase64: string | undefined;
  let hitQuotaOnAllModels = true;

  for (const model of TTS_MODELS) {
    if (isModelInCooldown(model)) continue;
    try {
      const response = await ttsAi.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              {
                text,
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
      });

      audioBase64 =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      hitQuotaOnAllModels = false;
      if (audioBase64) break;
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (
        raw.includes("API_KEY_INVALID") ||
        raw.includes("PERMISSION_DENIED") ||
        raw.includes("403")
      ) {
        requestOpenApiKeyModal();
        return jsonResponse(
          { error: "API anahtarı geçersiz veya yetkisiz. Lütfen kontrol edin." },
          403
        );
      }
      if (isQuotaExhaustedError(err)) {
        const retrySec = parseRetryDelaySeconds(err);
        modelCooldownUntil.set(model, Date.now() + retrySec * 1000);
        continue;
      }
      return jsonResponse(
        { error: `Stüdyo seslendirme hatası: ${raw.slice(0, 160)}` },
        500
      );
    }
  }

  if (!audioBase64 && hitQuotaOnAllModels) {
    return jsonResponse({
      audioBase64: null,
      mimeType: "audio/wav",
      prosody,
      fallbackToBrowser: true,
      notice:
        "Stüdyo Sesi ücretsiz kullanım kotasına ulaştı; duygusal tonlama korunarak Tarayıcı Sesi ile devam ediliyor.",
    });
  }

  if (!audioBase64) {
    return jsonResponse(
      { error: "Ses dosyası oluşturulamadı. Lütfen tekrar deneyin." },
      502
    );
  }

  return jsonResponse({
    audioBase64,
    mimeType: "audio/wav",
    prosody,
  });
}

async function handleClientExtractText(
  body: Record<string, unknown>
): Promise<Response> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    requestOpenApiKeyModal();
    return jsonResponse(
      {
        error:
          "Görselden metin okumak için sağ üstteki 'API Anahtarı' butonundan Gemini API anahtarınızı girin.",
      },
      401
    );
  }

  const fileBase64 = typeof body.fileBase64 === "string" ? body.fileBase64 : "";
  const mimeType = typeof body.mimeType === "string" ? body.mimeType : "";
  const fileName = typeof body.fileName === "string" ? body.fileName : "";

  if (!fileBase64 || !mimeType) {
    return jsonResponse({ error: "Dosya içeriği veya türü eksik." }, 400);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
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
    });

    const fallbackTitle = fileName
      ? fileName.replace(/\.[^.]+$/, "")
      : "Aktarılan Kitap";
    const parsed = parsePlainExtractedText(
      (response.text ?? "").trim(),
      fallbackTitle
    );

    if (parsed.chapters.length === 0) {
      return jsonResponse(
        { error: "Bu görselde okunabilir metin bulunamadı." },
        422
      );
    }

    return jsonResponse(parsed);
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    return jsonResponse(
      { error: `Metin okuma hatası: ${raw.slice(0, 160)}` },
      500
    );
  }
}

let installed = false;

export function installClientApiInterceptor(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr =
      typeof input === "string"
        ? input
        : input instanceof URL
        ? input.href
        : input.url;

    const isTts = urlStr.endsWith("/api/tts") || urlStr.includes("/api/tts?");
    const isExtract =
      urlStr.endsWith("/api/extract-text") ||
      urlStr.includes("/api/extract-text?");

    if (!isTts && !isExtract) {
      return originalFetch(input, init);
    }

    let parsedBody: Record<string, unknown> = {};
    if (init?.body && typeof init.body === "string") {
      try {
        parsedBody = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        parsedBody = {};
      }
    }

    if (isTts) {
      return handleClientTts(parsedBody);
    }
    return handleClientExtractText(parsedBody);
  };
}