import { Headphones, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { Book, ReadingProgress } from "../types/book";
import { countBookWords, estimateReadingMinutes } from "../utils/textParser";
import { BookCover } from "./BookCover";

interface LibraryViewProps {
  books: Book[];
  activeBookId: string;
  progressMap: Record<string, ReadingProgress>;
  onSelectBook: (bookId: string, autoPlay?: boolean) => void;
  onDeleteBook: (bookId: string) => void;
  onOpenImport: () => void;
}

export function LibraryView({
  books,
  activeBookId,
  progressMap,
  onSelectBook,
  onDeleteBook,
  onOpenImport,
}: LibraryViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>("Tümü");

  const featuredBook =
    books.find((b) => b.id === activeBookId) ?? books[0];

  const categories = useMemo(() => {
    const unique = Array.from(new Set(books.map((b) => b.category)));
    return ["Tümü", ...unique];
  }, [books]);

  const filteredBooks = useMemo(() => {
    if (selectedCategory === "Tümü") return books;
    return books.filter((b) => b.category === selectedCategory);
  }, [books, selectedCategory]);

  const getBookProgressInfo = (book: Book) => {
    const prog = progressMap[book.id];
    if (!prog) return null;
    const ch = book.chapters[prog.chapterIndex];
    if (!ch) return null;

    let totalParagraphs = 0;
    let completedParagraphs = 0;
    for (let i = 0; i < book.chapters.length; i++) {
      const len = book.chapters[i].paragraphs.length;
      if (i < prog.chapterIndex) {
        completedParagraphs += len;
      } else if (i === prog.chapterIndex) {
        completedParagraphs += Math.min(len, prog.paragraphIndex + 1);
      }
      totalParagraphs += len;
    }

    const percent =
      totalParagraphs > 0
        ? Math.min(100, Math.round((completedParagraphs / totalParagraphs) * 100))
        : 0;

    return {
      label: `Bölüm ${prog.chapterIndex + 1}, Paragraf ${prog.paragraphIndex + 1}`,
      percent,
      started: prog.chapterIndex > 0 || prog.paragraphIndex > 0,
    };
  };

  const featuredWords = countBookWords(featuredBook);
  const featuredMins = estimateReadingMinutes(featuredWords);
  const featuredProgress = getBookProgressInfo(featuredBook);

  return (
    <div className="max-w-[1280px] mx-auto px-5 sm:px-8 pt-10 pb-28">
      {/* Editorial 2-Column Featured Book Spotlight */}
      <section className="pb-12 border-b border-stone-200 dark:border-stone-800">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between py-1">
            <div>
              <p className="text-xs font-medium tracking-wider uppercase text-stone-500 dark:text-stone-400">
                Şimdi Okunan Eser · {featuredBook.category}
              </p>
              <h1
                dir="auto"
                className="font-serif text-4xl sm:text-5xl font-semibold tracking-tight text-stone-950 dark:text-stone-50 mt-3 [text-wrap:balance]"
              >
                {featuredBook.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-sm text-stone-500 dark:text-stone-400 mt-3">
                <span
                  dir="auto"
                  className="font-medium text-stone-800 dark:text-stone-200"
                >
                  {featuredBook.author}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{featuredBook.year}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {featuredBook.chapters.length} Bölüm
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">~{featuredMins} dk dinleme</span>
              </div>

              <p
                dir="auto"
                className="font-serif text-lg leading-relaxed text-stone-700 dark:text-stone-300 mt-6 max-w-2xl"
              >
                {featuredBook.description}
              </p>
            </div>

            <div className="mt-8 pt-6 border-t border-stone-200/80 dark:border-stone-800/80 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => onSelectBook(featuredBook.id, true)}
                className="px-6 py-3 rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Headphones className="w-4 h-4" />
                <span>
                  {featuredProgress?.started
                    ? "Kaldığı Yerden Devam Et"
                    : "Sesli Dinlemeye Başla"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onSelectBook(featuredBook.id, false)}
                className="px-5 py-3 rounded-lg border border-stone-300 dark:border-stone-700 text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                Okuma Odasını Aç
              </button>

              {featuredProgress && (
                <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                  Kaldığınız yer: {featuredProgress.label} · %{featuredProgress.percent}
                </span>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 flex justify-center lg:justify-end">
            <div className="w-full max-w-[300px] lg:max-w-[320px]">
              <BookCover book={featuredBook} size="lg" />
            </div>
          </div>
        </div>
      </section>

      {/* Catalog Section */}
      <section className="pt-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-stone-950 dark:text-stone-50">
              Kitaplık Seçkisi
            </h2>
            <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">
              Klasik eserleri dinleyin veya kendi PDF, metin ve sayfa fotoğraflarınızı ekleyin.
            </p>
          </div>

          {/* Interactive Category Filter Buttons */}
          <div className="flex items-center flex-wrap gap-1 p-1 rounded-lg bg-stone-200/70 dark:bg-stone-800/80 self-start sm:self-auto">
            {categories.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-white dark:bg-stone-950 text-stone-950 dark:text-stone-50 shadow-sm"
                      : "text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100"
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Book Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          {filteredBooks.map((book) => {
            const words = countBookWords(book);
            const mins = estimateReadingMinutes(words);
            const isCurrent = book.id === activeBookId;
            const progInfo = getBookProgressInfo(book);

            return (
              <div
                key={book.id}
                className="group flex flex-col justify-between"
              >
                <div>
                  <button
                    type="button"
                    onClick={() => onSelectBook(book.id, false)}
                    className="block w-full text-left cursor-pointer focus-visible:rounded-lg"
                  >
                    <div className="transition-transform duration-200 group-hover:-translate-y-1">
                      <BookCover book={book} size="md" />
                    </div>
                    <div className="mt-4">
                      <div className="flex items-center gap-1.5 text-xs text-stone-500 dark:text-stone-400">
                        <span>{book.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{book.year}</span>
                        {book.isUserAdded && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Kayıtlı</span>
                          </>
                        )}
                      </div>
                      <h3
                        dir="auto"
                        className="font-serif text-lg font-semibold text-stone-950 dark:text-stone-100 mt-1 group-hover:text-[#1E3A8A] dark:group-hover:text-[#93C5FD] transition-colors"
                      >
                        {book.title}
                      </h3>
                      <p
                        dir="auto"
                        className="text-sm text-stone-600 dark:text-stone-400 mt-0.5"
                      >
                        {book.author}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-500 mt-2 tabular-nums">
                        {book.chapters.length} Bölüm · ~{mins} dk
                        {progInfo ? ` · ${progInfo.label}` : ""}
                      </p>
                      {progInfo && (
                        <div className="mt-2.5 h-1 w-full rounded-full bg-stone-200 dark:bg-stone-800 overflow-hidden">
                          <div
                            className="h-full bg-[#1E3A8A] dark:bg-[#93C5FD]"
                            style={{ width: `${progInfo.percent}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </button>
                </div>

                <div className="mt-4 pt-3 border-t border-stone-200/70 dark:border-stone-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectBook(book.id, true)}
                    className="text-xs font-medium text-[#1E3A8A] dark:text-[#93C5FD] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {progInfo?.started || isCurrent
                      ? "Kaldığı Yerden Devam Et"
                      : "Sesli Dinle"}
                  </button>

                  {book.isUserAdded && (
                    <button
                      type="button"
                      onClick={() => onDeleteBook(book.id)}
                      aria-label={`${book.title} kitabını sil`}
                      title="Kitaplıktan kaldır"
                      className="p-1.5 rounded-md text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {/* Subtle Add Book Slot */}
          <button
            type="button"
            onClick={onOpenImport}
            className="flex flex-col items-center justify-center text-center p-6 rounded-lg border border-dashed border-stone-300 dark:border-stone-700 hover:border-[#1E3A8A] dark:hover:border-[#93C5FD] hover:bg-stone-100/60 dark:hover:bg-stone-900/50 transition-colors aspect-[3/4] cursor-pointer"
          >
            <div className="w-11 h-11 rounded-full border border-stone-300 dark:border-stone-700 flex items-center justify-center text-stone-600 dark:text-stone-300 mb-3">
              <Plus className="w-5 h-5" />
            </div>
            <span className="font-serif text-lg font-medium text-stone-900 dark:text-stone-100">
              Kendi Kitabını Ekle
            </span>
            <span className="text-xs text-stone-500 dark:text-stone-400 mt-1.5 max-w-[20ch] leading-relaxed">
              Metin yapıştır, PDF yükle veya basılı sayfa fotoğrafı tara
            </span>
          </button>
        </div>
      </section>
    </div>
  );
}
