import crypto from "node:crypto";
import {
  IMAGE_PROVIDERS,
  TEXT_PROVIDERS,
  VOICE_PROVIDERS,
  type ModelOption,
} from "../game/model-catalog";
import type {
  ApiKeyProvider,
  DiscoveredModel,
  ProviderDiscoveryResult,
} from "../game/types";
import { RUNWARE_API_URL, getCustomOpenAIBaseUrl } from "./providers";

const DISCOVERY_TIMEOUT_MS = 10_000;
const MAX_RETURNED_MODELS = 250;

function redactSecret(message: string, secret?: string): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 4) return message;
  return message.split(trimmed).join("[redacted]");
}

function getPresetsForText(provider: ApiKeyProvider): ModelOption[] {
  return TEXT_PROVIDERS.find((p) => p.id === provider)?.models ?? [];
}

function getPresetsForImage(provider: ApiKeyProvider): ModelOption[] {
  return IMAGE_PROVIDERS.find((p) => p.id === provider)?.models ?? [];
}

export function mergeWithPresets(
  live: DiscoveredModel[],
  presets: ModelOption[]
): DiscoveredModel[] {
  const seen = new Set<string>();
  const merged: DiscoveredModel[] = [];

  for (const item of live) {
    const id = item.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push({
      id,
      label: item.label?.trim() || id,
      note: item.note?.trim() || undefined,
      source: "live",
    });
  }

  for (const preset of presets) {
    const id = preset.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push({
      id,
      label: preset.label,
      note: preset.note,
      source: "preset",
    });
  }

  return merged.slice(0, MAX_RETURNED_MODELS);
}

function readString(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return "";
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function extractShortError(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const rec = payload as {
      error?: { message?: string } | string;
      errors?: Array<{ message?: string }>;
      message?: string;
    };
    if (typeof rec.error === "string" && rec.error.trim()) {
      return rec.error.trim();
    }
    if (
      rec.error &&
      typeof rec.error === "object" &&
      typeof rec.error.message === "string" &&
      rec.error.message.trim()
    ) {
      return rec.error.message.trim();
    }
    if (Array.isArray(rec.errors) && rec.errors[0]?.message) {
      return rec.errors[0].message.trim();
    }
    if (typeof rec.message === "string" && rec.message.trim()) {
      return rec.message.trim();
    }
  }
  return `HTTP ${status}`;
}

export function classifyRunwareModels(items: Array<Record<string, unknown>>): {
  textModels: DiscoveredModel[];
  imageModels: DiscoveredModel[];
} {
  const textModels: DiscoveredModel[] = [];
  const imageModels: DiscoveredModel[] = [];
  const seenText = new Set<string>();
  const seenImage = new Set<string>();

  const excludedCategories = new Set([
    "lora",
    "lycoris",
    "vae",
    "controlnet",
    "embedding",
    "embeddings",
    "upscaler",
  ]);
  const nonTextImageTypes = new Set([
    "videoinference",
    "audioinference",
    "3dinference",
    "musicinference",
  ]);

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const id = readString(item, "air", "model", "id");
    if (!id) continue;

    const category = readString(item, "category").toLowerCase();
    const type = readString(item, "type").toLowerCase();
    const name = readString(item, "name", "displayName") || id;
    const architecture = readString(item, "architecture");
    const description = readString(item, "shortDescription", "description");
    const tags = readStringArray(item.tags);
    const noteParts = [architecture, category !== "checkpoint" ? category : ""]
      .filter(Boolean)
      .join(" · ");
    const note =
      noteParts || (description ? description.slice(0, 90) : undefined);

    if (excludedCategories.has(category) || nonTextImageTypes.has(type)) {
      continue;
    }

    const isText =
      category === "llm" ||
      type === "textinference" ||
      ((tags.includes("llm") || tags.includes("chat")) &&
        type !== "imageinference" &&
        !nonTextImageTypes.has(type));

    const isImage =
      type === "imageinference" ||
      (category === "checkpoint" && (!type || type === "imageinference"));

    if (isText && !seenText.has(id)) {
      seenText.add(id);
      textModels.push({ id, label: name, note, source: "live" });
    } else if (isImage && !seenImage.has(id)) {
      seenImage.add(id);
      imageModels.push({ id, label: name, note, source: "live" });
    }
  }

  return {
    textModels: textModels.slice(0, MAX_RETURNED_MODELS),
    imageModels: imageModels.slice(0, MAX_RETURNED_MODELS),
  };
}

