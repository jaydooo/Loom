"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IMAGE_PROVIDERS,
  KEY_PROVIDER_CONNECTIONS,
  TEXT_PROVIDERS,
  VOICE_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
  getVoiceProviderMeta,
} from "@/lib/game/model-catalog";
import {
  formatEffortSummary,
  formatReasoningEffortLabel,
  getReasoningEffortOptionsForModel,
  isRefuselessBaseUrl,
  makeModelEffortKey,
  normalizeReasoningEffortForModel,
  resolveEffectiveReasoningEffort,
} from "@/lib/ai/reasoning-options";
import {
  filterCuratedModels,
  loadCachedDiscoveredCatalog,
  pickPreferredModelForProvider,
  saveCachedDiscoveredCatalog,
  toggleCuratedModelId,
} from "@/lib/client-model-catalog";
import { getVoiceExpressiveProfile } from "@/lib/ai/voice-markup";
import { loadStoredApiKeys, saveStoredApiKeys } from "@/lib/client-keys";
import type {
  ApiKeyBag,
  ApiKeyProvider,
  DiscoveredModel,
  ImageProviderId,
  ModelConfig,
  ProviderDiscoveryResult,
  ServerStatus,
  TextProviderId,
  UsageSummaryResponse,
  VoiceProviderId,
  VoiceScope,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";
import { LoomProgressBar } from "./LoomProgressBar";

export type SettingsCategory =
  | "pacing"
  | "connections"
  | "text"
  | "painting"
  | "voice"
  | "usage"
  | "account";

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

interface ModelSettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialCategory?: SettingsCategory;
  modelConfig: ModelConfig;
  serverStatus: ServerStatus | null;
  backdropImageUrl?: string;
  isStoryContext?: boolean;
  onSaveConfig: (next: ModelConfig) => Promise<void>;
  onSaveDefaultConfig?: (next: ModelConfig) => Promise<void>;
  onProfileUpdated?: () => void | Promise<void>;
  onSignOut?: () => void | Promise<void>;
  onRetryFailed?: () => void;
  onRegenerateBranches?: () => void;
}

type Category = SettingsCategory;

type PipelineStepStatus = "pending" | "running" | "pass" | "fail";

interface PipelineStepResult {
  id: string;
  label: string;
  status: PipelineStepStatus;
  durationMs?: number;
  detail?: string;
}

const INITIAL_PIPELINE_STEPS: PipelineStepResult[] = [
  { id: "world", label: "01 World Pitch", status: "pending" },
  { id: "vibes", label: "02 Art Vibes", status: "pending" },
  { id: "character", label: "03 Character Pitch", status: "pending" },
  { id: "folio", label: "04 GM Folio", status: "pending" },
  { id: "opening", label: "05 Turn 1 Opening", status: "pending" },
  { id: "prefetch", label: "06 Turn 2 Prefetch", status: "pending" },
  { id: "cleanup", label: "07 Cleanup", status: "pending" },
];

function formatPipelineDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

const DEFAULT_CUSTOM_URL = "https://api.refuseless.com/v1";
const DEFAULT_CUSTOM_VOICE_URL = "http://127.0.0.1:8880/v1";

// Module-level cache keeps reopening Settings instant during a session.
const discoveredCatalogCache: Partial<
  Record<ApiKeyProvider, ProviderDiscoveryResult>
> = {};

const PROVIDER_LABELS: Record<ApiKeyProvider, string> = {
  runware: "Runware",
  google: "Google AI Studio",
  openrouter: "OpenRouter",
  openai: "OpenAI",
  custom: "Custom (OpenAI-Compatible)",
  anthropic: "Anthropic Claude",
  fal: "fal.ai",
  elevenlabs: "ElevenLabs",
  fish: "Fish Audio",
  deepinfra: "DeepInfra",
};

function ArrowStepperRow({
  label,
  description,
  valueLabel,
  onPrev,
  onNext,
}: {
  label: string;
  description?: string;
  valueLabel: string;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          onPrev();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          onNext();
        }
      }}
      className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8"
    >
      <div className="min-w-0">
        <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
          {label}
        </div>
        {description ? (
          <p className="mt-1 font-serif text-xs italic leading-relaxed text-[#999080]">
            {description}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-3 self-start sm:self-center">
        <button
          type="button"
          onClick={onPrev}
          aria-label={`Previous ${label}`}
          className="inline-flex min-h-[44px] min-w-[40px] items-center justify-center font-display text-sm text-[#9c9486] transition-colors hover:text-[#d9a952] focus-visible:text-[#d9a952] focus-visible:outline-none"
        >
          &#9664;
        </button>
        <span className="min-w-[140px] max-w-[200px] truncate text-center font-display text-sm font-medium uppercase tracking-[0.1em] text-[#f5efe2] sm:min-w-[168px]">
          {valueLabel}
        </span>
        <button
          type="button"
          onClick={onNext}
          aria-label={`Next ${label}`}
          className="inline-flex min-h-[44px] min-w-[40px] items-center justify-center font-display text-sm text-[#9c9486] transition-colors hover:text-[#d9a952] focus-visible:text-[#d9a952] focus-visible:outline-none"
        >
          &#9654;
        </button>
      </div>
    </div>
  );
}

function SwitchRow({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="group flex min-h-[44px] w-full flex-col gap-2 py-5 text-left sm:flex-row sm:items-center sm:justify-between sm:gap-8 focus-visible:outline-none"
    >
      <div className="min-w-0">
        <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db] transition-colors group-hover:text-[#faf4e8] group-focus-visible:text-[#d9a952]">
          {label}
        </div>
        <p className="mt-1 font-serif text-xs italic leading-relaxed text-[#999080]">
          {description}
        </p>
      </div>

      <span className="flex shrink-0 items-center gap-2.5 self-start sm:self-center">
        <span
          aria-hidden="true"
          className={`h-2 w-2 rotate-45 transition-colors ${
            checked ? "bg-[#d9a952]" : "border border-[#5c5347] bg-transparent"
          }`}
        />
        <span
          className={`min-w-[36px] text-right font-mono text-xs font-semibold uppercase tracking-[0.14em] ${
            checked ? "text-[#e9c476]" : "text-[#786f63]"
          }`}
        >
          {checked ? "ON" : "OFF"}
        </span>
      </span>
    </button>
  );
}

function mergeModelsForPicker(
  live: DiscoveredModel[] | undefined,
  presets: Array<{ id: string; label: string; note: string }>
): DiscoveredModel[] {
  const seen = new Set<string>();
  const out: DiscoveredModel[] = [];
  for (const item of live ?? []) {
    const id = item.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  for (const preset of presets) {
    const id = preset.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label: preset.label,
      note: preset.note,
      source: "preset",
    });
  }
  return out;
}

