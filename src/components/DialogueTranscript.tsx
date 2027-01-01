"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Loader2, Square, Volume2 } from "lucide-react";
import type { BranchState } from "@/hooks/useLookaheadEngine";
import {
  formatReasoningEffortLabel,
  resolveEffectiveReasoningEffort,
} from "@/lib/ai/reasoning-options";
import { ChoiceList } from "./ChoiceList";
import { stripVoicePerformanceTags } from "@/lib/ai/voice-markup";
import { getTextProviderMeta } from "@/lib/game/model-catalog";
import {
  getVoiceMeta,
  pickDemoVoicePortrait,
  resolveStoryVoices,
} from "@/lib/game/voices";
import type {
  CheckRollResult,
  InnerVoiceLine,
  Story,
  StoryNode,
  StoryVoice,
} from "@/lib/game/types";
import { DiceRollOverlay } from "./DiceRollOverlay";
import { LoomProgressBar } from "./LoomProgressBar";

export type Beat =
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

function RollReceipt({
  result,
  voices,
}: {
  result: CheckRollResult;
  voices?: StoryVoice[];
}) {
  const attr = getVoiceMeta(voices, result.stat);
  const label =
    result.critical === "success"
      ? "Critical Success"
      : result.critical === "failure"
        ? "Critical Failure"
        : result.passed
          ? "Success"
          : "Failure";

  return (
    <p className="inline-flex flex-wrap items-center gap-1.5 border-l-2 border-[#3f382f] pl-2 font-mono text-[0.7rem] uppercase tracking-[0.06em]">
      <span
        style={{ color: attr.hex }}
        className="font-display text-xs font-semibold tracking-[0.09em]"
      >
        {attr.label}
      </span>
      <span className="text-[#9c9486]">
        [{result.difficultyLabel}:{" "}
        <span className={result.passed ? "font-semibold text-[#97b87d]" : "font-semibold text-[#e06a61]"}>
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
  activeVoiceId?: string | null;
  onSelectVoice?: (voiceId: string) => void;
  isMockImages?: boolean;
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
  voiceEnabled?: boolean;
  playingBeatKey?: string | null;
  loadingBeatKey?: string | null;
  onTogglePlayBeat?: (beatKey: string) => void;
}

function BeatVoiceButton({
  beatKey,
  playingBeatKey,
  loadingBeatKey,
  onToggle,
}: {
  beatKey: string;
  playingBeatKey?: string | null;
  loadingBeatKey?: string | null;
  onToggle: (key: string) => void;
}) {
  const isPlaying = playingBeatKey === beatKey;
  const isLoading = loadingBeatKey === beatKey;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(beatKey);
      }}
      aria-label={isPlaying ? "Stop line audio" : "Play line audio"}
      title={isPlaying ? "Stop audio" : "Play line"}
      className={`ml-2 inline-flex h-5 w-5 shrink-0 translate-y-[2px] items-center justify-center rounded-sm transition-colors focus-visible:outline-1 focus-visible:outline-[#d9a952] ${
        isPlaying || isLoading
          ? "text-[#e9c476]"
          : "text-[#6f675b] hover:text-[#dfd6c5]"
      }`}
    >
      {isLoading ? (
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
      ) : isPlaying ? (
        <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
      ) : (
        <Volume2 className="h-3 w-3" aria-hidden="true" />
      )}
    </button>
  );
}

