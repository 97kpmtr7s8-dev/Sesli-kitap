import type { Book } from "../types/book";

const DB_NAME = "seslisayfa-library-db";
const DB_VERSION = 1;
const BOOKS_STORE = "user_books";
const LEGACY_LOCALSTORAGE_KEY = "seslisayfa.userBooks.v1";

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB desteklenmiyor."));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BOOKS_STORE)) {
        db.createObjectStore(BOOKS_STORE, { keyPath: "id" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Veritabanı açılamadı."));
  });
}

export async function saveStoredBook(book: Book): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readwrite");
      tx.objectStore(BOOKS_STORE).put(book);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn("Kitap IndexedDB'ye kaydedilemedi:", err);
  }
}

export async function deleteStoredBook(bookId: string): Promise<void> {
  try {
    const db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readwrite");
      tx.objectStore(BOOKS_STORE).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn("Kitap IndexedDB'den silinemedi:", err);
  }
}

export async function loadStoredBooks(): Promise<Book[]> {
  let dbBooks: Book[] = [];

  try {
    const db = await openLibraryDb();
    dbBooks = await new Promise<Book[]>((resolve, reject) => {
      const tx = db.transaction(BOOKS_STORE, "readonly");
      const req = tx.objectStore(BOOKS_STORE).getAll();
      req.onsuccess = () => resolve((req.result as Book[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch (err) {
    console.warn("IndexedDB okunamadı, localStorage kontrol ediliyor:", err);
  }

  // Migrate any legacy books stored in localStorage into IndexedDB so nothing is lost
  try {
    const rawLegacy = window.localStorage.getItem(LEGACY_LOCALSTORAGE_KEY);
    if (rawLegacy) {
      const legacyBooks = JSON.parse(rawLegacy) as Book[];
      if (Array.isArray(legacyBooks) && legacyBooks.length > 0) {
        const existingIds = new Set(dbBooks.map((b) => b.id));
        const missing = legacyBooks.filter((b) => b && b.id && !existingIds.has(b.id));
        for (const book of missing) {
          await saveStoredBook(book);
          dbBooks.push(book);
        }
      }
      window.localStorage.removeItem(LEGACY_LOCALSTORAGE_KEY);
    }
  } catch {
    // Ignore legacy migration errors
  }

  return dbBooks.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
}
