"use client";

import { useEffect, useRef, useState } from "react";
import { ATTRIBUTE_META } from "@/lib/game/theme-styles";
import type { CheckRollResult } from "@/lib/game/types";

interface DiceRollOverlayProps {
  result: CheckRollResult;
  onComplete: () => void;
}

const PIP_POSITIONS: Record<number, Array<[number, number]>> = {
  1: [[24, 24]],
  2: [
    [13, 13],
    [35, 35],
  ],
  3: [
    [13, 13],
    [24, 24],
    [35, 35],
  ],
  4: [
    [13, 13],
    [35, 13],
    [13, 35],
    [35, 35],
  ],
  5: [
    [13, 13],
    [35, 13],
    [24, 24],
    [13, 35],
    [35, 35],
  ],
  6: [
    [13, 11],
    [35, 11],
    [13, 24],
    [35, 24],
    [13, 37],
    [35, 37],
  ],
};

function DieFace({
  value,
  kind,
  rolling,
}: {
  value: number;
  kind: "white" | "red";
  rolling: boolean;
}) {
  const pips = PIP_POSITIONS[value] ?? PIP_POSITIONS[1];
  const isRed = kind === "red";
  const bg = isRed ? "#291413" : "#e6dfd1";
  const stroke = isRed ? "#d05147" : "#4a433b";
  const pipFill = isRed ? "#f5d7d4" : "#181512";

  return (
    <svg
      viewBox="0 0 48 48"
      width="56"
      height="56"
      aria-label={`Die showing ${value}`}
      className={`shrink-0 shadow-[0_8px_20px_rgba(0,0,0,0.65)] transition-transform ${
        rolling ? "scale-95 rotate-3" : "scale-100 rotate-0"
      }`}
    >
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="5"
        fill={bg}
        stroke={stroke}
        strokeWidth="2"
      />
      {pips.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r="4" fill={pipFill} />
      ))}
    </svg>
  );
}

export function DiceRollOverlay({ result, onComplete }: DiceRollOverlayProps) {
  const [displayDice, setDisplayDice] = useState<[number, number]>([
    result.die1,
    result.die2,
  ]);
  const [settled, setSettled] = useState(false);
  const completedRef = useRef(false);

  const finishOnce = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    onComplete();
  };

  useEffect(() => {
    completedRef.current = false;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      setDisplayDice([result.die1, result.die2]);
      setSettled(true);
      const t = setTimeout(finishOnce, 320);
      return () => clearTimeout(t);
    }

    setSettled(false);
    let tick = 0;
    const interval = setInterval(() => {
      tick += 1;
      setDisplayDice([
        ((result.die1 + tick * 2) % 6) + 1,
        ((result.die2 + tick * 5) % 6) + 1,
      ]);
    }, 65);

    const settleTimer = setTimeout(() => {
      clearInterval(interval);
      setDisplayDice([result.die1, result.die2]);
      setSettled(true);
    }, 520);

    const doneTimer = setTimeout(finishOnce, 1020);

    return () => {
      clearInterval(interval);
      clearTimeout(settleTimer);
      clearTimeout(doneTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const attr = ATTRIBUTE_META[result.stat];
  const isRed = result.kind === "red";
  const outcomeLabel =
    result.critical === "success"
      ? "CRITICAL SUCCESS"
      : result.critical === "failure"
        ? "CRITICAL FAILURE"
        : result.passed
          ? "CHECK SUCCESS"
          : "CHECK FAILURE";

  return (
    <button
      type="button"
      onClick={finishOnce}
      className={`loom-beat-enter w-full border p-4 text-left transition-colors ${
        isRed
          ? "border-[#d05147]/70 bg-[#1a1110]"
          : "border-[#9c9486]/45 bg-[#171513]"
      }`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="font-sans text-[11px] font-extrabold uppercase tracking-[0.14em]">
          <span className={attr.text}>{attr.label}</span>
          <span className="mx-1.5 text-[#8c8579]">&mdash;</span>
          <span className={isRed ? "text-[#e06a61]" : "text-[#dcd5c7]"}>
            {isRed ? "RED CHECK" : "WHITE CHECK"}
          </span>
        </div>
        <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#9c9486]">
          {result.difficultyLabel} ({result.difficulty}) · {result.oddsPercent}%
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <DieFace value={displayDice[0]} kind={result.kind} rolling={!settled} />
          <DieFace value={displayDice[1]} kind={result.kind} rolling={!settled} />
        </div>

        <div className="min-w-0 flex-1 text-right font-mono">
          {settled ? (
            <>
              <div className="text-sm font-bold text-[#ebe4d6]">
                {result.die1} + {result.die2}
                {result.totalBonus >= 0
                  ? ` + ${result.totalBonus}`
                  : ` - ${Math.abs(result.totalBonus)}`}{" "}
                = {result.total}
                <span className="ml-1.5 text-xs font-normal text-[#8c8579]">
                  vs {result.difficulty}
                </span>
              </div>
              <div
                className={`mt-1 font-sans text-xs font-extrabold uppercase tracking-[0.18em] ${
                  result.passed ? "text-[#8ea874]" : "text-[#d05147]"
                }`}
              >
                {outcomeLabel}
              </div>
            </>
          ) : (
            <div className="font-sans text-xs font-bold uppercase tracking-[0.18em] text-[#a99e90]">
              Rolling 2d6...
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#2a2622] pt-2 font-sans text-[10px] uppercase tracking-[0.1em] text-[#8c8579]">
        <div className="flex flex-wrap gap-x-2.5 gap-y-1">
          <span>
            +{result.statValue} {attr.label.slice(0, 3)}
          </span>
          {result.modifiers.map((m, idx) => (
            <span key={idx} className={m.delta >= 0 ? "text-[#d9a952]" : "text-[#d05147]"}>
              {m.delta >= 0 ? `+${m.delta}` : m.delta} {m.label}
            </span>
          ))}
        </div>
        <span className="opacity-70">Click to continue</span>
      </div>
    </button>
  );
}
