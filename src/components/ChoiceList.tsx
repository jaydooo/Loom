"use client";

import { Dices } from "lucide-react";
import type { BranchState } from "@/hooks/useLookaheadEngine";
import { getDecisionRows } from "@/lib/game/checks";
import { difficultyColors, getChoiceBadge } from "@/lib/game/choice-details";
import type { FailureReflection, Story, StoryNode } from "@/lib/game/types";
import { getVoiceMeta } from "@/lib/game/voices";

function CheckBadge({ story, badge }: {
  story: Story;
  badge: NonNullable<ReturnType<typeof getChoiceBadge>>;
}) {
  const color = difficultyColors[badge.difficulty];
  return (
    <span
      className="loom-cut-corner-sm inline-flex max-w-full items-center gap-1 border pl-1.5 font-display text-[0.69rem] font-semibold uppercase tracking-[0.075em]"
      style={{ backgroundColor: color.face, borderColor: color.edge, color: color.ink }}
    >
      <Dices aria-hidden="true" className="size-3 shrink-0" />
      <span className="min-w-0">{getVoiceMeta(story, badge.stat).name} · {badge.difficulty}</span>
      <span className="ml-0.5 self-stretch content-center px-1.5 py-1 font-mono leading-none tracking-normal text-[#fff3de]"
        style={{ backgroundColor: color.well }}>
        {badge.odds}%
      </span>
    </span>
  );
}

function Reflection({ story, reflection }: { story: Story; reflection: FailureReflection }) {
  if (!reflection.voiceId) {
    return <span className="w-full text-[0.8125rem] italic text-[#d6c5a9]">{reflection.text}</span>;
  }
  const voice = getVoiceMeta(story, reflection.voiceId);
  return (
    <span className="w-full text-[0.8125rem] text-[#d3c9dd]">
      <span className="font-display text-xs font-medium uppercase tracking-[0.075em]" style={{ color: voice.hex }}>
        {voice.name}
      </span>
      <span className="mx-1.5 text-[#9c9486]">–</span>{reflection.text}
    </span>
  );
}

function Readiness({ branch }: { branch?: BranchState }) {
  const [title, color] = {
    ready: ["Scene ready", "bg-[#8aa670]"],
    generating: ["Preparing scene…", "loom-dot-pulse bg-[#d9a952]"],
    error: ["Scene unavailable", "bg-[#d05147]"],
    idle: ["Idle", "bg-[#51483b]"],
  }[branch?.status ?? "idle"];
  return <span aria-hidden="true" title={title} className={`mt-2 size-1.5 shrink-0 rotate-45 ${color}`} />;
}

interface ChoiceListProps {
  story: Story;
  node: StoryNode;
  branchMap: Record<string, BranchState>;
  pendingChoiceId: string | null;
  onSelectChoice: (id: string) => void;
  onRetryChoice: (id: string) => void;
  enableSkillChecks: boolean;
  enableInnerVoices: boolean;
  showLookaheadPips: boolean;
}

export function ChoiceList({
  story, node, branchMap, pendingChoiceId, onSelectChoice, onRetryChoice,
  enableSkillChecks, enableInnerVoices, showLookaheadPips,
}: ChoiceListProps) {
  const rows = getDecisionRows(story, node, enableSkillChecks);
  const busy = pendingChoiceId !== null;
  return (
    <ol aria-label="Your move" className="space-y-1.5 [overflow-wrap:anywhere]">
      {rows.map((row, index) => {
        const { choice, gate, reflection } = row;
        const branch = branchMap[choice.id];
        const selected = gate?.allowed && pendingChoiceId === choice.id;
        const badge = getChoiceBadge(story, row, enableSkillChecks);
        const tint = !gate?.allowed ? "text-[#afa28e]"
          : selected ? "bg-[#241815] text-[#f5f0e5]"
          : gate.isRevisit ? "text-[#b5a996] hover:text-[#ebe3d4]"
          : "text-[#e78665] enabled:hover:text-[#fff0d9] enabled:focus-visible:text-[#fff0d9]";
        return (
          <li key={gate ? choice.id : "failed:" + choice.id}>
            <button
              type="button"
              disabled={!gate?.allowed || busy}
              onClick={() => onSelectChoice(choice.id)}
              className={`loom-brush-hover flex min-h-11 w-full items-start gap-2 py-2 pr-2 pl-2.5 text-left font-serif text-[0.96rem] leading-normal focus-visible:outline-1 focus-visible:outline-[#edc880] disabled:cursor-not-allowed ${tint}`}
            >
              <span className="shrink-0 font-display text-[0.9rem] leading-[1.55] font-semibold tabular-nums opacity-90">
                {index + 1}.
              </span>
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 text-pretty">{choice.label}</span>
                {badge && <CheckBadge story={story} badge={badge} />}
                {gate?.isRevisit && (
                  <span className="font-sans text-xs text-[#bfb4a1]">
                    {badge ? `Saved · ${badge.outcome} · original odds` : "Replay saved scene"}
                  </span>
                )}
                {reflection && (!reflection.voiceId || enableInnerVoices) && (
                  <Reflection story={story} reflection={reflection} />
                )}
                {selected && <span className="font-sans text-sm text-[#e8c68e]">Waiting…</span>}
              </span>
              {showLookaheadPips && gate?.allowed && <Readiness branch={branch} />}
            </button>
            {branch?.status === "error" && gate?.allowed && !gate.isRevisit && (
              <div className="flex items-center gap-3 pl-6 text-[0.8125rem] text-[#f09e90]">
                <span role="alert" className="min-w-0 flex-1">{branch.error || "Could not prepare this choice."}</span>
                <button type="button" disabled={busy} onClick={() => onRetryChoice(choice.id)}
                  aria-label={`Retry choice ${index + 1}`} className="min-h-11 shrink-0 px-2 underline underline-offset-4 disabled:opacity-60">
                  Retry
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