export function ModelSettingsModal({
  open,
  onClose,
  initialCategory = "pacing",
  modelConfig,
  serverStatus,
  backdropImageUrl,
  isStoryContext = false,
  onSaveConfig,
  onSaveDefaultConfig,
  onProfileUpdated,
  onSignOut,
  onRetryFailed,
  onRegenerateBranches,
}: ModelSettingsModalProps) {
  const [category, setCategory] = useState<Category>(initialCategory);
  const [draft, setDraft] = useState<ModelConfig>(modelConfig);
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [textPickerMode, setTextPickerMode] = useState<"curated" | "all">("all");
  const [imagePickerMode, setImagePickerMode] = useState<"curated" | "all">("all");
  const [keys, setKeys] = useState<ApiKeyBag>({});
  const [syncedKeyInputs, setSyncedKeyInputs] = useState<ApiKeyBag>({});
  const [clearedKeys, setClearedKeys] = useState<ApiKeyProvider[]>([]);
  const [displayName, setDisplayName] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [discoveredCatalog, setDiscoveredCatalog] = useState<
    Partial<Record<ApiKeyProvider, ProviderDiscoveryResult>>
  >(() => ({ ...discoveredCatalogCache }));
  const [discoveringProviders, setDiscoveringProviders] = useState<
    Partial<Record<ApiKeyProvider, boolean>>
  >({});
  const [scanStartedAt, setScanStartedAt] = useState<number | undefined>(
    undefined
  );
  const [textModelFilter, setTextModelFilter] = useState("");
  const [imageModelFilter, setImageModelFilter] = useState("");
  const [runwareSearchBusy, setRunwareSearchBusy] = useState(false);
  const [voiceFilter, setVoiceFilter] = useState("");
  const [fishVoiceSearchBusy, setFishVoiceSearchBusy] = useState(false);
  const [voicePreviewBusy, setVoicePreviewBusy] = useState(false);
  const [voicePreviewPlaying, setVoicePreviewPlaying] = useState(false);
  const [voicePreviewError, setVoicePreviewError] = useState<string | null>(
    null
  );
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const [pipelineRunning, setPipelineRunning] = useState(false);
  const [pipelineSteps, setPipelineSteps] = useState<PipelineStepResult[]>([]);
  const pipelineAbortRef = useRef<AbortController | null>(null);
  const [usageSummary, setUsageSummary] = useState<UsageSummaryResponse | null>(
    null
  );

  const stopPipelineTest = useCallback(() => {
    if (pipelineAbortRef.current) {
      pipelineAbortRef.current.abort();
      pipelineAbortRef.current = null;
    }
    setPipelineRunning(false);
  }, []);

  const stopVoicePreview = useCallback(() => {
    const audio = previewAudioRef.current;
    if (audio) {
      audio.pause();
      audio.onended = null;
      audio.onerror = null;
      audio.removeAttribute("src");
      previewAudioRef.current = null;
    }
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setVoicePreviewPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVoicePreview();
      stopPipelineTest();
    };
  }, [stopVoicePreview, stopPipelineTest]);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [confirmClearUsage, setConfirmClearUsage] = useState(false);
  const autoScanRanRef = useRef(false);
  const wasOpenRef = useRef(false);

  const loadUsage = useCallback(async () => {
    setUsageLoading(true);
    setUsageError(null);
    try {
      const res = await fetch("/api/usage");
      const body = (await res.json().catch(() => ({}))) as UsageSummaryResponse & {
        error?: string;
      };
      if (!res.ok) {
        setUsageError(body.error || `Could not load usage (${res.status}).`);
        return;
      }
      setUsageSummary(body);
    } catch (err) {
      setUsageError(
        err instanceof Error ? err.message : "Could not load usage."
      );
    } finally {
      setUsageLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && category === "usage") {
      setConfirmClearUsage(false);
      void loadUsage();
    }
  }, [open, category, loadUsage]);

  const handleClearUsage = async () => {
    setUsageLoading(true);
    setUsageError(null);
    try {
      const res = await fetch("/api/usage", { method: "DELETE" });
      if (!res.ok) {
        setUsageError("Could not reset usage history.");
        return;
      }
      setConfirmClearUsage(false);
      await loadUsage();
    } catch (err) {
      setUsageError(
        err instanceof Error ? err.message : "Could not reset usage history."
      );
    } finally {
      setUsageLoading(false);
    }
  };

  const runDiscovery = useCallback(
    async (
      providers: ApiKeyProvider[],
      options?: {
        keyOverrides?: ApiKeyBag;
        customBaseUrl?: string;
        search?: string;
        mergeLiveResults?: boolean;
      }
    ) => {
      if (providers.length === 0) return;

      setDiscoveringProviders((prev) => {
        const next = { ...prev };
        for (const p of providers) next[p] = true;
        return next;
      });

      try {
        const res = await fetch("/api/providers/discover", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            providers,
            ...(options?.keyOverrides &&
            Object.keys(options.keyOverrides).length > 0
              ? { keyOverrides: options.keyOverrides }
              : {}),
            ...(options?.customBaseUrl?.trim()
              ? { customBaseUrl: options.customBaseUrl.trim() }
              : {}),
            ...(options?.search?.trim()
              ? { search: options.search.trim() }
              : {}),
          }),
        });

        const payload = (await res.json().catch(() => ({}))) as {
          results?: Partial<Record<ApiKeyProvider, ProviderDiscoveryResult>>;
          error?: string;
        };

        if (!res.ok || !payload.results) {
          const errText = payload.error || `Discovery failed (${res.status}).`;
          setDiscoveredCatalog((prev) => {
            const next = { ...prev };
            for (const p of providers) {
              next[p] = {
                provider: p,
                ok: false,
                textModels: prev[p]?.textModels ?? [],
                imageModels: prev[p]?.imageModels ?? [],
                error: errText,
                fetchedAt: new Date().toISOString(),
              };
            }
            return next;
          });
          return;
        }

        const fetchedResults = payload.results;
        setDiscoveredCatalog((prev) => {
          const next = { ...prev };
          for (const [key, value] of Object.entries(fetchedResults)) {
            if (!value) continue;
            const p = key as ApiKeyProvider;
            if (options?.mergeLiveResults && prev[p]?.ok && value.ok) {
              const mergeUnique = (
                incoming: DiscoveredModel[],
                existing: DiscoveredModel[]
              ) => {
                const seen = new Set<string>();
                const combined: DiscoveredModel[] = [];
                for (const item of [...incoming, ...existing]) {
                  if (seen.has(item.id)) continue;
                  seen.add(item.id);
                  combined.push(item);
                }
                return combined;
              };
              const merged: ProviderDiscoveryResult = {
                ...value,
                textModels: mergeUnique(value.textModels, prev[p]!.textModels),
                imageModels: mergeUnique(
                  value.imageModels,
                  prev[p]!.imageModels
                ),
                ...(value.voices || prev[p]!.voices
                  ? {
                      voices: mergeUnique(
                        value.voices ?? [],
                        prev[p]!.voices ?? []
                      ),
                    }
                  : {}),
              };
              next[p] = merged;
              discoveredCatalogCache[p] = merged;
            } else {
              next[p] = value;
              if (value.ok) {
                discoveredCatalogCache[p] = value;
              }
            }
          }
          saveCachedDiscoveredCatalog(discoveredCatalogCache);
          return next;
        });
      } catch (err) {
        const errText =
          err instanceof Error ? err.message : "Could not scan provider models.";
        setDiscoveredCatalog((prev) => {
          const next = { ...prev };
          for (const p of providers) {
            next[p] = {
              provider: p,
              ok: false,
              textModels: prev[p]?.textModels ?? [],
              imageModels: prev[p]?.imageModels ?? [],
              error: errText,
              fetchedAt: new Date().toISOString(),
            };
          }
          return next;
        });
      } finally {
        setDiscoveringProviders((prev) => {
          const next = { ...prev };
          for (const p of providers) delete next[p];
          return next;
        });
      }
    },
    []
  );

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      autoScanRanRef.current = false;
      stopVoicePreview();
      stopPipelineTest();
      setVoiceFilter("");
      setVoicePreviewError(null);
      return;
    }

    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    const localKeys = loadStoredApiKeys();

    if (justOpened) {
      const persistedCatalog = loadCachedDiscoveredCatalog();
      for (const [k, v] of Object.entries(persistedCatalog)) {
        const p = k as ApiKeyProvider;
        if (v && !discoveredCatalogCache[p]?.ok) {
          discoveredCatalogCache[p] = v;
        }
      }
      setDraft(modelConfig);
      setSaveAsDefault(false);
      setTextPickerMode(
        modelConfig.enabledTextModels?.[modelConfig.textProvider] !== undefined
          ? "curated"
          : "all"
      );
      setImagePickerMode(
        modelConfig.enabledImageModels?.[modelConfig.imageProvider] !== undefined
          ? "curated"
          : "all"
      );
      setKeys(localKeys);
      setSyncedKeyInputs({});
      setClearedKeys([]);
      setDisplayName(serverStatus?.user?.displayName ?? "");
      setSaveError(null);
      setTextModelFilter("");
      setImageModelFilter("");
      setDiscoveredCatalog({ ...discoveredCatalogCache });
      setCategory(initialCategory);
    }

    if (!autoScanRanRef.current && serverStatus?.authenticated) {
      const toScan = KEY_PROVIDER_CONNECTIONS.map((c) => c.id).filter((id) => {
        const hasKey =
          Boolean(serverStatus.profileKeys?.[id]) ||
          Boolean(serverStatus.configuredProviders[id]) ||
          Boolean(localKeys[id]?.trim());
        return hasKey && !discoveredCatalogCache[id]?.ok;
      });
      if (toScan.length > 0) {
        autoScanRanRef.current = true;
        const keyOverrides: ApiKeyBag = {};
        for (const p of toScan) {
          if (
            !serverStatus.profileKeys?.[p] &&
            !serverStatus.configuredProviders[p] &&
            localKeys[p]?.trim()
          ) {
            keyOverrides[p] = localKeys[p]?.trim();
          }
        }
        void runDiscovery(toScan, {
          keyOverrides,
          customBaseUrl: modelConfig.customBaseUrl,
        });
      }
    }
  }, [open, initialCategory, modelConfig, serverStatus, runDiscovery, stopVoicePreview, stopPipelineTest]);

  const textMeta = getTextProviderMeta(draft.textProvider);
  const imageMeta = getImageProviderMeta(draft.imageProvider);
  const voiceMeta = getVoiceProviderMeta(draft.voiceProvider);

  const cycleVoiceProvider = (dir: 1 | -1) => {
    stopVoicePreview();
    setVoicePreviewError(null);
    setVoiceFilter("");
    const idx = VOICE_PROVIDERS.findIndex((p) => p.id === draft.voiceProvider);
    const next =
      VOICE_PROVIDERS[
        (idx + dir + VOICE_PROVIDERS.length) % VOICE_PROVIDERS.length
      ];
    const discoveredVoice =
      next.id !== "off"
        ? discoveredCatalog[next.id as ApiKeyProvider]?.voices?.[0]?.id
        : undefined;
    setDraft((prev) => ({
      ...prev,
      voiceProvider: next.id as VoiceProviderId,
      enableVoiceNarration: next.id !== "off",
      voiceModel: next.models[0]?.id ?? "",
      narratorVoiceId: discoveredVoice ?? next.voices[0]?.id ?? "",
      ...(next.id === "custom"
        ? {
            voiceBaseUrl:
              prev.voiceBaseUrl?.trim() || DEFAULT_CUSTOM_VOICE_URL,
          }
        : {}),
    }));
  };

  const cycleVoiceScope = (dir: 1 | -1) => {
    const order: VoiceScope[] = ["all", "dialogue-only", "narration-only"];
    const idx = Math.max(0, order.indexOf(draft.voiceScope));
    setDraft((prev) => ({
      ...prev,
      voiceScope: order[(idx + dir + order.length) % order.length],
    }));
  };

  const withModelEffortSync = (
    prev: ModelConfig,
    nextProvider: TextProviderId,
    nextModel: string,
    extra?: Partial<ModelConfig>
  ): ModelConfig => {
    const key = makeModelEffortKey(nextProvider, nextModel);
    const remembered = prev.modelReasoningEfforts?.[key] ?? "default";
    return {
      ...prev,
      ...extra,
      textProvider: nextProvider,
      textModel: nextModel,
      reasoningEffort: remembered,
    };
  };

  const cycleReasoningEffort = (dir: 1 | -1) => {
    setDraft((prev) => {
      const discoveredMatch =
        prev.textProvider !== "mock"
          ? discoveredCatalog[prev.textProvider as ApiKeyProvider]?.textModels.find(
              (m) => m.id === prev.textModel
            )
          : undefined;
      const effortOptions = {
        customBaseUrl: prev.customBaseUrl,
        supportedEfforts: discoveredMatch?.reasoningEfforts,
        defaultEffort: discoveredMatch?.reasoningDefault,
      };
      const meta = getReasoningEffortOptionsForModel(
        prev.textProvider,
        prev.textModel,
        effortOptions
      );
      const current = normalizeReasoningEffortForModel(
        prev.textProvider,
        prev.textModel,
        resolveEffectiveReasoningEffort(prev),
        effortOptions
      );
      const rawIdx = meta.levels.indexOf(current);
      const idx = rawIdx === -1 ? 0 : rawIdx;
      const next =
        meta.levels[(idx + dir + meta.levels.length) % meta.levels.length];
      const key = makeModelEffortKey(prev.textProvider, prev.textModel);
      return {
        ...prev,
        reasoningEffort: next,
        modelReasoningEfforts: {
          ...(prev.modelReasoningEfforts ?? {}),
          [key]: next,
        },
      };
    });
  };

  const cycleTextProvider = (dir: 1 | -1) => {
    stopPipelineTest();
    setPipelineSteps([]);
    const idx = TEXT_PROVIDERS.findIndex((p) => p.id === draft.textProvider);
    const next =
      TEXT_PROVIDERS[(idx + dir + TEXT_PROVIDERS.length) % TEXT_PROVIDERS.length];
    const discoveredList =
      next.id !== "mock"
        ? discoveredCatalog[next.id as ApiKeyProvider]?.textModels
        : undefined;
    const allForProvider = mergeModelsForPicker(discoveredList, next.models);
    const nextModel = pickPreferredModelForProvider(
      allForProvider,
      draft.enabledTextModels?.[next.id as TextProviderId]
    );
    setTextPickerMode(
      draft.enabledTextModels?.[next.id as TextProviderId] !== undefined
        ? "curated"
        : "all"
    );
    setDraft((prev) =>
      withModelEffortSync(
        prev,
        next.id as TextProviderId,
        nextModel,
        next.id === "custom"
          ? {
              customBaseUrl: prev.customBaseUrl?.trim() || DEFAULT_CUSTOM_URL,
            }
          : undefined
      )
    );
  };

  const cycleImageProvider = (dir: 1 | -1) => {
    const idx = IMAGE_PROVIDERS.findIndex((p) => p.id === draft.imageProvider);
    const next =
      IMAGE_PROVIDERS[
        (idx + dir + IMAGE_PROVIDERS.length) % IMAGE_PROVIDERS.length
      ];
    const discoveredList =
      next.id !== "mock"
        ? discoveredCatalog[next.id as ApiKeyProvider]?.imageModels
        : undefined;
    const allForProvider = mergeModelsForPicker(discoveredList, next.models);
    const nextModel = pickPreferredModelForProvider(
      allForProvider,
      draft.enabledImageModels?.[next.id as ImageProviderId]
    );
    setImagePickerMode(
      draft.enabledImageModels?.[next.id as ImageProviderId] !== undefined
        ? "curated"
        : "all"
    );
    setDraft((prev) => ({
      ...prev,
      imageProvider: next.id as ImageProviderId,
      imageModel: nextModel,
      ...(next.id === "custom"
        ? {
            customBaseUrl: prev.customBaseUrl?.trim() || DEFAULT_CUSTOM_URL,
          }
        : {}),
    }));
  };

  const toggleClearKey = (provider: ApiKeyProvider) => {
    setClearedKeys((prev) =>
      prev.includes(provider)
        ? prev.filter((item) => item !== provider)
        : [...prev, provider]
    );
  };

  const hasAnyKeyForProvider = (provider: ApiKeyProvider): boolean => {
    if (clearedKeys.includes(provider)) return false;
    return Boolean(
      syncedKeyInputs[provider]?.trim() ||
        serverStatus?.profileKeys?.[provider] ||
        serverStatus?.configuredProviders[provider] ||
        keys[provider]?.trim()
    );
  };

  const handleConnectAndScan = async (provider: ApiKeyProvider) => {
    setSaveError(null);
    const pendingKey = syncedKeyInputs[provider]?.trim();
    const customBaseUrl =
      provider === "custom"
        ? draft.customBaseUrl?.trim() || DEFAULT_CUSTOM_URL
        : draft.customBaseUrl?.trim();

    if (pendingKey) {
      if (serverStatus?.authenticated) {
        const res = await fetch("/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            setKeys: { [provider]: pendingKey },
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          setSaveError(body.error || "Could not save API key to your profile.");
          return;
        }
        const nextLocalKeys = { ...keys };
        delete nextLocalKeys[provider];
        setKeys(nextLocalKeys);
        saveStoredApiKeys(nextLocalKeys);
        setSyncedKeyInputs((prev) => ({ ...prev, [provider]: "" }));
        setClearedKeys((prev) => prev.filter((p) => p !== provider));
        await onProfileUpdated?.();
      } else {
        const nextLocalKeys = { ...keys, [provider]: pendingKey };
        setKeys(nextLocalKeys);
        saveStoredApiKeys(nextLocalKeys);
        setSyncedKeyInputs((prev) => ({ ...prev, [provider]: "" }));
      }
    }

    const keyOverrides: ApiKeyBag = {};
    const fallbackLocalKey = pendingKey || keys[provider]?.trim();
    if (
      fallbackLocalKey &&
      !serverStatus?.authenticated
    ) {
      keyOverrides[provider] = fallbackLocalKey;
    } else if (
      fallbackLocalKey &&
      !pendingKey &&
      !serverStatus?.profileKeys?.[provider] &&
      !serverStatus?.configuredProviders[provider]
    ) {
      keyOverrides[provider] = fallbackLocalKey;
    }

    await runDiscovery([provider], {
      keyOverrides,
      customBaseUrl,
    });
  };

  const handleRefreshAll = async () => {
    const connected = KEY_PROVIDER_CONNECTIONS.map((c) => c.id).filter((id) =>
      hasAnyKeyForProvider(id)
    );
    if (connected.length === 0) return;
    const keyOverrides: ApiKeyBag = {};
    for (const p of connected) {
      const pending = syncedKeyInputs[p]?.trim();
      const local = keys[p]?.trim();
      if (pending) {
        keyOverrides[p] = pending;
      } else if (
        local &&
        !serverStatus?.profileKeys?.[p] &&
        !serverStatus?.configuredProviders[p]
      ) {
        keyOverrides[p] = local;
      }
    }
    await runDiscovery(connected, {
      keyOverrides,
      customBaseUrl: draft.customBaseUrl?.trim() || DEFAULT_CUSTOM_URL,
    });
  };

  const handleRunwareCatalogSearch = async (query: string) => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    setRunwareSearchBusy(true);
    try {
      const pending = syncedKeyInputs.runware?.trim();
      const local = keys.runware?.trim();
      const keyOverrides: ApiKeyBag = {};
      if (pending) keyOverrides.runware = pending;
      else if (
        local &&
        !serverStatus?.profileKeys?.runware &&
        !serverStatus?.configuredProviders.runware
      ) {
        keyOverrides.runware = local;
      }
      await runDiscovery(["runware"], {
        keyOverrides,
        search: trimmed,
        mergeLiveResults: true,
      });
    } finally {
      setRunwareSearchBusy(false);
    }
  };

  const handleFishVoiceSearch = async (query: string) => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    setFishVoiceSearchBusy(true);
    try {
      const pending = syncedKeyInputs.fish?.trim();
      const local = keys.fish?.trim();
      const keyOverrides: ApiKeyBag = {};
      if (pending) keyOverrides.fish = pending;
      else if (
        local &&
        !serverStatus?.profileKeys?.fish &&
        !serverStatus?.configuredProviders.fish
      ) {
        keyOverrides.fish = local;
      }
      await runDiscovery(["fish"], {
        keyOverrides,
        search: trimmed,
        mergeLiveResults: true,
      });
    } finally {
      setFishVoiceSearchBusy(false);
    }
  };

  const handleTestVoice = async () => {
    if (voicePreviewPlaying) {
      stopVoicePreview();
      return;
    }
    if (draft.voiceProvider === "off") return;

    const provider = draft.voiceProvider;
    const apiKeyProvider = provider as ApiKeyProvider;
    stopVoicePreview();
    setVoicePreviewError(null);
    setVoicePreviewBusy(true);

    try {
      const pending = syncedKeyInputs[apiKeyProvider]?.trim();
      const local = keys[apiKeyProvider]?.trim();
      const headerKey =
        pending ||
        (!serverStatus?.profileKeys?.[apiKeyProvider] &&
        !serverStatus?.configuredProviders[apiKeyProvider]
          ? local
          : undefined);

      const res = await fetch("/api/voice/preview", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(headerKey ? { "x-loom-voice-key": headerKey } : {}),
        },
        body: JSON.stringify({
          voiceProvider: provider,
          voiceModel: draft.voiceModel || voiceMeta.models[0]?.id || "",
          voiceId: draft.narratorVoiceId?.trim() || "",
          ...(provider === "custom" && draft.voiceBaseUrl?.trim()
            ? { voiceBaseUrl: draft.voiceBaseUrl.trim() }
            : {}),
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setVoicePreviewError(
          body.error || `Voice preview failed (${res.status}).`
        );
        return;
      }

      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const audio = new Audio(objectUrl);
      previewUrlRef.current = objectUrl;
      previewAudioRef.current = audio;

      audio.onended = () => {
        stopVoicePreview();
      };
      audio.onerror = () => {
        stopVoicePreview();
        setVoicePreviewError("Could not play the returned audio clip.");
      };

      await audio.play();
      setVoicePreviewPlaying(true);
    } catch (err) {
      stopVoicePreview();
      setVoicePreviewError(
        err instanceof Error ? err.message : "Could not preview voice."
      );
    } finally {
      setVoicePreviewBusy(false);
    }
  };

  const handleRunPipelineTest = async () => {
    if (pipelineRunning) {
      stopPipelineTest();
      return;
    }

    const controller = new AbortController();
    pipelineAbortRef.current = controller;
    setPipelineRunning(true);
    setPipelineSteps(INITIAL_PIPELINE_STEPS.map((s) => ({ ...s })));

    const updateStep = (
      id: string,
      patch: Partial<PipelineStepResult>
    ) => {
      setPipelineSteps((prev) =>
        prev.map((step) => (step.id === id ? { ...step, ...patch } : step))
      );
    };

    const runStep = async (
      id: string,
      fn: () => Promise<string>
    ): Promise<boolean> => {
      const started = performance.now();
      updateStep(id, { status: "running", detail: undefined, durationMs: undefined });
      try {
        const detail = await fn();
        updateStep(id, {
          status: "pass",
          durationMs: Math.round(performance.now() - started),
          detail,
        });
        return true;
      } catch (err) {
        const aborted =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError");
        updateStep(id, {
          status: "fail",
          durationMs: Math.round(performance.now() - started),
          detail: aborted
            ? "Aborted by user"
            : err instanceof Error
              ? err.message
              : "Step failed.",
        });
        return false;
      }
    };

    const testProvider = draft.textProvider;
    const testConfig: ModelConfig = {
      ...draft,
      imageProvider: "mock",
      imageModel: "loom-oil-demo-v1",
      voiceProvider: "off",
      enableVoiceNarration: false,
      mockLatencyMs: 120,
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (testProvider !== "mock") {
      const apiKeyProvider = testProvider as ApiKeyProvider;
      const pending = syncedKeyInputs[apiKeyProvider]?.trim();
      const local = keys[apiKeyProvider]?.trim();
      const headerKey =
        pending ||
        (!serverStatus?.profileKeys?.[apiKeyProvider] &&
        !serverStatus?.configuredProviders[apiKeyProvider]
          ? local
          : undefined);
      if (headerKey) headers["x-loom-text-key"] = headerKey;
    }

    const postJson = async (url: string, body: unknown) => {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!res.ok) {
        const msg =
          typeof json.error === "string" && json.error.trim()
            ? json.error.trim()
            : `HTTP ${res.status}`;
        throw new Error(msg);
      }
      return json;
    };

    const state: {
      selectedSeed: Record<string, unknown> | null;
      selectedVibe: Record<string, unknown> | null;
      selectedChar: Record<string, unknown> | null;
      patchedBlueprint: Record<string, unknown> | null;
      createdStoryId: string | null;
      rootNode: { id: string; choices?: Array<{ id: string }> } | null;
    } = {
      selectedSeed: null,
      selectedVibe: null,
      selectedChar: null,
      patchedBlueprint: null,
      createdStoryId: null,
      rootNode: null,
    };

    try {
      const ok1 = await runStep("world", async () => {
        const json = await postJson("/api/stories/session-zero/pitch", {
          stage: "world",
          prompt: "rainy coastal noir mystery with an impossible radio signal",
          surpriseMe: false,
          messages: [],
          modelConfig: testConfig,
        });
        const seeds = Array.isArray(json.seeds)
          ? (json.seeds as Array<Record<string, unknown>>)
          : [];
        if (!json.gmReply || seeds.length === 0) {
          throw new Error("Missing gmReply or seeds.");
        }
        state.selectedSeed = seeds[0];
        return `${seeds.length} seeds ("${String(state.selectedSeed.title ?? "")}")`;
      });
      if (!ok1 || !state.selectedSeed || controller.signal.aborted) return;
      const seed = state.selectedSeed;

      await runStep("vibes", async () => {
        const json = await postJson("/api/stories/session-zero/art-vibes", {
          title: seed.title,
          genre: seed.genre,
          premise: seed.pitch,
          locationName: seed.locationName,
          locationDescription: seed.locationDescription,
          modelConfig: testConfig,
        });
        const candidates = Array.isArray(json.candidates)
          ? (json.candidates as Array<Record<string, unknown>>)
          : [];
        if (candidates.length === 0) {
          throw new Error("Missing art vibe candidates.");
        }
        state.selectedVibe = candidates[0];
        return `${candidates.length} vibes ("${String(state.selectedVibe.name ?? "")}")`;
      });
      if (controller.signal.aborted) return;
      const vibe = state.selectedVibe;

      const ok3 = await runStep("character", async () => {
        const json = await postJson("/api/stories/session-zero/pitch", {
          stage: "character",
          selectedWorld: seed,
          prompt: "",
          surpriseMe: true,
          messages: [],
          modelConfig: testConfig,
        });
        const chars = Array.isArray(json.characters)
          ? (json.characters as Array<Record<string, unknown>>)
          : [];
        const firstVoices = Array.isArray(chars[0]?.voices)
          ? (chars[0].voices as unknown[])
          : [];
        if (chars.length === 0 || firstVoices.length === 0) {
          throw new Error("Missing characters or inner voices.");
        }
        state.selectedChar = chars[0];
        return `${chars.length} chars ("${String(state.selectedChar.name ?? "")}", ${firstVoices.length} voices)`;
      });
      if (!ok3 || !state.selectedChar || controller.signal.aborted) return;
      const char = state.selectedChar;

      const equippedObj = (char.startingEquipped ?? {}) as Record<
        string,
        string | null | undefined
      >;
      const baseBlueprint: Record<string, unknown> = {
        openingHook: seed.openingHook,
        ...(seed.directorNotes ? { directorNotes: seed.directorNotes } : {}),
        toneDials: seed.toneDials,
        castMode: "gm-auto",
        location: {
          id: seed.id || "opening-scene",
          name: seed.locationName,
          description: seed.locationDescription,
          visualPrompt: seed.locationVisualPrompt,
          moodColor: seed.moodColor,
        },
        protagonist: {
          name: char.name,
          archetype: char.archetype,
          flaw: char.flaw,
          appearance: char.appearance,
          visualPrompt: char.visualPrompt,
          conditionNote: char.conditionNote,
          goalOrSecret: char.goalOrSecret,
          startingGear: Object.values(equippedObj).filter(Boolean),
          startingEquipped: equippedObj,
        },
        cast: [],
        voices: char.voices,
        gmQuestions: [],
      };

      const ok4 = await runStep("folio", async () => {
        const json = await postJson("/api/stories/session-zero", {
          messages: [
            {
              role: "user",
              text: "Sharpen the opening hook with an unexpected witness.",
            },
          ],
          title: seed.title,
          genre: seed.genre,
          premise: seed.pitch,
          artStyle: vibe?.artStyle || seed.artStyle,
          openingHook: seed.openingHook,
          toneDials: seed.toneDials,
          castMode: "gm-auto",
          existingBlueprint: baseBlueprint,
          modelConfig: testConfig,
        });
        if (!json.blueprint || !json.gmReply) {
          throw new Error("Missing patched blueprint.");
        }
        state.patchedBlueprint = json.blueprint as Record<string, unknown>;
        return typeof json.patchSummary === "string" && json.patchSummary.trim()
          ? json.patchSummary.trim()
          : "Folio patched";
      });
      const bp = ok4 && state.patchedBlueprint ? state.patchedBlueprint : baseBlueprint;
      if (controller.signal.aborted) return;

      const ok5 = await runStep("opening", async () => {
        const prot = bp.protagonist as Record<string, unknown>;
        const voicesArr = Array.isArray(bp.voices)
          ? (bp.voices as Array<Record<string, unknown>>)
          : [];
        const json = await postJson("/api/stories", {
          title: seed.title,
          genre: seed.genre,
          premise: seed.pitch,
          artStyle: vibe?.artStyle || seed.artStyle,
          openingHook: bp.openingHook,
          toneDials: bp.toneDials || seed.toneDials,
          castMode: "gm-auto",
          modelConfig: testConfig,
          protagonistSeed: {
            name: prot.name,
            archetype: prot.archetype,
            flaw: prot.flaw,
            appearance: prot.appearance,
            visualPrompt: prot.visualPrompt,
            startingEquipped: prot.startingEquipped,
          },
          customVoices: voicesArr.map((v) => ({
            name: v.name,
            persona: v.persona,
            color: v.color,
            startingLevel: v.startingLevel,
            ...(v.visualPrompt ? { visualPrompt: v.visualPrompt } : {}),
          })),
          blueprint: bp,
        });
        const story = json.story as {
          id?: string;
          rootNodeId?: string;
          nodes?: Record<
            string,
            { id: string; narration?: string; choices?: Array<{ id: string }> }
          >;
        };
        if (!story?.id || !story.rootNodeId) {
          throw new Error("Missing story ID in response.");
        }
        state.createdStoryId = story.id;
        const rn = story.nodes?.[story.rootNodeId];
        if (!rn?.narration || !Array.isArray(rn.choices) || rn.choices.length < 2) {
          throw new Error("Opening beat missing narration or choices.");
        }
        state.rootNode = rn;
        return `${story.id} (${rn.choices.length} choices)`;
      });
      if (!ok5 || !state.createdStoryId || !state.rootNode || controller.signal.aborted) return;

      const capturedStoryId = state.createdStoryId;
      const capturedRoot = state.rootNode;
      await runStep("prefetch", async () => {
        const firstChoiceId = capturedRoot.choices?.[0]?.id;
        if (!firstChoiceId) throw new Error("No opening choice found.");
        const json = await postJson(`/api/stories/${capturedStoryId}/prefetch`, {
          parentNodeId: capturedRoot.id,
          choiceId: firstChoiceId,
          modelConfig: testConfig,
        });
        const node = json.node as {
          depth?: number;
          sceneTitle?: string;
          narration?: string;
          choices?: unknown[];
        };
        if (!node?.narration || !Array.isArray(node.choices) || node.choices.length < 2) {
          throw new Error("Turn 2 beat missing narration or choices.");
        }
        return `Turn 2 ready ("${String(node.sceneTitle ?? "Scene")}")`;
      });
    } finally {
      if (state.createdStoryId) {
        const cleanupId = state.createdStoryId;
        const cleanupStarted = performance.now();
        updateStep("cleanup", { status: "running", detail: undefined, durationMs: undefined });
        try {
          const res = await fetch(`/api/stories/${cleanupId}`, {
            method: "DELETE",
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          updateStep("cleanup", {
            status: "pass",
            durationMs: Math.round(performance.now() - cleanupStarted),
            detail: `Deleted ${cleanupId}`,
          });
        } catch (err) {
          updateStep("cleanup", {
            status: "fail",
            durationMs: Math.round(performance.now() - cleanupStarted),
            detail: err instanceof Error ? err.message : "Cleanup failed",
          });
        }
      }
      if (pipelineAbortRef.current === controller) {
        pipelineAbortRef.current = null;
      }
      setPipelineRunning(false);
    }
  };

  const applyProviderToDraft = (
    provider: ApiKeyProvider,
    mode: "both" | "text" | "image"
  ) => {
    const result = discoveredCatalog[provider];
    const tMeta = TEXT_PROVIDERS.find((p) => p.id === provider);
    const iMeta = IMAGE_PROVIDERS.find((p) => p.id === provider);
    const nextTextModel = tMeta
      ? pickPreferredModelForProvider(
          mergeModelsForPicker(result?.textModels, tMeta.models),
          draft.enabledTextModels?.[provider as TextProviderId]
        )
      : "";
    const nextImageModel = iMeta
      ? pickPreferredModelForProvider(
          mergeModelsForPicker(result?.imageModels, iMeta.models),
          draft.enabledImageModels?.[provider as ImageProviderId]
        )
      : "";

    if ((mode === "both" || mode === "text") && tMeta) {
      setTextPickerMode(
        draft.enabledTextModels?.[provider as TextProviderId] !== undefined
          ? "curated"
          : "all"
      );
    }
    if ((mode === "both" || mode === "image") && iMeta) {
      setImagePickerMode(
        draft.enabledImageModels?.[provider as ImageProviderId] !== undefined
          ? "curated"
          : "all"
      );
    }

    setDraft((prev) => {
      const next = {
        ...prev,
        ...((mode === "both" || mode === "image") && iMeta
          ? {
              imageProvider: provider as ImageProviderId,
              imageModel: nextImageModel || prev.imageModel,
            }
          : {}),
        ...(provider === "custom"
          ? { customBaseUrl: prev.customBaseUrl?.trim() || DEFAULT_CUSTOM_URL }
          : {}),
      };
      if ((mode === "both" || mode === "text") && tMeta) {
        return withModelEffortSync(
          next,
          provider as TextProviderId,
          nextTextModel || prev.textModel
        );
      }
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const nextLocalKeys: ApiKeyBag = { ...keys };
      const setKeysPayload: ApiKeyBag = {};
      for (const [provider, val] of Object.entries(syncedKeyInputs)) {
        const trimmed = val?.trim();
        if (trimmed) {
          const p = provider as ApiKeyProvider;
          setKeysPayload[p] = trimmed;
          delete nextLocalKeys[p];
        }
      }
      for (const p of clearedKeys) {
        delete nextLocalKeys[p];
        delete discoveredCatalogCache[p];
      }

      const trimmedName = displayName.trim();
      const nameChanged =
        Boolean(trimmedName) &&
        trimmedName !== (serverStatus?.user?.displayName ?? "");
      const hasProfileChange =
        Object.keys(setKeysPayload).length > 0 ||
        clearedKeys.length > 0 ||
        nameChanged;

      if (serverStatus?.authenticated && hasProfileChange) {
        const res = await fetch("/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(nameChanged ? { displayName: trimmedName } : {}),
            ...(Object.keys(setKeysPayload).length > 0
              ? { setKeys: setKeysPayload }
              : {}),
            ...(clearedKeys.length > 0 ? { clearKeys: clearedKeys } : {}),
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          setSaveError(body.error || "Could not sync profile settings.");
          return;
        }
      }

      saveStoredApiKeys(nextLocalKeys);
      const discoveredMatch =
        draft.textProvider !== "mock"
          ? discoveredCatalog[draft.textProvider as ApiKeyProvider]?.textModels.find(
              (m) => m.id === draft.textModel
            )
          : undefined;
      const normalizedEffort = normalizeReasoningEffortForModel(
        draft.textProvider,
        draft.textModel,
        resolveEffectiveReasoningEffort(draft),
        {
          customBaseUrl: draft.customBaseUrl,
          supportedEfforts: discoveredMatch?.reasoningEfforts,
          defaultEffort: discoveredMatch?.reasoningDefault,
        }
      );
      const activeKey = makeModelEffortKey(draft.textProvider, draft.textModel);
      const normalizedDraft: ModelConfig = {
        ...draft,
        reasoningEffort: normalizedEffort,
        modelReasoningEfforts: {
          ...(draft.modelReasoningEfforts ?? {}),
          [activeKey]: normalizedEffort,
        },
      };

      await onSaveConfig(normalizedDraft);

      if (isStoryContext && onSaveDefaultConfig) {
        if (saveAsDefault) {
          await onSaveDefaultConfig(normalizedDraft);
        } else {
          const prevEnabledText = JSON.stringify(
            serverStatus?.defaultModelConfig?.enabledTextModels ?? null
          );
          const nextEnabledText = JSON.stringify(
            normalizedDraft.enabledTextModels ?? null
          );
          const prevEnabledImg = JSON.stringify(
            serverStatus?.defaultModelConfig?.enabledImageModels ?? null
          );
          const nextEnabledImg = JSON.stringify(
            normalizedDraft.enabledImageModels ?? null
          );
          if (prevEnabledText !== nextEnabledText || prevEnabledImg !== nextEnabledImg) {
            const baseDefault = serverStatus?.defaultModelConfig ?? normalizedDraft;
            await onSaveDefaultConfig({
              ...baseDefault,
              ...(normalizedDraft.enabledTextModels !== undefined
                ? { enabledTextModels: normalizedDraft.enabledTextModels }
                : {}),
              ...(normalizedDraft.enabledImageModels !== undefined
                ? { enabledImageModels: normalizedDraft.enabledImageModels }
                : {}),
            });
          }
        }
      }

      await onProfileUpdated?.();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const resolveKeyStatus = (provider: ApiKeyProvider): string => {
    if (clearedKeys.includes(provider)) return "Will clear on apply";
    if (syncedKeyInputs[provider]?.trim()) return "Ready to sync";
    const hint = serverStatus?.profileKeys?.[provider];
    if (hint) return `Synced (${hint})`;
    if (serverStatus?.configuredProviders[provider]) return "Server key ready";
    if (keys[provider]?.trim()) return "Browser key set";
    return "Not connected";
  };

  const textKeyStatus =
    draft.textProvider === "mock"
      ? "Built-in demo"
      : resolveKeyStatus(draft.textProvider);

  const imageKeyStatus =
    draft.imageProvider === "mock"
      ? "Local oil demo"
      : resolveKeyStatus(draft.imageProvider);

  const connectedTextProviders = useMemo(
    () =>
      TEXT_PROVIDERS.filter(
        (p) => p.id === "mock" || hasAnyKeyForProvider(p.id as ApiKeyProvider)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverStatus, keys, syncedKeyInputs, clearedKeys]
  );

  const connectedImageProviders = useMemo(
    () =>
      IMAGE_PROVIDERS.filter(
        (p) => p.id === "mock" || hasAnyKeyForProvider(p.id as ApiKeyProvider)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverStatus, keys, syncedKeyInputs, clearedKeys]
  );

  const connectedVoiceProviders = useMemo(
    () =>
      VOICE_PROVIDERS.filter(
        (p) => p.id === "off" || hasAnyKeyForProvider(p.id as ApiKeyProvider)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverStatus, keys, syncedKeyInputs, clearedKeys]
  );

  const mergedVoiceOptions = useMemo(() => {
    if (draft.voiceProvider === "off") return [];
    return mergeModelsForPicker(
      discoveredCatalog[draft.voiceProvider as ApiKeyProvider]?.voices,
      voiceMeta.voices
    );
  }, [draft.voiceProvider, discoveredCatalog, voiceMeta.voices]);

  const filteredVoiceOptions = useMemo(() => {
    const q = voiceFilter.trim().toLowerCase();
    if (!q) return mergedVoiceOptions;
    return mergedVoiceOptions.filter(
      (v) =>
        v.id.toLowerCase().includes(q) ||
        v.label.toLowerCase().includes(q) ||
        (v.note?.toLowerCase().includes(q) ?? false)
    );
  }, [mergedVoiceOptions, voiceFilter]);

  const activeVoiceModelPreset = useMemo(() => {
    const currentId = draft.voiceModel || voiceMeta.models[0]?.id;
    return voiceMeta.models.find((m) => m.id === currentId);
  }, [draft.voiceModel, voiceMeta.models]);

  const voiceKeyStatus =
    draft.voiceProvider === "off"
      ? "Disabled"
      : resolveKeyStatus(draft.voiceProvider as ApiKeyProvider);

  const mergedTextModels = useMemo(() => {
    if (draft.textProvider === "mock") {
      return mergeModelsForPicker([], textMeta.models);
    }
    return mergeModelsForPicker(
      discoveredCatalog[draft.textProvider]?.textModels,
      textMeta.models
    );
  }, [draft.textProvider, discoveredCatalog, textMeta.models]);

  const activeCuratedTextIds = draft.enabledTextModels?.[draft.textProvider];
  const filteredTextModels = useMemo(() => {
    const scoped = filterCuratedModels(
      mergedTextModels,
      activeCuratedTextIds,
      draft.textModel,
      textPickerMode
    );
    const q = textModelFilter.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        (m.note?.toLowerCase().includes(q) ?? false)
    );
  }, [mergedTextModels, activeCuratedTextIds, draft.textModel, textPickerMode, textModelFilter]);

  const mergedImageModels = useMemo(() => {
    if (draft.imageProvider === "mock") {
      return mergeModelsForPicker([], imageMeta.models);
    }
    return mergeModelsForPicker(
      discoveredCatalog[draft.imageProvider]?.imageModels,
      imageMeta.models
    );
  }, [draft.imageProvider, discoveredCatalog, imageMeta.models]);

  const activeCuratedImageIds = draft.enabledImageModels?.[draft.imageProvider];
  const filteredImageModels = useMemo(() => {
    const scoped = filterCuratedModels(
      mergedImageModels,
      activeCuratedImageIds,
      draft.imageModel,
      imagePickerMode
    );
    const q = imageModelFilter.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.label.toLowerCase().includes(q) ||
        (m.note?.toLowerCase().includes(q) ?? false)
    );
  }, [mergedImageModels, activeCuratedImageIds, draft.imageModel, imagePickerMode, imageModelFilter]);

  const categories: Array<{ id: Category; label: string }> = [
    { id: "pacing", label: "Pacing & Rules" },
    { id: "connections", label: "API Keys" },
    { id: "text", label: "Text Model" },
    { id: "painting", label: "Painting Model" },
    { id: "voice", label: "Voice" },
    { id: "usage", label: "Usage & Spend" },
    { id: "account", label: "Account & Sync" },
  ];

  const vaultEntries = (Object.entries(serverStatus?.profileKeys ?? {}) as Array<
    [ApiKeyProvider, string]
  >).filter(([, hint]) => Boolean(hint));

  const anyConnectedKey = KEY_PROVIDER_CONNECTIONS.some((c) =>
    hasAnyKeyForProvider(c.id)
  );
  const anyDiscovering = Object.keys(discoveringProviders).length > 0;
  const scanningLabels = Object.keys(discoveringProviders)
    .map((key) => PROVIDER_LABELS[key as ApiKeyProvider] ?? key)
    .join(", ");

  useEffect(() => {
    if (anyDiscovering) {
      setScanStartedAt((prev) => prev ?? Date.now());
    } else {
      setScanStartedAt(undefined);
    }
  }, [anyDiscovering]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Settings"
      subtitle={
        isStoryContext
          ? "Tune this story's models, reasoning effort, and curated model lists."
          : "Choose your default models, reasoning effort, and which models appear across Loom."
      }
      maxWidthClass="max-w-5xl"
      backdropImageUrl={backdropImageUrl}
    >
      <div className="flex min-h-[calc(100dvh-160px)] flex-col justify-between gap-10">
        <div className="grid gap-8 md:grid-cols-[210px_minmax(0,1fr)] md:gap-14">
          {/* Left bare-text category spine */}
          <nav
            aria-label="Settings categories"
            className="flex flex-row gap-5 overflow-x-auto whitespace-nowrap border-b border-[#2a241e] pb-3 md:flex-col md:gap-2 md:border-b-0 md:pb-0"
          >
            {categories.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`group flex min-h-[44px] items-center gap-3 text-left font-display text-base uppercase tracking-[0.14em] transition-all focus-visible:outline-none md:text-lg ${
                    active
                      ? "font-semibold text-[#faf4e8]"
                      : "font-medium text-[#8a8174] hover:text-[#dfd6c5]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rotate-45 transition-opacity ${
                      active
                        ? "bg-[#d9a952] opacity-100"
                        : "bg-[#d9a952] opacity-0 group-hover:opacity-45"
                    }`}
                  />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right unboxed hairline ledger */}
          <div className="min-w-0 divide-y divide-[#2b251f] border-t border-b border-[#2b251f]">
            {category === "pacing" ? (
              <>
                <ArrowStepperRow
                  label="Resolution Rules"
                  description="Choose classic 2d6 skill checks with live odds, or pure narrative choices without dice."
                  valueLabel={
                    draft.enableSkillChecks ? "Skill Checks (2d6)" : "Narrative Only"
                  }
                  onPrev={() =>
                    setDraft((p) => ({
                      ...p,
                      enableSkillChecks: !p.enableSkillChecks,
                    }))
                  }
                  onNext={() =>
                    setDraft((p) => ({
                      ...p,
                      enableSkillChecks: !p.enableSkillChecks,
                    }))
                  }
                />
                <ArrowStepperRow
                  label="Dialogue Cadence"
                  description="Reveal one line at a time behind the Continue bar, or print the entire scene at once."
                  valueLabel={draft.stepReveal ? "Step by Step" : "Full Scene"}
                  onPrev={() =>
                    setDraft((p) => ({ ...p, stepReveal: !p.stepReveal }))
                  }
                  onNext={() =>
                    setDraft((p) => ({ ...p, stepReveal: !p.stepReveal }))
                  }
                />
                <SwitchRow
                  label="Passive Inner Voices"
                  description="Allow your story's inner voices to chime in between spoken lines."
                  checked={draft.enableInnerVoices}
                  onToggle={() =>
                    setDraft((p) => ({
                      ...p,
                      enableInnerVoices: !p.enableInnerVoices,
                    }))
                  }
                />
                <SwitchRow
                  label="Lookahead Markers"
                  description="Show subtle diamond markers beside choices as upcoming branches finish pre-generating."
                  checked={draft.showLookaheadPips}
                  onToggle={() =>
                    setDraft((p) => ({
                      ...p,
                      showLookaheadPips: !p.showLookaheadPips,
                    }))
                  }
                />
              </>
            ) : null}

            {category === "connections" ? (
              <>
                <div className="space-y-3 py-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                      {isStoryContext ? "Current Story Models" : "Default Models"}
                    </span>
                    <span className="font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#8a8174]">
                      {isStoryContext
                        ? "Check 'Also Save as Default' below to reuse for new stories"
                        : "Used automatically for every new story"}
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="border-l-2 border-[#d9a952]/70 pl-3">
                      <div className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#9c9486]">
                        Text
                      </div>
                      <div className="mt-0.5 truncate font-display text-xs font-semibold uppercase tracking-[0.08em] text-[#f5efe2]">
                        {textMeta.label}
                      </div>
                      <div className="truncate font-mono text-[0.66rem] text-[#e9c476]">
                        {draft.textModel}
                      </div>
                      {draft.textProvider !== "mock" ? (
                        <div className="font-mono text-[0.62rem] text-[#8a8174]">
                          Effort: {formatReasoningEffortLabel(
                            normalizeReasoningEffortForModel(
                              draft.textProvider,
                              draft.textModel,
                              resolveEffectiveReasoningEffort(draft),
                              {
                                customBaseUrl: draft.customBaseUrl,
                                supportedEfforts: discoveredCatalog[
                                  draft.textProvider as ApiKeyProvider
                                ]?.textModels.find((m) => m.id === draft.textModel)
                                  ?.reasoningEfforts,
                              }
                            )
                          )}
                        </div>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setCategory("text")}
                        className="mt-1 font-mono text-[0.64rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8]"
                      >
                        Change
                      </button>
                    </div>

                    <div className="border-l-2 border-[#5cb6d4]/70 pl-3">
                      <div className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#9c9486]">
                        Painting
                      </div>
                      <div className="mt-0.5 truncate font-display text-xs font-semibold uppercase tracking-[0.08em] text-[#f5efe2]">
                        {imageMeta.label}
                      </div>
                      <div className="truncate font-mono text-[0.66rem] text-[#e9c476]">
                        {draft.imageModel}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCategory("painting")}
                        className="mt-1 font-mono text-[0.64rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8]"
                      >
                        Change
                      </button>
                    </div>

                    <div className="border-l-2 border-[#a578d6]/70 pl-3">
                      <div className="font-mono text-[0.62rem] uppercase tracking-[0.14em] text-[#9c9486]">
                        Voice
                      </div>
                      <div className="mt-0.5 truncate font-display text-xs font-semibold uppercase tracking-[0.08em] text-[#f5efe2]">
                        {voiceMeta.label}
                      </div>
                      <div className="truncate font-mono text-[0.66rem] text-[#e9c476]">
                        {draft.voiceProvider === "off"
                          ? "Off"
                          : draft.voiceModel || "Default voice"}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCategory("voice")}
                        className="mt-1 font-mono text-[0.64rem] uppercase tracking-[0.12em] text-[#d9a952] hover:text-[#faf4e8]"
                      >
                        Change
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                  <p className="font-serif text-sm italic leading-relaxed text-[#b9ae9c]">
                    Add an API key once. Loom scans your models, auto-populates supported reasoning effort levels, and lets you choose which models to keep visible.
                  </p>
                  <button
                    type="button"
                    disabled={!anyConnectedKey || anyDiscovering}
                    onClick={() => void handleRefreshAll()}
                    className="shrink-0 self-start font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#d9a952] transition-colors hover:text-[#f7dba0] disabled:opacity-40 sm:self-center"
                  >
                    {anyDiscovering ? "Scanning..." : "Refresh All"}
                  </button>
                </div>

                {anyDiscovering ? (
                  <div className="py-3">
                    <LoomProgressBar
                      compact
                      label={`Scanning ${scanningLabels}…`}
                      detail="Auto-populating models and supported effort levels"
                      startedAt={scanStartedAt}
                    />
                  </div>
                ) : null}

                {KEY_PROVIDER_CONNECTIONS.map((conn) => {
                  const provider = conn.id;
                  const result = discoveredCatalog[provider];
                  const isScanning = Boolean(discoveringProviders[provider]);
                  const hasSaved = Boolean(serverStatus?.profileKeys?.[provider]);
                  const markedClear = clearedKeys.includes(provider);
                  const pendingVal = syncedKeyInputs[provider] ?? "";
                  const capabilities = [
                    conn.supportsText ? "Text" : null,
                    conn.supportsImage ? "Painting" : null,
                    conn.supportsVoice ? "Voice" : null,
                  ]
                    .filter(Boolean)
                    .join(" + ");
                  const canScan =
                    Boolean(pendingVal.trim()) ||
                    hasAnyKeyForProvider(provider) ||
                    provider === "custom";
                  const isSelectedText = draft.textProvider === provider;
                  const isSelectedImage = draft.imageProvider === provider;

                  return (
                    <div key={provider} className="space-y-3 py-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                              {conn.label}
                            </span>
                            <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#c9a86a]">
                              {capabilities}
                            </span>
                          </div>
                          <p className="mt-1 font-serif text-xs italic leading-relaxed text-[#999080]">
                            {conn.description}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-[0.68rem] uppercase tracking-[0.12em] ${
                            markedClear
                              ? "text-[#e06a61]"
                              : hasAnyKeyForProvider(provider)
                                ? "text-[#e9c476]"
                                : "text-[#786f63]"
                          }`}
                        >
                          {resolveKeyStatus(provider)}
                        </span>
                      </div>

                      {provider === "custom" ? (
                        <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                          <label
                            htmlFor="conn-custom-base-url"
                            className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#9c9486]"
                          >
                            Base URL
                          </label>
                          <input
                            id="conn-custom-base-url"
                            type="url"
                            value={draft.customBaseUrl ?? DEFAULT_CUSTOM_URL}
                            placeholder={DEFAULT_CUSTOM_URL}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                customBaseUrl: e.target.value,
                              }))
                            }
                            className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-sm sm:text-right"
                          />
                        </div>
                      ) : null}

                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
                        <input
                          id={`conn-key-${provider}`}
                          type="password"
                          value={pendingVal}
                          placeholder={
                            hasSaved && !markedClear
                              ? `Synced (${serverStatus?.profileKeys?.[provider]}) — paste to replace`
                              : serverStatus?.configuredProviders[provider]
                                ? "Configured on server — paste to override"
                                : conn.keyPrefixHint
                                  ? `Paste ${conn.envVar} (${conn.keyPrefixHint})`
                                  : `Paste ${conn.envVar}...`
                          }
                          aria-label={`${conn.label} API key`}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setSyncedKeyInputs((prev) => ({
                              ...prev,
                              [provider]: nextVal,
                            }));
                            if (nextVal.trim() && markedClear) {
                              toggleClearKey(provider);
                            }
                          }}
                          className="loom-ink-input min-w-0 flex-1 py-1.5 font-mono text-xs"
                        />

                        <div className="flex shrink-0 flex-wrap items-center gap-4">
                          <button
                            type="button"
                            disabled={!canScan || isScanning}
                            onClick={() => void handleConnectAndScan(provider)}
                            className="min-h-[40px] font-display text-xs font-semibold uppercase tracking-[0.14em] text-[#e9c476] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                          >
                            {isScanning
                              ? "Scanning..."
                              : pendingVal.trim()
                                ? "Connect & Scan"
                                : "Scan Models"}
                          </button>

                          {hasSaved ? (
                            <button
                              type="button"
                              onClick={() => toggleClearKey(provider)}
                              className="min-h-[40px] font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#e06a61]"
                            >
                              {markedClear ? "Undo" : "Clear"}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {result ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          {result.ok ? (
                            <span className="font-mono text-[0.7rem] text-[#d6c9ae]">
                              {[
                                conn.supportsText
                                  ? `${result.textModels.length} text`
                                  : null,
                                conn.supportsImage
                                  ? `${result.imageModels.length} painting`
                                  : null,
                                conn.supportsVoice && result.voices
                                  ? `${result.voices.length} voices`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}{" "}
                              ready
                            </span>
                          ) : (
                            <span className="font-serif text-xs text-[#f0bdb8]">
                              {result.error || "Could not scan models."}
                            </span>
                          )}

                          {result.ok ? (
                            <div className="flex flex-wrap items-center gap-4">
                              {conn.supportsText && conn.supportsImage ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyProviderToDraft(provider, "both")
                                  }
                                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:text-[#faf4e8]"
                                >
                                  {isSelectedText && isSelectedImage
                                    ? "◆ Active for Both"
                                    : "Use for Text & Painting"}
                                </button>
                              ) : null}
                              {conn.supportsText ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyProviderToDraft(provider, "text")
                                  }
                                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
                                >
                                  {isSelectedText ? "◆ Text" : "Use for Text"}
                                </button>
                              ) : null}
                              {conn.supportsImage ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    applyProviderToDraft(provider, "image")
                                  }
                                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
                                >
                                  {isSelectedImage
                                    ? "◆ Painting"
                                    : "Use for Painting"}
                                </button>
                              ) : null}
                              {conn.supportsText ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    applyProviderToDraft(provider, "text");
                                    setTextPickerMode("all");
                                    setCategory("text");
                                  }}
                                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#c9a86a] transition-colors hover:text-[#faf4e8]"
                                >
                                  Choose Text Models
                                </button>
                              ) : null}
                              {conn.supportsImage ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    applyProviderToDraft(provider, "image");
                                    setImagePickerMode("all");
                                    setCategory("painting");
                                  }}
                                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#c9a86a] transition-colors hover:text-[#faf4e8]"
                                >
                                  Choose Painting Models
                                </button>
                              ) : null}
                              {conn.supportsVoice ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    stopVoicePreview();
                                    setVoicePreviewError(null);
                                    setVoiceFilter("");
                                    const vMeta = getVoiceProviderMeta(
                                      provider as VoiceProviderId
                                    );
                                    setDraft((prev) => ({
                                      ...prev,
                                      enableVoiceNarration: true,
                                      voiceProvider: provider as VoiceProviderId,
                                      voiceModel: vMeta.models[0]?.id ?? "",
                                      narratorVoiceId:
                                        result.voices?.[0]?.id ??
                                        vMeta.voices[0]?.id ??
                                        "",
                                    }));
                                  }}
                                  className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
                                >
                                  {draft.voiceProvider === provider &&
                                  draft.enableVoiceNarration
                                    ? "◆ Voice"
                                    : "Use for Voice"}
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </>
            ) : null}

            {category === "text" ? (
              <>
                <ArrowStepperRow
                  label="Text Provider"
                  description={`Status: ${textKeyStatus}. Swap providers anytime mid-story without losing progress.`}
                  valueLabel={textMeta.label}
                  onPrev={() => cycleTextProvider(-1)}
                  onNext={() => cycleTextProvider(1)}
                />

                {connectedTextProviders.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-4">
                    <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#8a8174]">
                      Connected:
                    </span>
                    {connectedTextProviders.map((provider) => {
                      const active = draft.textProvider === provider.id;
                      return (
                        <button
                          key={provider.id}
                          type="button"
                          onClick={() => {
                            const discoveredFirst =
                              provider.id !== "mock"
                                ? discoveredCatalog[
                                    provider.id as ApiKeyProvider
                                  ]?.textModels[0]?.id
                                : undefined;
                            setDraft((prev) =>
                              withModelEffortSync(
                                prev,
                                provider.id as TextProviderId,
                                discoveredFirst || provider.models[0]?.id || "",
                                provider.id === "custom"
                                  ? {
                                      customBaseUrl:
                                        prev.customBaseUrl?.trim() ||
                                        DEFAULT_CUSTOM_URL,
                                    }
                                  : undefined
                              )
                            );
                          }}
                          className={`inline-flex items-center gap-1.5 font-display text-xs uppercase tracking-[0.14em] transition-colors ${
                            active
                              ? "font-semibold text-[#e9c476]"
                              : "text-[#9c9486] hover:text-[#faf4e8]"
                          }`}
                        >
                          {active ? <span aria-hidden="true">◆</span> : null}
                          <span>
                            {provider.id === "mock"
                              ? "Demo"
                              : provider.label.replace(" (OpenAI-Compatible)", "")}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {draft.textProvider === "custom" ? (
                  <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                    <label
                      htmlFor="settings-custom-base-url"
                      className="min-w-0"
                    >
                      <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        Base URL
                      </span>
                      <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                        OpenAI-compatible HTTPS endpoint (e.g. Refuseless, DeepSeek) or local loopback URL.
                      </span>
                    </label>
                    <input
                      id="settings-custom-base-url"
                      type="url"
                      value={draft.customBaseUrl ?? DEFAULT_CUSTOM_URL}
                      placeholder={DEFAULT_CUSTOM_URL}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          customBaseUrl: e.target.value,
                        }))
                      }
                      className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                    />
                  </div>
                ) : null}

                <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                  <label
                    htmlFor="settings-text-model-id"
                    className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]"
                  >
                    Model ID
                  </label>
                  <input
                    id="settings-text-model-id"
                    type="text"
                    value={draft.textModel}
                    onChange={(e) =>
                      setDraft((prev) =>
                        withModelEffortSync(
                          prev,
                          prev.textProvider,
                          e.target.value
                        )
                      )
                    }
                    className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                  />
                </div>

                {draft.textProvider !== "mock"
                  ? (() => {
                      const selectedDiscoveredTextModel = discoveredCatalog[
                        draft.textProvider as ApiKeyProvider
                      ]?.textModels.find((m) => m.id === draft.textModel);
                      const effortOptions = {
                        customBaseUrl: draft.customBaseUrl,
                        supportedEfforts:
                          selectedDiscoveredTextModel?.reasoningEfforts,
                        defaultEffort:
                          selectedDiscoveredTextModel?.reasoningDefault,
                      };
                      const effortMeta = getReasoningEffortOptionsForModel(
                        draft.textProvider,
                        draft.textModel,
                        effortOptions
                      );
                      const effectiveEffort = normalizeReasoningEffortForModel(
                        draft.textProvider,
                        draft.textModel,
                        resolveEffectiveReasoningEffort(draft),
                        effortOptions
                      );
                      if (!effortMeta.supported) {
                        return (
                          <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                            <div className="min-w-0">
                              <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                                Reasoning Effort
                              </div>
                              <p className="mt-1 font-serif text-xs italic leading-relaxed text-[#999080]">
                                {effortMeta.note}
                              </p>
                            </div>
                            <span className="shrink-0 font-mono text-xs uppercase tracking-[0.12em] text-[#8a8174]">
                              Not Supported
                            </span>
                          </div>
                        );
                      }
                      return (
                        <ArrowStepperRow
                          label="Reasoning Effort"
                          description={effortMeta.note}
                          valueLabel={formatReasoningEffortLabel(
                            effectiveEffort
                          )}
                          onPrev={() => cycleReasoningEffort(-1)}
                          onNext={() => cycleReasoningEffort(1)}
                        />
                      );
                    })()
                  : null}

                {draft.textProvider !== "mock" ? (
                  <div className="space-y-3 py-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                          {textPickerMode === "all"
                            ? "Choose Models to Show"
                            : "My Text Models"}
                        </div>
                        <p className="mt-0.5 font-mono text-[0.65rem] uppercase tracking-[0.12em] text-[#8a8174]">
                          {filteredTextModels.length} shown
                          {activeCuratedTextIds !== undefined
                            ? ` · ${activeCuratedTextIds.length} selected`
                            : ""}
                          {discoveredCatalog[draft.textProvider]?.ok
                            ? ` · live catalog loaded`
                            : ` · showing presets`}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-4">
                        {draft.textProvider === "runware" &&
                        textModelFilter.trim().length >= 2 ? (
                          <button
                            type="button"
                            disabled={runwareSearchBusy}
                            onClick={() =>
                              void handleRunwareCatalogSearch(textModelFilter)
                            }
                            className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#e9c476] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                          >
                            {runwareSearchBusy
                              ? "Searching..."
                              : "Search Runware Catalog"}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={Boolean(
                            discoveringProviders[draft.textProvider]
                          )}
                          onClick={() =>
                            void handleConnectAndScan(
                              draft.textProvider as ApiKeyProvider
                            )
                          }
                          className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                        >
                          {discoveringProviders[draft.textProvider]
                            ? "Scanning..."
                            : "Refresh Models"}
                        </button>
                      </div>
                    </div>

                    {discoveringProviders[draft.textProvider] ? (
                      <LoomProgressBar
                        compact
                        label={`Scanning ${textMeta.label}…`}
                        detail="Auto-populating models and supported effort levels"
                        startedAt={scanStartedAt}
                      />
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setTextPickerMode("curated")}
                          className={`min-h-[34px] border px-2.5 font-mono text-[0.65rem] uppercase tracking-[0.1em] transition-colors ${
                            textPickerMode === "curated"
                              ? "border-[#d9a952] bg-[#d9a952]/15 text-[#f5efe2]"
                              : "border-[#3a332b] text-[#9c9486] hover:text-[#f5efe2]"
                          }`}
                        >
                          {activeCuratedTextIds !== undefined
                            ? `My Models (${activeCuratedTextIds.length})`
                            : `My Models (All ${mergedTextModels.length})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setTextPickerMode("all")}
                          className={`min-h-[34px] border px-2.5 font-mono text-[0.65rem] uppercase tracking-[0.1em] transition-colors ${
                            textPickerMode === "all"
                              ? "border-[#d9a952] bg-[#d9a952]/15 text-[#f5efe2]"
                              : "border-[#3a332b] text-[#9c9486] hover:text-[#f5efe2]"
                          }`}
                        >
                          Choose Models (All {mergedTextModels.length})
                        </button>
                      </div>

                      {textPickerMode === "all" ? (
                        <div className="flex flex-wrap items-center gap-3 font-mono text-[0.63rem] uppercase tracking-[0.1em]">
                          <button
                            type="button"
                            onClick={() => {
                              const shownIds = filteredTextModels.map((m) => m.id);
                              setDraft((prev) => {
                                const existing =
                                  prev.enabledTextModels?.[prev.textProvider] ?? [];
                                const merged = Array.from(
                                  new Set([...existing, ...shownIds])
                                );
                                return {
                                  ...prev,
                                  enabledTextModels: {
                                    ...(prev.enabledTextModels ?? {}),
                                    [prev.textProvider]: merged,
                                  },
                                };
                              });
                            }}
                            className="text-[#c9a86a] hover:text-[#faf4e8]"
                          >
                            Select Shown
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledTextModels: {
                                  ...(prev.enabledTextModels ?? {}),
                                  [prev.textProvider]: [],
                                },
                              }))
                            }
                            className="text-[#a99e90] hover:text-[#faf4e8]"
                          >
                            Clear All
                          </button>
                          {activeCuratedTextIds !== undefined ? (
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => {
                                  const nextMap = {
                                    ...(prev.enabledTextModels ?? {}),
                                  };
                                  delete nextMap[prev.textProvider];
                                  return {
                                    ...prev,
                                    enabledTextModels:
                                      Object.keys(nextMap).length > 0
                                        ? nextMap
                                        : undefined,
                                  };
                                })
                              }
                              className="text-[#a99e90] hover:text-[#e06a61]"
                            >
                              Show All (Reset)
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <input
                      id="settings-text-model-filter"
                      type="text"
                      value={textModelFilter}
                      onChange={(e) => setTextModelFilter(e.target.value)}
                      placeholder="Filter models by name or ID..."
                      className="loom-ink-input w-full py-1.5 font-mono text-xs"
                    />

                    {discoveredCatalog[draft.textProvider]?.error ? (
                      <p className="font-serif text-xs text-[#f0bdb8]">
                        {discoveredCatalog[draft.textProvider]?.error}
                      </p>
                    ) : null}

                    <div className="max-h-60 overflow-y-auto divide-y divide-[#25201b] border-t border-b border-[#25201b]">
                      {filteredTextModels.length > 0 ? (
                        filteredTextModels.map((model) => {
                          const active = draft.textModel === model.id;
                          const isChecked =
                            activeCuratedTextIds?.includes(model.id) ?? false;
                          const modelEffortMeta =
                            getReasoningEffortOptionsForModel(
                              draft.textProvider,
                              model.id,
                              {
                                customBaseUrl: draft.customBaseUrl,
                                supportedEfforts: model.reasoningEfforts,
                                defaultEffort: model.reasoningDefault,
                              }
                            );
                          const effortSummary = formatEffortSummary(
                            modelEffortMeta.levels,
                            modelEffortMeta.supported
                          );
                          return (
                            <div
                              key={model.id}
                              className="flex w-full items-center gap-3 py-2.5 transition-colors hover:bg-[#1a1613]/60"
                            >
                              {textPickerMode === "all" ? (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  aria-label={`Show ${model.label} in My Models`}
                                  onChange={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      enabledTextModels: toggleCuratedModelId(
                                        prev.enabledTextModels,
                                        prev.textProvider,
                                        model.id
                                      ),
                                    }))
                                  }
                                  className="h-4 w-4 shrink-0 cursor-pointer accent-[#d9a952]"
                                />
                              ) : null}
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft((prev) =>
                                    withModelEffortSync(
                                      prev,
                                      prev.textProvider,
                                      model.id
                                    )
                                  )
                                }
                                className="flex min-w-0 flex-1 items-center justify-between gap-4 text-left"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      aria-hidden="true"
                                      className={`text-[0.65rem] ${
                                        active
                                          ? "text-[#e9c476]"
                                          : "text-transparent"
                                      }`}
                                    >
                                      ◆
                                    </span>
                                    <span
                                      className={`truncate font-display text-xs uppercase tracking-[0.08em] ${
                                        active
                                          ? "font-semibold text-[#faf4e8]"
                                          : "text-[#d6ccba]"
                                      }`}
                                    >
                                      {model.label}
                                    </span>
                                  </div>
                                  <div className="truncate pl-4 font-mono text-[0.68rem] text-[#8a8174]">
                                    {model.id}
                                    {model.note ? ` · ${model.note}` : ""}
                                  </div>
                                  <div className="truncate pl-4 font-mono text-[0.62rem] text-[#b9a787]">
                                    Efforts: {effortSummary}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 font-mono text-[0.6rem] uppercase tracking-[0.14em] ${
                                    model.source === "live"
                                      ? "text-[#d9a952]"
                                      : "text-[#6f675b]"
                                  }`}
                                >
                                  {model.source === "live" ? "LIVE" : "PRESET"}
                                </span>
                              </button>
                            </div>
                          );
                        })
                      ) : (
                        <p className="py-4 font-serif text-xs italic text-[#8a8174]">
                          {textPickerMode === "curated" &&
                          activeCuratedTextIds?.length === 0
                            ? "No models selected yet. Switch to Choose Models to pick the ones you want to see."
                            : `No models match “${textModelFilter}”.`}
                        </p>
                      )}
                    </div>
                  </div>
                ) : null}

                {draft.textProvider !== "mock" ? (
                  (() => {
                    const provider = draft.textProvider;
                    const syncedHint = serverStatus?.profileKeys?.[provider];
                    const markedClear = clearedKeys.includes(provider);
                    const isScanning = Boolean(discoveringProviders[provider]);
                    return (
                      <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                        <label
                          htmlFor="settings-text-key"
                          className="min-w-0"
                        >
                          <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                            Synced API Key
                          </span>
                          <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                            {textMeta.envVar} &mdash; shared across both text and painting for this provider.
                          </span>
                        </label>
                        <div className="flex w-full flex-wrap items-center gap-3 sm:max-w-sm">
                          <input
                            id="settings-text-key"
                            type="password"
                            value={syncedKeyInputs[provider] ?? ""}
                            placeholder={
                              syncedHint && !markedClear
                                ? `Synced (${syncedHint})`
                                : serverStatus?.configuredProviders[provider]
                                  ? "Configured on server"
                                  : "Paste key..."
                            }
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setSyncedKeyInputs((prev) => ({
                                ...prev,
                                [provider]: nextVal,
                              }));
                              if (nextVal.trim() && markedClear) {
                                toggleClearKey(provider);
                              }
                            }}
                            className="loom-ink-input min-w-0 flex-1 py-1.5 font-mono text-xs sm:text-right"
                          />
                          <button
                            type="button"
                            disabled={
                              isScanning ||
                              (!syncedKeyInputs[provider]?.trim() &&
                                !hasAnyKeyForProvider(provider) &&
                                provider !== "custom")
                            }
                            onClick={() => void handleConnectAndScan(provider)}
                            className="shrink-0 font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                          >
                            {isScanning ? "Scanning..." : "Scan Models"}
                          </button>
                          {syncedHint ? (
                            <button
                              type="button"
                              onClick={() => toggleClearKey(provider)}
                              className="shrink-0 font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#e06a61]"
                            >
                              {markedClear ? "Undo" : "Clear"}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                    <label
                      htmlFor="settings-demo-latency"
                      className="min-w-0"
                    >
                      <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        Demo Prefetch Pace
                      </span>
                      <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                        Simulates background lookahead latency in demo mode.
                      </span>
                    </label>
                    <div className="flex w-full items-center gap-4 sm:max-w-xs">
                      <input
                        id="settings-demo-latency"
                        type="range"
                        min={150}
                        max={2600}
                        step={50}
                        value={draft.mockLatencyMs}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            mockLatencyMs: Number(e.target.value),
                          }))
                        }
                        className="loom-hairline-slider flex-1"
                      />
                      <span className="min-w-[60px] text-right font-mono text-xs text-[#e9c476]">
                        {draft.mockLatencyMs} ms
                      </span>
                    </div>
                  </div>
                )}

                <div className="space-y-3 py-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                    <div className="min-w-0">
                      <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        Live Story Pipeline Test
                      </div>
                      <p className="mt-1 font-serif text-xs italic leading-relaxed text-[#999080]">
                        Runs World &rarr; Art Vibes &rarr; Character &rarr; GM Folio &rarr; Turn 1 &rarr; Turn 2 using {textMeta.label} and your synced/unsaved key (demo oil art, auto-deletes test story).
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRunPipelineTest()}
                      className="shrink-0 self-start font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#d9a952] transition-colors hover:text-[#f7dba0] sm:self-center"
                    >
                      {pipelineRunning ? "Abort Test" : "Run Pipeline Test"}
                    </button>
                  </div>

                  {pipelineSteps.length > 0 ? (
                    <ul className="divide-y divide-[#25201b] border-t border-b border-[#25201b]">
                      {pipelineSteps.map((step) => {
                        const marker =
                          step.status === "pass"
                            ? "◆"
                            : step.status === "fail"
                              ? "✕"
                              : step.status === "running"
                                ? "◌"
                                : "·";
                        const markerColor =
                          step.status === "pass"
                            ? "text-[#7f9468]"
                            : step.status === "fail"
                              ? "text-[#e06a61]"
                              : step.status === "running"
                                ? "text-[#e9c476]"
                                : "text-[#5c5347]";
                        return (
                          <li
                            key={step.id}
                            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                          >
                            <div className="flex min-w-0 items-baseline gap-2.5">
                              <span
                                aria-hidden="true"
                                className={`font-mono text-xs ${markerColor}`}
                              >
                                {marker}
                              </span>
                              <span className="font-mono text-[0.72rem] uppercase tracking-[0.1em] text-[#e5dccb]">
                                {step.label}
                              </span>
                            </div>
                            <div className="flex min-w-0 flex-wrap items-baseline justify-end gap-3 text-right">
                              {step.detail ? (
                                <span
                                  className={`max-w-[340px] truncate font-serif text-xs ${
                                    step.status === "fail"
                                      ? "text-[#f0bdb8]"
                                      : "italic text-[#9c9486]"
                                  }`}
                                  title={step.detail}
                                >
                                  {step.detail}
                                </span>
                              ) : null}
                              <span className="min-w-[48px] font-mono text-[0.66rem] uppercase tracking-[0.1em] text-[#786f63]">
                                {step.durationMs !== undefined
                                  ? formatPipelineDuration(step.durationMs)
                                  : step.status === "running"
                                    ? "RUN..."
                                    : ""}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              </>
            ) : null}

            {category === "painting" ? (
              <>
                <ArrowStepperRow
                  label="Painting Provider"
                  description={`Status: ${imageKeyStatus}. Backdrops and portraits paint lazily only when visited.`}
                  valueLabel={imageMeta.label}
                  onPrev={() => cycleImageProvider(-1)}
                  onNext={() => cycleImageProvider(1)}
                />

                {connectedImageProviders.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-4">
                    <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#8a8174]">
                      Connected:
                    </span>
                    {connectedImageProviders.map((provider) => {
                      const active = draft.imageProvider === provider.id;
                      return (
                        <button
                          key={provider.id}
                          type="button"
                          onClick={() => {
                            const discoveredFirst =
                              provider.id !== "mock"
                                ? discoveredCatalog[
                                    provider.id as ApiKeyProvider
                                  ]?.imageModels[0]?.id
                                : undefined;
                            setDraft((prev) => ({
                              ...prev,
                              imageProvider: provider.id as ImageProviderId,
                              imageModel:
                                discoveredFirst || provider.models[0]?.id || "",
                              ...(provider.id === "custom"
                                ? {
                                    customBaseUrl:
                                      prev.customBaseUrl?.trim() ||
                                      DEFAULT_CUSTOM_URL,
                                  }
                                : {}),
                            }));
                          }}
                          className={`inline-flex items-center gap-1.5 font-display text-xs uppercase tracking-[0.14em] transition-colors ${
                            active
                              ? "font-semibold text-[#e9c476]"
                              : "text-[#9c9486] hover:text-[#faf4e8]"
                          }`}
                        >
                          {active ? <span aria-hidden="true">◆</span> : null}
                          <span>
                            {provider.id === "mock"
                              ? "Demo Oil"
                              : provider.label
                                  .replace(" (OpenAI-Compatible)", "")
                                  .replace(" Images", "")}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {draft.imageProvider === "custom" ? (
                  <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                    <label
                      htmlFor="settings-image-custom-base-url"
                      className="min-w-0"
                    >
                      <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        Base URL
                      </span>
                      <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                        {isRefuselessBaseUrl(draft.customBaseUrl)
                          ? "Note: Refuseless hosts text models only (no /images/generations endpoint). Point this to another OpenAI-compatible image host or switch Image Provider."
                          : "Uses /images/generations under your Custom OpenAI-compatible endpoint."}
                      </span>
                    </label>
                    <input
                      id="settings-image-custom-base-url"
                      type="url"
                      value={draft.customBaseUrl ?? DEFAULT_CUSTOM_URL}
                      placeholder={DEFAULT_CUSTOM_URL}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          customBaseUrl: e.target.value,
                        }))
                      }
                      className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                    />
                  </div>
                ) : null}

                {draft.imageProvider !== "mock" ? (
                  <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                    <label
                      htmlFor="settings-image-model-id"
                      className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]"
                    >
                      Model ID
                    </label>
                    <input
                      id="settings-image-model-id"
                      type="text"
                      value={draft.imageModel}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          imageModel: e.target.value,
                        }))
                      }
                      className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                    />
                  </div>
                ) : null}

                {draft.imageProvider !== "mock" ? (
                  <div className="space-y-3 py-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                          {imagePickerMode === "all"
                            ? "Choose Models to Show"
                            : "My Painting Models"}
                        </div>
                        <p className="mt-0.5 font-mono text-[0.65rem] uppercase tracking-[0.12em] text-[#8a8174]">
                          {filteredImageModels.length} shown
                          {activeCuratedImageIds !== undefined
                            ? ` · ${activeCuratedImageIds.length} selected`
                            : ""}
                          {discoveredCatalog[draft.imageProvider]?.ok
                            ? ` · live catalog loaded`
                            : ` · showing presets`}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-4">
                        {draft.imageProvider === "runware" &&
                        imageModelFilter.trim().length >= 2 ? (
                          <button
                            type="button"
                            disabled={runwareSearchBusy}
                            onClick={() =>
                              void handleRunwareCatalogSearch(imageModelFilter)
                            }
                            className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#e9c476] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                          >
                            {runwareSearchBusy
                              ? "Searching..."
                              : "Search Runware Catalog"}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={Boolean(
                            discoveringProviders[draft.imageProvider]
                          )}
                          onClick={() =>
                            void handleConnectAndScan(
                              draft.imageProvider as ApiKeyProvider
                            )
                          }
                          className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                        >
                          {discoveringProviders[draft.imageProvider]
                            ? "Scanning..."
                            : "Refresh Models"}
                        </button>
                      </div>
                    </div>

                    {discoveringProviders[draft.imageProvider] ? (
                      <LoomProgressBar
                        compact
                        label={`Scanning ${imageMeta.label}…`}
                        detail="Loading available painting models"
                        startedAt={scanStartedAt}
                      />
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setImagePickerMode("curated")}
                          className={`min-h-[34px] border px-2.5 font-mono text-[0.65rem] uppercase tracking-[0.1em] transition-colors ${
                            imagePickerMode === "curated"
                              ? "border-[#d9a952] bg-[#d9a952]/15 text-[#f5efe2]"
                              : "border-[#3a332b] text-[#9c9486] hover:text-[#f5efe2]"
                          }`}
                        >
                          {activeCuratedImageIds !== undefined
                            ? `My Models (${activeCuratedImageIds.length})`
                            : `My Models (All ${mergedImageModels.length})`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setImagePickerMode("all")}
                          className={`min-h-[34px] border px-2.5 font-mono text-[0.65rem] uppercase tracking-[0.1em] transition-colors ${
                            imagePickerMode === "all"
                              ? "border-[#d9a952] bg-[#d9a952]/15 text-[#f5efe2]"
                              : "border-[#3a332b] text-[#9c9486] hover:text-[#f5efe2]"
                          }`}
                        >
                          Choose Models (All {mergedImageModels.length})
                        </button>
                      </div>

                      {imagePickerMode === "all" ? (
                        <div className="flex flex-wrap items-center gap-3 font-mono text-[0.63rem] uppercase tracking-[0.1em]">
                          <button
                            type="button"
                            onClick={() => {
                              const shownIds = filteredImageModels.map((m) => m.id);
                              setDraft((prev) => {
                                const existing =
                                  prev.enabledImageModels?.[prev.imageProvider] ?? [];
                                const merged = Array.from(
                                  new Set([...existing, ...shownIds])
                                );
                                return {
                                  ...prev,
                                  enabledImageModels: {
                                    ...(prev.enabledImageModels ?? {}),
                                    [prev.imageProvider]: merged,
                                  },
                                };
                              });
                            }}
                            className="text-[#c9a86a] hover:text-[#faf4e8]"
                          >
                            Select Shown
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                enabledImageModels: {
                                  ...(prev.enabledImageModels ?? {}),
                                  [prev.imageProvider]: [],
                                },
                              }))
                            }
                            className="text-[#a99e90] hover:text-[#faf4e8]"
                          >
                            Clear All
                          </button>
                          {activeCuratedImageIds !== undefined ? (
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => {
                                  const nextMap = {
                                    ...(prev.enabledImageModels ?? {}),
                                  };
                                  delete nextMap[prev.imageProvider];
                                  return {
                                    ...prev,
                                    enabledImageModels:
                                      Object.keys(nextMap).length > 0
                                        ? nextMap
                                        : undefined,
                                  };
                                })
                              }
                              className="text-[#a99e90] hover:text-[#e06a61]"
                            >
                              Show All (Reset)
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <input
                      id="settings-image-model-filter"
                      type="text"
                      value={imageModelFilter}
                      onChange={(e) => setImageModelFilter(e.target.value)}
                      placeholder="Filter models by name or ID..."
                      className="loom-ink-input w-full py-1.5 font-mono text-xs"
                    />

                    {discoveredCatalog[draft.imageProvider]?.error ? (
                      <p className="font-serif text-xs text-[#f0bdb8]">
                        {discoveredCatalog[draft.imageProvider]?.error}
                      </p>
                    ) : null}

                    <div className="max-h-60 overflow-y-auto divide-y divide-[#25201b] border-t border-b border-[#25201b]">
                      {filteredImageModels.length > 0 ? (
                        filteredImageModels.map((model) => {
                          const active = draft.imageModel === model.id;
                          const isChecked =
                            activeCuratedImageIds?.includes(model.id) ?? false;
                          return (
                            <div
                              key={model.id}
                              className="flex w-full items-center gap-3 py-2.5 transition-colors hover:bg-[#1a1613]/60"
                            >
                              {imagePickerMode === "all" ? (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  aria-label={`Show ${model.label} in My Models`}
                                  onChange={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      enabledImageModels: toggleCuratedModelId(
                                        prev.enabledImageModels,
                                        prev.imageProvider,
                                        model.id
                                      ),
                                    }))
                                  }
                                  className="h-4 w-4 shrink-0 cursor-pointer accent-[#d9a952]"
                                />
                              ) : null}
                              <button
                                type="button"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    imageModel: model.id,
                                  }))
                                }
                                className="flex min-w-0 flex-1 items-center justify-between gap-4 text-left"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      aria-hidden="true"
                                      className={`text-[0.65rem] ${
                                        active
                                          ? "text-[#e9c476]"
                                          : "text-transparent"
                                      }`}
                                    >
                                      ◆
                                    </span>
                                    <span
                                      className={`truncate font-display text-xs uppercase tracking-[0.08em] ${
                                        active
                                          ? "font-semibold text-[#faf4e8]"
                                          : "text-[#d6ccba]"
                                      }`}
                                    >
                                      {model.label}
                                    </span>
                                  </div>
                                  <div className="truncate pl-4 font-mono text-[0.68rem] text-[#8a8174]">
                                    {model.id}
                                    {model.note ? ` · ${model.note}` : ""}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 font-mono text-[0.6rem] uppercase tracking-[0.14em] ${
                                    model.source === "live"
                                      ? "text-[#d9a952]"
                                      : "text-[#6f675b]"
                                  }`}
                                >
                                  {model.source === "live" ? "LIVE" : "PRESET"}
                                </span>
                              </button>
                            </div>
                          );
                        })
                      ) : (
                        <p className="py-4 font-serif text-xs italic text-[#8a8174]">
                          {imagePickerMode === "curated" &&
                          activeCuratedImageIds?.length === 0
                            ? "No models selected yet. Switch to Choose Models to pick the ones you want to see."
                            : `No models match “${imageModelFilter}”.`}
                        </p>
                      )}
                    </div>
                  </div>
                ) : null}

                {draft.imageProvider !== "mock" ? (
                  (() => {
                    const provider = draft.imageProvider;
                    const syncedHint = serverStatus?.profileKeys?.[provider];
                    const markedClear = clearedKeys.includes(provider);
                    const isScanning = Boolean(discoveringProviders[provider]);
                    return (
                      <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                        <label
                          htmlFor="settings-image-key"
                          className="min-w-0"
                        >
                          <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                            Synced API Key
                          </span>
                          <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                            {imageMeta.envVar} &mdash; shared across both text and painting for this provider.
                          </span>
                        </label>
                        <div className="flex w-full flex-wrap items-center gap-3 sm:max-w-sm">
                          <input
                            id="settings-image-key"
                            type="password"
                            value={syncedKeyInputs[provider] ?? ""}
                            placeholder={
                              syncedHint && !markedClear
                                ? `Synced (${syncedHint})`
                                : serverStatus?.configuredProviders[provider]
                                  ? "Configured on server"
                                  : "Paste key..."
                            }
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setSyncedKeyInputs((prev) => ({
                                ...prev,
                                [provider]: nextVal,
                              }));
                              if (nextVal.trim() && markedClear) {
                                toggleClearKey(provider);
                              }
                            }}
                            className="loom-ink-input min-w-0 flex-1 py-1.5 font-mono text-xs sm:text-right"
                          />
                          <button
                            type="button"
                            disabled={
                              isScanning ||
                              (!syncedKeyInputs[provider]?.trim() &&
                                !hasAnyKeyForProvider(provider) &&
                                provider !== "custom")
                            }
                            onClick={() => void handleConnectAndScan(provider)}
                            className="shrink-0 font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                          >
                            {isScanning ? "Scanning..." : "Scan Models"}
                          </button>
                          {syncedHint ? (
                            <button
                              type="button"
                              onClick={() => toggleClearKey(provider)}
                              className="shrink-0 font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#e06a61]"
                            >
                              {markedClear ? "Undo" : "Clear"}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })()
                ) : null}
              </>
            ) : null}

            {category === "voice" ? (
              <>
                <SwitchRow
                  label="Voice Narration"
                  description="Speak scene prose, inner voices, and NPC dialogue. Toggle on or off anytime mid-story without re-rolling choices."
                  checked={
                    draft.enableVoiceNarration && draft.voiceProvider !== "off"
                  }
                  onToggle={() =>
                    setDraft((prev) => {
                      const currentlyOn =
                        prev.enableVoiceNarration &&
                        prev.voiceProvider !== "off";
                      if (currentlyOn) {
                        return { ...prev, enableVoiceNarration: false };
                      }
                      if (prev.voiceProvider !== "off") {
                        return { ...prev, enableVoiceNarration: true };
                      }
                      const preferredOrder: VoiceProviderId[] = [
                        "fish",
                        "elevenlabs",
                        "deepinfra",
                        "google",
                        "custom",
                      ];
                      const matchedId = preferredOrder.find((id) =>
                        connectedVoiceProviders.some((p) => p.id === id)
                      );
                      const target = getVoiceProviderMeta(matchedId ?? "fish");
                      return {
                        ...prev,
                        enableVoiceNarration: true,
                        voiceProvider: target.id as VoiceProviderId,
                        voiceModel: target.models[0]?.id ?? "",
                        narratorVoiceId: target.voices[0]?.id ?? "",
                      };
                    })
                  }
                />

                <ArrowStepperRow
                  label="Voice Provider"
                  description={`Status: ${voiceKeyStatus}. Audio generates lazily only for visited beats and caches for free replays.`}
                  valueLabel={voiceMeta.label}
                  onPrev={() => cycleVoiceProvider(-1)}
                  onNext={() => cycleVoiceProvider(1)}
                />

                {connectedVoiceProviders.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-4">
                    <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#8a8174]">
                      Connected:
                    </span>
                    {connectedVoiceProviders.map((provider) => {
                      const active = draft.voiceProvider === provider.id;
                      return (
                        <button
                          key={provider.id}
                          type="button"
                          onClick={() => {
                            stopVoicePreview();
                            setVoicePreviewError(null);
                            setVoiceFilter("");
                            const discoveredVoice =
                              provider.id !== "off"
                                ? discoveredCatalog[
                                    provider.id as ApiKeyProvider
                                  ]?.voices?.[0]?.id
                                : undefined;
                            setDraft((prev) => ({
                              ...prev,
                              voiceProvider: provider.id as VoiceProviderId,
                              enableVoiceNarration: provider.id !== "off",
                              voiceModel: provider.models[0]?.id ?? "",
                              narratorVoiceId:
                                discoveredVoice ??
                                provider.voices[0]?.id ??
                                "",
                            }));
                          }}
                          className={`inline-flex items-center gap-1.5 font-display text-xs uppercase tracking-[0.14em] transition-colors ${
                            active
                              ? "font-semibold text-[#e9c476]"
                              : "text-[#9c9486] hover:text-[#faf4e8]"
                          }`}
                        >
                          {active ? <span aria-hidden="true">◆</span> : null}
                          <span>
                            {provider.id === "off"
                              ? "Off"
                              : provider.label.replace(
                                  " (OpenAI-Compatible TTS)",
                                  ""
                                )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {draft.voiceProvider !== "off" ? (
                  <>
                    <ArrowStepperRow
                      label="Narration Scope"
                      description="Choose whether to voice the full cast, spoken dialogue only, or narrator prose only."
                      valueLabel={
                        draft.voiceScope === "dialogue-only"
                          ? "Dialogue Only"
                          : draft.voiceScope === "narration-only"
                            ? "Narrator Only"
                            : "Narrator + Cast"
                      }
                      onPrev={() => cycleVoiceScope(-1)}
                      onNext={() => cycleVoiceScope(1)}
                    />

                    <ArrowStepperRow
                      label="Inner Voices"
                      description="Share the narrator's voice like Disco Elysium, or assign distinct voices to each inner voice."
                      valueLabel={
                        draft.innerVoicesUseNarrator
                          ? "Share Narrator"
                          : "Distinct Voices"
                      }
                      onPrev={() =>
                        setDraft((p) => ({
                          ...p,
                          innerVoicesUseNarrator: !p.innerVoicesUseNarrator,
                        }))
                      }
                      onNext={() =>
                        setDraft((p) => ({
                          ...p,
                          innerVoicesUseNarrator: !p.innerVoicesUseNarrator,
                        }))
                      }
                    />

                    <SwitchRow
                      label="Auto-Play Lines"
                      description="Speak each newly revealed line automatically while prefetching the next line in the scene."
                      checked={draft.voiceAutoPlay}
                      onToggle={() =>
                        setDraft((p) => ({
                          ...p,
                          voiceAutoPlay: !p.voiceAutoPlay,
                        }))
                      }
                    />

                    {draft.voiceProvider === "custom" ? (
                      <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                        <label
                          htmlFor="settings-voice-base-url"
                          className="min-w-0"
                        >
                          <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                            Voice Base URL
                          </span>
                          <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                            OpenAI-compatible /audio/speech endpoint (HTTPS or local loopback like Kokoro-FastAPI).
                          </span>
                        </label>
                        <input
                          id="settings-voice-base-url"
                          type="url"
                          value={draft.voiceBaseUrl ?? DEFAULT_CUSTOM_VOICE_URL}
                          placeholder={DEFAULT_CUSTOM_VOICE_URL}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              voiceBaseUrl: e.target.value,
                            }))
                          }
                          className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                        />
                      </div>
                    ) : null}

                    <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                      <label
                        htmlFor="settings-voice-model"
                        className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]"
                      >
                        Voice Model
                      </label>
                      <input
                        id="settings-voice-model"
                        type="text"
                        value={draft.voiceModel}
                        placeholder={voiceMeta.models[0]?.id ?? ""}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            voiceModel: e.target.value,
                          }))
                        }
                        className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                      />
                    </div>

                    {(() => {
                      const expressiveProfile =
                        getVoiceExpressiveProfile(draft);
                      return (
                        <div className="flex flex-col gap-1.5 py-4 sm:flex-row sm:items-baseline sm:justify-between sm:gap-8">
                          <div className="min-w-0">
                            <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                              GM Voice Direction
                            </span>
                            <p className="mt-1 font-serif text-xs italic leading-relaxed text-[#999080]">
                              {expressiveProfile.summary}
                            </p>
                          </div>
                          <span className="shrink-0 font-mono text-[0.7rem] uppercase tracking-[0.12em] text-[#e9c476]">
                            {expressiveProfile.label}
                          </span>
                        </div>
                      );
                    })()}

                    {voiceMeta.models.length > 0 ? (
                      <div className="space-y-3 py-4">
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                          <span className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#8a8174]">
                            Presets:
                          </span>
                          {voiceMeta.models.map((m) => {
                            const active =
                              (draft.voiceModel || voiceMeta.models[0]?.id) === m.id;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    voiceModel: m.id,
                                  }))
                                }
                                title={m.note}
                                className={`inline-flex items-center gap-1.5 font-mono text-[0.7rem] transition-colors ${
                                  active
                                    ? "font-semibold text-[#e9c476]"
                                    : "text-[#9c9486] hover:text-[#faf4e8]"
                                }`}
                              >
                                {active ? <span aria-hidden="true">◆</span> : null}
                                <span>{m.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        {activeVoiceModelPreset?.note ? (
                          <p className="font-serif text-xs italic text-[#b9ae9c]">
                            {activeVoiceModelPreset.note}
                          </p>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-4 pt-1">
                          <button
                            type="button"
                            disabled={voicePreviewBusy}
                            onClick={() => void handleTestVoice()}
                            className="font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#d9a952] transition-colors hover:text-[#f7dba0] disabled:opacity-40"
                          >
                            {voicePreviewBusy
                              ? "Synthesizing..."
                              : voicePreviewPlaying
                                ? "Stop Preview"
                                : "Test Voice"}
                          </button>
                          <span className="font-mono text-[0.64rem] uppercase tracking-[0.12em] text-[#786f63]">
                            Uses unsaved key &amp; model above
                          </span>
                        </div>
                        {voicePreviewError ? (
                          <p className="font-serif text-xs text-[#f0bdb8]">
                            {voicePreviewError}
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    <div className="space-y-3 py-5">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                        <label
                          htmlFor="settings-narrator-voice"
                          className="min-w-0"
                        >
                          <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                            Narrator Voice
                          </span>
                          <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                            Pick a voice below or paste any custom voice / reference ID. NPCs auto-cast from the rest of the roster.
                          </span>
                        </label>
                        <input
                          id="settings-narrator-voice"
                          type="text"
                          value={draft.narratorVoiceId ?? ""}
                          placeholder={voiceMeta.voices[0]?.id || "Default voice"}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              narratorVoiceId: e.target.value,
                            }))
                          }
                          className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <p className="font-mono text-[0.65rem] uppercase tracking-[0.12em] text-[#8a8174]">
                          {filteredVoiceOptions.length +
                            (draft.voiceProvider === "fish" ? 1 : 0)}{" "}
                          shown
                          {discoveredCatalog[draft.voiceProvider as ApiKeyProvider]?.ok
                            ? " · live library loaded"
                            : " · showing presets"}
                        </p>
                        <div className="flex flex-wrap items-center gap-4">
                          {draft.voiceProvider === "fish" &&
                          voiceFilter.trim().length >= 2 ? (
                            <button
                              type="button"
                              disabled={
                                fishVoiceSearchBusy ||
                                (!syncedKeyInputs.fish?.trim() &&
                                  !hasAnyKeyForProvider("fish"))
                              }
                              onClick={() => void handleFishVoiceSearch(voiceFilter)}
                              className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#e9c476] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                            >
                              {fishVoiceSearchBusy
                                ? "Searching..."
                                : "Search Fish Library"}
                            </button>
                          ) : null}
                          {draft.voiceProvider === "fish" ||
                          draft.voiceProvider === "elevenlabs" ? (
                            <button
                              type="button"
                              disabled={
                                Boolean(
                                  discoveringProviders[
                                    draft.voiceProvider as ApiKeyProvider
                                  ]
                                ) ||
                                (!syncedKeyInputs[
                                  draft.voiceProvider as ApiKeyProvider
                                ]?.trim() &&
                                  !hasAnyKeyForProvider(
                                    draft.voiceProvider as ApiKeyProvider
                                  ))
                              }
                              onClick={() =>
                                void handleConnectAndScan(
                                  draft.voiceProvider as ApiKeyProvider
                                )
                              }
                              className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                            >
                              {discoveringProviders[
                                draft.voiceProvider as ApiKeyProvider
                              ]
                                ? "Scanning..."
                                : "Refresh Voices"}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <input
                        id="settings-voice-filter"
                        type="text"
                        value={voiceFilter}
                        onChange={(e) => setVoiceFilter(e.target.value)}
                        placeholder="Filter voices by name or ID..."
                        className="loom-ink-input w-full py-1.5 font-mono text-xs"
                      />

                      {discoveredCatalog[draft.voiceProvider as ApiKeyProvider]
                        ?.error ? (
                        <p className="font-serif text-xs text-[#f0bdb8]">
                          {
                            discoveredCatalog[
                              draft.voiceProvider as ApiKeyProvider
                            ]?.error
                          }
                        </p>
                      ) : null}

                      {filteredVoiceOptions.length > 0 ||
                      draft.voiceProvider === "fish" ? (
                        <div className="max-h-56 overflow-y-auto divide-y divide-[#25201b] border-t border-b border-[#25201b]">
                          {draft.voiceProvider === "fish" ? (
                            <button
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  narratorVoiceId: "",
                                }))
                              }
                              className="flex w-full items-center justify-between gap-4 py-2.5 text-left transition-colors hover:bg-[#1a1613]/60"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span
                                    aria-hidden="true"
                                    className={`text-[0.65rem] ${
                                      !(draft.narratorVoiceId?.trim())
                                        ? "text-[#e9c476]"
                                        : "text-transparent"
                                    }`}
                                  >
                                    ◆
                                  </span>
                                  <span
                                    className={`truncate font-display text-xs uppercase tracking-[0.08em] ${
                                      !(draft.narratorVoiceId?.trim())
                                        ? "font-semibold text-[#faf4e8]"
                                        : "text-[#d6ccba]"
                                    }`}
                                  >
                                    Default Model Voice
                                  </span>
                                </div>
                                <div className="truncate pl-4 font-mono text-[0.68rem] text-[#8a8174]">
                                  default · Fish Audio default voice (no reference_id)
                                </div>
                              </div>
                              <span className="shrink-0 font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#6f675b]">
                                PRESET
                              </span>
                            </button>
                          ) : null}
                          {filteredVoiceOptions.map((voice) => {
                            const active =
                              (draft.narratorVoiceId ??
                                voiceMeta.voices[0]?.id ??
                                "") === voice.id;
                            return (
                              <button
                                key={voice.id || "default-voice"}
                                type="button"
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    narratorVoiceId: voice.id,
                                  }))
                                }
                                className="flex w-full items-center justify-between gap-4 py-2.5 text-left transition-colors hover:bg-[#1a1613]/60"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      aria-hidden="true"
                                      className={`text-[0.65rem] ${
                                        active
                                          ? "text-[#e9c476]"
                                          : "text-transparent"
                                      }`}
                                    >
                                      ◆
                                    </span>
                                    <span
                                      className={`truncate font-display text-xs uppercase tracking-[0.08em] ${
                                        active
                                          ? "font-semibold text-[#faf4e8]"
                                          : "text-[#d6ccba]"
                                      }`}
                                    >
                                      {voice.label}
                                    </span>
                                  </div>
                                  <div className="truncate pl-4 font-mono text-[0.68rem] text-[#8a8174]">
                                    {voice.id || "default"}
                                    {voice.note ? ` · ${voice.note}` : ""}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 font-mono text-[0.6rem] uppercase tracking-[0.14em] ${
                                    voice.source === "live"
                                      ? "text-[#d9a952]"
                                      : "text-[#6f675b]"
                                  }`}
                                >
                                  {voice.source === "live" ? "LIVE" : "PRESET"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : voiceFilter.trim() ? (
                        <p className="py-4 font-serif text-xs italic text-[#8a8174]">
                          No voices match &ldquo;{voiceFilter}&rdquo;.
                        </p>
                      ) : null}
                    </div>

                    {(() => {
                      const provider = draft.voiceProvider as ApiKeyProvider;
                      const syncedHint = serverStatus?.profileKeys?.[provider];
                      const markedClear = clearedKeys.includes(provider);
                      const isScanning = Boolean(discoveringProviders[provider]);
                      return (
                        <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                          <label
                            htmlFor="settings-voice-key"
                            className="min-w-0"
                          >
                            <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                              Synced API Key
                            </span>
                            <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                              {voiceMeta.envVar} &mdash; encrypted in your profile, shared across devices.
                            </span>
                          </label>
                          <div className="flex w-full flex-wrap items-center gap-3 sm:max-w-sm">
                            <input
                              id="settings-voice-key"
                              type="password"
                              value={syncedKeyInputs[provider] ?? ""}
                              placeholder={
                                syncedHint && !markedClear
                                  ? `Synced (${syncedHint})`
                                  : serverStatus?.configuredProviders[provider]
                                    ? "Configured on server"
                                    : "Paste key..."
                              }
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setSyncedKeyInputs((prev) => ({
                                  ...prev,
                                  [provider]: nextVal,
                                }));
                                if (nextVal.trim() && markedClear) {
                                  toggleClearKey(provider);
                                }
                              }}
                              className="loom-ink-input min-w-0 flex-1 py-1.5 font-mono text-xs sm:text-right"
                            />
                            <button
                              type="button"
                              disabled={
                                isScanning ||
                                (!syncedKeyInputs[provider]?.trim() &&
                                  !hasAnyKeyForProvider(provider) &&
                                  provider !== "custom")
                              }
                              onClick={() => void handleConnectAndScan(provider)}
                              className="shrink-0 font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#d9a952] transition-colors hover:text-[#faf4e8] disabled:opacity-40"
                            >
                              {isScanning ? "Scanning..." : "Scan Voices"}
                            </button>
                            {syncedHint ? (
                              <button
                                type="button"
                                onClick={() => toggleClearKey(provider)}
                                className="shrink-0 font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#e06a61]"
                              >
                                {markedClear ? "Undo" : "Clear"}
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })()}
                  </>
                ) : null}
              </>
            ) : null}

            {category === "usage" ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 py-5">
                  <p className="font-serif text-sm italic leading-relaxed text-[#b9ae9c]">
                    Tracks exact and estimated tokens, paintings, voice characters, and USD spend across your stories.
                  </p>
                  <button
                    type="button"
                    disabled={usageLoading}
                    onClick={() => void loadUsage()}
                    className="shrink-0 font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#d9a952] transition-colors hover:text-[#f7dba0] disabled:opacity-40"
                  >
                    {usageLoading ? "Refreshing..." : "Refresh"}
                  </button>
                </div>

                {usageError ? (
                  <p className="py-4 font-serif text-xs text-[#f0bdb8]">
                    {usageError}
                  </p>
                ) : null}

                {usageSummary ? (
                  <>
                    <div className="grid grid-cols-1 gap-6 py-5 sm:grid-cols-3">
                      {(
                        [
                          { label: "Today", bucket: usageSummary.today },
                          { label: "This Month", bucket: usageSummary.thisMonth },
                          { label: "All Time", bucket: usageSummary.allTime },
                        ] as const
                      ).map(({ label, bucket }) => (
                        <div key={label} className="space-y-1">
                          <div className="font-mono text-[0.65rem] uppercase tracking-[0.14em] text-[#8a8174]">
                            {label}
                          </div>
                          <div className="font-display text-2xl font-semibold tabular-nums text-[#e9c476]">
                            {formatUsd(bucket.costUsd)}
                          </div>
                          <div className="font-mono text-[0.66rem] text-[#b8ae9c]">
                            {formatCompact(
                              bucket.inputTokens + bucket.outputTokens
                            )}{" "}
                            tok · {bucket.images} art ·{" "}
                            {formatCompact(bucket.characters)} chars
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-3 py-5">
                      <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        By Category
                      </div>
                      <ul className="divide-y divide-[#25201b] border-t border-[#25201b]">
                        {(
                          [
                            {
                              key: "text" as const,
                              label: "Text & Lookahead",
                              detail: `${formatCompact(usageSummary.byKind.text.inputTokens)} in · ${formatCompact(usageSummary.byKind.text.outputTokens)} out${usageSummary.byKind.text.cachedInputTokens > 0 ? ` · ${formatCompact(usageSummary.byKind.text.cachedInputTokens)} cached` : ""}`,
                              bucket: usageSummary.byKind.text,
                            },
                            {
                              key: "image" as const,
                              label: "Paintings",
                              detail: `${usageSummary.byKind.image.images} generated`,
                              bucket: usageSummary.byKind.image,
                            },
                            {
                              key: "voice" as const,
                              label: "Voice Narration",
                              detail: `${formatCompact(usageSummary.byKind.voice.characters)} chars · ${usageSummary.byKind.voice.calls} lines`,
                              bucket: usageSummary.byKind.voice,
                            },
                          ]
                        ).map(({ key, label, detail, bucket }) => (
                          <li
                            key={key}
                            className="flex flex-wrap items-baseline justify-between gap-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <div className="font-display text-xs uppercase tracking-[0.12em] text-[#e5dccb]">
                                {label}
                              </div>
                              <div className="font-mono text-[0.68rem] text-[#8a8174]">
                                {detail}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-xs tabular-nums text-[#e9c476]">
                              {formatUsd(bucket.costUsd)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="space-y-3 py-5">
                      <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        By Provider &amp; Model
                      </div>
                      {usageSummary.byModel.length > 0 ? (
                        <ul className="divide-y divide-[#25201b] border-t border-[#25201b]">
                          {usageSummary.byModel.map((row) => {
                            const badge =
                              row.costUsd === 0 &&
                              row.exactCostUsd === 0 &&
                              row.estimatedCostUsd === 0
                                ? "FREE"
                                : row.exactCostUsd > 0 &&
                                    row.estimatedCostUsd === 0
                                  ? "EXACT"
                                  : row.exactCostUsd > 0 &&
                                      row.estimatedCostUsd > 0
                                    ? "MIXED"
                                    : "EST";
                            return (
                              <li
                                key={`${row.kind}-${row.provider}-${row.model}`}
                                className="flex flex-wrap items-baseline justify-between gap-3 py-2.5"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="truncate font-display text-xs uppercase tracking-[0.08em] text-[#e5dccb]">
                                    {row.provider} / {row.model}
                                  </div>
                                  <div className="font-mono text-[0.66rem] text-[#8a8174]">
                                    {row.kind} · {row.calls} calls
                                    {row.inputTokens + row.outputTokens > 0
                                      ? ` · ${formatCompact(row.inputTokens + row.outputTokens)} tok`
                                      : ""}
                                    {row.images > 0
                                      ? ` · ${row.images} art`
                                      : ""}
                                    {row.characters > 0
                                      ? ` · ${formatCompact(row.characters)} chars`
                                      : ""}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-2.5">
                                  <span
                                    className={`font-mono text-[0.58rem] uppercase tracking-[0.14em] ${
                                      badge === "FREE"
                                        ? "text-[#7f9468]"
                                        : badge === "EXACT"
                                          ? "text-[#d9a952]"
                                          : "text-[#786f63]"
                                    }`}
                                  >
                                    {badge}
                                  </span>
                                  <span className="font-mono text-xs tabular-nums text-[#e9c476]">
                                    {formatUsd(row.costUsd)}
                                  </span>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="font-serif text-xs italic text-[#8a8174]">
                          No live API usage recorded yet. Play a story with a live text, painting, or voice key to populate this ledger.
                        </p>
                      )}
                    </div>

                    <div className="space-y-3 py-5">
                      <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        By Story
                      </div>
                      {usageSummary.byStory.length > 0 ? (
                        <ul className="divide-y divide-[#25201b] border-t border-[#25201b]">
                          {usageSummary.byStory.map((row) => (
                            <li
                              key={row.storyId}
                              className="flex flex-wrap items-baseline justify-between gap-3 py-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-display text-xs uppercase tracking-[0.08em] text-[#e5dccb]">
                                  {row.storyTitle}
                                </div>
                                <div className="font-mono text-[0.66rem] text-[#8a8174]">
                                  {formatCompact(
                                    row.inputTokens + row.outputTokens
                                  )}{" "}
                                  tok · {row.images} art ·{" "}
                                  {formatCompact(row.characters)} chars
                                </div>
                              </div>
                              <span className="shrink-0 font-mono text-xs tabular-nums text-[#e9c476]">
                                {formatUsd(row.costUsd)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="font-serif text-xs italic text-[#8a8174]">
                          No story-linked spend recorded yet.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 py-5">
                      <div className="min-w-0">
                        <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                          Reset History
                        </div>
                        <p className="mt-1 font-serif text-xs italic text-[#999080]">
                          Clear recorded usage logs from your account. Does not delete stories or assets.
                        </p>
                      </div>
                      {confirmClearUsage ? (
                        <div className="flex shrink-0 items-center gap-4">
                          <button
                            type="button"
                            disabled={usageLoading}
                            onClick={() => void handleClearUsage()}
                            className="min-h-[40px] font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#e06a61] transition-colors hover:text-[#f59f97] disabled:opacity-40"
                          >
                            Confirm Clear
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearUsage(false)}
                            className="min-h-[40px] font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={usageSummary.allTime.calls === 0}
                          onClick={() => setConfirmClearUsage(true)}
                          className="min-h-[40px] shrink-0 font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#a99e90] transition-colors hover:text-[#e06a61] disabled:opacity-40"
                        >
                          Reset History
                        </button>
                      )}
                    </div>
                  </>
                ) : usageLoading ? (
                  <p className="py-6 font-serif text-xs italic text-[#8a8174]">
                    Loading usage ledger...
                  </p>
                ) : null}
              </>
            ) : null}

            {category === "account" ? (
              <>
                <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                  <label
                    htmlFor="settings-display-name"
                    className="min-w-0"
                  >
                    <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                      Display Name
                    </span>
                    <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                      Shown on the title screen footer for this profile.
                    </span>
                  </label>
                  <input
                    id="settings-display-name"
                    type="text"
                    value={displayName}
                    placeholder="Player"
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="loom-ink-input w-full py-1.5 font-display text-sm uppercase tracking-[0.08em] text-[#f5efe2] sm:max-w-xs sm:text-right"
                  />
                </div>

                <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                  <div className="min-w-0">
                    <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                      Account
                    </div>
                    <p className="mt-1 font-serif text-xs italic text-[#999080]">
                      {serverStatus?.authMode === "supabase-auth"
                        ? "Cloud Account (Supabase) — separate saves and synced keys."
                        : "Local Profile — keys saved in encrypted local profile storage."}
                    </p>
                  </div>
                  <span className="font-mono text-xs text-[#d9d0bf]">
                    {serverStatus?.user?.email || "Not signed in"}
                  </span>
                </div>

                <div className="space-y-3 py-5">
                  <div>
                    <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                      Synced Key Vault
                    </div>
                    <p className="mt-1 font-serif text-xs italic text-[#999080]">
                      Encrypted at rest with AES-256-GCM. Raw keys are never sent back to your browser.
                    </p>
                  </div>

                  {vaultEntries.length > 0 ? (
                    <ul className="divide-y divide-[#25201b] border-t border-[#25201b]">
                      {vaultEntries.map(([provider, hint]) => {
                        const markedClear = clearedKeys.includes(provider);
                        return (
                          <li
                            key={provider}
                            className="flex items-center justify-between gap-4 py-2.5"
                          >
                            <span
                              className={`font-display text-xs uppercase tracking-[0.12em] ${
                                markedClear
                                  ? "text-[#6f675b] line-through"
                                  : "text-[#e5dccb]"
                              }`}
                            >
                              {PROVIDER_LABELS[provider]}
                            </span>
                            <div className="flex items-center gap-4">
                              <span className="font-mono text-xs text-[#e9c476]">
                                {markedClear ? "Removing..." : hint}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleClearKey(provider)}
                                className="font-mono text-[0.68rem] uppercase tracking-[0.12em] text-[#a99e90] transition-colors hover:text-[#e06a61]"
                              >
                                {markedClear ? "Restore" : "Clear"}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="font-serif text-xs italic text-[#8a8174]">
                      No keys saved in your profile yet. Add one under API Keys, Text Model, or Painting Model.
                    </p>
                  )}
                </div>

                {serverStatus?.authMode === "supabase-auth" && onSignOut ? (
                  <div className="flex items-center justify-between gap-4 py-5">
                    <div>
                      <div className="font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        Session
                      </div>
                      <p className="mt-1 font-serif text-xs italic text-[#999080]">
                        Sign out of this device. Your cloud saves and keys stay safe.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await onSignOut();
                        onClose();
                      }}
                      className="min-h-[44px] font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#e06a61] transition-colors hover:text-[#f59f97]"
                    >
                      Sign Out
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        {/* Unboxed bottom hairline action bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2b251f] pt-5">
          <div className="flex flex-wrap items-center gap-6">
            {saveError ? (
              <p className="font-serif text-xs text-[#f0bdb8]">{saveError}</p>
            ) : null}
            {onRetryFailed ? (
              <button
                type="button"
                onClick={() => {
                  onRetryFailed();
                  onClose();
                }}
                className="min-h-[44px] font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#a99e90] transition-colors hover:text-[#faf4e8]"
              >
                Retry Pending
              </button>
            ) : null}
            {onRegenerateBranches ? (
              <button
                type="button"
                onClick={() => {
                  onRegenerateBranches();
                  onClose();
                }}
                className="min-h-[44px] font-display text-xs font-semibold uppercase tracking-[0.16em] text-[#d9a952] transition-colors hover:text-[#f7dba0]"
              >
                Re-roll Choices
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {isStoryContext && onSaveDefaultConfig ? (
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 font-mono text-[0.68rem] uppercase tracking-[0.1em] text-[#d6c9ae]">
                <input
                  type="checkbox"
                  checked={saveAsDefault}
                  onChange={(e) => setSaveAsDefault(e.target.checked)}
                  className="h-4 w-4 accent-[#d9a952]"
                />
                <span>Also Save as Default</span>
              </label>
            ) : null}
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="loom-cut-corner inline-flex min-h-[46px] items-center gap-3 bg-[#8e3226] px-7 py-2.5 font-display text-sm font-semibold uppercase tracking-[0.2em] text-[#faf4e8] transition-colors hover:bg-[#a63a2c] disabled:opacity-60"
            >
              <span>
                {saving
                  ? "Applying..."
                  : isStoryContext
                    ? "Apply to Story"
                    : "Save Defaults & Settings"}
              </span>
              <span aria-hidden="true" className="text-xs">
                &#9654;
              </span>
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
