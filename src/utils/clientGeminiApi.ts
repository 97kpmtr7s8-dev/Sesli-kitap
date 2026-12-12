import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export const GEMINI_KEY_STORAGE = "seslisayfa.gemini_api_key.v1";
export const OPEN_API_KEY_MODAL_EVENT = "seslisayfa:open-api-key-modal";

const VALID_VOICES = new Set(["Charon", "Fenrir", "Puck"]);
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

function buildSingleRequestProsodyPlanClient(
  text: string,
  baseStyle: string,
  isArabicBlock: boolean
) {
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
  if (text.length > 4000) {
    return jsonResponse(
      { error: "Tek seferde okunacak metin bloğu en fazla 4000 karakter olabilir." },
      400
    );
  }

  const voiceName = typeof body.voiceName === "string" ? body.voiceName : "Charon";
  const safeVoice = VALID_VOICES.has(voiceName) ? voiceName : "Charon";
  const arabicAware = body.arabicAware !== false;
  const emotionalProsody = body.emotionalProsody !== false;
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

  const ttsAi = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });

  let prosody: {
    emotionLabel: string;
    intensity: "hafif" | "dengeli" | "güçlü";
    pacingCue: string;
    punctuationCues: string[];
  } | null = null;
  let finalStyle = baseStyle;

  if (emotionalProsody) {
    const plan = buildSingleRequestProsodyPlanClient(
      text,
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

  finalStyle = `${finalStyle} Honor paragraph breaks with brief, unhurried breath pauses. Strictly maintain a deep, warm adult male baritone voice throughout the entire reading — never switch to a female voice.`;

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

  const fileName = typeof body.fileName === "string" ? body.fileName : "";
  const fallbackTitle = fileName
    ? fileName.replace(/\.[^.]+$/, "")
    : "Aktarılan Kitap";

  const rawPages = Array.isArray(body.pages) ? body.pages : null;
  if (rawPages && rawPages.length > 0) {
    const safePages = rawPages
      .slice(0, 6)
      .filter(
        (p: unknown): p is { fileBase64: string; mimeType: string; pageNum?: number } =>
          Boolean(
            p &&
              typeof p === "object" &&
              typeof (p as { fileBase64?: unknown }).fileBase64 === "string" &&
              typeof (p as { mimeType?: unknown }).mimeType === "string"
          )
      );

    if (safePages.length === 0) {
      return jsonResponse({ error: "Geçerli sayfa görseli bulunamadı." }, 400);
    }

    try {
      const ai = new GoogleGenAI({ apiKey });
      const parts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [];
      for (let i = 0; i < safePages.length; i++) {
        const p = safePages[i];
        const labelNum = typeof p.pageNum === "number" ? p.pageNum : i + 1;
        parts.push({ text: `--- SAYFA ${labelNum} ---` });
        parts.push({
          inlineData: { mimeType: p.mimeType, data: p.fileBase64 },
        });
      }
      parts.push({
        text:
          "Yukarıda sırayla verilen kitap sayfalarındaki (Türkçe veya tamamen Arapça olabilir) tüm okunabilir metni eksiksiz çıkar. " +
          "Türkçe metinlerde şapkalı harfleri (â, î, û) ve kesme işaretlerini koru. " +
          "Arapça sayfalarda sağdan sola doğal okuma sırasını, harekeleri (تشكيل) ve Arapça noktalama işaretlerini (، ؛ ؟) koru. " +
          "Satır sonlarındaki tireyle bölünmüş kelimeleri birleştir, sayfa numaralarını ve üst/alt başlıkları atla. " +
          "Yanıtı kesinlikle aşağıdaki düz metin şablonunda ver:\n" +
          "BAŞLIK: <Kitap başlığı>\n" +
          "YAZAR: <Yazar adı, görünmüyorsa Taranmış PDF>\n" +
          "METİN:\n" +
          "Her sayfa için ===SAYFA:<sayfa_no>=== satırıyla başla ve ardından o sayfanın paragraflarını aralarında bir boş satır bırakarak yaz.",
      });

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: { parts },
        config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      });

      const rawOutput = (response.text ?? "").trim();
      const normalized = rawOutput.replace(/\r\n/g, "\n");
      let title = fallbackTitle;
      let author = "Taranmış PDF";
      const titleMatch = normalized.match(/^BAŞLIK:\s*(.+)$/im);
      if (titleMatch?.[1]?.trim()) title = titleMatch[1].trim();
      const authorMatch = normalized.match(/^YAZAR:\s*(.+)$/im);
      if (authorMatch?.[1]?.trim()) author = authorMatch[1].trim();

      const bodyIdx = normalized.search(/^METİN:\s*$/im);
      const bodyStr =
        bodyIdx >= 0
          ? normalized.slice(bodyIdx).replace(/^METİN:\s*\n?/i, "").trim()
          : normalized
              .replace(/^BAŞLIK:.*$/gim, "")
              .replace(/^YAZAR:.*$/gim, "")
              .trim();

      const pageSections = bodyStr.split(/^===SAYFA:\s*([^=\n]+)===$/im);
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
          return jsonResponse(
            { error: "Bu sayfalarda okunabilir metin bulunamadı." },
            422
          );
        }
        return jsonResponse(fallbackParsed);
      }

      return jsonResponse({ title, author, chapters });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      return jsonResponse(
        { error: `Metin okuma hatası: ${raw.slice(0, 160)}` },
        500
      );
    }
  }

  const fileBase64 = typeof body.fileBase64 === "string" ? body.fileBase64 : "";
  const mimeType = typeof body.mimeType === "string" ? body.mimeType : "";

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

let isStaticHostOnly = false;

/**
 * Calls the Express backend API first (server-side GEMINI_API_KEY).
 * If deployed on a static-only host (e.g. GitHub Pages returning 404/405/HTML),
 * seamlessly falls back to client-side Gemini execution without ever mutating window.fetch.
 */
export async function postAppApi(
  endpoint: "/api/tts" | "/api/extract-text",
  payload: Record<string, unknown>
): Promise<Response> {
  if (!isStaticHostOnly) {
    try {
      const serverRes = await window.fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const contentType = serverRes.headers.get("content-type") || "";
      const looksLikeMissingBackend =
        serverRes.status === 404 ||
        serverRes.status === 405 ||
        !contentType.includes("application/json");

      if (!looksLikeMissingBackend) {
        return serverRes;
      }
      isStaticHostOnly = true;
    } catch {
      isStaticHostOnly = true;
    }
  }

  if (endpoint === "/api/tts") {
    return handleClientTts(payload);
  }
  return handleClientExtractText(payload);
}

export function installClientApiInterceptor(): void {
  // No-op: never assign to readonly window.fetch; use postAppApi directly instead.
}