export function classifyGoogleModels(models: Array<Record<string, unknown>>): {
  textModels: DiscoveredModel[];
  imageModels: DiscoveredModel[];
} {
  const textModels: DiscoveredModel[] = [];
  const imageModels: DiscoveredModel[] = [];
  const skipPattern = /embedding|aqa|tts|audio|veo|video|robotics|bisheng|learnlm/i;
  const imagePattern = /image|imagen|nano-banana/i;

  for (const model of models) {
    if (!model || typeof model !== "object") continue;
    const rawName = readString(model, "name", "id");
    if (!rawName) continue;
    const id = rawName.replace(/^models\//, "");
    if (!id || skipPattern.test(id)) continue;

    const label = readString(model, "displayName") || id;
    const description = readString(model, "description");
    const methods = readStringArray(model.supportedGenerationMethods);
    const inputLimit =
      typeof model.inputTokenLimit === "number"
        ? `${Math.round(model.inputTokenLimit / 1000)}K ctx`
        : "";
    const note =
      [inputLimit, description ? description.slice(0, 72) : ""]
        .filter(Boolean)
        .join(" · ") || undefined;

    if (imagePattern.test(id)) {
      imageModels.push({ id, label, note, source: "live" });
      continue;
    }

    const supportsGenerateContent =
      methods.length === 0 || methods.includes("generatecontent");
    if (supportsGenerateContent && /^gemini/i.test(id)) {
      textModels.push({ id, label, note, source: "live" });
    }
  }

  return {
    textModels: textModels.slice(0, MAX_RETURNED_MODELS),
    imageModels: imageModels.slice(0, MAX_RETURNED_MODELS),
  };
}

export function classifyOpenAIModels(models: Array<Record<string, unknown>>): {
  textModels: DiscoveredModel[];
  imageModels: DiscoveredModel[];
} {
  const textModels: DiscoveredModel[] = [];
  const imageModels: DiscoveredModel[] = [];
  const skipPattern =
    /embedding|whisper|tts|transcribe|moderation|realtime|audio|babbage|davinci|sora|search-preview|codex/i;
  const imagePattern = /^(gpt-image|dall-e-3)/i;
  const textPattern = /^(gpt-|o1|o3|o4|o5|chatgpt-)/i;

  for (const model of models) {
    if (!model || typeof model !== "object") continue;
    const id = readString(model, "id");
    if (!id || skipPattern.test(id)) continue;
    const ownedBy = readString(model, "owned_by");

    if (imagePattern.test(id)) {
      imageModels.push({
        id,
        label: id,
        note: ownedBy ? `owner: ${ownedBy}` : undefined,
        source: "live",
      });
      continue;
    }

    if (textPattern.test(id) && !/image/i.test(id)) {
      textModels.push({
        id,
        label: id,
        note: ownedBy ? `owner: ${ownedBy}` : undefined,
        source: "live",
      });
    }
  }

  textModels.sort((a, b) => a.id.localeCompare(b.id));
  imageModels.sort((a, b) => a.id.localeCompare(b.id));

  return {
    textModels: textModels.slice(0, MAX_RETURNED_MODELS),
    imageModels: imageModels.slice(0, MAX_RETURNED_MODELS),
  };
}

export function classifyOpenRouterModels(
  textRaw: Array<Record<string, unknown>>,
  imageRaw: Array<Record<string, unknown>>
): {
  textModels: DiscoveredModel[];
  imageModels: DiscoveredModel[];
} {
  const textModels: DiscoveredModel[] = [];
  const imageModels: DiscoveredModel[] = [];
  const seenText = new Set<string>();
  const seenImage = new Set<string>();

  for (const item of textRaw) {
    if (!item || typeof item !== "object") continue;
    const id = readString(item, "id", "slug");
    if (!id || seenText.has(id)) continue;
    seenText.add(id);

    const label = readString(item, "name") || id;
    const contextLen =
      typeof item.context_length === "number" && item.context_length > 0
        ? `${Math.round(item.context_length / 1000)}K ctx`
        : "";
    const arch =
      item.architecture && typeof item.architecture === "object"
        ? (item.architecture as { output_modalities?: unknown })
        : null;
    const outMods = readStringArray(arch?.output_modalities);
    const note = contextLen || undefined;

    textModels.push({ id, label, note, source: "live" });
    if (outMods.includes("image") && !seenImage.has(id)) {
      seenImage.add(id);
      imageModels.push({ id, label, note: "multimodal image output", source: "live" });
    }
  }

  for (const item of imageRaw) {
    if (!item || typeof item !== "object") continue;
    const id = readString(item, "id", "slug");
    if (!id || seenImage.has(id)) continue;
    seenImage.add(id);

    const label = readString(item, "name") || id;
    const description = readString(item, "description");
    imageModels.push({
      id,
      label,
      note: description ? description.slice(0, 72) : "image generation",
      source: "live",
    });
  }

  return {
    textModels: textModels.slice(0, MAX_RETURNED_MODELS),
    imageModels: imageModels.slice(0, MAX_RETURNED_MODELS),
  };
}

export function classifyOpenAICompatibleModels(
  models: Array<Record<string, unknown>>
): {
  textModels: DiscoveredModel[];
  imageModels: DiscoveredModel[];
} {
  const textModels: DiscoveredModel[] = [];
  const imageModels: DiscoveredModel[] = [];
  const skipPattern = /embedding|embed|audio|whisper|tts|rerank|moderation|transcribe/i;
  const imagePattern =
    /image|flux|sdxl|sd3|dall-e|imagen|seedream|muse|qwen-image|chroma/i;

  for (const model of models) {
    if (!model || typeof model !== "object") continue;
    const id = readString(model, "id", "model", "name");
    if (!id || skipPattern.test(id)) continue;

    const label = readString(model, "name", "display_name") || id;
    const arch =
      model.architecture && typeof model.architecture === "object"
        ? (model.architecture as { output_modalities?: unknown })
        : null;
    const outMods = readStringArray(
      arch?.output_modalities ?? model.output_modalities
    );
    const ownedBy = readString(model, "owned_by");
    const note = ownedBy ? `owner: ${ownedBy}` : undefined;

    if (outMods.includes("image") || imagePattern.test(id)) {
      imageModels.push({ id, label, note, source: "live" });
    } else {
      textModels.push({ id, label, note, source: "live" });
    }
  }

  return {
    textModels: textModels.slice(0, MAX_RETURNED_MODELS),
    imageModels: imageModels.slice(0, MAX_RETURNED_MODELS),
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit
): Promise<{ res: Response; payload: unknown }> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
  });
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  return { res, payload };
}

