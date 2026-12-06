import { useState } from "react";
import type { Book } from "../types/book";

interface BookCoverProps {
  book: Book;
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function BookCover({ book, size = "md", className = "" }: BookCoverProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const showPhoto = Boolean(book.coverImage) && !imgFailed;

  const sizeStyles = {
    sm: "w-11 h-[58px] rounded-md",
    md: "w-full aspect-[3/4] rounded-lg",
    lg: "w-full aspect-[3/4] rounded-xl",
  }[size];

  return (
    <div
      className={`relative overflow-hidden border border-stone-200/80 dark:border-stone-800 select-none ${sizeStyles} ${className}`}
      style={{ backgroundColor: book.coverAccent || "#2B3445" }}
    >
      {showPhoto ? (
        <>
          <img
            src={book.coverImage}
            alt={`${book.title} — ${book.author} kapak görseli`}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
          {size !== "sm" && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent"
            />
          )}
          {size !== "sm" && (
            <div className="absolute inset-x-0 bottom-0 p-4 text-white">
              <p className="text-[11px] tracking-wide text-stone-200/90 truncate">
                {book.author}
              </p>
              <p className="font-serif text-lg leading-snug font-semibold text-white line-clamp-2 mt-0.5">
                {book.title}
              </p>
            </div>
          )}
        </>
      ) : (
        /* Editorial linen monograph typography fallback (also used for user-imported books) */
        <div className="w-full h-full flex flex-col justify-between p-3 sm:p-5 text-stone-100 bg-gradient-to-br from-white/10 via-transparent to-black/30">
          {size === "sm" ? (
            <div className="w-full h-full flex items-center justify-center">
              <span className="font-serif text-base font-semibold">
                {book.title.charAt(0).toUpperCase()}
              </span>
            </div>
          ) : (
            <>
              <div className="border-t border-white/25 pt-2.5">
                <p className="text-[11px] tracking-wider text-stone-200/85 truncate">
                  {book.author}
                </p>
              </div>
              <div className="my-auto py-2">
                <h4 className="font-serif text-xl sm:text-2xl font-semibold leading-tight text-white line-clamp-3">
                  {book.title}
                </h4>
              </div>
              <div className="border-b border-white/25 pb-2 flex items-center justify-between text-[11px] text-stone-200/80">
                <span>{book.category}</span>
                <span className="tabular-nums">{book.year}</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
