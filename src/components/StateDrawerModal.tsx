"use client";

import { normalizeStats } from "@/lib/game/checks";
import { ATTRIBUTE_META } from "@/lib/game/theme-styles";
import type { Story, StoryNode } from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

interface StateDrawerModalProps {
  open: boolean;
  onClose: () => void;
  story: Story;
  currentNode: StoryNode;
}

export function StateDrawerModal({
  open,
  onClose,
  story,
  currentNode,
}: StateDrawerModalProps) {
  const { stateSnapshot } = currentNode;
  const stats = normalizeStats(stateSnapshot.stats);
  const enableSkillChecks = story.modelConfig.enableSkillChecks ?? true;
  const characters = Object.values(story.characters);
  const flags = Object.entries(stateSnapshot.flags);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Ledger & Dossiers"
      subtitle={`Turn ${stateSnapshot.turn} — ${currentNode.sceneTitle}`}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-6">
        {enableSkillChecks ? (
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(
              [
                { key: "insight" as const, value: stats.insight },
                { key: "psyche" as const, value: stats.psyche },
                { key: "resolve" as const, value: stats.resolve },
                { key: "clout" as const, value: stats.clout },
              ] as const
            ).map((stat) => {
              const meta = ATTRIBUTE_META[stat.key];
              return (
                <div
                  key={stat.key}
                  className="border border-[#2a2622] bg-[#171513] p-3"
                >
                  <div className="flex flex-col gap-0.5 font-sans text-[10px] font-bold uppercase tracking-[0.14em] sm:flex-row sm:items-center sm:justify-between">
                    <span className={meta.text}>{meta.label}</span>
                    <span className="tabular-nums text-[#ebe4d6]">
                      {stat.value}/10
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 bg-[#2a2622]">
                    <div
                      className={`h-full ${meta.bar}`}
                      style={{ width: `${stat.value * 10}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        ) : (
          <section className="border border-[#2a2622] bg-[#171513] px-3.5 py-2.5 font-serif text-sm italic text-[#9c9486]">
            Narrative-Only Mode — dice checks disabled. Toggle anytime in Settings.
          </section>
        )}

        <section className="space-y-2">
          <h2 className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#8c8579]">
            Evidence & Inventory
          </h2>
          {stateSnapshot.inventory.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {stateSnapshot.inventory.map((item) => (
                <span
                  key={item}
                  className="border border-[#d9a952]/35 bg-[#1b1813] px-2.5 py-1 font-serif text-sm text-[#e6d5b2]"
                >
                  {item}
                </span>
              ))}
            </div>
          ) : (
            <p className="font-serif text-sm italic text-[#8c8579]">
              Nothing carried yet.
            </p>
          )}
        </section>

        <section className="space-y-2.5">
          <h2 className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#8c8579]">
            Known Faces ({characters.length})
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {characters.map((char) => {
              const rel = stateSnapshot.relationships[char.id] ?? {
                score: 0,
                note: "Unproven",
              };
              const thumb =
                char.portraits.neutral ?? Object.values(char.portraits)[0];

              return (
                <div
                  key={char.id}
                  className="flex gap-3 border border-[#2a2622] bg-[#171513] p-2.5"
                >
                  <div className="loom-oil-frame h-20 w-[60px] shrink-0 overflow-hidden bg-[#121110]">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={char.name}
                        loading="lazy"
                        className="h-full w-full object-cover object-top"
                      />
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className="truncate font-sans text-[11px] font-extrabold uppercase tracking-[0.08em]"
                        style={{ color: char.accentColor }}
                      >
                        {char.name}
                      </span>
                      <span className="font-mono text-[11px] text-[#d9a952]">
                        {rel.score > 0 ? `+${rel.score}` : rel.score}
                      </span>
                    </div>
                    <p className="font-sans text-[10px] uppercase tracking-[0.08em] text-[#8c8579]">
                      {char.role}
                    </p>
                    <p className="mt-1 line-clamp-2 font-serif text-[13px] leading-snug text-[#d4cdbe]">
                      {rel.note || char.bio}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {flags.length > 0 ? (
          <section className="space-y-2">
            <h2 className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#8c8579]">
              Case Flags
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {flags.map(([key, value]) => (
                <span
                  key={key}
                  className="border border-[#2a2622] bg-[#100f0e] px-2 py-0.5 font-mono text-[10.5px] text-[#9c9486]"
                >
                  {key}={String(value)}
                </span>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </ModalDialog>
  );
}