function extractRunwareResults(payload: unknown): Array<Record<string, unknown>> {
  if (!payload || typeof payload !== "object") return [];
  const rec = payload as {
    data?: Array<{ results?: unknown }>;
    results?: unknown;
  };
  if (Array.isArray(rec.results)) {
    return rec.results.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object"
    );
  }
  if (Array.isArray(rec.data)) {
    const collected: Array<Record<string, unknown>> = [];
    for (const chunk of rec.data) {
      if (chunk && typeof chunk === "object" && Array.isArray(chunk.results)) {
        for (const item of chunk.results) {
          if (item && typeof item === "object") {
            collected.push(item as Record<string, unknown>);
          }
        }
      }
    }
    return collected;
  }
  return [];
}

export function classifyFishAudioVoices(
  items: Array<Record<string, unknown>>,
  options?: { isSelf?: boolean }
): DiscoveredModel[] {
  const voices: DiscoveredModel[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const type = readString(item, "type").toLowerCase();
    if (type && type !== "tts") continue;

    const id = readString(item, "_id", "id");
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const label = readString(item, "title", "name") || id;
    const authorNickname =
      item.author && typeof item.author === "object"
        ? readString(item.author as Record<string, unknown>, "nickname")
        : "";
    const langs = readStringArray(item.languages).slice(0, 2).join("/");
    const description = readString(item, "description");
    const note =
      [
        options?.isSelf ? "Your voice" : "",
        authorNickname ? `by ${authorNickname}` : "",
        langs,
        description ? description.slice(0, 72) : "",
      ]
        .filter(Boolean)
        .join(" · ") || undefined;

    voices.push({ id, label, note, source: "live" });
  }

  return voices.slice(0, MAX_RETURNED_MODELS);
}

