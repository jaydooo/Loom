"use client";

import { useEffect, useState } from "react";
import { resolveNodeLocationLabel } from "@/lib/game/world-lineage";
import type {
  Story,
  StoryNode,
  UsageBucketSummary,
  UsageSummaryResponse,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

function formatUsd(amount: number): string {
  if (amount <= 0) return "$0.00";
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  return `$${amount.toFixed(2)}`;
}

function formatCompact(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

interface StoryTreeModalProps {
  open: boolean;
  onClose: () => void;
  story: Story;
  onJumpToNode: (node: StoryNode) => void;
}

export function StoryTreeModal({
  open,
  onClose,
  story,
  onJumpToNode,
}: StoryTreeModalProps) {
  const [storyUsage, setStoryUsage] = useState<UsageBucketSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch(`/api/usage?storyId=${encodeURIComponent(story.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: UsageSummaryResponse | null) => {
        if (active && data?.storyTotal) {
          setStoryUsage(data.storyTotal);
        }
      })
      .catch(() => {
        // Non-blocking spend readout.
      });
    return () => {
      active = false;
    };
  }, [open, story.id]);

  const allNodes = Object.values(story.nodes).sort(
    (a, b) => a.depth - b.depth || a.createdAt.localeCompare(b.createdAt)
  );
  const visitedSet = new Set(story.visitedNodeIds);
  const currentLoc =
    story.locations[story.nodes[story.currentNodeId]?.locationId ?? ""];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Story Chronicle"
      subtitle={`${allNodes.length} scenes · ${story.visitedNodeIds.length} visited. Rewind any turn or explore alternate branches.`}
      maxWidthClass="max-w-3xl"
      backdropImageUrl={currentLoc?.imageUrl}
    >
      {storyUsage && storyUsage.calls > 0 ? (
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-t border-b border-[#2b251f] py-3">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-[0.66rem] uppercase tracking-[0.14em] text-[#8a8174]">
              Story Spend
            </span>
            <span className="font-display text-base font-semibold text-[#e9c476]">
              {formatUsd(storyUsage.costUsd)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[0.68rem] uppercase tracking-[0.1em] text-[#b8ae9c]">
            <span>
              {formatCompact(storyUsage.inputTokens + storyUsage.outputTokens)} tok
            </span>
            <span>{storyUsage.images} art</span>
            <span>{formatCompact(storyUsage.characters)} chars</span>
          </div>
        </div>
      ) : null}

      <ol className="relative ml-3 border-l border-[#3d352b] pl-7 space-y-1">
        {allNodes.map((node) => {
          const isCurrent = node.id === story.currentNodeId;
          const isVisited = visitedSet.has(node.id);
          const locLabel = resolveNodeLocationLabel(story, node);
          const indentPx = Math.min(node.depth, 4) * 14;

          return (
            <li
              key={node.id}
              style={{ marginInlineStart: `${indentPx}px` }}
              className="relative py-4 border-b border-[#26211c]/80 last:border-b-0"
            >
              {/* Diamond timeline pin anchored directly on the main brass thread */}
              <span
                aria-hidden="true"
                className={`absolute -left-[33px] top-5 h-2.5 w-2.5 rotate-45 ${
                  isCurrent
                    ? "border border-[#faf4e8] bg-[#c95d43]"
                    : isVisited
                      ? "border border-[#d9a952] bg-[#14120f]"
                      : "border border-dashed border-[#5cb6d4] bg-[#0e0d0c]"
                }`}
                style={{
                  transform: `translateX(${-indentPx}px) rotate(45deg)`,
                }}
              />

              <div className="flex flex-wrap items-baseline justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="font-mono text-xs font-semibold text-[#d9a952]">
                      T{String(node.depth + 1).padStart(2, "0")}
                    </span>
                    <span
                      className={`break-words font-display text-lg uppercase tracking-[0.06em] ${
                        isCurrent
                          ? "font-semibold text-[#faf4e8]"
                          : isVisited
                            ? "font-medium text-[#e6dfd1]"
                            : "font-medium text-[#a9c8d4]"
                      }`}
                    >
                      {node.sceneTitle}
                    </span>
                    {isCurrent ? (
                      <span className="font-mono text-[0.66rem] uppercase tracking-[0.14em] text-[#e07a64]">
                        Current
                      </span>
                    ) : !isVisited ? (
                      <span className="font-mono text-[0.66rem] uppercase tracking-[0.14em] text-[#5cb6d4]">
                        Branch Ready
                      </span>
                    ) : null}
                  </div>

                  {node.fromChoiceLabel ? (
                    <p className="loom-prose break-words font-serif text-sm italic text-[#d9c7a4]/90">
                      &ldquo;{node.fromChoiceLabel}&rdquo;
                    </p>
                  ) : null}

                  <p className="break-words font-mono text-[0.66rem] uppercase tracking-[0.1em] text-[#8a8174]">
                    {locLabel} · {node.generatedBy}
                  </p>
                </div>

                {!isCurrent ? (
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToNode(node);
                      onClose();
                    }}
                    className="min-h-[40px] shrink-0 font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#dfd6c5] underline decoration-[#d9a952]/40 underline-offset-4 transition-colors hover:text-[#faf4e8] hover:decoration-[#d9a952]"
                  >
                    {isVisited ? "Rewind ↺" : "Explore ▶"}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </ModalDialog>
  );
}
