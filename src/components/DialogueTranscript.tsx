"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import type { BranchState } from "@/hooks/useLookaheadEngine";
import {
  calculate2d6Odds,
  computeCheckModifiers,
  getEffectiveCheck,
  isRedCheckSpent,
  isWhiteCheckLocked,
  makeCheckKey,
  normalizeStats,
} from "@/lib/game/checks";
import { ATTRIBUTE_META } from "@/lib/game/theme-styles";
import type {
  CheckRollResult,
  Choice,
  InnerVoiceLine,
  Story,
  StoryNode,
} from "@/lib/game/types";
import { DiceRollOverlay } from "./DiceRollOverlay";

type Beat =
  | { kind: "narration"; text: string }
  | { kind: "dialogue"; dialogueIndex: number; speakerId: string; text: string }
  | { kind: "voice"; voice: InnerVoiceLine };

export function buildOrderedBeats(
  node: StoryNode,
  enableInnerVoices: boolean
): Beat[] {
  const beats: Beat[] = [{ kind: "narration", text: node.narration }];
  const voices = enableInnerVoices ? (node.innerVoices ?? []) : [];
  const maxLen = Math.max(node.dialogue.length, voices.length);

  for (let i = 0; i < maxLen; i++) {
    if (node.dialogue[i]) {
      beats.push({
        kind: "dialogue",
        dialogueIndex: i,
        speakerId: node.dialogue[i].speakerId,
        text: node.dialogue[i].text,
      });
    }
    if (voices[i]) {
      beats.push({
        kind: "voice",
        voice: voices[i],
      });
    }
  }
  return beats;
}

function RollReceipt({ result }: { result: CheckRollResult }) {
  const attr = ATTRIBUTE_META[result.stat];
  const label =
    result.critical === "success"
      ? "Critical Success"
      : result.critical === "failure"
        ? "Critical Failure"
        : result.passed
          ? "Success"
          : "Failure";

  return (
    <p className="font-sans text-[10.5px] font-bold uppercase tracking-[0.11em]">
      <span className={attr.text}>{attr.label}</span>
      <span className="ml-1.5 text-[#9c9486]">
        [{result.difficultyLabel}:{" "}
        <span className={result.passed ? "text-[#8ea874]" : "text-[#d05147]"}>
          {label}
        </span>{" "}
        · {result.die1}+{result.die2}
        {result.totalBonus >= 0 ? `+${result.totalBonus}` : result.totalBonus}=
        {result.total}]
      </span>
    </p>
  );
}

interface DialogueTranscriptProps {
  story: Story;
  lineageNodes: StoryNode[];
  currentNode: StoryNode;
  activeDialogueIndex: number;
  onSelectDialogueIndex: (index: number) => void;
  branchMap: Record<string, BranchState>;
  pendingChoiceId: string | null;
  onSelectChoice: (choiceId: string) => void;
  onRetryChoice: (choiceId: string) => void;
  enableInnerVoices: boolean;
  enableSkillChecks: boolean;
  stepReveal: boolean;
  showLookaheadPips: boolean;
  revealCount: number;
  rollingCheck: CheckRollResult | null;
  onFinishRoll: () => void;
  onAdvanceBeat: () => void;
  onSkipToChoices: () => void;
  sceneHeadingRef: RefObject<HTMLHeadingElement | null>;
}