function extractFishItems(payload: unknown): Array<Record<string, unknown>> {
  if (!payload || typeof payload !== "object") return [];
  const items = (payload as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object"
  );
}

function extractModelsArray(payload: unknown): Array<Record<string, unknown>> {
  if (!payload || typeof payload !== "object") return [];
  const rec = payload as { data?: unknown; models?: unknown };
  const list = Array.isArray(rec.data)
    ? rec.data
    : Array.isArray(rec.models)
      ? rec.models
      : [];
  return list.filter(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object"
  );
}

export async function discoverProviderModels(
  provider: ApiKeyProvider,
  apiKey: string,
  options?: { customBaseUrl?: string; search?: string }
): Promise<ProviderDiscoveryResult> {
  const fetchedAt = new Date().toISOString();
  const trimmedKey = apiKey.trim();
  const search = options?.search?.trim();

  if (provider === "fal") {
    return {
      provider,
      ok: true,
      textModels: [],
      imageModels: mergeWithPresets([], getPresetsForImage("fal")),
      fetchedAt,
    };
  }

  if (provider === "deepinfra") {
    const voicePresets = (
      VOICE_PROVIDERS.find((p) => p.id === "deepinfra")?.voices ?? []
    ).map((v) => ({
      id: v.id,
      label: v.label,
      note: v.note,
      source: "preset" as const,
    }));
    return {
      provider,
      ok: true,
      textModels: [],
      imageModels: [],
      voices: voicePresets,
      fetchedAt,
    };
  }

  try {
    if (provider === "fish") {
      const headers = {
        Authorization: `Bearer ${trimmedKey}`,
      };
      const presetVoices: ModelOption[] = (
        VOICE_PROVIDERS.find((p) => p.id === "fish")?.voices ?? []
      ).map((v) => ({ id: v.id, label: v.label, note: v.note }));

      if (search) {
        const searchUrl = `https://api.fish.audio/model?title=${encodeURIComponent(search)}&language=en&sort_by=score&page_size=40`;
        const { res, payload } = await fetchJsonWithTimeout(searchUrl, {
          method: "GET",
          headers,
        });
        if (!res.ok) {
          return {
            provider,
            ok: false,
            textModels: [],
            imageModels: [],
            voices: [],
            error: redactSecret(extractShortError(payload, res.status), trimmedKey),
            fetchedAt,
          };
        }
        const liveVoices = classifyFishAudioVoices(extractFishItems(payload));
        return {
          provider,
          ok: true,
          textModels: [],
          imageModels: [],
          voices: mergeWithPresets(liveVoices, presetVoices),
          fetchedAt,
        };
      }

      const [selfRes, libRes] = await Promise.all([
        fetchJsonWithTimeout("https://api.fish.audio/model?self=true&page_size=30", {
          method: "GET",
          headers,
        }).catch(() => null),
        fetchJsonWithTimeout(
          "https://api.fish.audio/model?language=en&sort_by=score&page_size=40",
          {
            method: "GET",
            headers,
          }
        ),
      ]);

      if (selfRes && (selfRes.res.status === 401 || selfRes.res.status === 403)) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          voices: [],
          error: redactSecret(
            extractShortError(selfRes.payload, selfRes.res.status),
            trimmedKey
          ),
          fetchedAt,
        };
      }

      if (!libRes.res.ok) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          voices: [],
          error: redactSecret(
            extractShortError(libRes.payload, libRes.res.status),
            trimmedKey
          ),
          fetchedAt,
        };
      }

      const selfVoices =
        selfRes && selfRes.res.ok
          ? classifyFishAudioVoices(extractFishItems(selfRes.payload), {
              isSelf: true,
            })
          : [];
      const libVoices = classifyFishAudioVoices(extractFishItems(libRes.payload));
      return {
        provider,
        ok: true,
        textModels: [],
        imageModels: [],
        voices: mergeWithPresets([...selfVoices, ...libVoices], presetVoices),
        fetchedAt,
      };
    }

    if (provider === "elevenlabs") {
      const { res, payload } = await fetchJsonWithTimeout(
        "https://api.elevenlabs.io/v1/voices",
        {
          method: "GET",
          headers: {
            "xi-api-key": trimmedKey,
          },
        }
      );

      if (!res.ok) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          voices: [],
          error: redactSecret(extractShortError(payload, res.status), trimmedKey),
          fetchedAt,
        };
      }

      const rawVoices =
        payload && typeof payload === "object" && Array.isArray((payload as { voices?: unknown }).voices)
          ? ((payload as { voices: Array<Record<string, unknown>> }).voices)
          : [];
      const liveVoices: DiscoveredModel[] = [];
      for (const v of rawVoices) {
        if (!v || typeof v !== "object") continue;
        const id = readString(v, "voice_id", "id");
        if (!id) continue;
        const name = readString(v, "name") || id;
        const category = readString(v, "category");
        const labels =
          v.labels && typeof v.labels === "object"
            ? Object.values(v.labels as Record<string, unknown>)
                .filter((val): val is string => typeof val === "string" && val.trim().length > 0)
                .slice(0, 3)
                .join(", ")
            : "";
        liveVoices.push({
          id,
          label: name,
          note: [category, labels].filter(Boolean).join(" · ") || undefined,
          source: "live",
        });
      }
      const presetVoices: ModelOption[] = (
        VOICE_PROVIDERS.find((p) => p.id === "elevenlabs")?.voices ?? []
      ).map((v) => ({ id: v.id, label: v.label, note: v.note }));

      return {
        provider,
        ok: true,
        textModels: [],
        imageModels: [],
        voices: mergeWithPresets(liveVoices, presetVoices),
        fetchedAt,
      };
    }

    if (provider === "runware") {
      const tasks: Array<Record<string, unknown>> = search
        ? [
            {
              taskType: "modelSearch",
              taskUUID: crypto.randomUUID(),
              search,
              category: "llm",
              limit: 60,
            },
            {
              taskType: "modelSearch",
              taskUUID: crypto.randomUUID(),
              search,
              category: "checkpoint",
              limit: 60,
            },
          ]
        : [
            {
              taskType: "modelSearch",
              taskUUID: crypto.randomUUID(),
              source: "official",
              category: "llm",
              limit: 100,
            },
            {
              taskType: "modelSearch",
              taskUUID: crypto.randomUUID(),
              source: "official",
              category: "checkpoint",
              limit: 100,
            },
          ];

      const { res, payload } = await fetchJsonWithTimeout(RUNWARE_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${trimmedKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(tasks),
      });

      if (!res.ok) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          error: redactSecret(extractShortError(payload, res.status), trimmedKey),
          fetchedAt,
        };
      }

      if (
        payload &&
        typeof payload === "object" &&
        Array.isArray((payload as { errors?: Array<{ message?: string }> }).errors) &&
        (payload as { errors: Array<{ message?: string }> }).errors.length > 0 &&
        extractRunwareResults(payload).length === 0
      ) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          error: redactSecret(extractShortError(payload, res.status), trimmedKey),
          fetchedAt,
        };
      }

      const rawItems = extractRunwareResults(payload);
      const classified = classifyRunwareModels(rawItems);
      return {
        provider,
        ok: true,
        textModels: mergeWithPresets(
          classified.textModels,
          getPresetsForText("runware")
        ),
        imageModels: mergeWithPresets(
          classified.imageModels,
          getPresetsForImage("runware")
        ),
        fetchedAt,
      };
    }

    if (provider === "google") {
      const { res, payload } = await fetchJsonWithTimeout(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
        {
          method: "GET",
          headers: {
            "x-goog-api-key": trimmedKey,
          },
        }
      );

      if (!res.ok) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          error: redactSecret(extractShortError(payload, res.status), trimmedKey),
          fetchedAt,
        };
      }

      const classified = classifyGoogleModels(extractModelsArray(payload));
      return {
        provider,
        ok: true,
        textModels: mergeWithPresets(
          classified.textModels,
          getPresetsForText("google")
        ),
        imageModels: mergeWithPresets(
          classified.imageModels,
          getPresetsForImage("google")
        ),
        fetchedAt,
      };
    }

    if (provider === "openai") {
      const { res, payload } = await fetchJsonWithTimeout(
        "https://api.openai.com/v1/models",
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${trimmedKey}`,
          },
        }
      );

      if (!res.ok) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          error: redactSecret(extractShortError(payload, res.status), trimmedKey),
          fetchedAt,
        };
      }

      const classified = classifyOpenAIModels(extractModelsArray(payload));
      return {
        provider,
        ok: true,
        textModels: mergeWithPresets(
          classified.textModels,
          getPresetsForText("openai")
        ),
        imageModels: mergeWithPresets(
          classified.imageModels,
          getPresetsForImage("openai")
        ),
        fetchedAt,
      };
    }

    if (provider === "openrouter") {
      const headers = {
        Authorization: `Bearer ${trimmedKey}`,
        "X-Title": "Loom CYOA",
      };

      const [textRes, imageRes] = await Promise.all([
        fetchJsonWithTimeout("https://openrouter.ai/api/v1/models", {
          method: "GET",
          headers,
        }),
        fetchJsonWithTimeout("https://openrouter.ai/api/v1/images/models", {
          method: "GET",
          headers,
        }).catch(() => null),
      ]);

      if (!textRes.res.ok) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          error: redactSecret(
            extractShortError(textRes.payload, textRes.res.status),
            trimmedKey
          ),
          fetchedAt,
        };
      }

      let imageRaw: Array<Record<string, unknown>> = [];
      if (imageRes && imageRes.res.ok) {
        imageRaw = extractModelsArray(imageRes.payload);
      } else {
        const fallbackImg = await fetchJsonWithTimeout(
          "https://openrouter.ai/api/v1/models?output_modalities=image",
          { method: "GET", headers }
        ).catch(() => null);
        if (fallbackImg && fallbackImg.res.ok) {
          imageRaw = extractModelsArray(fallbackImg.payload);
        }
      }

      const classified = classifyOpenRouterModels(
        extractModelsArray(textRes.payload),
        imageRaw
      );
      return {
        provider,
        ok: true,
        textModels: mergeWithPresets(
          classified.textModels,
          getPresetsForText("openrouter")
        ),
        imageModels: mergeWithPresets(
          classified.imageModels,
          getPresetsForImage("openrouter")
        ),
        fetchedAt,
      };
    }

    if (provider === "anthropic") {
      const { res, payload } = await fetchJsonWithTimeout(
        "https://api.anthropic.com/v1/models?limit=100",
        {
          method: "GET",
          headers: {
            "x-api-key": trimmedKey,
            "anthropic-version": "2023-06-01",
          },
        }
      );

      if (!res.ok) {
        return {
          provider,
          ok: false,
          textModels: [],
          imageModels: [],
          error: redactSecret(extractShortError(payload, res.status), trimmedKey),
          fetchedAt,
        };
      }

      const raw = extractModelsArray(payload);
      const liveText: DiscoveredModel[] = [];
      for (const m of raw) {
        const id = readString(m, "id");
        if (!id) continue;
        liveText.push({
          id,
          label: readString(m, "display_name") || id,
          source: "live",
        });
      }

      return {
        provider,
        ok: true,
        textModels: mergeWithPresets(liveText, getPresetsForText("anthropic")),
        imageModels: [],
        fetchedAt,
      };
    }

    // Custom OpenAI-compatible endpoint
    const baseUrl = getCustomOpenAIBaseUrl(options?.customBaseUrl);
    const { res, payload } = await fetchJsonWithTimeout(`${baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${trimmedKey}`,
      },
    });

    if (!res.ok) {
      return {
        provider,
        ok: false,
        textModels: [],
        imageModels: [],
        error: redactSecret(extractShortError(payload, res.status), trimmedKey),
        fetchedAt,
      };
    }

    const classified = classifyOpenAICompatibleModels(
      extractModelsArray(payload)
    );
    return {
      provider,
      ok: true,
      textModels: mergeWithPresets(
        classified.textModels,
        getPresetsForText("custom")
      ),
      imageModels: mergeWithPresets(
        classified.imageModels,
        getPresetsForImage("custom")
      ),
      fetchedAt,
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Could not reach provider endpoint.";
    return {
      provider,
      ok: false,
      textModels: [],
      imageModels: [],
      error: redactSecret(rawMsg, trimmedKey),
      fetchedAt,
    };
  }
}
