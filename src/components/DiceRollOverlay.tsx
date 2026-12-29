"use client";

import { useEffect, useRef, useState } from "react";
import { getVoiceMeta } from "@/lib/game/voices";
import type { CheckRollResult, StoryVoice } from "@/lib/game/types";

interface DiceRollOverlayProps {
  result: CheckRollResult;
  voices?: StoryVoice[];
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
  const bg = isRed ? "#4f1512" : "#e6dcc8";
  const bevel = isRed ? "#8a2922" : "#fffaf0";
  const stroke = isRed ? "#e06256" : "#4d453b";
  const pipFill = isRed ? "#fceae7" : "#181512";

  return (
    <svg
      viewBox="0 0 48 48"
      width="60"
      height="60"
      aria-label={`Die showing ${value}`}
      className={`shrink-0 shadow-[0_12px_26px_rgba(0,0,0,0.75)] ${
        rolling ? "loom-die-rattle" : ""
      }`}
    >
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="6"
        fill={bg}
        stroke={stroke}
        strokeWidth="2.2"
      />
      <rect
        x="5"
        y="5"
        width="38"
        height="38"
        rx="4"
        fill="none"
        stroke={bevel}
        strokeWidth="1"
        opacity="0.32"
      />
      {pips.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r="4.1" fill={pipFill} />
      ))}
    </svg>
  );
}

export function DiceRollOverlay({
  result,
  voices,
  onComplete,
}: DiceRollOverlayProps) {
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

    const doneTimer = setTimeout(finishOnce, 1080);

    return () => {
      clearInterval(interval);
      clearTimeout(settleTimer);
      clearTimeout(doneTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const attr = getVoiceMeta(voices, result.stat);
  const isRed = result.kind === "red";
  const outcomeLabel =
    result.critical === "success"
      ? "Critical Success"
      : result.critical === "failure"
        ? "Critical Failure"
        : result.passed
          ? "Check Success"
          : "Check Failure";

  return (
    <button
      type="button"
      onClick={finishOnce}
      className={`loom-canvas-paper loom-beat-enter loom-cut-corner w-full border-2 p-4 text-left shadow-[0_18px_40px_rgba(0,0,0,0.72),inset_0_0_0_1px_rgba(235,224,200,0.14)] ${
        isRed ? "border-[#b83d32]" : "border-[#b5aa94]"
      }`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#2e2923] pb-2">
        <div className="font-display text-sm font-semibold uppercase tracking-[0.14em]">
          <span style={{ color: attr.hex }}>{attr.label}</span>
          <span className="mx-1.5 text-[#8c8579]">&mdash;</span>
          <span className={isRed ? "text-[#e87970]" : "text-[#e6dcc8]"}>
            {isRed ? "Red Check" : "White Check"}
          </span>
        </div>
        <span className="font-mono text-[0.7rem] uppercase tracking-[0.1em] text-[#a99e90]">
          {result.difficultyLabel} ({result.difficulty}) · {result.oddsPercent}%
        </span>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <DieFace value={displayDice[0]} kind={result.kind} rolling={!settled} />
          <DieFace value={displayDice[1]} kind={result.kind} rolling={!settled} />
        </div>

        <div className="flex min-w-0 flex-1 flex-col items-end gap-2">
          {settled ? (
            <>
              <div className="font-mono text-sm font-semibold text-[#f2ece0]">
                {result.die1} + {result.die2}
                {result.totalBonus >= 0
                  ? ` + ${result.totalBonus}`
                  : ` - ${Math.abs(result.totalBonus)}`}{" "}
                = {result.total}
                <span className="ml-1.5 text-xs font-normal text-[#9c9486]">
                  vs {result.difficulty}
                </span>
              </div>
              <div
                className={`loom-stamp loom-stamp-slam inline-block border-2 px-3 py-1 text-sm font-bold ${
                  result.passed
                    ? "border-[#8ea874] bg-[#161e12] text-[#a5c686]"
                    : "border-[#d05147] bg-[#2a1210] text-[#f07d73]"
                }`}
              >
                {outcomeLabel}
              </div>
            </>
          ) : (
            <div className="font-display text-sm font-semibold uppercase tracking-[0.2em] text-[#c2b8a5]">
              Rolling 2d6...
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#2e2923] pt-2 font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#9c9486]">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <span>
            +{result.statValue} {attr.shortLabel}
          </span>
          {result.modifiers.map((m, idx) => (
            <span
              key={idx}
              className={m.delta >= 0 ? "text-[#e5b85b]" : "text-[#e06a61]"}
            >
              {m.delta >= 0 ? `+${m.delta}` : m.delta} {m.label}
            </span>
          ))}
        </div>
        <span className="font-display tracking-[0.14em] opacity-80">
          Click to continue
        </span>
      </div>
    </button>
  );
}
