"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { buildProviderKeyHeaders, loadStoredApiKeys } from "@/lib/client-keys";
import {
  IMAGE_PROVIDERS,
  STORY_PRESETS,
  TEXT_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
  getVoiceProviderMeta,
} from "@/lib/game/model-catalog";
import { VOICE_PALETTE, slugifyVoiceId } from "@/lib/game/voices";
import type {
  CustomVoiceInput,
  ImageProviderId,
  ModelConfig,
  ServerStatus,
  StartingRelationship,
  StoryBlueprint,
  StoryCastSeed,
  TextProviderId,
  VoiceProviderId,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

const TITLE_CANVAS_URL = "/demo-art/title-canvas.jpg";
const DEFAULT_ART_STYLE =
  "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, rich atmospheric lighting, painterly character portraits";

type FolioTab = "world" | "protagonist" | "cast" | "voices";
type Stage = "folio" | "blueprint";
type RerollSection = "all" | "protagonist" | "cast" | "voices" | "hook";

const RELATIONSHIP_ORDER: StartingRelationship[] = [
  "stranger",
  "ally",
  "rival",
  "complicated",
];

function relationshipLabel(rel: StartingRelationship): string {
  switch (rel) {
    case "ally":
      return "Ally";
    case "rival":
      return "Rival";
    case "complicated":
      return "Complicated";
    default:
      return "Stranger";
  }
}

function relationshipColor(rel: StartingRelationship): string {
  switch (rel) {
    case "ally":
      return "#9ec084";
    case "rival":
      return "#e06a61";
    case "complicated":
      return "#d9a952";
    default:
      return "#a99e90";
  }
}

function parseGearInput(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function InlineStepper({
  label,
  value,
  onPrev,
  onNext,
}: {
  label: string;
  value: string;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 py-2.5">
      <span className="font-mono text-[0.68rem] uppercase tracking-[0.14em] text-[#9c9486]">
        {label}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onPrev}
          aria-label={`Previous ${label}`}
          className="inline-flex min-h-[36px] min-w-[28px] items-center justify-center text-xs text-[#9c9486] transition-colors hover:text-[#d9a952]"
        >
          &#9664;
        </button>
        <span className="min-w-[100px] text-center font-display text-xs font-medium uppercase tracking-[0.1em] text-[#f2ebdc]">
          {value}
        </span>
        <button
          type="button"
          onClick={onNext}
          aria-label={`Next ${label}`}
          className="inline-flex min-h-[36px] min-w-[28px] items-center justify-center text-xs text-[#9c9486] transition-colors hover:text-[#d9a952]"
        >
          &#9654;
        </button>
      </div>
    </div>
  );
}

interface NewStoryModalProps {
  open: boolean;
  onClose: () => void;
  status: ServerStatus | null;
  modelConfig: ModelConfig;
  onChangeModelConfig: (updater: (prev: ModelConfig) => ModelConfig) => void;
  onOpenSettings: () => void;
}

export function NewStoryModal({
  open,
  onClose,
  status,
  modelConfig,
  onChangeModelConfig,
  onOpenSettings,
}: NewStoryModalProps) {
  const router = useRouter();

  const [stage, setStage] = useState<Stage>("folio");
  const [folioTab, setFolioTab] = useState<FolioTab>("world");
  const [selectedSeed, setSelectedSeed] = useState<string>("blank");

  // Stage 1 — World & Tone
  const [title, setTitle] = useState("");
  const [genre, setGenre] = useState("");
  const [premise, setPremise] = useState("");
  const [openingHook, setOpeningHook] = useState("");
  const [directorNotes, setDirectorNotes] = useState("");
  const [artStyle, setArtStyle] = useState(DEFAULT_ART_STYLE);

  // Stage 1 — Protagonist
  const [protName, setProtName] = useState("");
  const [protArchetype, setProtArchetype] = useState("");
  const [protAppearance, setProtAppearance] = useState("");
  const [protSecret, setProtSecret] = useState("");
  const [protGearRaw, setProtGearRaw] = useState("");

  // Stage 1 — Cast & Inner Voices
  const [castSeeds, setCastSeeds] = useState<StoryCastSeed[]>([]);
  const [customVoices, setCustomVoices] = useState<CustomVoiceInput[]>([]);

  // Stage 2 — Editable Story Blueprint
  const [blueprint, setBlueprint] = useState<StoryBlueprint | null>(null);
  const [refinementNote, setRefinementNote] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [rerolling, setRerolling] = useState<RerollSection | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open]);

  const applySeed = (seedId: string) => {
    setSelectedSeed(seedId);
    setCustomVoices([]);
    setCastSeeds([]);
    setOpeningHook("");
    setDirectorNotes("");
    setProtName("");
    setProtArchetype("");
    setProtAppearance("");
    setProtSecret("");
    setProtGearRaw("");
    setBlueprint(null);
    setStage("folio");
    if (seedId === "blank") {
      setTitle("");
      setGenre("");
      setPremise("");
      setArtStyle(DEFAULT_ART_STYLE);
      return;
    }
    const preset = STORY_PRESETS.find((p) => p.id === seedId);
    if (!preset) return;
    setTitle(preset.title);
    setGenre(preset.genre);
    setPremise(preset.premise);
    setArtStyle(preset.artStyle);
  };

  const cycleTextProvider = (dir: 1 | -1) => {
    const idx = TEXT_PROVIDERS.findIndex(
      (p) => p.id === modelConfig.textProvider
    );
    const next =
      TEXT_PROVIDERS[(idx + dir + TEXT_PROVIDERS.length) % TEXT_PROVIDERS.length];
    onChangeModelConfig((prev) => ({
      ...prev,
      textProvider: next.id as TextProviderId,
      textModel: next.models[0]?.id ?? "",
      ...(next.id === "custom"
        ? {
            customBaseUrl:
              prev.customBaseUrl?.trim() || "https://api.refuseless.com/v1",
          }
        : {}),
    }));
  };

  const cycleImageProvider = (dir: 1 | -1) => {
    const idx = IMAGE_PROVIDERS.findIndex(
      (p) => p.id === modelConfig.imageProvider
    );
    const next =
      IMAGE_PROVIDERS[
        (idx + dir + IMAGE_PROVIDERS.length) % IMAGE_PROVIDERS.length
      ];
    onChangeModelConfig((prev) => ({
      ...prev,
      imageProvider: next.id as ImageProviderId,
      imageModel: next.models[0]?.id ?? "",
      ...(next.id === "custom"
        ? {
            customBaseUrl:
              prev.customBaseUrl?.trim() || "https://api.refuseless.com/v1",
          }
        : {}),
    }));
  };

  const toggleVoiceQuick = () => {
    onChangeModelConfig((p) => {
      const currentlyOn = p.enableVoiceNarration && p.voiceProvider !== "off";
      if (currentlyOn) {
        return { ...p, enableVoiceNarration: false, voiceProvider: "off" };
      }
      if (p.voiceProvider !== "off") {
        return { ...p, enableVoiceNarration: true };
      }
      const localKeys = loadStoredApiKeys();
      const candidates: Array<Exclude<VoiceProviderId, "off">> = [
        "elevenlabs",
        "fish",
        "deepinfra",
        "google",
      ];
      const matched =
        candidates.find(
          (provider) =>
            Boolean(status?.profileKeys?.[provider]) ||
            Boolean(status?.configuredProviders?.[provider]) ||
            Boolean(localKeys[provider]?.trim())
        ) ?? "elevenlabs";
      const meta = getVoiceProviderMeta(matched);
      return {
        ...p,
        enableVoiceNarration: true,
        voiceProvider: matched,
        voiceModel: meta.models[0]?.id ?? "",
        narratorVoiceId: meta.voices[0]?.id ?? "",
      };
    });
  };

  const buildSeedPayload = () => {
    const gear = parseGearInput(protGearRaw);
    const hasProtagonistSeed = Boolean(
      protName.trim() ||
        protArchetype.trim() ||
        protAppearance.trim() ||
        protSecret.trim() ||
        gear.length > 0
    );
    const cleanedCast = castSeeds
      .filter((c) => c.name.trim().length > 0)
      .map((c) => ({
        name: c.name.trim(),
        ...(c.role?.trim() ? { role: c.role.trim() } : {}),
        ...(c.bio?.trim() ? { bio: c.bio.trim() } : {}),
        relationship: c.relationship ?? "stranger",
      }));
    const cleanedVoices = customVoices
      .filter((v) => v.name.trim().length > 0)
      .map((v) => ({
        name: v.name.trim(),
        ...(v.persona?.trim() ? { persona: v.persona.trim() } : {}),
        ...(v.color ? { color: v.color } : {}),
        ...(v.startingLevel ? { startingLevel: v.startingLevel } : {}),
      }));

    return {
      title: title.trim(),
      genre: genre.trim(),
      premise: premise.trim(),
      artStyle: artStyle.trim() || DEFAULT_ART_STYLE,
      ...(openingHook.trim() ? { openingHook: openingHook.trim() } : {}),
      ...(directorNotes.trim() ? { directorNotes: directorNotes.trim() } : {}),
      ...(hasProtagonistSeed
        ? {
            protagonistSeed: {
              ...(protName.trim() ? { name: protName.trim() } : {}),
              ...(protArchetype.trim()
                ? { archetype: protArchetype.trim() }
                : {}),
              ...(protAppearance.trim()
                ? { appearance: protAppearance.trim() }
                : {}),
              ...(protSecret.trim() ? { goalOrSecret: protSecret.trim() } : {}),
              ...(gear.length > 0 ? { startingGear: gear } : {}),
            },
          }
        : {}),
      ...(cleanedCast.length > 0 ? { castSeeds: cleanedCast } : {}),
      ...(cleanedVoices.length > 0 ? { customVoices: cleanedVoices } : {}),
    };
  };

  const validateBasics = (): boolean => {
    if (!title.trim()) {
      setFolioTab("world");
      setError("Give your story a title first.");
      return false;
    }
    if (!genre.trim()) {
      setFolioTab("world");
      setError("Add a genre or tone (for example: Coastal Noir, Space Opera).");
      return false;
    }
    if (premise.trim().length < 10) {
      setFolioTab("world");
      setError("Write at least a sentence for your premise (10+ characters).");
      return false;
    }
    return true;
  };

  const requestBlueprint = async (options?: {
    rerollSection?: RerollSection;
    existing?: StoryBlueprint | null;
    note?: string;
  }) => {
    if (!validateBasics()) return;
    setError(null);
    if (options?.rerollSection) {
      setRerolling(options.rerollSection);
    } else {
      setDrafting(true);
    }
    try {
      const seedPayload = buildSeedPayload();
      const res = await fetch("/api/stories/blueprint", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(modelConfig.textProvider, undefined),
        },
        body: JSON.stringify({
          ...seedPayload,
          modelConfig,
          ...(options?.existing ? { existingBlueprint: options.existing } : {}),
          ...(options?.rerollSection
            ? { rerollSection: options.rerollSection }
            : {}),
          ...(options?.note?.trim()
            ? { refinementNote: options.note.trim() }
            : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        blueprint?: StoryBlueprint;
        error?: string;
      };
      if (!res.ok || !data.blueprint) {
        throw new Error(data.error || "Could not draft story blueprint.");
      }
      setBlueprint(data.blueprint);
      setStage("blueprint");
      if (options?.note) {
        setRefinementNote("");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not draft story blueprint."
      );
    } finally {
      setDrafting(false);
      setRerolling(null);
    }
  };

  const handleBeginStory = async (approvedBlueprint?: StoryBlueprint) => {
    if (!validateBasics()) return;
    setCreating(true);
    setError(null);
    try {
      const seedPayload = buildSeedPayload();
      const res = await fetch("/api/stories", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildProviderKeyHeaders(
            modelConfig.textProvider,
            modelConfig.imageProvider
          ),
        },
        body: JSON.stringify({
          ...seedPayload,
          modelConfig,
          ...(approvedBlueprint
            ? {
                blueprint: approvedBlueprint,
                customVoices: approvedBlueprint.voices.map((v) => ({
                  name: v.name,
                  persona: v.persona,
                  color: v.color,
                  startingLevel: v.startingLevel,
                })),
              }
            : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        story?: { id: string };
        error?: string;
      };
      if (!res.ok || !data.story) {
        throw new Error(data.error || "Failed to begin story.");
      }
      onClose();
      router.push(`/play/${data.story.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to begin story.");
    } finally {
      setCreating(false);
    }
  };

  const protagonistCount = [
    protName,
    protArchetype,
    protAppearance,
    protSecret,
    protGearRaw,
  ].filter((v) => v.trim().length > 0).length;
  const activeCastCount = castSeeds.filter((c) => c.name.trim().length > 0).length;
  const activeVoiceCount = customVoices.filter((v) => v.name.trim().length > 0).length;

  const folioTabs: Array<{ id: FolioTab; label: string; count?: number }> = [
    { id: "world", label: "World & Tone" },
    {
      id: "protagonist",
      label: "Protagonist",
      count: protagonistCount > 0 ? protagonistCount : undefined,
    },
    {
      id: "cast",
      label: "Cast",
      count: activeCastCount > 0 ? activeCastCount : undefined,
    },
    {
      id: "voices",
      label: "Inner Voices",
      count: activeVoiceCount > 0 ? activeVoiceCount : undefined,
    },
  ];

  const cycleRelationship = (
    current: StartingRelationship | undefined
  ): StartingRelationship => {
    const idx = Math.max(0, RELATIONSHIP_ORDER.indexOf(current ?? "stranger"));
    return RELATIONSHIP_ORDER[(idx + 1) % RELATIONSHIP_ORDER.length];
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={stage === "folio" ? "New Story" : "Story Blueprint"}
      subtitle={
        stage === "folio"
          ? "Shape as much or as little as you want, then preview an editable Session Zero draft."
          : "Edit any line, re-roll individual sections, or guide the AI before Turn 1."
      }
      maxWidthClass="max-w-5xl"
      backdropImageUrl={TITLE_CANVAS_URL}
    >
      {stage === "folio" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void requestBlueprint();
          }}
          className="grid gap-10 md:grid-cols-[220px_minmax(0,1fr)] md:gap-14"
        >
          {/* Left column: Seeds & quick model steppers */}
          <div className="space-y-8">
            <div>
              <h3 className="mb-3 font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]">
                Seeds
              </h3>
              <div className="space-y-1">
                {[
                  {
                    id: "blank",
                    num: "00",
                    label: "Blank Canvas",
                    sub: "Write your own premise",
                  },
                  ...STORY_PRESETS.map((p, i) => ({
                    id: p.id,
                    num: String(i + 1).padStart(2, "0"),
                    label: p.title,
                    sub: p.genre,
                  })),
                ].map((seed) => {
                  const active = selectedSeed === seed.id;
                  return (
                    <button
                      key={seed.id}
                      type="button"
                      onClick={() => applySeed(seed.id)}
                      className="group flex min-h-[44px] w-full items-start gap-3 py-1.5 text-left focus-visible:outline-none"
                    >
                      <span className="mt-1.5 flex w-5 shrink-0 items-center justify-center">
                        {active ? (
                          <span className="h-2 w-2 rotate-45 bg-[#d9a952]" />
                        ) : (
                          <span className="font-mono text-[0.68rem] text-[#7d7468]">
                            {seed.num}
                          </span>
                        )}
                      </span>
                      <span className="min-w-0">
                        <span
                          className={`block truncate font-display text-sm uppercase tracking-[0.09em] transition-colors ${
                            active
                              ? "font-semibold text-[#faf4e8]"
                              : "font-medium text-[#b5aa98] group-hover:text-[#f2ebdc]"
                          }`}
                        >
                          {seed.label}
                        </span>
                        <span className="block font-serif text-[0.72rem] italic text-[#8a8174]">
                          {seed.sub}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="divide-y divide-[#2b251f] border-t border-b border-[#2b251f]">
              <InlineStepper
                label="Rules"
                value={modelConfig.enableSkillChecks ? "2d6 Checks" : "Narrative"}
                onPrev={() =>
                  onChangeModelConfig((p) => ({
                    ...p,
                    enableSkillChecks: !p.enableSkillChecks,
                  }))
                }
                onNext={() =>
                  onChangeModelConfig((p) => ({
                    ...p,
                    enableSkillChecks: !p.enableSkillChecks,
                  }))
                }
              />
              <InlineStepper
                label="Text"
                value={
                  modelConfig.textProvider === "custom"
                    ? "Custom"
                    : modelConfig.textProvider === "runware"
                      ? "Runware"
                      : modelConfig.textProvider === "openrouter"
                        ? "OpenRouter"
                        : getTextProviderMeta(
                            modelConfig.textProvider
                          ).label.split(" ")[0]
                }
                onPrev={() => cycleTextProvider(-1)}
                onNext={() => cycleTextProvider(1)}
              />
              <InlineStepper
                label="Art"
                value={
                  modelConfig.imageProvider === "mock"
                    ? "Demo Oil"
                    : modelConfig.imageProvider === "custom"
                      ? "Custom"
                      : modelConfig.imageProvider === "runware"
                        ? "Runware"
                        : modelConfig.imageProvider === "openrouter"
                          ? "OpenRouter"
                          : getImageProviderMeta(
                              modelConfig.imageProvider
                            ).label.split(" ")[0]
                }
                onPrev={() => cycleImageProvider(-1)}
                onNext={() => cycleImageProvider(1)}
              />
              <InlineStepper
                label="Voice"
                value={
                  modelConfig.enableVoiceNarration &&
                  modelConfig.voiceProvider !== "off"
                    ? "On"
                    : "Off"
                }
                onPrev={toggleVoiceQuick}
                onNext={toggleVoiceQuick}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:text-[#d9a952]"
            >
              All Settings &rarr;
            </button>
          </div>

          {/* Right column: Tabbed Guided CRPG Folio */}
          <div className="flex min-w-0 flex-col justify-between gap-8">
            <div className="space-y-6">
              <div
                role="tablist"
                aria-label="Story creation sections"
                className="flex flex-wrap gap-x-6 gap-y-2 border-b border-[#2b251f] pb-3"
              >
                {folioTabs.map((tab) => {
                  const active = folioTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setFolioTab(tab.id)}
                      className={`inline-flex min-h-[38px] items-center gap-2 font-display text-xs uppercase tracking-[0.15em] transition-colors focus-visible:outline-none sm:text-sm ${
                        active
                          ? "font-semibold text-[#faf4e8]"
                          : "font-medium text-[#8a8174] hover:text-[#dfd6c5]"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rotate-45 ${
                          active ? "bg-[#d9a952]" : "bg-transparent"
                        }`}
                      />
                      <span>{tab.label}</span>
                      {tab.count ? (
                        <span className="font-mono text-[0.65rem] text-[#d9a952]">
                          ({tab.count})
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {folioTab === "world" ? (
                <div className="space-y-6">
                  <div>
                    <label
                      htmlFor="new-story-title"
                      className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                    >
                      Title
                    </label>
                    <input
                      id="new-story-title"
                      type="text"
                      placeholder="Untitled Story..."
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="loom-ink-input w-full py-2 font-display text-3xl font-semibold uppercase tracking-[0.06em] sm:text-4xl"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="new-story-genre"
                      className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                    >
                      Genre &amp; Tone
                    </label>
                    <input
                      id="new-story-genre"
                      type="text"
                      placeholder="Any world — coastal noir, grimdark fantasy, sci-fi thriller, romance..."
                      value={genre}
                      onChange={(e) => setGenre(e.target.value)}
                      className="loom-ink-input w-full py-2 font-serif text-base italic"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="new-story-premise"
                      className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                    >
                      Premise
                    </label>
                    <textarea
                      id="new-story-premise"
                      rows={4}
                      placeholder="Describe the world, the core conflict, and who you are..."
                      value={premise}
                      onChange={(e) => setPremise(e.target.value)}
                      className="loom-ink-input w-full resize-none py-2 font-serif text-[0.98rem] leading-[1.75]"
                    />
                  </div>

                  <div className="grid gap-6 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="new-story-hook"
                        className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                      >
                        Opening Situation (Optional)
                      </label>
                      <textarea
                        id="new-story-hook"
                        rows={2}
                        placeholder="Start mid-argument, waking in a cell, stepping off a ferry..."
                        value={openingHook}
                        onChange={(e) => setOpeningHook(e.target.value)}
                        className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm italic leading-relaxed"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="new-story-director"
                        className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                      >
                        Director Notes &amp; Boundaries (Optional)
                      </label>
                      <textarea
                        id="new-story-director"
                        rows={2}
                        placeholder="Tone rules, tropes to lean into, or things to avoid..."
                        value={directorNotes}
                        onChange={(e) => setDirectorNotes(e.target.value)}
                        className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm italic leading-relaxed"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="new-story-art"
                      className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                    >
                      Art Direction
                    </label>
                    <textarea
                      id="new-story-art"
                      rows={2}
                      value={artStyle}
                      onChange={(e) => setArtStyle(e.target.value)}
                      className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm italic leading-relaxed text-[#d4ccbc]"
                    />
                  </div>
                </div>
              ) : null}

              {folioTab === "protagonist" ? (
                <div className="space-y-6">
                  <p className="font-serif text-sm italic text-[#999080]">
                    Leave any line blank and the Session Zero blueprint will draft it for you to review and edit.
                  </p>
                  <div className="grid gap-6 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="new-prot-name"
                        className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                      >
                        Name
                      </label>
                      <input
                        id="new-prot-name"
                        type="text"
                        placeholder="e.g. Mara Voss"
                        value={protName}
                        onChange={(e) => setProtName(e.target.value)}
                        className="loom-ink-input w-full py-2 font-display text-lg uppercase tracking-[0.08em]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="new-prot-archetype"
                        className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                      >
                        Archetype / Role
                      </label>
                      <input
                        id="new-prot-archetype"
                        type="text"
                        placeholder="e.g. Disgraced Harbor Medic"
                        value={protArchetype}
                        onChange={(e) => setProtArchetype(e.target.value)}
                        className="loom-ink-input w-full py-2 font-serif text-base italic"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="new-prot-appearance"
                      className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                    >
                      Appearance (Drives Your Full-Body Portrait)
                    </label>
                    <textarea
                      id="new-prot-appearance"
                      rows={3}
                      placeholder="Face, hair, build, bearing, scars, coat style..."
                      value={protAppearance}
                      onChange={(e) => setProtAppearance(e.target.value)}
                      className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm leading-relaxed"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="new-prot-secret"
                      className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                    >
                      Secret, Flaw, or Personal Goal
                    </label>
                    <input
                      id="new-prot-secret"
                      type="text"
                      placeholder="What are you hiding, running from, or willing to bleed for?"
                      value={protSecret}
                      onChange={(e) => setProtSecret(e.target.value)}
                      className="loom-ink-input w-full py-2 font-serif text-sm italic"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="new-prot-gear"
                      className="mb-1 block font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]"
                    >
                      Starting Gear (Comma-Separated)
                    </label>
                    <input
                      id="new-prot-gear"
                      type="text"
                      placeholder="e.g. Wet Wool Coat, Brass Compass, Forged Pass"
                      value={protGearRaw}
                      onChange={(e) => setProtGearRaw(e.target.value)}
                      className="loom-ink-input w-full py-2 font-mono text-xs text-[#e9c476]"
                    />
                  </div>
                </div>
              ) : null}

              {folioTab === "cast" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <p className="font-serif text-sm italic text-[#999080]">
                      {castSeeds.length === 0
                        ? "No characters seeded yet — the AI will invent 2–3 starting NPCs in your blueprint."
                        : "Seed up to 4 starting characters. Blank details will be fleshed out in the blueprint."}
                    </p>
                    {castSeeds.length < 4 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCastSeeds((prev) => [
                            ...prev,
                            { name: "", role: "", bio: "", relationship: "stranger" },
                          ])
                        }
                        className="min-h-[36px] font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#d9a952] transition-colors hover:text-[#f7dba0]"
                      >
                        + Add Character
                      </button>
                    ) : null}
                  </div>

                  {castSeeds.length > 0 ? (
                    <div className="divide-y divide-[#25201b] border-t border-b border-[#25201b]">
                      {castSeeds.map((member, idx) => (
                        <div key={idx} className="space-y-3 py-4">
                          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
                            <input
                              type="text"
                              placeholder="Character name..."
                              value={member.name}
                              onChange={(e) =>
                                setCastSeeds((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, name: e.target.value } : item
                                  )
                                )
                              }
                              className="loom-ink-input py-1 font-display text-sm uppercase tracking-[0.08em]"
                            />
                            <input
                              type="text"
                              placeholder="Role or title..."
                              value={member.role ?? ""}
                              onChange={(e) =>
                                setCastSeeds((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, role: e.target.value } : item
                                  )
                                )
                              }
                              className="loom-ink-input py-1 font-serif text-sm italic"
                            />
                            <div className="flex items-center gap-4">
                              <button
                                type="button"
                                onClick={() =>
                                  setCastSeeds((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? {
                                            ...item,
                                            relationship: cycleRelationship(
                                              item.relationship
                                            ),
                                          }
                                        : item
                                    )
                                  )
                                }
                                style={{
                                  color: relationshipColor(
                                    member.relationship ?? "stranger"
                                  ),
                                }}
                                className="font-mono text-[0.68rem] uppercase tracking-[0.12em] transition-opacity hover:opacity-80"
                              >
                                ◆ {relationshipLabel(member.relationship ?? "stranger")}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setCastSeeds((prev) =>
                                    prev.filter((_, i) => i !== idx)
                                  )
                                }
                                className="font-mono text-[0.66rem] uppercase tracking-[0.12em] text-[#8a8174] hover:text-[#e06a61]"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                          <input
                            type="text"
                            placeholder="Bio, motive, or secret..."
                            value={member.bio ?? ""}
                            onChange={(e) =>
                              setCastSeeds((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, bio: e.target.value } : item
                                )
                              )
                            }
                            className="loom-ink-input w-full py-1 font-serif text-xs italic text-[#cfc6b5]"
                          />
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {folioTab === "voices" ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <p className="font-serif text-sm italic text-[#999080]">
                      {customVoices.length === 0
                        ? "Auto-invented from your premise (3–6 bespoke voices)."
                        : `${customVoices.length} custom ${customVoices.length === 1 ? "voice" : "voices"} defined.`}
                    </p>
                    {customVoices.length < 10 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCustomVoices((prev) => [
                            ...prev,
                            {
                              name: "",
                              persona: "",
                              color:
                                VOICE_PALETTE[prev.length % VOICE_PALETTE.length],
                              startingLevel: 5,
                            },
                          ])
                        }
                        className="min-h-[36px] font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#d9a952] transition-colors hover:text-[#f7dba0]"
                      >
                        + Add Custom Voice
                      </button>
                    ) : null}
                  </div>

                  {customVoices.length > 0 ? (
                    <div className="divide-y divide-[#25201b] border-t border-b border-[#25201b]">
                      {customVoices.map((voice, idx) => (
                        <div
                          key={idx}
                          className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-3"
                        >
                          <button
                            type="button"
                            aria-label="Cycle voice color"
                            onClick={() =>
                              setCustomVoices((prev) =>
                                prev.map((v, i) => {
                                  if (i !== idx) return v;
                                  const currIdx = (
                                    VOICE_PALETTE as readonly string[]
                                  ).indexOf(v.color ?? VOICE_PALETTE[0]);
                                  return {
                                    ...v,
                                    color:
                                      VOICE_PALETTE[
                                        (currIdx + 1) % VOICE_PALETTE.length
                                      ],
                                  };
                                })
                              )
                            }
                            style={{
                              backgroundColor:
                                voice.color ??
                                VOICE_PALETTE[idx % VOICE_PALETTE.length],
                            }}
                            className="h-4 w-4 shrink-0 rotate-45 border border-[#0d0c0b]"
                          />
                          <input
                            type="text"
                            placeholder="Voice name..."
                            value={voice.name}
                            onChange={(e) =>
                              setCustomVoices((prev) =>
                                prev.map((v, i) =>
                                  i === idx ? { ...v, name: e.target.value } : v
                                )
                              )
                            }
                            className="loom-ink-input min-w-0 py-1 font-display text-xs uppercase tracking-[0.1em] sm:w-40"
                          />
                          <input
                            type="text"
                            placeholder="What it obsesses over..."
                            value={voice.persona ?? ""}
                            onChange={(e) =>
                              setCustomVoices((prev) =>
                                prev.map((v, i) =>
                                  i === idx
                                    ? { ...v, persona: e.target.value }
                                    : v
                                )
                              )
                            }
                            className="loom-ink-input min-w-0 flex-1 py-1 font-serif text-xs italic"
                          />
                          <div className="flex shrink-0 items-center gap-3">
                            <span className="font-mono text-[0.68rem] text-[#e9c476]">
                              LV {voice.startingLevel ?? 5}
                            </span>
                            <button
                              type="button"
                              aria-label="Remove custom voice"
                              onClick={() =>
                                setCustomVoices((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="font-mono text-[0.66rem] uppercase tracking-[0.12em] text-[#8a8174] hover:text-[#e06a61]"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2b251f] pt-5">
              <div className="flex flex-wrap items-center gap-5">
                {error ? (
                  <p className="font-serif text-xs text-[#f0bdb8]">{error}</p>
                ) : null}
                <button
                  type="button"
                  disabled={creating || drafting}
                  onClick={() => void handleBeginStory()}
                  className="min-h-[44px] font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#a99e90] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                >
                  {creating ? "Opening..." : "Skip to Turn 1"}
                </button>
              </div>
              <button
                type="submit"
                disabled={drafting || creating}
                className="loom-cut-corner inline-flex min-h-[48px] items-center gap-3 bg-[#8e3226] px-8 py-3 font-display text-sm font-semibold uppercase tracking-[0.2em] text-[#faf4e8] transition-colors hover:bg-[#a63a2c] disabled:opacity-60"
              >
                <span>
                  {drafting ? "Drafting Blueprint..." : "Draft Story Blueprint"}
                </span>
                <span aria-hidden="true" className="text-xs">
                  &#9654;
                </span>
              </button>
            </div>
          </div>
        </form>
      ) : blueprint ? (
        <div className="space-y-8">
          {/* Top Session Zero action bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2b251f] pb-4">
            <button
              type="button"
              onClick={() => {
                setStage("folio");
                setError(null);
              }}
              className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
            >
              &larr; Edit Pitch
            </button>
            <button
              type="button"
              disabled={rerolling !== null || creating}
              onClick={() =>
                void requestBlueprint({
                  rerollSection: "all",
                  existing: blueprint,
                })
              }
              className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-[#d9a952] transition-colors hover:text-[#f7dba0] disabled:opacity-40"
            >
              {rerolling === "all" ? "Re-rolling..." : "Re-roll All"}
            </button>
          </div>

          {/* Session Zero GM Prompts + Refine */}
          <section className="space-y-3 border-b border-[#2b251f] pb-6">
            <div className="font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#d9a952]">
              Session Zero &mdash; Refine With the Director
            </div>
            {blueprint.gmQuestions.length > 0 ? (
              <div className="space-y-2.5">
                {blueprint.gmQuestions.map((item, idx) => (
                  <div key={idx} className="space-y-1">
                    <p className="font-serif text-sm text-[#e6dfd1]">
                      {item.question}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setRefinementNote((prev) =>
                          prev.trim()
                            ? `${prev.trim()} ${item.suggestion}`
                            : item.suggestion
                        )
                      }
                      className="text-left font-serif text-xs italic text-[#b9ae9c] underline decoration-[#d9a952]/35 underline-offset-4 transition-colors hover:text-[#faf4e8] hover:decoration-[#d9a952]"
                    >
                      + Use: &ldquo;{item.suggestion}&rdquo;
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:gap-4">
              <input
                type="text"
                placeholder="Tell the director what to change, darken, swap, or deepen..."
                value={refinementNote}
                onChange={(e) => setRefinementNote(e.target.value)}
                className="loom-ink-input min-w-0 flex-1 py-1.5 font-serif text-sm italic"
              />
              <button
                type="button"
                disabled={
                  !refinementNote.trim() || rerolling !== null || drafting
                }
                onClick={() =>
                  void requestBlueprint({
                    existing: blueprint,
                    note: refinementNote,
                  })
                }
                className="shrink-0 self-start font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#e9c476] transition-colors hover:text-[#faf4e8] disabled:opacity-40 sm:self-center"
              >
                {drafting ? "Refining..." : "Refine Blueprint"}
              </button>
            </div>
          </section>

          {/* 1. Opening Location & Hook */}
          <section className="space-y-4 border-b border-[#2b251f] pb-6">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-display text-sm font-semibold uppercase tracking-[0.15em] text-[#faf4e8]">
                Opening Location &amp; Hook
              </h3>
              <button
                type="button"
                disabled={rerolling !== null}
                onClick={() =>
                  void requestBlueprint({
                    rerollSection: "hook",
                    existing: blueprint,
                  })
                }
                className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8] disabled:opacity-40"
              >
                {rerolling === "hook" ? "Re-rolling..." : "Re-roll Hook"}
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <input
                type="text"
                aria-label="Opening location name"
                value={blueprint.location.name}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          location: {
                            ...prev.location,
                            name: e.target.value,
                            id: slugifyVoiceId(e.target.value) || prev.location.id,
                          },
                        }
                      : prev
                  )
                }
                className="loom-ink-input py-1.5 font-display text-base uppercase tracking-[0.06em]"
              />
              <input
                type="text"
                aria-label="Opening location description"
                value={blueprint.location.description}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          location: {
                            ...prev.location,
                            description: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="loom-ink-input py-1.5 font-serif text-sm italic"
              />
            </div>
            <textarea
              rows={3}
              aria-label="Opening hook"
              value={blueprint.openingHook}
              onChange={(e) =>
                setBlueprint((prev) =>
                  prev ? { ...prev, openingHook: e.target.value } : prev
                )
              }
              className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm leading-relaxed"
            />
          </section>

          {/* 2. Protagonist & Loadout */}
          <section className="space-y-4 border-b border-[#2b251f] pb-6">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-display text-sm font-semibold uppercase tracking-[0.15em] text-[#faf4e8]">
                Protagonist &amp; Loadout
              </h3>
              <button
                type="button"
                disabled={rerolling !== null}
                onClick={() =>
                  void requestBlueprint({
                    rerollSection: "protagonist",
                    existing: blueprint,
                  })
                }
                className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8] disabled:opacity-40"
              >
                {rerolling === "protagonist"
                  ? "Re-rolling..."
                  : "Re-roll Protagonist"}
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <input
                type="text"
                aria-label="Protagonist name"
                value={blueprint.protagonist.name}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          protagonist: {
                            ...prev.protagonist,
                            name: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="loom-ink-input py-1.5 font-display text-base uppercase tracking-[0.06em]"
              />
              <input
                type="text"
                aria-label="Protagonist archetype"
                value={blueprint.protagonist.archetype}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          protagonist: {
                            ...prev.protagonist,
                            archetype: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="loom-ink-input py-1.5 font-serif text-sm italic"
              />
            </div>
            <textarea
              rows={2}
              aria-label="Protagonist appearance"
              value={blueprint.protagonist.appearance}
              onChange={(e) =>
                setBlueprint((prev) =>
                  prev
                    ? {
                        ...prev,
                        protagonist: {
                          ...prev.protagonist,
                          appearance: e.target.value,
                          visualPrompt: e.target.value,
                        },
                      }
                    : prev
                )
              }
              className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm leading-relaxed"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <input
                type="text"
                aria-label="Protagonist secret or goal"
                placeholder="Personal secret or goal..."
                value={blueprint.protagonist.goalOrSecret ?? ""}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          protagonist: {
                            ...prev.protagonist,
                            goalOrSecret: e.target.value,
                          },
                        }
                      : prev
                  )
                }
                className="loom-ink-input py-1.5 font-serif text-sm italic"
              />
              <input
                type="text"
                aria-label="Starting gear"
                placeholder="Gear, comma-separated..."
                value={blueprint.protagonist.startingGear.join(", ")}
                onChange={(e) =>
                  setBlueprint((prev) =>
                    prev
                      ? {
                          ...prev,
                          protagonist: {
                            ...prev.protagonist,
                            startingGear: parseGearInput(e.target.value),
                          },
                        }
                      : prev
                  )
                }
                className="loom-ink-input py-1.5 font-mono text-xs text-[#e9c476]"
              />
            </div>
          </section>

          {/* 3. Starting Cast */}
          <section className="space-y-4 border-b border-[#2b251f] pb-6">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h3 className="font-display text-sm font-semibold uppercase tracking-[0.15em] text-[#faf4e8]">
                Starting Cast ({blueprint.cast.length})
              </h3>
              <div className="flex items-center gap-5">
                {blueprint.cast.length < 4 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setBlueprint((prev) =>
                        prev
                          ? {
                              ...prev,
                              cast: [
                                ...prev.cast,
                                {
                                  id: `npc-${prev.cast.length + 1}`,
                                  name: "New Contact",
                                  role: "Witness",
                                  bio: "Holds a piece of the truth.",
                                  visualPrompt:
                                    "Impasto oil-painted bust portrait",
                                  accentColor:
                                    VOICE_PALETTE[
                                      prev.cast.length % VOICE_PALETTE.length
                                    ],
                                  relationship: "stranger",
                                },
                              ],
                            }
                          : prev
                      )
                    }
                    className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] hover:text-[#faf4e8]"
                  >
                    + Add NPC
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={rerolling !== null}
                  onClick={() =>
                    void requestBlueprint({
                      rerollSection: "cast",
                      existing: blueprint,
                    })
                  }
                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8] disabled:opacity-40"
                >
                  {rerolling === "cast" ? "Re-rolling..." : "Re-roll Cast"}
                </button>
              </div>
            </div>

            <div className="divide-y divide-[#25201b]">
              {blueprint.cast.map((member, idx) => (
                <div key={member.id + idx} className="space-y-2 py-3">
                  <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
                    <input
                      type="text"
                      value={member.name}
                      onChange={(e) =>
                        setBlueprint((prev) =>
                          prev
                            ? {
                                ...prev,
                                cast: prev.cast.map((c, i) =>
                                  i === idx
                                    ? {
                                        ...c,
                                        name: e.target.value,
                                        id:
                                          slugifyVoiceId(e.target.value) ||
                                          c.id,
                                      }
                                    : c
                                ),
                              }
                            : prev
                        )
                      }
                      className="loom-ink-input py-1 font-display text-sm uppercase tracking-[0.07em]"
                    />
                    <input
                      type="text"
                      value={member.role}
                      onChange={(e) =>
                        setBlueprint((prev) =>
                          prev
                            ? {
                                ...prev,
                                cast: prev.cast.map((c, i) =>
                                  i === idx ? { ...c, role: e.target.value } : c
                                ),
                              }
                            : prev
                        )
                      }
                      className="loom-ink-input py-1 font-serif text-sm italic"
                    />
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() =>
                          setBlueprint((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  cast: prev.cast.map((c, i) =>
                                    i === idx
                                      ? {
                                          ...c,
                                          relationship: cycleRelationship(
                                            c.relationship
                                          ),
                                        }
                                      : c
                                  ),
                                }
                              : prev
                          )
                        }
                        style={{ color: relationshipColor(member.relationship) }}
                        className="font-mono text-[0.68rem] uppercase tracking-[0.12em]"
                      >
                        ◆ {relationshipLabel(member.relationship)}
                      </button>
                      {blueprint.cast.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setBlueprint((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    cast: prev.cast.filter((_, i) => i !== idx),
                                  }
                                : prev
                            )
                          }
                          className="font-mono text-[0.66rem] uppercase tracking-[0.12em] text-[#8a8174] hover:text-[#e06a61]"
                        >
                          Remove
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={member.bio}
                    onChange={(e) =>
                      setBlueprint((prev) =>
                        prev
                          ? {
                              ...prev,
                              cast: prev.cast.map((c, i) =>
                                i === idx ? { ...c, bio: e.target.value } : c
                              ),
                            }
                          : prev
                      )
                    }
                    className="loom-ink-input w-full py-1 font-serif text-xs italic text-[#cfc6b5]"
                  />
                </div>
              ))}
            </div>
          </section>

          {/* 4. Inner Voices */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h3 className="font-display text-sm font-semibold uppercase tracking-[0.15em] text-[#faf4e8]">
                Inner Voices ({blueprint.voices.length})
              </h3>
              <div className="flex items-center gap-5">
                {blueprint.voices.length < 10 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setBlueprint((prev) =>
                        prev
                          ? {
                              ...prev,
                              voices: [
                                ...prev.voices,
                                {
                                  id: `voice-${prev.voices.length + 1}`,
                                  name: "New Voice",
                                  persona: "Notices what everyone else misses.",
                                  color:
                                    VOICE_PALETTE[
                                      prev.voices.length % VOICE_PALETTE.length
                                    ],
                                  startingLevel: 5,
                                },
                              ],
                            }
                          : prev
                      )
                    }
                    className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] hover:text-[#faf4e8]"
                  >
                    + Add Voice
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={rerolling !== null}
                  onClick={() =>
                    void requestBlueprint({
                      rerollSection: "voices",
                      existing: blueprint,
                    })
                  }
                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8] disabled:opacity-40"
                >
                  {rerolling === "voices" ? "Re-rolling..." : "Re-roll Voices"}
                </button>
              </div>
            </div>

            <div className="divide-y divide-[#25201b]">
              {blueprint.voices.map((voice, idx) => (
                <div
                  key={voice.id + idx}
                  className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3"
                >
                  <button
                    type="button"
                    aria-label="Cycle voice color"
                    onClick={() =>
                      setBlueprint((prev) =>
                        prev
                          ? {
                              ...prev,
                              voices: prev.voices.map((v, i) => {
                                if (i !== idx) return v;
                                const currIdx = (
                                  VOICE_PALETTE as readonly string[]
                                ).indexOf(v.color);
                                return {
                                  ...v,
                                  color:
                                    VOICE_PALETTE[
                                      (currIdx + 1) % VOICE_PALETTE.length
                                    ],
                                };
                              }),
                            }
                          : prev
                      )
                    }
                    style={{ backgroundColor: voice.color }}
                    className="h-4 w-4 shrink-0 rotate-45 border border-[#0d0c0b]"
                  />
                  <input
                    type="text"
                    value={voice.name}
                    onChange={(e) =>
                      setBlueprint((prev) =>
                        prev
                          ? {
                              ...prev,
                              voices: prev.voices.map((v, i) =>
                                i === idx
                                  ? {
                                      ...v,
                                      name: e.target.value,
                                      id:
                                        slugifyVoiceId(e.target.value) || v.id,
                                    }
                                  : v
                              ),
                            }
                          : prev
                      )
                    }
                    className="loom-ink-input min-w-0 py-1 font-display text-xs uppercase tracking-[0.1em] sm:w-44"
                  />
                  <input
                    type="text"
                    value={voice.persona}
                    onChange={(e) =>
                      setBlueprint((prev) =>
                        prev
                          ? {
                              ...prev,
                              voices: prev.voices.map((v, i) =>
                                i === idx ? { ...v, persona: e.target.value } : v
                              ),
                            }
                          : prev
                      )
                    }
                    className="loom-ink-input min-w-0 flex-1 py-1 font-serif text-xs italic"
                  />
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="font-mono text-[0.68rem] text-[#e9c476]">
                      LV {voice.startingLevel}
                    </span>
                    {blueprint.voices.length > 1 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setBlueprint((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  voices: prev.voices.filter((_, i) => i !== idx),
                                }
                              : prev
                          )
                        }
                        className="font-mono text-[0.66rem] uppercase tracking-[0.12em] text-[#8a8174] hover:text-[#e06a61]"
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2b251f] pt-5">
            <div className="flex flex-wrap items-center gap-5">
              {error ? (
                <p className="font-serif text-xs text-[#f0bdb8]">{error}</p>
              ) : null}
              <button
                type="button"
                onClick={() => setStage("folio")}
                className="min-h-[44px] font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#a99e90] hover:text-[#faf4e8]"
              >
                &larr; Back to Pitch
              </button>
            </div>
            <button
              type="button"
              disabled={creating || rerolling !== null || drafting}
              onClick={() => void handleBeginStory(blueprint)}
              className="loom-cut-corner inline-flex min-h-[48px] items-center gap-3 bg-[#8e3226] px-8 py-3 font-display text-sm font-semibold uppercase tracking-[0.2em] text-[#faf4e8] transition-colors hover:bg-[#a63a2c] disabled:opacity-60"
            >
              <span>
                {creating ? "Opening Story..." : "Lock In & Begin Story"}
              </span>
              <span aria-hidden="true" className="text-xs">
                &#9654;
              </span>
            </button>
          </div>
        </div>
      ) : null}
    </ModalDialog>
  );
}
