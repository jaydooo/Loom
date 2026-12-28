"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Loader2, Lock, Trash2 } from "lucide-react";
import {
  DEFAULT_MODEL_CONFIG,
  IMAGE_PROVIDERS,
  STORY_PRESETS,
  TEXT_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
} from "@/lib/game/model-catalog";
import { buildProviderKeyHeaders } from "@/lib/client-keys";
import type {
  ImageProviderId,
  ModelConfig,
  ServerStatus,
  StorySummary,
  TextProviderId,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

export function LibraryView() {
  const router = useRouter();
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState(STORY_PRESETS[0].id);
  const [title, setTitle] = useState(STORY_PRESETS[0].title);
  const [genre, setGenre] = useState(STORY_PRESETS[0].genre);
  const [premise, setPremise] = useState(STORY_PRESETS[0].premise);
  const [artStyle, setArtStyle] = useState(STORY_PRESETS[0].artStyle);
  const [modelConfig, setModelConfig] = useState<ModelConfig>(
    DEFAULT_MODEL_CONFIG
  );

  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const statusRes = await fetch("/api/status");
      const statusData = (await statusRes.json()) as ServerStatus;
      setStatus(statusData);

      if (statusData.authRequired && !statusData.authenticated) {
        setStories([]);
        return;
      }

      const storiesRes = await fetch("/api/stories");
      if (!storiesRes.ok) {
        throw new Error(`Could not load stories (${storiesRes.status})`);
      }
      const data = (await storiesRes.json()) as { stories: StorySummary[] };
      setStories(data.stories);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load archive.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthError(null);
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    if (!res.ok) {
      setAuthError("Incorrect passcode.");
      return;
    }
    setPasscode("");
    await fetchAll();
  };

  const applyPreset = (presetId: string) => {
    setSelectedPreset(presetId);
    const preset = STORY_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setTitle(preset.title);
    setGenre(preset.genre);
    setPremise(preset.premise);
    setArtStyle(preset.artStyle);
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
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
          title,
          genre,
          premise,
          artStyle,
          modelConfig,
        }),
      });
      const data = (await res.json()) as {
        story?: { id: string };
        error?: string;
      };
      if (!res.ok || !data.story) {
        throw new Error(data.error || "Failed to create chronicle.");
      }
      setCreateOpen(false);
      router.push(`/play/${data.story.id}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create chronicle."
      );
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/stories/${id}`, { method: "DELETE" });
    if (res.ok) {
      setStories((prev) => prev.filter((s) => s.id !== id));
    }
  };

  const isLocked = Boolean(status?.authRequired && !status.authenticated);

  return (
    <div className="relative min-h-[100dvh] bg-[#0f0e0d] text-[#dcd5c7]">
      <div className="loom-grain pointer-events-none fixed inset-0 z-0" />

      <div className="relative z-10 mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
        <header className="flex flex-col gap-6 border-b border-[#2a2622] pb-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2.5">
            <div className="font-sans text-[10px] font-bold uppercase tracking-[0.26em] text-[#8c8579]">
              {status?.backend === "supabase"
                ? "Cloud Case Archive · Supabase"
                : "Case Archive · Local Sync"}
            </div>
            <h1 className="font-serif text-5xl font-semibold tracking-tight text-[#efe8d8]">
              Loom
            </h1>
            <p className="max-w-lg font-serif text-[15.5px] leading-relaxed text-[#a99e90]">
              An oil-painted interactive mystery engine. Every choice buffers
              behind the curtain while you read; every turn unfolds line by
              line.
            </p>
          </div>

          {!isLocked ? (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="min-h-[44px] shrink-0 bg-[#8e3226] px-5 py-3 font-sans text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#f5f0e5] transition-colors hover:bg-[#a83b2d]"
            >
              New Chronicle
            </button>
          ) : null}
        </header>

        {isLocked ? (
          <section className="mx-auto mt-14 max-w-sm border border-[#2e2a25] bg-[#151312] p-6">
            <div className="flex items-center gap-2 font-sans text-[11px] font-bold uppercase tracking-[0.18em] text-[#d9a952]">
              <Lock className="h-3.5 w-3.5" />
              Private Archive
            </div>
            <p className="mt-2 font-serif text-sm text-[#9c9486]">
              Enter your passcode to unlock synced chronicles.
            </p>
            <form onSubmit={handleUnlock} className="mt-4 space-y-3">
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Passcode"
                required
                className="w-full border border-[#342f29] bg-[#0f0e0d] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              />
              {authError ? (
                <p className="text-xs text-[#d05147]">{authError}</p>
              ) : null}
              <button
                type="submit"
                className="w-full bg-[#8e3226] px-4 py-2 font-sans text-[11px] font-bold uppercase tracking-[0.18em] text-[#f5f0e5] hover:bg-[#a83b2d]"
              >
                Unlock
              </button>
            </form>
          </section>
        ) : (
          <main className="mt-10 space-y-12">
            {error ? (
              <div className="border border-[#d05147]/60 bg-[#231413] px-4 py-3 font-serif text-sm text-[#f0bdb8]">
                {error}
              </div>
            ) : null}

            {loading ? (
              <div className="flex items-center gap-2 font-sans text-xs uppercase tracking-[0.18em] text-[#8c8579]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#c95d43]" />
                Opening archive
              </div>
            ) : (
              <>
                {stories.length > 0 ? (
                  <section className="space-y-4">
                    <h2 className="font-sans text-[10.5px] font-bold uppercase tracking-[0.22em] text-[#8c8579]">
                      Active Case Files ({stories.length})
                    </h2>
                    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                      {stories.map((story) => (
                        <article
                          key={story.id}
                          className="group flex flex-col border border-[#2a2622] bg-[#141311] transition-colors hover:border-[#6e685f]"
                        >
                          <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#0b0a09]">
                            {story.coverImageUrl ? (
                              <img
                                src={story.coverImageUrl}
                                alt={story.title}
                                loading="lazy"
                                className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                              />
                            ) : null}
                          </div>
                          <div className="flex flex-1 flex-col justify-between gap-4 p-4">
                            <div className="space-y-1">
                              <div className="font-sans text-[9.5px] font-bold uppercase tracking-[0.18em] text-[#d9a952]">
                                Turn {story.currentTurn} · {story.nodeCount} nodes
                              </div>
                              <h3 className="font-serif text-xl font-semibold text-[#efe8d8]">
                                {story.title}
                              </h3>
                              <p className="font-serif text-xs italic text-[#9c9486]">
                                {story.currentSceneTitle}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/play/${story.id}`}
                                className="flex min-h-[44px] flex-1 items-center justify-center bg-[#8e3226] py-2 font-sans text-[10.5px] font-bold uppercase tracking-[0.18em] text-[#f5f0e5] transition-colors hover:bg-[#a83b2d]"
                              >
                                Resume
                              </Link>
                              <button
                                type="button"
                                onClick={() => void handleDelete(story.id)}
                                aria-label={`Delete ${story.title}`}
                                className="inline-flex h-11 w-11 items-center justify-center border border-[#2e2a25] text-[#8c8579] transition-colors hover:border-[#d05147] hover:text-[#d05147]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                ) : null}

                <section className="space-y-4">
                  <h2 className="font-sans text-[10.5px] font-bold uppercase tracking-[0.22em] text-[#8c8579]">
                    Premises Ready to Begin
                  </h2>
                  <div className="grid gap-5 sm:grid-cols-3">
                    {STORY_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          applyPreset(preset.id);
                          setCreateOpen(true);
                        }}
                        className="group flex flex-col border border-[#2a2622] bg-[#141311] text-left transition-colors hover:border-[#c95d43]/80"
                      >
                        <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#0b0a09]">
                          <img
                            src={preset.coverImage}
                            alt={preset.title}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
                          />
                        </div>
                        <div className="flex flex-1 flex-col justify-between gap-3 p-4">
                          <div className="space-y-1">
                            <span
                              className="block font-sans text-[9.5px] font-bold uppercase tracking-[0.18em]"
                              style={{ color: preset.accent }}
                            >
                              {preset.genre}
                            </span>
                            <h3 className="font-serif text-xl font-semibold text-[#efe8d8] group-hover:text-[#f8f3e8]">
                              {preset.title}
                            </h3>
                            <p className="font-serif text-[13.5px] leading-relaxed text-[#9c9486]">
                              {preset.tagline}
                            </p>
                          </div>
                          <span className="font-sans text-[10px] font-bold uppercase tracking-[0.18em] text-[#c95d43] group-hover:text-[#f5f0e5]">
                            Open file &rarr;
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              </>
            )}
          </main>
        )}
      </div>

      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Open New Chronicle"
        subtitle="Demo mode ships with local impasto oil paintings. Swap live providers anytime in Settings."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-3">
            {STORY_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset.id)}
                className={`border px-3 py-2 text-left text-xs transition-colors ${
                  selectedPreset === preset.id
                    ? "border-[#c95d43] bg-[#211715] text-[#f5f0e5]"
                    : "border-[#2a2622] bg-[#171513] text-[#9c9486] hover:text-[#ebe4d6]"
                }`}
              >
                <div className="font-serif text-sm font-semibold">
                  {preset.title}
                </div>
                <div className="mt-0.5 font-sans text-[9.5px] uppercase tracking-[0.12em] opacity-75">
                  {preset.genre}
                </div>
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Title</span>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Genre</span>
              <input
                type="text"
                required
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="text-[#8c8579]">Premise</span>
            <textarea
              rows={3}
              required
              minLength={10}
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 font-serif text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
            />
          </label>

          <label className="block space-y-1 text-xs">
            <span className="text-[#8c8579]">Painting Direction</span>
            <input
              type="text"
              required
              value={artStyle}
              onChange={(e) => setArtStyle(e.target.value)}
              className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
            />
          </label>

          <div className="grid gap-3 border border-[#2a2622] bg-[#171513] p-3.5 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Text Provider</span>
              <select
                value={modelConfig.textProvider}
                onChange={(e) => {
                  const provider = e.target.value as TextProviderId;
                  const meta = getTextProviderMeta(provider);
                  setModelConfig((prev) => ({
                    ...prev,
                    textProvider: provider,
                    textModel: meta.models[0]?.id ?? "",
                  }));
                }}
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0]"
              >
                {TEXT_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Image Provider</span>
              <select
                value={modelConfig.imageProvider}
                onChange={(e) => {
                  const provider = e.target.value as ImageProviderId;
                  const meta = getImageProviderMeta(provider);
                  setModelConfig((prev) => ({
                    ...prev,
                    imageProvider: provider,
                    imageModel: meta.models[0]?.id ?? "",
                  }));
                }}
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0]"
              >
                {IMAGE_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                setModelConfig((prev) => ({ ...prev, enableSkillChecks: true }))
              }
              className={`border px-3 py-2.5 text-left text-xs transition-colors ${
                modelConfig.enableSkillChecks
                  ? "border-[#c95d43] bg-[#211715] text-[#f5f0e5]"
                  : "border-[#2a2622] bg-[#171513] text-[#9c9486] hover:text-[#ebe4d6]"
              }`}
            >
              <div className="font-sans text-[10.5px] font-bold uppercase tracking-[0.12em]">
                Skill Checks (2d6)
              </div>
              <div className="mt-0.5 text-[11px] opacity-80">
                White &amp; Red dice checks with live odds
              </div>
            </button>
            <button
              type="button"
              onClick={() =>
                setModelConfig((prev) => ({ ...prev, enableSkillChecks: false }))
              }
              className={`border px-3 py-2.5 text-left text-xs transition-colors ${
                !modelConfig.enableSkillChecks
                  ? "border-[#c95d43] bg-[#211715] text-[#f5f0e5]"
                  : "border-[#2a2622] bg-[#171513] text-[#9c9486] hover:text-[#ebe4d6]"
              }`}
            >
              <div className="font-sans text-[10.5px] font-bold uppercase tracking-[0.12em]">
                Narrative Only
              </div>
              <div className="mt-0.5 text-[11px] opacity-80">
                Pure CYOA choices — no dice rolls
              </div>
            </button>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="border border-[#342f29] px-4 py-2 font-sans text-[11px] font-bold uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#f2ece0]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="bg-[#8e3226] px-5 py-2 font-sans text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#f5f0e5] hover:bg-[#a83b2d] disabled:opacity-60"
            >
              {creating ? "Painting Scene..." : "Begin"}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