export function DialogueTranscript({
  story,
  lineageNodes,
  currentNode,
  activeDialogueIndex,
  onSelectDialogueIndex,
  branchMap,
  pendingChoiceId,
  onSelectChoice,
  onRetryChoice,
  enableInnerVoices,
  enableSkillChecks,
  stepReveal,
  showLookaheadPips,
  revealCount,
  rollingCheck,
  onFinishRoll,
  onAdvanceBeat,
  onSkipToChoices,
  sceneHeadingRef,
}: DialogueTranscriptProps) {
  const endRef = useRef<HTMLDivElement>(null);

  const beats = useMemo(
    () => buildOrderedBeats(currentNode, enableInnerVoices),
    [currentNode, enableInnerVoices]
  );

  const effectiveReveal = stepReveal
    ? Math.min(Math.max(revealCount, 2), beats.length)
    : beats.length;

  const visibleBeats = beats.slice(0, effectiveReveal);
  const nextBeat = effectiveReveal < beats.length ? beats[effectiveReveal] : null;
  const allRevealed = nextBeat === null;

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    endRef.current?.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: "end",
    });
  }, [currentNode.id, effectiveReveal, rollingCheck]);

  const pastNodes = lineageNodes.slice(0, -1);
  const visitedChoiceParents = new Set(
    Object.values(story.nodes)
      .filter(
        (n) =>
          n.parentNodeId === currentNode.id &&
          story.visitedNodeIds.includes(n.id)
      )
      .map((n) => n.fromChoiceId)
  );

  const continueBg =
    enableSkillChecks && nextBeat?.kind === "voice"
      ? ATTRIBUTE_META[nextBeat.voice.stat].btnBg
      : "#8e3226";

  const currentStats = normalizeStats(currentNode.stateSnapshot.stats);

  return (
    <div className="flex min-h-full flex-col justify-end space-y-5 px-4 pt-4 pb-5 sm:px-7 sm:py-7">
      {/* Prior turn history — dimmed above, Disco Elysium tape style */}
      {pastNodes.length > 0 ? (
        <div className="space-y-4 border-b border-[#2a2622] pb-5">
          {pastNodes.map((node) => {
            const loc = story.locations[node.locationId];
            return (
              <div
                key={node.id}
                className="space-y-2.5 opacity-45 transition-opacity hover:opacity-75"
              >
                {node.fromChoiceLabel ? (
                  <p className="font-serif text-[14px] leading-snug text-[#d9a952]">
                    <span className="font-sans text-[11px] font-bold uppercase tracking-[0.08em]">
                      YOU
                    </span>
                    <span className="mx-1.5 opacity-60">&ndash;</span>
                    {node.fromChoiceLabel}
                  </p>
                ) : null}

                {enableSkillChecks && node.checkResult ? (
                  <RollReceipt result={node.checkResult} />
                ) : null}

                <div className="font-sans text-[10px] uppercase tracking-[0.18em] text-[#8c8579]">
                  {loc?.name ?? node.locationId}
                </div>

                <p className="font-serif text-[14px] leading-[1.58] text-[#dcd5c7]">
                  {node.narration}
                </p>

                {node.dialogue.map((line, i) => {
                  const sp = story.characters[line.speakerId];
                  return (
                    <p
                      key={`${node.id}-d-${i}`}
                      className="font-serif text-[14px] leading-[1.58] text-[#dcd5c7]"
                    >
                      <span
                        className="font-sans text-[11px] font-bold uppercase tracking-[0.07em]"
                        style={{ color: sp?.accentColor ?? "#b5ae9f" }}
                      >
                        {sp?.name ?? line.speakerId}
                      </span>
                      <span className="mx-1.5 opacity-55">&ndash;</span>
                      &ldquo;{line.text}&rdquo;
                    </p>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Active turn */}
      <div className="space-y-3.5">
        {currentNode.fromChoiceLabel ? (
          <p className="font-serif text-[14.5px] leading-snug text-[#d9a952]">
            <span className="font-sans text-[11.5px] font-bold uppercase tracking-[0.08em]">
              YOU
            </span>
            <span className="mx-1.5 opacity-65">&ndash;</span>
            {currentNode.fromChoiceLabel}
          </p>
        ) : null}

        {enableSkillChecks && currentNode.checkResult ? (
          <RollReceipt result={currentNode.checkResult} />
        ) : null}

        <header className="pt-0.5">
          <h1
            ref={sceneHeadingRef}
            tabIndex={-1}
            className="font-sans text-[11px] font-bold uppercase tracking-[0.18em] text-[#8c8579] outline-none"
          >
            {story.locations[currentNode.locationId]?.name ?? currentNode.locationId}
            <span className="mx-2 opacity-45">/</span>
            {currentNode.sceneTitle}
          </h1>
        </header>

        {/* Sequentially revealed beats */}
        <div className="space-y-3.5">
          {visibleBeats.map((beat, idx) => {
            if (beat.kind === "narration") {
              return (
                <p
                  key={`${currentNode.id}-n`}
                  className="loom-beat-enter font-serif text-[15.5px] leading-[1.64] text-[#e1dacb]"
                >
                  {beat.text}
                </p>
              );
            }

            if (beat.kind === "dialogue") {
              const speaker = story.characters[beat.speakerId];
              const isFocused = beat.dialogueIndex === activeDialogueIndex;
              return (
                <p
                  key={`${currentNode.id}-d-${beat.dialogueIndex}`}
                  onClick={() => onSelectDialogueIndex(beat.dialogueIndex)}
                  className={`loom-beat-enter cursor-pointer font-serif text-[15.5px] leading-[1.64] text-[#e1dacb] transition-colors ${
                    isFocused ? "text-[#f2ece0]" : "hover:text-[#f2ece0]"
                  }`}
                >
                  <span
                    className="font-sans text-[11.5px] font-extrabold uppercase tracking-[0.07em]"
                    style={{ color: speaker?.accentColor ?? "#dcd5c7" }}
                  >
                    {speaker?.name ?? beat.speakerId}
                  </span>
                  <span className="mx-1.5 text-[#8c8579]">&ndash;</span>
                  &ldquo;{beat.text}&rdquo;
                </p>
              );
            }

            const attr = ATTRIBUTE_META[beat.voice.stat];
            return (
              <p
                key={`${currentNode.id}-v-${idx}`}
                className="loom-beat-enter font-serif text-[15.5px] leading-[1.64] text-[#e8e2d5]"
              >
                <span
                  className={`font-sans text-[11.5px] font-extrabold uppercase tracking-[0.08em] ${attr.text}`}
                >
                  {attr.label}
                </span>
                {enableSkillChecks ? (
                  <span className="ml-1.5 font-sans text-[11px] font-semibold tracking-wide text-[#9c9486]">
                    [{beat.voice.difficulty}: {beat.voice.outcome}]
                  </span>
                ) : null}
                <span className="mx-1.5 text-[#8c8579]">&ndash;</span>
                {beat.voice.text}
              </p>
            );
          })}
        </div>

        {/* Dynamic state deltas once revealed */}
        {allRevealed &&
        ((currentNode.statePatch.addInventory?.length ?? 0) > 0 ||
          (currentNode.statePatch.relationshipDeltas?.some((r) => r.delta !== 0) ??
            false)) ? (
          <div className="loom-beat-enter flex flex-wrap gap-x-4 gap-y-1 pt-1 font-sans text-[11px] font-semibold uppercase tracking-[0.09em]">
            {currentNode.statePatch.addInventory?.map((item) => (
              <span key={item} className="text-[#d9a952]">
                + ITEM GAINED: {item}
              </span>
            ))}
            {currentNode.statePatch.relationshipDeltas
              ?.filter((r) => r.delta !== 0)
              .map((r) => {
                const name = story.characters[r.characterId]?.name ?? r.characterId;
                return (
                  <span
                    key={r.characterId}
                    className={r.delta > 0 ? "text-[#7fa887]" : "text-[#d05147]"}
                  >
                    {name}: {r.delta > 0 ? `+${r.delta}` : r.delta}
                  </span>
                );
              })}
          </div>
        ) : null}

        {/* CONTINUE ▶ bar, live 2d6 Dice Roll Overlay, or terracotta choice list */}
        <div className="pt-2">
          {nextBeat ? (
            <div className="flex items-stretch gap-2">
              <button
                type="button"
                onClick={onAdvanceBeat}
                style={{ backgroundColor: continueBg }}
                className="flex min-h-[44px] flex-1 items-center justify-between px-4 py-2.5 font-sans text-[12px] font-extrabold uppercase tracking-[0.2em] text-[#f5f0e5] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[#f5f0e5]"
              >
                <span>CONTINUE</span>
                <span className="flex items-center gap-2 text-[10px] font-semibold tracking-[0.14em] opacity-85">
                  {enableSkillChecks && nextBeat.kind === "voice"
                    ? ATTRIBUTE_META[nextBeat.voice.stat].label
                    : ""}
                  <span aria-hidden="true">&#9654;</span>
                </span>
              </button>
              <button
                type="button"
                onClick={onSkipToChoices}
                title="Show all lines"
                className="min-h-[44px] border border-[#2e2a25] bg-[#1a1816] px-3 font-sans text-[10px] font-bold uppercase tracking-wider text-[#9c9486] transition-colors hover:border-[#6e685f] hover:text-[#f2ece0]"
              >
                ALL
              </button>
            </div>
          ) : rollingCheck ? (
            <DiceRollOverlay result={rollingCheck} onComplete={onFinishRoll} />
          ) : (
            <div className="loom-beat-enter space-y-1.5 border-t border-[#2a2622] pt-3.5">
              {currentNode.choices.map((choice: Choice, idx: number) => {
                const branch = branchMap[choice.id] ?? { status: "idle" as const };
                const isPending = pendingChoiceId === choice.id;
                const isVisited = visitedChoiceParents.has(choice.id);

                const check = enableSkillChecks ? getEffectiveCheck(choice) : null;
                const checkKey = makeCheckKey(currentNode.id, choice.id);
                const locked =
                  check !== null &&
                  isWhiteCheckLocked(currentNode.stateSnapshot, checkKey, check);
                const spent =
                  check !== null &&
                  isRedCheckSpent(currentNode.stateSnapshot, checkKey, check);

                const modifiers = check
                  ? computeCheckModifiers(story, currentNode, choice, check)
                  : [];
                const modSum = modifiers.reduce((s, m) => s + m.delta, 0);
                const statVal = check ? currentStats[check.stat] : 0;
                const odds = check
                  ? calculate2d6Odds(check.difficulty, statVal + modSum)
                  : null;
                const breakdownTitle = check
                  ? [
                      `${ATTRIBUTE_META[check.stat].label} +${statVal}`,
                      ...modifiers.map(
                        (m) => `${m.label} ${m.delta >= 0 ? `+${m.delta}` : m.delta}`
                      ),
                      `vs ${check.difficulty} (${odds}%)`,
                    ].join(" · ")
                  : undefined;

                const isRedCheck = check?.kind === "red";
                const disabled =
                  locked || spent || (pendingChoiceId !== null && !isPending);

                return (
                  <div key={choice.id}>
                    <button
                      type="button"
                      disabled={disabled}
                      title={breakdownTitle}
                      onClick={() => onSelectChoice(choice.id)}
                      className={`group flex min-h-[40px] w-full items-start gap-2 py-2 text-left font-serif text-[15px] leading-[1.45] transition-colors focus-visible:outline-1 focus-visible:outline-[#d9a952] disabled:cursor-not-allowed ${
                        locked || spent
                          ? "text-[#5f5951] opacity-70"
                          : isPending
                            ? "text-[#f5f0e5]"
                            : isVisited
                              ? "text-[#7a7368] hover:text-[#e6dfd1]"
                              : "text-[#c95d43] hover:text-[#f6f1e6]"
                      }`}
                    >
                      <span className="shrink-0 font-sans text-[12px] font-bold tabular-nums leading-[1.7] opacity-85">
                        {idx + 1}.
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="mr-1.5 opacity-60">&ndash;</span>
                        {check ? (
                          <span
                            className={`mr-1.5 inline-block border px-1 py-px align-baseline font-sans text-[10px] font-bold uppercase tracking-[0.08em] ${
                              locked || spent
                                ? "border-[#4c463f] text-[#7a7368]"
                                : isRedCheck
                                  ? "border-[#d05147] text-[#e06a61]"
                                  : "border-[#9c9486]/65 text-[#d4cdbe]"
                            }`}
                          >
                            {ATTRIBUTE_META[check.stat].label} ·{" "}
                            {spent
                              ? "SPENT"
                              : locked
                                ? "LOCKED"
                                : `${check.difficultyLabel} ${odds}%`}
                          </span>
                        ) : null}
                        <span>{choice.label}</span>
                        {locked ? (
                          <span className="ml-1.5 font-sans text-[10px] uppercase tracking-wider text-[#7a7368]">
                            (find clue or raise stat)
                          </span>
                        ) : null}
                        {isPending ? (
                          <span className="ml-2 font-sans text-[10px] uppercase tracking-wider text-[#9c9486]">
                            waiting...
                          </span>
                        ) : null}
                      </span>

                      {showLookaheadPips && !locked && !spent ? (
                        <span
                          title={
                            branch.status === "ready"
                              ? "Branch pre-generated (instant)"
                              : branch.status === "generating"
                                ? "Pre-generating branch..."
                                : branch.status === "error"
                                  ? branch.error || "Generation failed"
                                  : "Idle"
                          }
                          aria-hidden="true"
                          className={`mt-2 h-[5px] w-[5px] shrink-0 rounded-full transition-colors ${
                            branch.status === "ready"
                              ? "bg-[#7f9468]"
                              : branch.status === "generating"
                                ? "loom-dot-pulse bg-[#c99746]"
                                : branch.status === "error"
                                  ? "bg-[#d05147]"
                                  : "bg-[#3c362f]"
                          }`}
                        />
                      ) : null}
                    </button>

                    {branch.status === "error" && !locked && !spent ? (
                      <div className="flex items-center gap-2 pl-5 font-sans text-[11px] text-[#e06a61]">
                        <span className="truncate">{branch.error}</span>
                        <button
                          type="button"
                          onClick={() => onRetryChoice(choice.id)}
                          className="shrink-0 underline hover:text-[#f5f0e5]"
                        >
                          Retry
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div ref={endRef} />
    </div>
  );
}