export function DialogueTranscript({
  story,
  lineageNodes,
  currentNode,
  activeDialogueIndex,
  onSelectDialogueIndex,
  activeVoiceId = null,
  onSelectVoice,
  isMockImages = false,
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
  voiceEnabled = false,
  playingBeatKey,
  loadingBeatKey,
  onTogglePlayBeat,
}: DialogueTranscriptProps) {
  const choicesRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [pendingStartedAt, setPendingStartedAt] = useState<number | undefined>(
    undefined
  );

  useEffect(() => {
    if (pendingChoiceId) {
      setPendingStartedAt(Date.now());
    } else {
      setPendingStartedAt(undefined);
    }
  }, [pendingChoiceId]);

  const activeTextModelDetail = useMemo(() => {
    const cfg = story.modelConfig;
    const providerLabel = getTextProviderMeta(cfg.textProvider).label;
    const effort = resolveEffectiveReasoningEffort(cfg);
    if (cfg.textProvider === "mock") return `${providerLabel} · ${cfg.textModel}`;
    const effortSuffix =
      effort && effort !== "default"
        ? ` · ${formatReasoningEffortLabel(effort)} effort`
        : "";
    return `${providerLabel} · ${cfg.textModel}${effortSuffix}`;
  }, [story.modelConfig]);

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
    // On short screens start at the first action instead of skipping past it.
    const choices = choicesRef.current;
    const viewport = choices?.closest(".loom-scroll");
    const listOverflows = choices && viewport && choices.offsetHeight > viewport.clientHeight;
    (listOverflows ? choices : endRef.current)?.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: listOverflows ? "start" : "end",
    });
  }, [currentNode.id, effectiveReveal, rollingCheck]);

  const pastNodes = lineageNodes.slice(0, -1);
  const storyVoices = useMemo(() => resolveStoryVoices(story), [story]);
  const continueBg =
    enableSkillChecks && nextBeat?.kind === "voice"
      ? getVoiceMeta(storyVoices, nextBeat.voice.stat).btnBg
      : "#8e3226";

  return (
    <div className="flex min-h-full flex-col justify-end space-y-5 px-4 pt-4 pb-5 sm:px-7 sm:py-6">
      {/* Prior turn history — dimmed archival tape */}
      {pastNodes.length > 0 ? (
        <div className="space-y-4">
          {pastNodes.map((node) => {
            const loc = story.locations[node.locationId];
            return (
              <div
                key={node.id}
                className="space-y-2.5 opacity-45 transition-opacity hover:opacity-80"
              >
                {node.fromChoiceLabel ? (
                  <p className="loom-prose font-serif text-[0.875rem] leading-snug text-[#e2b65f]">
                    <span className="font-display text-[0.8rem] font-semibold uppercase tracking-[0.09em]">
                      YOU
                    </span>
                    <span className="mx-1.5 opacity-60">&ndash;</span>
                    {node.fromChoiceLabel}
                  </p>
                ) : null}

                {enableSkillChecks && node.checkResult ? (
                  <RollReceipt result={node.checkResult} voices={storyVoices} />
                ) : null}

                <div className="font-mono text-[0.68rem] uppercase tracking-[0.16em] text-[#8c8579]">
                  {loc?.name ?? node.locationId}
                </div>

                <p className="loom-prose font-serif text-[0.875rem] leading-[1.64] text-[#dcd5c7]">
                  {stripVoicePerformanceTags(node.narration)}
                </p>

                {node.dialogue.map((line, i) => {
                  const sp = story.characters[line.speakerId];
                  return (
                    <p
                      key={`${node.id}-d-${i}`}
                      className="loom-prose font-serif text-[0.875rem] leading-[1.64] text-[#dcd5c7]"
                    >
                      <span
                        className="font-display text-[0.8rem] font-semibold uppercase tracking-[0.07em]"
                        style={{ color: sp?.accentColor ?? "#b5ae9f" }}
                      >
                        {sp?.name ?? line.speakerId}
                      </span>
                      <span className="mx-1.5 opacity-55">&ndash;</span>
                      &ldquo;{stripVoicePerformanceTags(line.text)}&rdquo;
                    </p>
                  );
                })}
              </div>
            );
          })}
          <div className="loom-tape-rule pt-1" aria-hidden="true">
            <span className="h-1.5 w-1.5 rotate-45 bg-[#5a4f42]" />
          </div>
        </div>
      ) : null}

      {/* Active turn */}
      <div className="space-y-3.5">
        {currentNode.fromChoiceLabel ? (
          <p className="loom-prose font-serif text-[0.9rem] leading-snug text-[#e2b65f]">
            <span className="font-display text-[0.85rem] font-semibold uppercase tracking-[0.09em]">
              YOU
            </span>
            <span className="mx-1.5 opacity-65">&ndash;</span>
            {currentNode.fromChoiceLabel}
          </p>
        ) : null}

        {enableSkillChecks && currentNode.checkResult ? (
          <RollReceipt result={currentNode.checkResult} voices={storyVoices} />
        ) : null}

        <header className="pt-0.5">
          <h1
            ref={sceneHeadingRef}
            tabIndex={-1}
            className="font-display text-[0.78rem] font-semibold uppercase tracking-[0.18em] text-[#9c9486] outline-none"
          >
            {story.locations[currentNode.locationId]?.name ?? currentNode.locationId}
            <span className="mx-2 text-[#c95d43]">/</span>
            <span className="text-[#c6beae]">{currentNode.sceneTitle}</span>
          </h1>
        </header>

        {/* Sequentially revealed beats */}
        <div className="space-y-3.5">
          {visibleBeats.map((beat, idx) => {
            if (beat.kind === "narration") {
              const beatKey = `${currentNode.id}-n`;
              return (
                <p
                  key={beatKey}
                  className="loom-beat-enter loom-prose font-serif text-[0.95rem] leading-[1.7] text-[#e1dacb]"
                >
                  {stripVoicePerformanceTags(beat.text)}
                  {voiceEnabled && onTogglePlayBeat ? (
                    <BeatVoiceButton
                      beatKey={beatKey}
                      playingBeatKey={playingBeatKey}
                      loadingBeatKey={loadingBeatKey}
                      onToggle={onTogglePlayBeat}
                    />
                  ) : null}
                </p>
              );
            }

            if (beat.kind === "dialogue") {
              const speaker = story.characters[beat.speakerId];
              const isFocused = beat.dialogueIndex === activeDialogueIndex;
              const beatKey = `${currentNode.id}-d-${beat.dialogueIndex}`;
              return (
                <p
                  key={beatKey}
                  onClick={() => onSelectDialogueIndex(beat.dialogueIndex)}
                  className={`loom-beat-enter loom-prose cursor-pointer font-serif text-[0.95rem] leading-[1.7] transition-colors ${
                    isFocused ? "text-[#f4efe3]" : "text-[#e1dacb] hover:text-[#f4efe3]"
                  }`}
                >
                  <span
                    className="font-display text-[0.86rem] font-semibold uppercase tracking-[0.07em]"
                    style={{ color: speaker?.accentColor ?? "#dcd5c7" }}
                  >
                    {speaker?.name ?? beat.speakerId}
                  </span>
                  <span className="mx-1.5 text-[#8c8579]">&ndash;</span>
                  &ldquo;{stripVoicePerformanceTags(beat.text)}&rdquo;
                  {voiceEnabled && onTogglePlayBeat ? (
                    <BeatVoiceButton
                      beatKey={beatKey}
                      playingBeatKey={playingBeatKey}
                      loadingBeatKey={loadingBeatKey}
                      onToggle={onTogglePlayBeat}
                    />
                  ) : null}
                </p>
              );
            }

            const attr = getVoiceMeta(storyVoices, beat.voice.stat);
            const beatKey = `${currentNode.id}-v-${idx}`;
            const voiceArtUrl =
              attr.portraitUrl ||
              (isMockImages
                ? pickDemoVoicePortrait({
                    id: attr.id,
                    name: attr.name,
                    persona: attr.persona,
                    color: attr.hex,
                  })
                : null);
            const isVoiceFocused = activeVoiceId === attr.id;
            return (
              <div
                key={beatKey}
                onClick={() => onSelectVoice?.(attr.id)}
                className={`loom-beat-enter flex items-start gap-3 transition-colors ${
                  onSelectVoice ? "cursor-pointer" : ""
                }`}
              >
                {voiceArtUrl ? (
                  <div
                    className={`loom-oil-frame mt-0.5 aspect-[3/4] w-9 shrink-0 overflow-hidden transition-transform ${
                      isVoiceFocused ? "scale-[1.05]" : "opacity-85 hover:opacity-100"
                    }`}
                    style={{
                      borderColor: isVoiceFocused ? attr.hex : `${attr.hex}88`,
                      boxShadow: isVoiceFocused
                        ? `0 0 14px ${attr.hex}55`
                        : undefined,
                    }}
                  >
                    <img
                      src={voiceArtUrl}
                      alt={attr.name}
                      className="h-full w-full object-cover object-top"
                    />
                  </div>
                ) : null}
                <p className="loom-prose min-w-0 flex-1 font-serif text-[0.95rem] leading-[1.7] text-[#eae3d5]">
                  <span
                    style={{ color: attr.hex }}
                    title={attr.persona || undefined}
                    className="font-display text-[0.86rem] font-semibold uppercase tracking-[0.08em]"
                  >
                    {attr.label}
                  </span>
                  {enableSkillChecks ? (
                    <span className="ml-1.5 font-mono text-[0.72rem] tracking-[0.02em] text-[#9c9486]">
                      [{beat.voice.difficulty}: {beat.voice.outcome}]
                    </span>
                  ) : null}
                  <span className="mx-1.5 text-[#8c8579]">&ndash;</span>
                  {stripVoicePerformanceTags(beat.voice.text)}
                  {voiceEnabled && onTogglePlayBeat ? (
                    <BeatVoiceButton
                      beatKey={beatKey}
                      playingBeatKey={playingBeatKey}
                      loadingBeatKey={loadingBeatKey}
                      onToggle={onTogglePlayBeat}
                    />
                  ) : null}
                </p>
              </div>
            );
          })}
        </div>

        {/* Inked ledger state deltas once revealed */}
        {allRevealed &&
        ((currentNode.statePatch.addInventory?.length ?? 0) > 0 ||
          (currentNode.statePatch.relationshipDeltas?.some((r) => r.delta !== 0) ??
            false)) ? (
          <div className="loom-beat-enter flex flex-wrap gap-2 pt-1">
            {currentNode.statePatch.addInventory?.map((item) => (
              <span
                key={item}
                className="loom-cut-corner-sm border border-[#d9a952]/55 bg-[#201a11] px-2 py-0.5 font-display text-[0.72rem] font-semibold uppercase tracking-[0.12em] text-[#ecc46d]"
              >
                + Item Gained: {item}
              </span>
            ))}
            {currentNode.statePatch.relationshipDeltas
              ?.filter((r) => r.delta !== 0)
              .map((r) => {
                const name = story.characters[r.characterId]?.name ?? r.characterId;
                return (
                  <span
                    key={r.characterId}
                    className={`border px-2 py-0.5 font-display text-[0.72rem] font-semibold uppercase tracking-[0.12em] ${
                      r.delta > 0
                        ? "border-[#7f9468]/60 bg-[#151c12] text-[#9ec084]"
                        : "border-[#d05147]/60 bg-[#231312] text-[#e87970]"
                    }`}
                  >
                    {name}: {r.delta > 0 ? `+${r.delta}` : r.delta}
                  </span>
                );
              })}
          </div>
        ) : null}

        {/* CONTINUE ▶ bar, live 2d6 Dice Roll Plate, or brushed choice list */}
        <div className="pt-2">
          {nextBeat ? (
            <div className="flex items-stretch gap-2">
              <button
                type="button"
                onClick={onAdvanceBeat}
                style={{ backgroundColor: continueBg }}
                className="loom-cut-corner flex min-h-[46px] flex-1 items-center justify-between px-4 py-2.5 font-display text-[0.95rem] font-semibold uppercase tracking-[0.22em] text-[#f7f1e5] shadow-[inset_0_1px_0_rgba(255,248,232,0.24),0_10px_24px_rgba(0,0,0,0.45)] transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-[#f5f0e5]"
              >
                <span>Continue</span>
                <span className="flex items-center gap-2 font-mono text-[0.7rem] font-medium tracking-[0.12em] opacity-90">
                  {enableSkillChecks && nextBeat.kind === "voice"
                    ? getVoiceMeta(storyVoices, nextBeat.voice.stat).label
                    : ""}
                  <span aria-hidden="true">&#9654;</span>
                </span>
              </button>
              <button
                type="button"
                onClick={onSkipToChoices}
                title="Show all lines"
                className="min-h-[46px] border border-[#3f372e] bg-[#181512] px-3 font-display text-[0.72rem] font-semibold uppercase tracking-[0.16em] text-[#b5aa98] transition-colors hover:border-[#d9a952] hover:text-[#f2ece0]"
              >
                Skip
              </button>
            </div>
          ) : rollingCheck ? (
            <DiceRollOverlay
              result={rollingCheck}
              voices={storyVoices}
              onComplete={onFinishRoll}
            />
          ) : (
            <div ref={choicesRef} className="loom-beat-enter">
              <div className="loom-tape-rule pb-3.5" aria-hidden="true">
                <span className="size-1.5 rotate-45 bg-[#8e3226]" />
              </div>
              <ChoiceList
                key={currentNode.id}
                story={story}
                node={currentNode}
                branchMap={branchMap}
                pendingChoiceId={pendingChoiceId}
                onSelectChoice={onSelectChoice}
                onRetryChoice={onRetryChoice}
                enableSkillChecks={enableSkillChecks}
                enableInnerVoices={enableInnerVoices}
                showLookaheadPips={showLookaheadPips}
              />

              {pendingChoiceId ? (
                <div className="pt-2">
                  <LoomProgressBar
                    compact
                    label="Writing next scene…"
                    detail={activeTextModelDetail}
                    startedAt={pendingStartedAt}
                  />
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <div ref={endRef} />
    </div>
  );
}
