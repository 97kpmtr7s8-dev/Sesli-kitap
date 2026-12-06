import type { AppView } from "../types/book";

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
  const navItems: Array<{ id: AppView; label: string }> = [
    { id: "reader", label: "Okuma Odası" },
    { id: "library", label: "Kitaplık" },
    {
      id: "notes",
      label: notesCount > 0 ? `Notlarım (${notesCount})` : "Notlarım",
    },
  ];

  return (
    <header className="w-full border-b border-stone-200/90 dark:border-stone-800 bg-[#FBF9F5] dark:bg-[#121110]">
      <div className="max-w-[1280px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => onNavigate("library")}
          className="font-serif text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Sesli Sayfa
        </button>

        {/* Zone 2: Clean single-line text navigation */}
        <nav
          aria-label="Ana gezinme"
          className="flex items-center gap-5 sm:gap-7 text-sm font-medium"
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

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onOpenImport}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Kitap Ekle
          </button>
        </div>
      </div>
    </header>
  );
}
