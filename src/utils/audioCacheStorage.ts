import type { ProsodyAnalysis } from "../types/book";

const AUDIO_CACHE_DB_NAME = "seslisayfa-audio-cache-db";
const AUDIO_CACHE_DB_VERSION = 1;
const AUDIO_STORE_NAME = "audio_blocks";

const MAX_STORED_BLOCKS = 36;
const MAX_STORED_BYTES = 120 * 1024 * 1024; // 120 MB cap for persistent WAV cache

interface StoredAudioBlockRecord {
  key: string;
  wavBuffer: ArrayBuffer;
  prosody: ProsodyAnalysis | null;
  byteLength: number;
  updatedAt: number;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openAudioCacheDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;

  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB desteklenmiyor."));
      return;
    }

    const request = window.indexedDB.open(
      AUDIO_CACHE_DB_NAME,
      AUDIO_CACHE_DB_VERSION
    );

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(AUDIO_STORE_NAME)) {
        const store = db.createObjectStore(AUDIO_STORE_NAME, { keyPath: "key" });
        store.createIndex("updatedAt", "updatedAt", { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      cachedDbPromise = null;
      reject(request.error ?? new Error("Ses önbelleği açılamadı."));
    };
  });

  return cachedDbPromise;
}

function fastFallbackHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fnv-${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0)
    .toString(16)
    .padStart(8, "0")}-${input.length}`;
}

export async function hashAudioCacheKey(rawKey: string): Promise<string> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const encoded = new TextEncoder().encode(rawKey);
      const digest = await crypto.subtle.digest("SHA-256", encoded);
      const bytes = new Uint8Array(digest);
      let hex = "sha-";
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, "0");
      }
      return hex;
    }
  } catch {
    // Fall back to deterministic non-crypto hash on restricted contexts
  }
  return fastFallbackHash(rawKey);
}

/**
 * Loads a previously generated WAV block from IndexedDB so rewinds, replays,
 * and page reloads never spend Gemini TTS quota again.
 */
export async function loadCachedAudioBlock(rawKey: string): Promise<{
  bytes: Uint8Array<ArrayBuffer>;
  prosody: ProsodyAnalysis | null;
} | null> {
  try {
    const hashedKey = await hashAudioCacheKey(rawKey);
    const db = await openAudioCacheDb();

    const record = await new Promise<StoredAudioBlockRecord | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(AUDIO_STORE_NAME, "readonly");
        const req = tx.objectStore(AUDIO_STORE_NAME).get(hashedKey);
        req.onsuccess = () =>
          resolve(req.result as StoredAudioBlockRecord | undefined);
        req.onerror = () => reject(req.error);
      }
    );

    if (!record || !(record.wavBuffer instanceof ArrayBuffer) || record.wavBuffer.byteLength <= 44) {
      return null;
    }

    // Touch LRU timestamp in the background without blocking playback
    void (async () => {
      try {
        const writeTx = db.transaction(AUDIO_STORE_NAME, "readwrite");
        writeTx.objectStore(AUDIO_STORE_NAME).put({
          ...record,
          updatedAt: Date.now(),
        });
      } catch {
        // Ignore touch error
      }
    })();

    const copy = record.wavBuffer.slice(0);
    return {
      bytes: new Uint8Array(copy),
      prosody: record.prosody ?? null,
    };
  } catch {
    return null;
  }
}

async function pruneAudioCacheIfNeeded(db: IDBDatabase): Promise<void> {
  const meta = await new Promise<Array<{ key: string; byteLength: number; updatedAt: number }>>(
    (resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE_NAME, "readonly");
      const req = tx.objectStore(AUDIO_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredAudioBlockRecord[]) ?? [];
        resolve(
          rows.map((r) => ({
            key: r.key,
            byteLength: r.byteLength || r.wavBuffer?.byteLength || 0,
            updatedAt: r.updatedAt || 0,
          }))
        );
      };
      req.onerror = () => reject(req.error);
    }
  );

  let totalBytes = meta.reduce((sum, item) => sum + item.byteLength, 0);
  if (meta.length <= MAX_STORED_BLOCKS && totalBytes <= MAX_STORED_BYTES) {
    return;
  }

  // Sort oldest first and evict until within both count and byte budgets
  meta.sort((a, b) => a.updatedAt - b.updatedAt);
  const keysToDelete: string[] = [];
  let remainingCount = meta.length;

  for (const item of meta) {
    if (remainingCount <= MAX_STORED_BLOCKS && totalBytes <= MAX_STORED_BYTES) {
      break;
    }
    keysToDelete.push(item.key);
    remainingCount--;
    totalBytes -= item.byteLength;
  }

  if (keysToDelete.length === 0) return;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE_NAME, "readwrite");
    const store = tx.objectStore(AUDIO_STORE_NAME);
    for (const k of keysToDelete) {
      store.delete(k);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Persists a generated WAV audio block into IndexedDB with automatic LRU pruning.
 */
export async function saveCachedAudioBlock(
  rawKey: string,
  bytes: Uint8Array<ArrayBuffer>,
  prosody: ProsodyAnalysis | null
): Promise<void> {
  try {
    if (bytes.byteLength <= 44) return;
    const hashedKey = await hashAudioCacheKey(rawKey);
    const db = await openAudioCacheDb();

    const wavBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    );

    const record: StoredAudioBlockRecord = {
      key: hashedKey,
      wavBuffer,
      prosody,
      byteLength: wavBuffer.byteLength,
      updatedAt: Date.now(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE_NAME, "readwrite");
      tx.objectStore(AUDIO_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    await pruneAudioCacheIfNeeded(db);
  } catch {
    // Gracefully ignore storage quota or private-mode IndexedDB errors
  }
}
