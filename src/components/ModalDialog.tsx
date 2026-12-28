"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  headerRight?: ReactNode;
  backdropImageUrl?: string;
  children: ReactNode;
}

export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = "max-w-5xl",
  headerRight,
  backdropImageUrl,
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      if (scrollRef.current) {
        scrollRef.current.scrollTop = 0;
      }
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = "";
      onClose();
    };

    dialog.addEventListener("close", handleClose);
    return () => {
      dialog.removeEventListener("close", handleClose);
    };
  }, [onClose]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="fixed inset-0 m-0 h-[100dvh] w-[100dvw] max-h-none max-w-none border-0 bg-transparent p-0 text-[#dcd5c7]"
    >
      <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden">
        {/* Full-bleed atmospheric painted veil — zero popup box */}
        {backdropImageUrl ? (
          <img
            key={backdropImageUrl}
            src={backdropImageUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0 h-full w-full scale-105 object-cover object-center opacity-35 transition-opacity duration-500"
          />
        ) : null}
        <div
          aria-hidden="true"
          className="loom-screen-veil pointer-events-none fixed inset-0 z-0"
        />
        <div
          aria-hidden="true"
          className="loom-grain pointer-events-none fixed inset-0 z-0"
        />

        {/* Delicate edge-to-edge top hairline header */}
        <header className="relative z-10 border-b border-[#2e2822]/90">
          <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3 sm:px-10 lg:px-14">
            <div className="flex min-w-0 items-center gap-4 sm:gap-5">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#b8ae9c] transition-colors hover:text-[#faf4e8] focus-visible:text-[#faf4e8] focus-visible:outline-none"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-[#d9a952]" />
                <span>Return</span>
              </button>

              <span className="h-6 w-px shrink-0 bg-[#322c25]" aria-hidden="true" />

              <div className="min-w-0">
                <h1
                  id={titleId}
                  className="loom-headline truncate font-display text-xl font-semibold uppercase leading-tight tracking-[0.09em] text-[#f5efe2] sm:text-2xl"
                >
                  {title}
                </h1>
                {subtitle ? (
                  <p className="truncate font-serif text-xs italic text-[#9f9687]">
                    {subtitle}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center gap-4">
              {headerRight}
              <span
                aria-hidden="true"
                className="hidden border border-[#322c25] px-1.5 py-0.5 font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#736a5e] sm:inline"
              >
                ESC
              </span>
            </div>
          </div>
        </header>

        {/* Open breathing full-viewport canvas */}
        <div
          ref={scrollRef}
          className="loom-scroll relative z-10 min-h-0 flex-1 overflow-y-auto px-5 py-6 pb-[calc(2rem+env(safe-area-inset-bottom))] sm:px-10 sm:py-8 lg:px-14"
        >
          <div className={`mx-auto w-full ${maxWidthClass}`}>{children}</div>
        </div>
      </div>
    </dialog>
  );
}
