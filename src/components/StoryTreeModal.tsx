"use client";

import type { Story, StoryNode } from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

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
      <ol className="relative ml-3 border-l border-[#3d352b] pl-7 space-y-1">
        {allNodes.map((node) => {
          const isCurrent = node.id === story.currentNodeId;
          const isVisited = visitedSet.has(node.id);
          const loc = story.locations[node.locationId];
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
                      className={`font-display text-lg uppercase tracking-[0.06em] ${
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
                    <p className="loom-prose font-serif text-sm italic text-[#d9c7a4]/90">
                      &ldquo;{node.fromChoiceLabel}&rdquo;
                    </p>
                  ) : null}

                  <p className="font-mono text-[0.66rem] uppercase tracking-[0.1em] text-[#8a8174]">
                    {loc?.name ?? node.locationId} · {node.generatedBy}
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
