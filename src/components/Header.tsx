import { useEffect, useState } from "react";
import type { AppView } from "../types/book";
import {
  getStoredGeminiApiKey,
  OPEN_API_KEY_MODAL_EVENT,
  setStoredGeminiApiKey,
} from "../utils/clientGeminiApi";

interface HeaderProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onOpenImport: () => void;
  notesCount: number;
}

export function Header({
  activeView,
  onNavigate,
  onOpenImport,
  notesCount,
}: HeaderProps) {
  const [hasKey, setHasKey] = useState<boolean>(() =>
    Boolean(getStoredGeminiApiKey())
  );
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [keyInput, setKeyInput] = useState<string>(() =>
    getStoredGeminiApiKey()
  );

  useEffect(() => {
    const syncKey = () => {
      const current = getStoredGeminiApiKey();
      setHasKey(Boolean(current));
      setKeyInput(current);
    };
    const openModal = () => {
      syncKey();
      setModalOpen(true);
    };

    window.addEventListener("storage", syncKey);
    window.addEventListener(OPEN_API_KEY_MODAL_EVENT, openModal);
    return () => {
      window.removeEventListener("storage", syncKey);
      window.removeEventListener(OPEN_API_KEY_MODAL_EVENT, openModal);
    };
  }, []);

  const handleSaveKey = () => {
    setStoredGeminiApiKey(keyInput);
    setHasKey(Boolean(keyInput.trim()));
    setModalOpen(false);
  };

  const handleClearKey = () => {
    setKeyInput("");
    setStoredGeminiApiKey("");
    setHasKey(false);
  };

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: "reader", label: "Okuma Odası" },
    { id: "library", label: "Kitaplık" },
    {
      id: "notes",
      label: notesCount > 0 ? `Notlarım (${notesCount})` : "Notlarım",
    },
  ];

  return (
    <>
      <header className="w-full border-b border-stone-200/90 dark:border-stone-800 bg-[#FBF9F5] dark:bg-[#121110]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-3 sm:gap-8">
          <button
            type="button"
            onClick={() => onNavigate("library")}
            className="font-serif text-lg sm:text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sesli Sayfa
          </button>

          <nav
            aria-label="Ana gezinme"
            className="flex items-center gap-3 sm:gap-7 text-xs sm:text-sm font-medium overflow-x-auto"
          >
            {navItems.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
                    isActive
                      ? "text-stone-950 dark:text-stone-50"
                      : "text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100"
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 -bottom-[19px] h-[2px] bg-[#1E3A8A] dark:bg-[#93C5FD]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setKeyInput(getStoredGeminiApiKey());
                setModalOpen(true);
              }}
              title="Gemini API Anahtarı Ayarları"
              className={`px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-medium rounded-lg border transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                hasKey
                  ? "border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                  : "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  hasKey ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              <span>API</span>
            </button>

            <button
              type="button"
              onClick={onOpenImport}
              className="px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Kitap Ekle
            </button>
          </div>
        </div>
      </header>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#FBF9F5] dark:bg-[#1C1917] border border-stone-200 dark:border-stone-800 p-6 shadow-xl">
            <h2 className="font-serif text-lg font-semibold text-stone-900 dark:text-stone-100">
              Gemini API Anahtarı
            </h2>
            <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400 leading-relaxed">
              Stüdyo Sesi ve kitap sayfası fotoğrafından metin okuma (OCR)
              özellikleri için Google AI Studio API anahtarınızı girin. Anahtar
              yalnızca bu cihazın tarayıcı hafızasında saklanır.
            </p>

            <div className="mt-4">
              <label className="block text-xs font-medium text-stone-700 dark:text-stone-300 mb-1.5">
                API Anahtarı (AIza...)
              </label>
              <input
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-3.5 py-2.5 text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]"
              />
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              {hasKey ? (
                <button
                  type="button"
                  onClick={handleClearKey}
                  className="px-3 py-2 text-xs font-medium text-red-600 hover:text-red-700 dark:text-red-400 cursor-pointer"
                >
                  Anahtarı Sil
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium rounded-lg text-stone-600 hover:bg-stone-200/70 dark:text-stone-300 dark:hover:bg-stone-800 cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="button"
                  onClick={handleSaveKey}
                  className="px-4 py-2 text-sm font-medium rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 cursor-pointer"
                >
                  Kaydet
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}