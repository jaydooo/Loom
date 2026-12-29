"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Loader2, Lock } from "lucide-react";
import {
  DEFAULT_MODEL_CONFIG,
  IMAGE_PROVIDERS,
  STORY_PRESETS,
  TEXT_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
  getVoiceProviderMeta,
} from "@/lib/game/model-catalog";
import { buildProviderKeyHeaders, loadStoredApiKeys } from "@/lib/client-keys";
import { VOICE_PALETTE } from "@/lib/game/voices";
import type {
  CustomVoiceInput,
  ImageProviderId,
  ModelConfig,
  ServerStatus,
  StorySummary,
  TextProviderId,
  VoiceProviderId,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";
import { ModelSettingsModal } from "./ModelSettingsModal";

const DEFAULT_CONFIG_STORAGE_KEY = "loom_default_model_config";
const TITLE_CANVAS_URL = "/demo-art/title-canvas.jpg";
const DEFAULT_ART_STYLE =
  "Expressive impasto oil-on-canvas painting, heavy palette-knife brushwork, rich atmospheric lighting, painterly character portraits";

function loadDefaultConfig(): ModelConfig {
  if (typeof window === "undefined") return DEFAULT_MODEL_CONFIG;
  try {
    const raw = window.localStorage.getItem(DEFAULT_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_MODEL_CONFIG;
    return {
      ...DEFAULT_MODEL_CONFIG,
      ...(JSON.parse(raw) as Partial<ModelConfig>),
    };
  } catch {
    return DEFAULT_MODEL_CONFIG;
  }
}

function LoomEmblem() {
  return (
    <svg
      viewBox="0 0 28 28"
      width="24"
      height="24"
      aria-hidden="true"
      className="text-[#d9a952]"
    >
      <path
        d="M14 2 L26 14 L14 26 L2 14 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        opacity="0.85"
      />
      <path
        d="M14 6 L22 14 L14 22 L6 14 Z"
        fill="none"
        stroke="#e8dfd0"
        strokeWidth="0.9"
        opacity="0.65"
      />
      <path
        d="M2 14 H26 M14 2 V26"
        stroke="currentColor"
        strokeWidth="0.85"
        opacity="0.45"
      />
      <circle cx="14" cy="14" r="1.8" fill="#c95d43" />
    </svg>
  );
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
        <span className="min-w-[110px] text-center font-display text-xs font-medium uppercase tracking-[0.1em] text-[#f2ebdc]">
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

export function LibraryView() {
  const router = useRouter();
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [stories, setStories] = useState<StorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [panel, setPanel] = useState<"title" | "load">("title");
  const [hoverBackdropUrl, setHoverBackdropUrl] = useState<string | null>(null);
  const [selectedLoadId, setSelectedLoadId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  const [selectedSeed, setSelectedSeed] = useState<string>("blank");
  const [title, setTitle] = useState("");
  const [genre, setGenre] = useState("");
  const [premise, setPremise] = useState("");
  const [artStyle, setArtStyle] = useState(DEFAULT_ART_STYLE);
  const [customVoices, setCustomVoices] = useState<CustomVoiceInput[]>([]);
  const [defaultModelConfig, setDefaultModelConfig] = useState<ModelConfig>(
    DEFAULT_MODEL_CONFIG
  );

  const [passcode, setPasscode] = useState("");
  const [authModeForm, setAuthModeForm] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authDisplayName, setAuthDisplayName] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const parallaxRef = useRef<HTMLDivElement>(null);
  const menuNavRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setDefaultModelConfig(loadDefaultConfig());
  }, []);

  // Gentle pointer parallax on the painted panorama (respects reduced motion)
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const handleMove = (event: PointerEvent) => {
      const el = parallaxRef.current;
      if (!el) return;
      const nx = event.clientX / Math.max(window.innerWidth, 1) - 0.5;
      const ny = event.clientY / Math.max(window.innerHeight, 1) - 0.5;
      el.style.transform = `translate3d(${(-nx * 14).toFixed(1)}px, ${(-ny * 10).toFixed(1)}px, 0)`;
    };
    window.addEventListener("pointermove", handleMove, { passive: true });
    return () => window.removeEventListener("pointermove", handleMove);
  }, []);

  // Escape closes Load Story gallery back to the bare Title Screen
  useEffect(() => {
    if (panel !== "load") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPanel("title");
        setHoverBackdropUrl(null);
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [panel]);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const statusRes = await fetch("/api/status");
      const statusData = (await statusRes.json()) as ServerStatus;
      setStatus(statusData);

      if (statusData.defaultModelConfig) {
        const merged = {
          ...DEFAULT_MODEL_CONFIG,
          ...statusData.defaultModelConfig,
        };
        setDefaultModelConfig(merged);
        try {
          window.localStorage.setItem(
            DEFAULT_CONFIG_STORAGE_KEY,
            JSON.stringify(merged)
          );
        } catch {
          // Ignore storage quota errors
        }
      }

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
      if (data.stories.length > 0) {
        setSelectedLoadId((curr) => curr ?? data.stories[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stories.");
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
    setAuthSubmitting(true);
    try {
      const payload =
        status?.authMode === "supabase-auth"
          ? authModeForm === "signup"
            ? {
                action: "signup" as const,
                email: authEmail.trim(),
                password: authPassword,
                ...(authDisplayName.trim()
                  ? { displayName: authDisplayName.trim() }
                  : {}),
              }
            : {
                action: "signin" as const,
                email: authEmail.trim(),
                password: authPassword,
              }
          : { passcode };

      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setAuthError(data.error || "Sign in failed.");
        return;
      }
      setPasscode("");
      setAuthPassword("");
      await fetchAll();
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    await fetch("/api/auth", { method: "DELETE" });
    setStories([]);
    setSelectedLoadId(null);
    setHoverBackdropUrl(null);
    setPanel("title");
    await fetchAll();
  };

  const applySeed = (seedId: string) => {
    setSelectedSeed(seedId);
    setCustomVoices([]);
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

  const handleSaveDefaultConfig = async (next: ModelConfig) => {
    setDefaultModelConfig(next);
    try {
      window.localStorage.setItem(
        DEFAULT_CONFIG_STORAGE_KEY,
        JSON.stringify(next)
      );
    } catch {
      // Ignore storage quota errors
    }
    if (status?.authenticated) {
      try {
        await fetch("/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ defaultModelConfig: next }),
        });
      } catch {
        // Non-fatal; localStorage copy remains saved.
      }
    }
  };

  const cycleTextProvider = (dir: 1 | -1) => {
    const idx = TEXT_PROVIDERS.findIndex(
      (p) => p.id === defaultModelConfig.textProvider
    );
    const next =
      TEXT_PROVIDERS[(idx + dir + TEXT_PROVIDERS.length) % TEXT_PROVIDERS.length];
    setDefaultModelConfig((prev) => ({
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
      (p) => p.id === defaultModelConfig.imageProvider
    );
    const next =
      IMAGE_PROVIDERS[
        (idx + dir + IMAGE_PROVIDERS.length) % IMAGE_PROVIDERS.length
      ];
    setDefaultModelConfig((prev) => ({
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
            defaultModelConfig.textProvider,
            defaultModelConfig.imageProvider
          ),
        },
        body: JSON.stringify({
          title: title.trim(),
          genre: genre.trim(),
          premise: premise.trim(),
          artStyle: artStyle.trim() || DEFAULT_ART_STYLE,
          modelConfig: defaultModelConfig,
          ...(customVoices.some((v) => v.name.trim().length > 0)
            ? {
                customVoices: customVoices
                  .filter((v) => v.name.trim().length > 0)
                  .map((v) => ({
                    name: v.name.trim(),
                    ...(v.persona?.trim() ? { persona: v.persona.trim() } : {}),
                    ...(v.color ? { color: v.color } : {}),
                    ...(v.startingLevel ? { startingLevel: v.startingLevel } : {}),
                  })),
              }
            : {}),
        }),
      });
      const data = (await res.json()) as {
        story?: { id: string };
        error?: string;
      };
      if (!res.ok || !data.story) {
        throw new Error(data.error || "Failed to begin story.");
      }
      setCreateOpen(false);
      router.push(`/play/${data.story.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to begin story.");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    const res = await fetch(`/api/stories/${id}`, { method: "DELETE" });
    if (res.ok) {
      setConfirmDeleteId(null);
      setStories((prev) => {
        const remaining = prev.filter((s) => s.id !== id);
        if (remaining.length === 0) {
          setPanel("title");
          setSelectedLoadId(null);
          setHoverBackdropUrl(null);
        } else if (selectedLoadId === id) {
          setSelectedLoadId(remaining[0].id);
        }
        return remaining;
      });
    }
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const items = Array.from(
      menuNavRef.current?.querySelectorAll<HTMLElement>("a, button") ?? []
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(currentIndex + 1 + items.length) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const isLocked = Boolean(status?.authRequired && !status.authenticated);
  const latestStory = stories[0] ?? null;
  const focusedLoadStory = useMemo(
    () =>
      stories.find((s) => s.id === selectedLoadId) ?? stories[0] ?? null,
    [stories, selectedLoadId]
  );

  const selectedSeedCover =
    selectedSeed === "blank"
      ? TITLE_CANVAS_URL
      : (STORY_PRESETS.find((p) => p.id === selectedSeed)?.coverImage ??
        TITLE_CANVAS_URL);

  const activeBackdropUrl =
    panel === "load"
      ? (focusedLoadStory?.coverImageUrl ?? TITLE_CANVAS_URL)
      : createOpen || settingsOpen
        ? TITLE_CANVAS_URL
        : (hoverBackdropUrl ?? TITLE_CANVAS_URL);

  const menuItemClass =
    "group relative flex min-h-[44px] w-fit items-center gap-3 py-1.5 text-left font-display text-[1.45rem] sm:text-[1.65rem] font-medium uppercase leading-none tracking-[0.14em] text-[#cfc6b6] drop-shadow-[0_2px_16px_rgba(0,0,0,0.88)] transition-all duration-200 hover:translate-x-1.5 hover:text-[#faf4e8] focus-visible:translate-x-1.5 focus-visible:text-[#faf4e8] focus-visible:outline-none";

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#09090a] text-[#dcd5c7]">
      {/* Living full-bleed painted panorama backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div
          ref={parallaxRef}
          className="absolute -inset-6 transition-transform duration-300 ease-out"
        >
          <img
            key={activeBackdropUrl}
            src={activeBackdropUrl}
            alt=""
            aria-hidden="true"
            className="loom-title-drift h-full w-full object-cover object-center transition-opacity duration-700"
          />
        </div>
        {/* Subtle asymmetric dark-left vignette — keeps 80%+ of the painting breathing */}
        <div
          className="absolute inset-0"
          style={{
            background:
              panel === "load"
                ? "linear-gradient(96deg, rgba(9,9,10,0.92) 0%, rgba(9,9,10,0.78) 38%, rgba(9,9,10,0.22) 72%, rgba(9,9,10,0.52) 100%), linear-gradient(180deg, rgba(9,9,10,0.5) 0%, rgba(9,9,10,0.12) 40%, rgba(9,9,10,0.86) 100%)"
                : "linear-gradient(96deg, rgba(9,9,10,0.88) 0%, rgba(9,9,10,0.62) 30%, rgba(9,9,10,0.14) 64%, rgba(9,9,10,0.34) 100%), linear-gradient(180deg, rgba(9,9,10,0.35) 0%, rgba(9,9,10,0.04) 45%, rgba(9,9,10,0.52) 100%)",
          }}
        />
        <div className="loom-grain absolute inset-0" />
      </div>

      {/* Main prestige CRPG landing stage */}
      {panel === "title" ? (
        <div className="relative z-10 flex h-[100dvh] flex-col justify-between px-7 py-9 sm:px-14 sm:py-12 lg:px-20 lg:py-14">
          <header className="space-y-3">
            <div className="flex items-center gap-3">
              <LoomEmblem />
              <span className="h-px w-10 bg-[#d9a952]/55" aria-hidden="true" />
            </div>

            <h1
              className="font-display font-bold uppercase leading-[0.9] tracking-[0.16em] text-[#f5efe2] drop-shadow-[0_6px_28px_rgba(0,0,0,0.82)]"
              style={{ fontSize: "clamp(3.5rem, 2.4rem + 4.8vw, 5.5rem)" }}
            >
              LOOM
            </h1>

            <div className="h-px w-20 bg-[#d9a952]/65" aria-hidden="true" />

            <p className="max-w-xs font-serif text-[0.92rem] italic leading-relaxed text-[#d4ccbc]/90 drop-shadow-[0_2px_12px_rgba(0,0,0,0.9)]">
              An infinite canvas for living stories.
            </p>
          </header>

          {isLocked ? (
            status?.authMode === "supabase-auth" ? (
              <section className="max-w-sm space-y-5">
                <div className="flex items-center gap-6">
                  {(["signin", "signup"] as const).map((mode) => {
                    const active = authModeForm === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setAuthModeForm(mode);
                          setAuthError(null);
                        }}
                        className={`flex min-h-[40px] items-center gap-2 font-display text-sm uppercase tracking-[0.16em] transition-colors ${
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
                        <span>{mode === "signin" ? "Sign In" : "Create Account"}</span>
                      </button>
                    );
                  })}
                </div>

                <p className="font-serif text-xs italic leading-relaxed text-[#b5aa98] drop-shadow-[0_1px_10px_rgba(0,0,0,0.9)]">
                  {authModeForm === "signin"
                    ? "Your worlds and encrypted API keys sync across every device."
                    : "Create a private account with separate saves and an encrypted key vault."}
                </p>

                <form onSubmit={handleUnlock} className="space-y-4">
                  {authModeForm === "signup" ? (
                    <input
                      type="text"
                      value={authDisplayName}
                      onChange={(e) => setAuthDisplayName(e.target.value)}
                      placeholder="Display name (optional)"
                      autoComplete="name"
                      className="loom-ink-input w-full py-2 text-sm"
                    />
                  ) : null}
                  <input
                    type="email"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="Email address..."
                    autoComplete="email"
                    required
                    className="loom-ink-input w-full py-2 text-sm"
                  />
                  <input
                    type="password"
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder={
                      authModeForm === "signup"
                        ? "Password (8+ characters)..."
                        : "Password..."
                    }
                    autoComplete={
                      authModeForm === "signup" ? "new-password" : "current-password"
                    }
                    minLength={authModeForm === "signup" ? 8 : 1}
                    required
                    className="loom-ink-input w-full py-2 text-sm"
                  />
                  {authError ? (
                    <p className="border-l-2 border-[#d05147] pl-2.5 font-serif text-xs text-[#f0bdb8] drop-shadow-[0_1px_8px_rgba(0,0,0,0.9)]">
                      {authError}
                    </p>
                  ) : null}
                  <button
                    type="submit"
                    disabled={authSubmitting}
                    className="loom-cut-corner inline-flex min-h-[44px] items-center gap-3 bg-[#8e3226] px-6 py-2 font-display text-xs font-semibold uppercase tracking-[0.2em] text-[#f5f0e5] transition-colors hover:bg-[#a63a2c] disabled:opacity-60"
                  >
                    <span>
                      {authSubmitting
                        ? "Entering..."
                        : authModeForm === "signup"
                          ? "Create Account"
                          : "Enter Loom"}
                    </span>
                    <span aria-hidden="true">&#9654;</span>
                  </button>
                </form>
              </section>
            ) : (
              <section className="max-w-xs space-y-4">
                <div className="flex items-center gap-2 font-display text-sm font-semibold uppercase tracking-[0.18em] text-[#d9a952]">
                  <Lock className="h-3.5 w-3.5" />
                  Unlock Loom
                </div>
                <p className="font-serif text-xs italic leading-relaxed text-[#b5aa98]">
                  Enter your passcode to access synced worlds.
                </p>
                <form onSubmit={handleUnlock} className="space-y-4">
                  <input
                    type="password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Passcode..."
                    required
                    className="loom-ink-input w-full py-2 text-sm"
                  />
                  {authError ? (
                    <p className="font-mono text-xs text-[#e06a61]">{authError}</p>
                  ) : null}
                  <button
                    type="submit"
                    disabled={authSubmitting}
                    className="loom-cut-corner inline-flex min-h-[44px] items-center gap-3 bg-[#8e3226] px-6 py-2 font-display text-xs font-semibold uppercase tracking-[0.2em] text-[#f5f0e5] transition-colors hover:bg-[#a63a2c] disabled:opacity-60"
                  >
                    <span>{authSubmitting ? "Entering..." : "Enter"}</span>
                    <span aria-hidden="true">&#9654;</span>
                  </button>
                </form>
              </section>
            )
          ) : (
            <main className="space-y-4">
              {error ? (
                <p className="max-w-sm border-l-2 border-[#d05147] pl-3 font-serif text-xs text-[#f0bdb8] drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
                  {error}
                </p>
              ) : null}

              <nav
                ref={menuNavRef}
                aria-label="Main menu"
                onKeyDown={handleMenuKeyDown}
                onMouseLeave={() => setHoverBackdropUrl(null)}
                className="flex flex-col items-start gap-2.5 sm:gap-3.5"
              >
                {latestStory ? (
                  <div className="space-y-0.5">
                    <Link
                      href={`/play/${latestStory.id}`}
                      onMouseEnter={() =>
                        setHoverBackdropUrl(latestStory.coverImageUrl ?? null)
                      }
                      onFocus={() =>
                        setHoverBackdropUrl(latestStory.coverImageUrl ?? null)
                      }
                      className={menuItemClass}
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rotate-45 bg-[#d9a952] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
                      />
                      <span className="-ml-5 transition-[margin] duration-200 group-hover:ml-0 group-focus-visible:ml-0">
                        Continue
                      </span>
                    </Link>
                    <div className="pl-0.5 font-serif text-xs italic text-[#b9b09f]/80 drop-shadow-[0_1px_10px_rgba(0,0,0,0.9)]">
                      {latestStory.title} · Turn{" "}
                      {String(latestStory.currentTurn).padStart(2, "0")}
                    </div>
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    setHoverBackdropUrl(null);
                    setCreateOpen(true);
                  }}
                  onMouseEnter={() => setHoverBackdropUrl(null)}
                  className={menuItemClass}
                >
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rotate-45 bg-[#d9a952] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
                  />
                  <span className="-ml-5 transition-[margin] duration-200 group-hover:ml-0 group-focus-visible:ml-0">
                    New Story
                  </span>
                </button>

                {stories.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLoadId(stories[0]?.id ?? null);
                      setConfirmDeleteId(null);
                      setPanel("load");
                    }}
                    onMouseEnter={() =>
                      setHoverBackdropUrl(latestStory?.coverImageUrl ?? null)
                    }
                    className={menuItemClass}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 rotate-45 bg-[#d9a952] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
                    />
                    <span className="-ml-5 flex items-baseline gap-2.5 transition-[margin] duration-200 group-hover:ml-0 group-focus-visible:ml-0">
                      <span>Load Story</span>
                      <span className="font-mono text-xs font-normal tracking-[0.08em] text-[#a99e90]/80">
                        {String(stories.length).padStart(2, "0")}
                      </span>
                    </span>
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    setHoverBackdropUrl(null);
                    setSettingsOpen(true);
                  }}
                  onMouseEnter={() => setHoverBackdropUrl(null)}
                  className={menuItemClass}
                >
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rotate-45 bg-[#d9a952] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
                  />
                  <span className="-ml-5 transition-[margin] duration-200 group-hover:ml-0 group-focus-visible:ml-0">
                    Settings
                  </span>
                </button>

                {loading ? (
                  <div className="flex items-center gap-2 pt-2 font-mono text-[0.7rem] uppercase tracking-[0.14em] text-[#b5aa98]/75">
                    <Loader2 className="h-3 w-3 animate-spin text-[#d9a952]" />
                    Loading
                  </div>
                ) : null}
              </nav>
            </main>
          )}

          <footer className="flex flex-wrap items-center gap-3 font-mono text-[0.68rem] uppercase tracking-[0.16em] text-[#b5aa98]/70 drop-shadow-[0_1px_8px_rgba(0,0,0,0.9)]">
            <span className="inline-flex items-center gap-2">
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  status?.backend === "supabase" ? "bg-[#7f9468]" : "bg-[#d9a952]"
                }`}
              />
              <span>
                {status?.backend === "supabase" ? "Cloud Sync" : "Local Sync"}
              </span>
            </span>
            {status?.authenticated && status.user ? (
              <span className="text-[#d9d0bf]/80">
                &middot; {status.user.displayName || status.user.email}
              </span>
            ) : null}
            {status?.authMode === "supabase-auth" && status.authenticated ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="ml-2 text-[#a99e90] underline decoration-[#5c5347] underline-offset-4 transition-colors hover:text-[#f5efe2]"
              >
                Sign Out
              </button>
            ) : null}
          </footer>
        </div>
      ) : null}

      {/* FULL-BLEED LOAD STORY GALLERY (ZERO cards, ZERO embedded mini-thumbnails) */}
      {panel === "load" && !isLocked ? (
        <div className="fixed inset-0 z-30 flex h-[100dvh] flex-col justify-between">
          <header className="border-b border-[#342e27]/70">
            <div className="mx-auto flex w-full max-w-[1440px] items-center justify-between gap-4 px-5 py-3 sm:px-10 lg:px-14">
              <div className="flex min-w-0 items-center gap-4 sm:gap-5">
                <button
                  type="button"
                  onClick={() => {
                    setPanel("title");
                    setHoverBackdropUrl(null);
                    setConfirmDeleteId(null);
                  }}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#c8bfb0] transition-colors hover:text-[#faf4e8]"
                >
                  <ArrowLeft className="h-3.5 w-3.5 text-[#d9a952]" />
                  <span>Return</span>
                </button>
                <span className="h-6 w-px bg-[#363028]" aria-hidden="true" />
                <div className="min-w-0">
                  <h2 className="font-display text-xl font-semibold uppercase tracking-[0.09em] text-[#f5efe2] sm:text-2xl">
                    Saved Worlds
                  </h2>
                  <p className="font-mono text-[0.66rem] uppercase tracking-[0.14em] text-[#a99e90]">
                    {stories.length} saved
                  </p>
                </div>
              </div>
              <span
                aria-hidden="true"
                className="hidden border border-[#3a332b] px-1.5 py-0.5 font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#8c8579] sm:inline"
              >
                ESC
              </span>
            </div>
          </header>

          <div className="mx-auto grid min-h-0 w-full max-w-[1440px] flex-1 gap-8 px-5 py-6 sm:px-10 lg:grid-cols-[minmax(300px,420px)_minmax(0,1fr)] lg:gap-16 lg:px-14 lg:py-10">
            {/* Left unboxed numbered vertical list */}
            <div className="loom-scroll min-h-0 overflow-y-auto pr-1 pb-[env(safe-area-inset-bottom)]">
              <ul className="divide-y divide-[#2f2922]/85 border-t border-b border-[#2f2922]/85">
                {stories.map((story, idx) => {
                  const active = focusedLoadStory?.id === story.id;
                  const confirming = confirmDeleteId === story.id;
                  return (
                    <li
                      key={story.id}
                      onMouseEnter={() => {
                        setSelectedLoadId(story.id);
                        setConfirmDeleteId(null);
                      }}
                      className="py-3.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLoadId(story.id);
                          setConfirmDeleteId(null);
                        }}
                        onFocus={() => setSelectedLoadId(story.id)}
                        className="group flex min-h-[44px] w-full items-start gap-3.5 text-left focus-visible:outline-none"
                      >
                        <span className="mt-1 flex w-6 shrink-0 items-center justify-center">
                          {active ? (
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 rotate-45 bg-[#d9a952]"
                            />
                          ) : (
                            <span className="font-mono text-xs text-[#8a8174]">
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate font-display text-lg uppercase tracking-[0.07em] transition-colors ${
                              active
                                ? "font-semibold text-[#faf4e8]"
                                : "font-medium text-[#cfc6b6] group-hover:text-[#f5efe2]"
                            }`}
                          >
                            {story.title}
                          </span>
                          <span className="mt-0.5 block truncate font-serif text-xs italic text-[#a99e90]">
                            {story.currentSceneTitle} &mdash; Turn{" "}
                            {String(story.currentTurn).padStart(2, "0")}
                          </span>
                        </span>
                      </button>

                      {/* Mobile inline actions when selected */}
                      {active ? (
                        <div className="mt-3 flex items-center gap-5 pl-9 lg:hidden">
                          <Link
                            href={`/play/${story.id}`}
                            className="inline-flex min-h-[44px] items-center gap-2 font-display text-xs font-semibold uppercase tracking-[0.18em] text-[#f5efe2]"
                          >
                            <span className="h-1.5 w-1.5 rotate-45 bg-[#c95d43]" />
                            <span>Enter World &#9654;</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => void handleDelete(story.id)}
                            className={`min-h-[44px] font-mono text-[0.68rem] uppercase tracking-[0.12em] ${
                              confirming
                                ? "text-[#f07d73]"
                                : "text-[#8c8579] hover:text-[#e06a61]"
                            }`}
                          >
                            {confirming ? "Confirm Delete?" : "Delete"}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Right unobstructed painted panorama + lower-right unboxed vignette */}
            {focusedLoadStory ? (
              <div className="hidden flex-col justify-end lg:flex">
                <div className="ml-auto max-w-md space-y-3 text-right drop-shadow-[0_4px_20px_rgba(0,0,0,0.92)]">
                  <div className="font-mono text-[0.7rem] uppercase tracking-[0.18em] text-[#e5be6d]">
                    Turn {String(focusedLoadStory.currentTurn).padStart(2, "0")} ·{" "}
                    {focusedLoadStory.nodeCount} Scenes
                  </div>
                  <h3 className="loom-headline font-display text-4xl font-semibold uppercase tracking-[0.06em] text-[#faf4e8]">
                    {focusedLoadStory.title}
                  </h3>
                  <p className="font-serif text-sm italic text-[#d9d0bf]">
                    {focusedLoadStory.currentSceneTitle}
                  </p>
                  <p className="loom-prose line-clamp-3 font-serif text-[0.88rem] leading-relaxed text-[#c6beae]">
                    {focusedLoadStory.premise}
                  </p>

                  <div className="flex items-center justify-end gap-6 pt-3">
                    <button
                      type="button"
                      onClick={() => void handleDelete(focusedLoadStory.id)}
                      className={`min-h-[44px] font-mono text-xs uppercase tracking-[0.14em] transition-colors ${
                        confirmDeleteId === focusedLoadStory.id
                          ? "text-[#f07d73] underline"
                          : "text-[#9c9486] hover:text-[#e06a61]"
                      }`}
                    >
                      {confirmDeleteId === focusedLoadStory.id
                        ? "Confirm Delete?"
                        : "Delete"}
                    </button>
                    <Link
                      href={`/play/${focusedLoadStory.id}`}
                      className="loom-cut-corner inline-flex min-h-[46px] items-center gap-3 bg-[#8e3226] px-7 py-2.5 font-display text-sm font-semibold uppercase tracking-[0.2em] text-[#faf4e8] transition-colors hover:bg-[#a63a2c]"
                    >
                      <span>Enter World</span>
                      <span aria-hidden="true" className="text-xs">
                        &#9654;
                      </span>
                    </Link>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* FULL-BLEED NEW STORY OPEN FOLIO SPREAD */}
      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Begin a New Story"
        subtitle="Start from a blank canvas in any genre, or pick a ready-made story seed."
        maxWidthClass="max-w-5xl"
        backdropImageUrl={selectedSeedCover}
      >
        <form
          onSubmit={handleCreate}
          className="grid gap-10 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-16"
        >
          {/* Left bare-text Spark & Rules rail (ZERO boxes) */}
          <div className="space-y-7">
            <div className="space-y-2.5">
              <div className="font-mono text-[0.68rem] uppercase tracking-[0.18em] text-[#9c9486]">
                Choose a Spark
              </div>
              <div className="flex flex-col items-start gap-1">
                {[
                  {
                    id: "blank",
                    num: "00",
                    label: "Blank Canvas",
                    sub: "Any Genre",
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
                value={
                  defaultModelConfig.enableSkillChecks ? "2d6 Checks" : "Narrative"
                }
                onPrev={() =>
                  setDefaultModelConfig((p) => ({
                    ...p,
                    enableSkillChecks: !p.enableSkillChecks,
                  }))
                }
                onNext={() =>
                  setDefaultModelConfig((p) => ({
                    ...p,
                    enableSkillChecks: !p.enableSkillChecks,
                  }))
                }
              />
              <InlineStepper
                label="Text"
                value={
                  defaultModelConfig.textProvider === "custom"
                    ? "Custom"
                    : defaultModelConfig.textProvider === "runware"
                      ? "Runware"
                      : defaultModelConfig.textProvider === "openrouter"
                        ? "OpenRouter"
                        : getTextProviderMeta(
                            defaultModelConfig.textProvider
                          ).label.split(" ")[0]
                }
                onPrev={() => cycleTextProvider(-1)}
                onNext={() => cycleTextProvider(1)}
              />
              <InlineStepper
                label="Art"
                value={
                  defaultModelConfig.imageProvider === "mock"
                    ? "Demo Oil"
                    : defaultModelConfig.imageProvider === "custom"
                      ? "Custom"
                      : defaultModelConfig.imageProvider === "runware"
                        ? "Runware"
                        : defaultModelConfig.imageProvider === "openrouter"
                          ? "OpenRouter"
                          : getImageProviderMeta(
                              defaultModelConfig.imageProvider
                            ).label.split(" ")[0]
                }
                onPrev={() => cycleImageProvider(-1)}
                onNext={() => cycleImageProvider(1)}
              />
              <InlineStepper
                label="Voice"
                value={
                  defaultModelConfig.enableVoiceNarration &&
                  defaultModelConfig.voiceProvider !== "off"
                    ? "On"
                    : "Off"
                }
                onPrev={() => {
                  setDefaultModelConfig((p) => {
                    const currentlyOn =
                      p.enableVoiceNarration && p.voiceProvider !== "off";
                    if (currentlyOn) {
                      return {
                        ...p,
                        enableVoiceNarration: false,
                        voiceProvider: "off",
                      };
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
                }}
                onNext={() => {
                  setDefaultModelConfig((p) => {
                    const currentlyOn =
                      p.enableVoiceNarration && p.voiceProvider !== "off";
                    if (currentlyOn) {
                      return {
                        ...p,
                        enableVoiceNarration: false,
                        voiceProvider: "off",
                      };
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
                }}
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setCreateOpen(false);
                setSettingsOpen(true);
              }}
              className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-[#a99e90] transition-colors hover:text-[#d9a952]"
            >
              All Settings &rarr;
            </button>
          </div>

          {/* Right Open Folio — write directly onto dark linen */}
          <div className="flex flex-col justify-between gap-8">
            <div className="space-y-7">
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
                  required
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
                  required
                  placeholder="Any world — fantasy, sci-fi, slice of life, horror, romance..."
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
                  required
                  minLength={10}
                  placeholder="Describe the world, who you are, and the moment the story begins..."
                  value={premise}
                  onChange={(e) => setPremise(e.target.value)}
                  className="loom-ink-input w-full resize-none py-2 font-serif text-[0.98rem] leading-[1.75]"
                />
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
                  required
                  value={artStyle}
                  onChange={(e) => setArtStyle(e.target.value)}
                  className="loom-ink-input w-full resize-none py-1.5 font-serif text-sm italic leading-relaxed text-[#d4ccbc]"
                />
              </div>

              <div className="space-y-3 border-t border-[#2b251f] pt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <div className="font-mono text-[0.66rem] uppercase tracking-[0.18em] text-[#9c9486]">
                      Inner Voices
                    </div>
                    <p className="mt-0.5 font-serif text-xs italic text-[#8a8174]">
                      {customVoices.length === 0
                        ? "Auto-invented from your premise (3–6 bespoke voices)."
                        : `${customVoices.length} custom ${customVoices.length === 1 ? "voice" : "voices"} defined for this story.`}
                    </p>
                  </div>
                  {customVoices.length < 10 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCustomVoices((prev) => [
                          ...prev,
                          {
                            name: "",
                            persona: "",
                            color: VOICE_PALETTE[prev.length % VOICE_PALETTE.length],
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
                  <div className="divide-y divide-[#241f1a]">
                    {customVoices.map((voice, idx) => (
                      <div
                        key={idx}
                        className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:gap-3"
                      >
                        <button
                          type="button"
                          title="Cycle voice color"
                          aria-label={`Cycle color for voice ${idx + 1}`}
                          onClick={() =>
                            setCustomVoices((prev) =>
                              prev.map((item, i) => {
                                if (i !== idx) return item;
                                const currIdx = VOICE_PALETTE.indexOf(
                                  (item.color ?? VOICE_PALETTE[0]) as (typeof VOICE_PALETTE)[number]
                                );
                                return {
                                  ...item,
                                  color:
                                    VOICE_PALETTE[
                                      (currIdx + 1) % VOICE_PALETTE.length
                                    ],
                                };
                              })
                            )
                          }
                          className="h-4 w-4 shrink-0 rotate-45 border border-[#0d0c0b]/70 transition-transform hover:scale-110"
                          style={{
                            backgroundColor:
                              voice.color ??
                              VOICE_PALETTE[idx % VOICE_PALETTE.length],
                          }}
                        />
                        <input
                          type="text"
                          maxLength={40}
                          placeholder="Voice name (e.g. Half-Light)"
                          value={voice.name}
                          onChange={(e) =>
                            setCustomVoices((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, name: e.target.value } : item
                              )
                            )
                          }
                          className="loom-ink-input w-full py-1 font-display text-sm uppercase tracking-[0.06em] sm:w-48"
                        />
                        <input
                          type="text"
                          maxLength={220}
                          placeholder="What it notices / persona (optional)"
                          value={voice.persona ?? ""}
                          onChange={(e) =>
                            setCustomVoices((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, persona: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="loom-ink-input min-w-0 flex-1 py-1 font-serif text-xs italic"
                        />
                        <button
                          type="button"
                          aria-label={`Remove voice ${idx + 1}`}
                          onClick={() =>
                            setCustomVoices((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="self-end px-2 py-1 font-mono text-sm text-[#8a8174] transition-colors hover:text-[#e06a61] sm:self-center"
                        >
                          &times;
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-end border-t border-[#2b251f] pt-5">
              <button
                type="submit"
                disabled={creating}
                className="loom-cut-corner inline-flex min-h-[48px] items-center gap-3 bg-[#8e3226] px-8 py-2.5 font-display text-sm font-semibold uppercase tracking-[0.2em] text-[#faf4e8] transition-colors hover:bg-[#a63a2c] disabled:opacity-60"
              >
                <span>{creating ? "Opening Scene..." : "Begin Story"}</span>
                <span aria-hidden="true" className="text-xs">
                  &#9654;
                </span>
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>

      {/* Full-bleed Settings screen right from Title Screen */}
      <ModelSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        modelConfig={defaultModelConfig}
        serverStatus={status}
        backdropImageUrl={TITLE_CANVAS_URL}
        onSaveConfig={handleSaveDefaultConfig}
        onProfileUpdated={() => void fetchAll()}
        onSignOut={handleSignOut}
      />
    </div>
  );
}
