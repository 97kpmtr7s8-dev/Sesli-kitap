import { ArrowUpRight, Trash2 } from "lucide-react";
import type { Book, MarginNote } from "../types/book";

interface NotesViewProps {
  books: Book[];
  notes: MarginNote[];
  onJumpToNote: (bookId: string, chapterIdx: number, paragraphIdx: number) => void;
  onDeleteNote: (noteId: string) => void;
  onOpenReader: () => void;
}

export function NotesView({
  books,
  notes,
  onJumpToNote,
  onDeleteNote,
  onOpenReader,
}: NotesViewProps) {
  const sortedNotes = [...notes].sort((a, b) => b.createdAt - a.createdAt);

  const formatDate = (ts: number) => {
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(new Date(ts));
    } catch {
      return "";
    }
  };

  return (
    <div className="max-w-[960px] mx-auto px-5 sm:px-8 pt-10 pb-28">
      <header className="pb-8 border-b border-stone-200 dark:border-stone-800">
        <p className="text-xs font-medium tracking-wider uppercase text-stone-500 dark:text-stone-400">
          Okuma Defteri
        </p>
        <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight text-stone-950 dark:text-stone-50 mt-2">
          Kenar Notlarım ve Alıntılar
        </h1>
        <p className="text-sm text-stone-500 dark:text-stone-400 mt-2">
          Dinlerken paragraflara bıraktığınız tüm notlar burada birikir. Tek tıklamayla ilgili satıra dönebilirsiniz.
        </p>
      </header>

      {sortedNotes.length === 0 ? (
        <div className="py-16 text-center max-w-md mx-auto">
          <p className="font-serif text-xl text-stone-800 dark:text-stone-200">
            Henüz kayıtlı bir kenar notunuz yok.
          </p>
          <p className="text-sm text-stone-500 dark:text-stone-400 mt-2 leading-relaxed">
            Okuma Odası’nda herhangi bir paragrafın yanındaki yer imi simgesine tıklayarak alıntı ve düşüncelerinizi kaydedebilirsiniz.
          </p>
          <button
            type="button"
            onClick={onOpenReader}
            className="mt-6 px-5 py-2.5 rounded-lg bg-[#1E3A8A] text-white hover:bg-[#172E6E] dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-white text-sm font-medium transition-colors cursor-pointer"
          >
            Okuma Odasına Dön
          </button>
        </div>
      ) : (
        <div className="divide-y divide-stone-200 dark:divide-stone-800">
          {sortedNotes.map((note) => {
            const book = books.find((b) => b.id === note.bookId);
            const chapter = book?.chapters[note.chapterIndex];
            return (
              <article key={note.id} className="py-7">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-stone-800 dark:text-stone-200">
                      {book?.title ?? "Kitap"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{chapter?.title ?? `Bölüm ${note.chapterIndex + 1}`}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      Paragraf {note.paragraphIndex + 1}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDate(note.createdAt)}</span>
                  </div>

                  <div className="flex items-center gap-3">
                    {book && (
                      <button
                        type="button"
                        onClick={() =>
                          onJumpToNote(
                            book.id,
                            note.chapterIndex,
                            note.paragraphIndex
                          )
                        }
                        className="inline-flex items-center gap-1 font-medium text-[#1E3A8A] dark:text-[#93C5FD] hover:underline cursor-pointer"
                      >
                        <span>Satıra Git</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteNote(note.id)}
                      aria-label="Notu sil"
                      className="text-stone-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <blockquote className="mt-4 font-serif italic text-base leading-relaxed text-stone-600 dark:text-stone-400">
                  “{note.excerpt}”
                </blockquote>

                <p className="mt-3 text-sm sm:text-base leading-relaxed text-stone-900 dark:text-stone-100">
                  {note.noteText}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
