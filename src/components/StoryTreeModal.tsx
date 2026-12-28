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

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Chronicle & Branch Tape"
      subtitle={`${allNodes.length} recorded nodes · ${story.visitedNodeIds.length} visited. Rewind any turn or explore prefetched branches.`}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-2">
        {allNodes.map((node) => {
          const isCurrent = node.id === story.currentNodeId;
          const isVisited = visitedSet.has(node.id);
          const loc = story.locations[node.locationId];

          return (
            <div
              key={node.id}
              style={{
                marginInlineStart: `${Math.min(node.depth, 5) * 14}px`,
              }}
              className={`border p-3 transition-colors ${
                isCurrent
                  ? "border-[#c95d43] bg-[#211715]"
                  : isVisited
                    ? "border-[#2e2a25] bg-[#171513]"
                    : "border-dashed border-[#38322c] bg-[#121110]"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-sans text-[11px]">
                    <span className="font-mono text-[#8c8579]">
                      T{node.depth + 1}
                    </span>
                    <span className="font-bold uppercase tracking-[0.08em] text-[#ebe4d6]">
                      {node.sceneTitle}
                    </span>
                    {isCurrent ? (
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#c95d43]">
                        [Current]
                      </span>
                    ) : !isVisited ? (
                      <span className="text-[10px] uppercase tracking-[0.1em] text-[#5cb6d4]">
                        [Prefetched]
                      </span>
                    ) : null}
                  </div>
                  {node.fromChoiceLabel ? (
                    <p className="mt-1 font-serif text-[13px] italic text-[#d9a952]/90">
                      &ldquo;{node.fromChoiceLabel}&rdquo;
                    </p>
                  ) : null}
                  <p className="mt-1 font-sans text-[10px] uppercase tracking-[0.1em] text-[#8c8579]">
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
                    className="border border-[#342f29] bg-[#1c1a17] px-2.5 py-1 font-sans text-[10px] font-bold uppercase tracking-[0.12em] text-[#dcd5c7] hover:border-[#c95d43] hover:text-[#f5f0e5]"
                  >
                    {isVisited ? "Rewind" : "Jump"}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </ModalDialog>
  );
}
