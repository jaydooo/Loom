"use client";

import { useEffect, useState } from "react";

interface LoomProgressBarProps {
  label: string;
  detail?: string;
  percent?: number | null;
  countLabel?: string;
  startedAt?: number;
  onCancel?: () => void;
  compact?: boolean;
}

export function LoomProgressBar({
  label,
  detail,
  percent = null,
  countLabel,
  startedAt,
  onCancel,
  compact = false,
}: LoomProgressBarProps) {
  const [elapsedSec, setElapsedSec] = useState<number>(() =>
    startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0
  );

  useEffect(() => {
    if (!startedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const isDeterminate = typeof percent === "number" && Number.isFinite(percent);
  const clampedPercent = isDeterminate
    ? Math.max(0, Math.min(100, Math.round(percent)))
    : null;
  const showPatienceNote = Boolean(startedAt && elapsedSec >= 15);

  return (
    <div
      role="status"
      aria-live="polite"
      className={
        compact
          ? "space-y-1.5 border-y border-[#342c24] bg-[#161310]/90 px-3 py-2"
          : "space-y-2 border-y border-[#342c24] bg-[#161310]/92 px-3.5 py-3"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rotate-45 bg-[#d9a952] loom-dot-pulse"
          />
          <span
            className={
              compact
                ? "min-w-0 truncate font-display text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#f2e8d5]"
                : "min-w-0 font-display text-xs font-semibold uppercase tracking-[0.12em] text-[#f5efe2]"
            }
          >
            {label}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {countLabel ? (
            <span className="font-mono text-[11px] font-semibold tabular-nums text-[#e9c476]">
              {countLabel}
            </span>
          ) : null}
          {isDeterminate && clampedPercent !== null ? (
            <span className="font-mono text-[11px] tabular-nums text-[#e9c476]">
              {clampedPercent}%
            </span>
          ) : null}
          {startedAt ? (
            <span className="font-mono text-[11px] tabular-nums text-[#9c9486]">
              {elapsedSec}s
            </span>
          ) : null}
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className={
                compact
                  ? "min-h-[32px] px-2 font-mono text-[10.5px] uppercase tracking-[0.1em] text-[#c7b9a1] underline-offset-4 transition-colors hover:text-[#f09e90] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e8c68e]"
                  : "min-h-[36px] border border-[#3e362e] px-2.5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-[#d6c9ae] transition-colors hover:border-[#c95d43] hover:text-[#f5e3dc] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e8c68e]"
              }
            >
              Cancel
            </button>
          ) : null}
        </div>
      </div>

      {/* Hairline brass/terracotta progress track */}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(clampedPercent !== null ? { "aria-valuenow": clampedPercent } : {})}
        className="relative h-[3px] w-full overflow-hidden bg-[#2a241e]"
      >
        {clampedPercent !== null ? (
          <div
            className="h-full bg-gradient-to-r from-[#c95d43] via-[#d9a952] to-[#e9c476] transition-[width] duration-300 ease-out"
            style={{ width: `${clampedPercent}%` }}
          />
        ) : (
          <div className="loom-progress-indeterminate h-full w-2/5 bg-gradient-to-r from-transparent via-[#d9a952] to-transparent" />
        )}
      </div>

      {detail || showPatienceNote ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 font-mono text-[10.5px] text-[#9b907f]">
          {detail ? <span className="min-w-0 truncate">{detail}</span> : <span />}
          {showPatienceNote ? (
            <span className="shrink-0 italic text-[#c4b18e]">
              Deep reasoning models can take 20–40s.
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
