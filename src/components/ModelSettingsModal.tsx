"use client";

import { useEffect, useState } from "react";
import {
  IMAGE_PROVIDERS,
  TEXT_PROVIDERS,
  getImageProviderMeta,
  getTextProviderMeta,
} from "@/lib/game/model-catalog";
import { loadStoredApiKeys, saveStoredApiKeys } from "@/lib/client-keys";
import type {
  ApiKeyBag,
  ImageProviderId,
  ModelConfig,
  ServerStatus,
  TextProviderId,
} from "@/lib/game/types";
import { ModalDialog } from "./ModalDialog";

interface ModelSettingsModalProps {
  open: boolean;
  onClose: () => void;
  modelConfig: ModelConfig;
  serverStatus: ServerStatus | null;
  onSaveConfig: (next: ModelConfig) => Promise<void>;
  onRetryFailed?: () => void;
  onRegenerateBranches?: () => void;
}

export function ModelSettingsModal({
  open,
  onClose,
  modelConfig,
  serverStatus,
  onSaveConfig,
  onRetryFailed,
  onRegenerateBranches,
}: ModelSettingsModalProps) {
  const [draft, setDraft] = useState<ModelConfig>(modelConfig);
  const [keys, setKeys] = useState<ApiKeyBag>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(modelConfig);
      setKeys(loadStoredApiKeys());
    }
  }, [open, modelConfig]);

  const textMeta = getTextProviderMeta(draft.textProvider);
  const imageMeta = getImageProviderMeta(draft.imageProvider);

  const handleTextProviderChange = (provider: TextProviderId) => {
    const meta = getTextProviderMeta(provider);
    setDraft((prev) => ({
      ...prev,
      textProvider: provider,
      textModel: meta.models[0]?.id ?? "",
    }));
  };

  const handleImageProviderChange = (provider: ImageProviderId) => {
    const meta = getImageProviderMeta(provider);
    setDraft((prev) => ({
      ...prev,
      imageProvider: provider,
      imageModel: meta.models[0]?.id ?? "",
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      saveStoredApiKeys(keys);
      await onSaveConfig(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const textKeyConfigured =
    draft.textProvider === "mock" ||
    Boolean(
      serverStatus?.configuredProviders[draft.textProvider] ||
        keys[draft.textProvider]?.trim()
    );
  const imageKeyConfigured =
    draft.imageProvider === "mock" ||
    Boolean(
      serverStatus?.configuredProviders[draft.imageProvider] ||
        keys[draft.imageProvider]?.trim()
    );

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Settings & Model Routing"
      subtitle="Swap live text/image models mid-story or tune reading cadence. Syncs across devices."
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-5">
        {/* Reading Cadence */}
        <section className="space-y-3 border border-[#2a2622] bg-[#171513] p-4">
          <h2 className="font-sans text-[11px] font-bold uppercase tracking-[0.16em] text-[#d9a952]">
            Dialogue Pacing & Voices
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({ ...prev, enableSkillChecks: true }))
                }
                className={`border px-3 py-2.5 text-left transition-colors ${
                  draft.enableSkillChecks
                    ? "border-[#c95d43] bg-[#211715] text-[#f5f0e5]"
                    : "border-[#2a2622] bg-[#121110] text-[#9c9486] hover:text-[#ebe4d6]"
                }`}
              >
                <div className="font-sans text-[11px] font-bold uppercase tracking-[0.12em]">
                  Skill Checks (2d6)
                </div>
                <div className="mt-0.5 text-[11px] opacity-80">
                  White &amp; Red checks with live odds and dice rolls
                </div>
              </button>
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) => ({ ...prev, enableSkillChecks: false }))
                }
                className={`border px-3 py-2.5 text-left transition-colors ${
                  !draft.enableSkillChecks
                    ? "border-[#c95d43] bg-[#211715] text-[#f5f0e5]"
                    : "border-[#2a2622] bg-[#121110] text-[#9c9486] hover:text-[#ebe4d6]"
                }`}
              >
                <div className="font-sans text-[11px] font-bold uppercase tracking-[0.12em]">
                  Narrative Only
                </div>
                <div className="mt-0.5 text-[11px] opacity-80">
                  Pure story choices with no dice or skill checks
                </div>
              </button>
            </div>

            <label className="flex cursor-pointer items-center justify-between border border-[#2a2622] bg-[#121110] px-3 py-2.5">
              <span>
                <strong className="text-[#ebe4d6]">
                  Step-by-step CONTINUE bar
                </strong>
                <span className="block text-[11px] text-[#8c8579]">
                  Reveals one line at a time with color-shifting anticipation cue
                </span>
              </span>
              <input
                type="checkbox"
                checked={draft.stepReveal}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, stepReveal: e.target.checked }))
                }
                className="h-4 w-4"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between border border-[#2a2622] bg-[#121110] px-3 py-2.5">
              <span>
                <strong className="text-[#ebe4d6]">Passive Inner Voices</strong>
                <span className="block text-[11px] text-[#8c8579]">
                  Insight, Psyche, Resolve, and Clout interject inline
                </span>
              </span>
              <input
                type="checkbox"
                checked={draft.enableInnerVoices}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    enableInnerVoices: e.target.checked,
                  }))
                }
                className="h-4 w-4"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between border border-[#2a2622] bg-[#121110] px-3 py-2.5">
              <span>
                <strong className="text-[#ebe4d6]">
                  Lookahead Readiness Dots
                </strong>
                <span className="block text-[11px] text-[#8c8579]">
                  Subtle dot at the edge of each choice when prefetched
                </span>
              </span>
              <input
                type="checkbox"
                checked={draft.showLookaheadPips}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    showLookaheadPips: e.target.checked,
                  }))
                }
                className="h-4 w-4"
              />
            </label>
          </div>
        </section>

        {/* Narrative Text Model */}
        <section className="space-y-3 border border-[#2a2622] bg-[#171513] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-sans text-[11px] font-bold uppercase tracking-[0.16em] text-[#5cb6d4]">
              Text Engine (Depth-1 Lookahead)
            </h2>
            <span
              className={`font-mono text-[10px] uppercase tracking-wider ${
                textKeyConfigured ? "text-[#7fa887]" : "text-[#d05147]"
              }`}
            >
              {draft.textProvider === "mock"
                ? "Built-in Demo"
                : textKeyConfigured
                  ? serverStatus?.configuredProviders[draft.textProvider]
                    ? "Server Key Ready"
                    : "Browser Key Set"
                  : "Key Needed"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Provider</span>
              <select
                value={draft.textProvider}
                onChange={(e) =>
                  handleTextProviderChange(e.target.value as TextProviderId)
                }
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              >
                {TEXT_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Preset Model</span>
              <select
                value={
                  textMeta.models.some((m) => m.id === draft.textModel)
                    ? draft.textModel
                    : "__custom__"
                }
                onChange={(e) => {
                  if (e.target.value !== "__custom__") {
                    setDraft((prev) => ({ ...prev, textModel: e.target.value }));
                  }
                }}
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              >
                {textMeta.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                <option value="__custom__">Custom model ID...</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="text-[#8c8579]">Model ID</span>
            <input
              type="text"
              value={draft.textModel}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, textModel: e.target.value }))
              }
              className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 font-mono text-xs text-[#d9a952] focus:border-[#d9a952] focus:outline-none"
            />
          </label>

          {draft.textProvider !== "mock" ? (
            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">
                Browser API Key ({textMeta.envVar})
              </span>
              <input
                type="password"
                value={keys[draft.textProvider] ?? ""}
                placeholder={
                  serverStatus?.configuredProviders[draft.textProvider]
                    ? "Already set in .env.local"
                    : "Paste key (stored only in this browser)"
                }
                onChange={(e) =>
                  setKeys((prev) => ({
                    ...prev,
                    [draft.textProvider]: e.target.value,
                  }))
                }
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 font-mono text-xs text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              />
            </label>
          ) : (
            <label className="block space-y-1 text-xs">
              <div className="flex justify-between text-[#8c8579]">
                <span>Demo Prefetch Latency</span>
                <span className="font-mono text-[#d9a952]">
                  {draft.mockLatencyMs} ms
                </span>
              </div>
              <input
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
                className="w-full"
              />
            </label>
          )}
        </section>

        {/* Image Generation Model */}
        <section className="space-y-3 border border-[#2a2622] bg-[#171513] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-sans text-[11px] font-bold uppercase tracking-[0.16em] text-[#a578d6]">
              Painting Engine (On-Commit Art)
            </h2>
            <span
              className={`font-mono text-[10px] uppercase tracking-wider ${
                imageKeyConfigured ? "text-[#7fa887]" : "text-[#d05147]"
              }`}
            >
              {draft.imageProvider === "mock"
                ? "Local Oil Demo"
                : imageKeyConfigured
                  ? serverStatus?.configuredProviders[draft.imageProvider]
                    ? "Server Key Ready"
                    : "Browser Key Set"
                  : "Key Needed"}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Provider</span>
              <select
                value={draft.imageProvider}
                onChange={(e) =>
                  handleImageProviderChange(e.target.value as ImageProviderId)
                }
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              >
                {IMAGE_PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">Preset Model</span>
              <select
                value={
                  imageMeta.models.some((m) => m.id === draft.imageModel)
                    ? draft.imageModel
                    : "__custom__"
                }
                onChange={(e) => {
                  if (e.target.value !== "__custom__") {
                    setDraft((prev) => ({
                      ...prev,
                      imageModel: e.target.value,
                    }));
                  }
                }}
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 text-sm text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              >
                {imageMeta.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                <option value="__custom__">Custom model ID...</option>
              </select>
            </label>
          </div>

          {draft.imageProvider !== "mock" ? (
            <label className="block space-y-1 text-xs">
              <span className="text-[#8c8579]">
                Browser API Key ({imageMeta.envVar})
              </span>
              <input
                type="password"
                value={keys[draft.imageProvider] ?? ""}
                placeholder={
                  serverStatus?.configuredProviders[draft.imageProvider]
                    ? "Already set in .env.local"
                    : "Paste key (stored only in this browser)"
                }
                onChange={(e) =>
                  setKeys((prev) => ({
                    ...prev,
                    [draft.imageProvider]: e.target.value,
                  }))
                }
                className="w-full border border-[#342f29] bg-[#100f0e] px-3 py-2 font-mono text-xs text-[#f2ece0] focus:border-[#d9a952] focus:outline-none"
              />
            </label>
          ) : null}
        </section>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {onRetryFailed ? (
              <button
                type="button"
                onClick={() => {
                  onRetryFailed();
                  onClose();
                }}
                className="border border-[#342f29] bg-[#1a1816] px-3 py-2 font-sans text-[10px] font-bold uppercase tracking-[0.14em] text-[#dcd5c7] hover:border-[#6e685f]"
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
                className="border border-[#d9a952]/50 bg-[#1e1a14] px-3 py-2 font-sans text-[10px] font-bold uppercase tracking-[0.14em] text-[#d9a952] hover:bg-[#2a2319]"
              >
                Re-roll Choices
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="border border-[#342f29] px-4 py-2 font-sans text-[11px] font-bold uppercase tracking-[0.14em] text-[#9c9486] hover:text-[#f2ece0]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="bg-[#8e3226] px-5 py-2 font-sans text-[11px] font-bold uppercase tracking-[0.16em] text-[#f5f0e5] hover:bg-[#a83b2d] disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
