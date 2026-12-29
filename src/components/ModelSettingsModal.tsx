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
  backdropImageUrl?: string;
  onSaveConfig: (next: ModelConfig) => Promise<void>;
  onRetryFailed?: () => void;
  onRegenerateBranches?: () => void;
}

type Category = "pacing" | "text" | "painting";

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
        <span className="min-w-[168px] text-center font-display text-sm font-medium uppercase tracking-[0.1em] text-[#f5efe2]">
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

export function ModelSettingsModal({
  open,
  onClose,
  modelConfig,
  serverStatus,
  backdropImageUrl,
  onSaveConfig,
  onRetryFailed,
  onRegenerateBranches,
}: ModelSettingsModalProps) {
  const [category, setCategory] = useState<Category>("pacing");
  const [draft, setDraft] = useState<ModelConfig>(modelConfig);
  const [keys, setKeys] = useState<ApiKeyBag>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(modelConfig);
      setKeys(loadStoredApiKeys());
      setCategory("pacing");
    }
  }, [open, modelConfig]);

  const textMeta = getTextProviderMeta(draft.textProvider);
  const imageMeta = getImageProviderMeta(draft.imageProvider);

  const cycleTextProvider = (dir: 1 | -1) => {
    const idx = TEXT_PROVIDERS.findIndex((p) => p.id === draft.textProvider);
    const next =
      TEXT_PROVIDERS[(idx + dir + TEXT_PROVIDERS.length) % TEXT_PROVIDERS.length];
    setDraft((prev) => ({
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

  const cycleTextModel = (dir: 1 | -1) => {
    if (textMeta.models.length === 0) return;
    const idx = Math.max(
      0,
      textMeta.models.findIndex((m) => m.id === draft.textModel)
    );
    const next =
      textMeta.models[(idx + dir + textMeta.models.length) % textMeta.models.length];
    setDraft((prev) => ({ ...prev, textModel: next.id }));
  };

  const cycleImageProvider = (dir: 1 | -1) => {
    const idx = IMAGE_PROVIDERS.findIndex((p) => p.id === draft.imageProvider);
    const next =
      IMAGE_PROVIDERS[
        (idx + dir + IMAGE_PROVIDERS.length) % IMAGE_PROVIDERS.length
      ];
    setDraft((prev) => ({
      ...prev,
      imageProvider: next.id as ImageProviderId,
      imageModel: next.models[0]?.id ?? "",
    }));
  };

  const cycleImageModel = (dir: 1 | -1) => {
    if (imageMeta.models.length === 0) return;
    const idx = Math.max(
      0,
      imageMeta.models.findIndex((m) => m.id === draft.imageModel)
    );
    const next =
      imageMeta.models[
        (idx + dir + imageMeta.models.length) % imageMeta.models.length
      ];
    setDraft((prev) => ({ ...prev, imageModel: next.id }));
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

  const textKeyStatus =
    draft.textProvider === "mock"
      ? "Built-in demo"
      : serverStatus?.configuredProviders[draft.textProvider]
        ? "Server key ready"
        : keys[draft.textProvider]?.trim()
          ? "Browser key set"
          : "Key needed";

  const imageKeyStatus =
    draft.imageProvider === "mock"
      ? "Local oil demo"
      : serverStatus?.configuredProviders[draft.imageProvider]
        ? "Server key ready"
        : keys[draft.imageProvider]?.trim()
          ? "Browser key set"
          : "Key needed";

  const currentTextModelLabel =
    textMeta.models.find((m) => m.id === draft.textModel)?.label ?? "Custom ID";
  const currentImageModelLabel =
    imageMeta.models.find((m) => m.id === draft.imageModel)?.label ?? "Custom ID";

  const categories: Array<{ id: Category; label: string }> = [
    { id: "pacing", label: "Pacing & Rules" },
    { id: "text", label: "Text Model" },
    { id: "painting", label: "Painting Model" },
  ];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Settings"
      subtitle="Tune pacing, rules, and live text or painting models."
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
                      active ? "bg-[#d9a952] opacity-100" : "bg-[#d9a952] opacity-0 group-hover:opacity-45"
                    }`}
                  />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right unboxed hairline ledger */}
          <div className="divide-y divide-[#2b251f] border-t border-b border-[#2b251f]">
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
                  description="Allow Insight, Psyche, Resolve, and Clout to chime in between spoken lines."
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

            {category === "text" ? (
              <>
                <ArrowStepperRow
                  label="Text Provider"
                  description={`Status: ${textKeyStatus}. Swap providers anytime mid-story without losing progress.`}
                  valueLabel={textMeta.label}
                  onPrev={() => cycleTextProvider(-1)}
                  onNext={() => cycleTextProvider(1)}
                />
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
                      value={draft.customBaseUrl ?? "https://api.refuseless.com/v1"}
                      placeholder="https://api.refuseless.com/v1"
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
                <ArrowStepperRow
                  label="Model Preset"
                  description="Cycles recommended presets for the selected provider."
                  valueLabel={currentTextModelLabel}
                  onPrev={() => cycleTextModel(-1)}
                  onNext={() => cycleTextModel(1)}
                />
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
                      setDraft((prev) => ({
                        ...prev,
                        textModel: e.target.value,
                      }))
                    }
                    className="loom-ink-input w-full py-1.5 font-mono text-xs text-[#e9c476] sm:max-w-xs sm:text-right"
                  />
                </div>
                {draft.textProvider !== "mock" ? (
                  <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                    <label
                      htmlFor="settings-text-key"
                      className="min-w-0"
                    >
                      <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        Browser API Key
                      </span>
                      <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                        {textMeta.envVar} &mdash; stored only in this browser.
                      </span>
                    </label>
                    <input
                      id="settings-text-key"
                      type="password"
                      value={keys[draft.textProvider] ?? ""}
                      placeholder={
                        serverStatus?.configuredProviders[draft.textProvider]
                          ? "Configured on server"
                          : "Paste key..."
                      }
                      onChange={(e) =>
                        setKeys((prev) => ({
                          ...prev,
                          [draft.textProvider]: e.target.value,
                        }))
                      }
                      className="loom-ink-input w-full py-1.5 font-mono text-xs sm:max-w-xs sm:text-right"
                    />
                  </div>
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
                <ArrowStepperRow
                  label="Painting Preset"
                  description="Choose the active image model for new scenes and gear repaints."
                  valueLabel={currentImageModelLabel}
                  onPrev={() => cycleImageModel(-1)}
                  onNext={() => cycleImageModel(1)}
                />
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
                  <div className="flex flex-col gap-2 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
                    <label
                      htmlFor="settings-image-key"
                      className="min-w-0"
                    >
                      <span className="block font-display text-sm font-semibold uppercase tracking-[0.14em] text-[#f0e9db]">
                        Browser API Key
                      </span>
                      <span className="mt-1 block font-serif text-xs italic text-[#999080]">
                        {imageMeta.envVar} &mdash; stored only in this browser.
                      </span>
                    </label>
                    <input
                      id="settings-image-key"
                      type="password"
                      value={keys[draft.imageProvider] ?? ""}
                      placeholder={
                        serverStatus?.configuredProviders[draft.imageProvider]
                          ? "Configured on server"
                          : "Paste key..."
                      }
                      onChange={(e) =>
                        setKeys((prev) => ({
                          ...prev,
                          [draft.imageProvider]: e.target.value,
                        }))
                      }
                      className="loom-ink-input w-full py-1.5 font-mono text-xs sm:max-w-xs sm:text-right"
                    />
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        {/* Unboxed bottom hairline action bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2b251f] pt-5">
          <div className="flex flex-wrap items-center gap-6">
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

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="loom-cut-corner inline-flex min-h-[46px] items-center gap-3 bg-[#8e3226] px-7 py-2.5 font-display text-sm font-semibold uppercase tracking-[0.2em] text-[#faf4e8] transition-colors hover:bg-[#a63a2c] disabled:opacity-60"
          >
            <span>{saving ? "Applying..." : "Apply Settings"}</span>
            <span aria-hidden="true" className="text-xs">
              &#9654;
            </span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
