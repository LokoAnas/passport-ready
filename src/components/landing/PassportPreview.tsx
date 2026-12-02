"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePoll } from "../api";
import { PassportBook, type Showcase } from "../passport/PassportBook";

/** Hero passport: small, with an "Enlarge" button that opens it over a blurred page. */
export function PassportPreview() {
  const [open, setOpen] = useState(false);
  const { data } = usePoll<Showcase>("/api/showcase", { slowMs: null }); // one fetch, both books

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="absolute right-1 top-0 z-10 inline-flex items-center gap-1.5 rounded-full border border-line bg-panel/90 px-3 py-1 text-[12px] font-medium shadow-sm backdrop-blur hover:bg-panel"
        aria-label="View the passport larger"
      >
        <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
        </svg>
        Enlarge
      </button>
      <div className="pt-6">
        <PassportBook compact keyboard={!open} showcase={data} />
      </div>

      {open &&
        createPortal(
          <div
            className="pp-overlay fixed inset-0 z-[1000] grid place-items-center bg-bg/55 p-4 backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-label="Battery passport"
            onClick={(e) => e.target === e.currentTarget && setOpen(false)}
          >
            <div className="pp-dialog relative w-full max-w-[1100px]" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="absolute -top-2 right-0 z-10 grid size-9 place-items-center rounded-full border border-line bg-panel text-lg shadow-md hover:bg-panel-2 sm:-right-2"
                aria-label="Close"
                autoFocus
              >
                ×
              </button>
              <div className="pt-8">
                <PassportBook showcase={data} />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
