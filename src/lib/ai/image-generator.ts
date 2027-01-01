import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { generateImage, generateText } from "ai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createFal } from "@ai-sdk/fal";
import {
  inferItemMeta,
  pickDemoProtagonistPortrait,
} from "../game/protagonist";
import {
  pickDemoVoicePortrait,
  synthesizeVoiceVisualPrompt,
} from "../game/voices";
import type {
  CharacterProfile,
  EquipmentSlot,
  EquippedLoadout,
  EquippableItemMeta,
  Expression,
  LocationProfile,
  ModelConfig,
  OwnedItem,
  ProtagonistProfile,
  SceneMood,
  StoryVoice,
} from "../game/types";
import { getLocalAssetPath } from "../storage/file-store";
import type { StoryStore } from "../storage/types";
import {
  RUNWARE_API_URL,
  getCustomOpenAIApiKey,
  getCustomOpenAIBaseUrl,
  getFalApiKey,
  getGoogleApiKey,
  getOpenAIApiKey,
  getOpenRouterApiKey,
  getRunwareApiKey,
  isRefuselessBaseUrl,
} from "./providers";
import { formatUpstreamHttpError } from "./provider-errors";
import { renderPortraitSvg } from "./svg-art";

function extForMediaType(mediaType: string): string {
  if (mediaType.includes("svg")) return "svg";
  if (mediaType.includes("webp")) return "webp";
  if (mediaType.includes("jpeg") || mediaType.includes("jpg")) return "jpg";
  return "png";
}

export function detectImageMimeType(bytes: Uint8Array): string {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return "image/png";
}

export function buildRunwareInferenceTask({
  model,
  prompt,
  kind,
  refImageDataUri,
  taskUUID,
}: {
  model: string;
  prompt: string;
  kind: "location" | "portrait" | "protagonist" | "voice";
  refImageDataUri?: string;
  taskUUID: string;
}): Record<string, unknown> {
  const width = kind === "location" ? 1344 : 896;
  const height = kind === "location" ? 768 : 1152;
  const positivePrompt = refImageDataUri
    ? kind === "protagonist"
      ? `Preserve the exact person's face, hair, age, build, and impasto oil brushwork from @Image1 while strictly updating worn clothes, headwear, accessories, and held items to match this prompt: ${prompt}`
      : `Preserve the exact face, hair, clothing, and painting style from @Image1 while updating the facial expression to match this prompt: ${prompt}`
    : prompt;

  return {
    taskType: "imageInference",
    taskUUID,
    model,
    positivePrompt,
    width,
    height,
    numberResults: 1,
    outputType: "base64Data",
    outputFormat: "PNG",
    includeCost: true,
    ...(refImageDataUri
      ? { inputs: { referenceImages: [refImageDataUri] } }
      : {}),
  };
}

export function parseRunwareImageResponse(
  payload: unknown
):
  | { bytes: Buffer; mediaType: string; costUsd?: number }
  | { imageUrl: string; costUsd?: number } {
  if (!payload || typeof payload !== "object") {
    throw new Error("Runware returned an invalid JSON payload.");
  }

  const record = payload as {
    data?: Array<Record<string, unknown>>;
    errors?: Array<{ message?: string; code?: string }>;
  };

  if (Array.isArray(record.errors) && record.errors.length > 0) {
    const first = record.errors[0];
    const codePart = first.code ? ` (${first.code})` : "";
    throw new Error(
      `Runware error${codePart}: ${first.message || "Image inference failed."}`
    );
  }

  const item = Array.isArray(record.data) ? record.data[0] : undefined;
  if (!item || typeof item !== "object") {
    throw new Error("Runware did not return an image asset.");
  }

  const costUsd =
    typeof item.cost === "number" && Number.isFinite(item.cost) && item.cost >= 0
      ? item.cost
      : undefined;

  if (typeof item.imageBase64Data === "string" && item.imageBase64Data.length > 0) {
    const bytes = Buffer.from(item.imageBase64Data, "base64");
    return {
      bytes,
      mediaType: detectImageMimeType(bytes),
      ...(costUsd !== undefined ? { costUsd } : {}),
    };
  }

  if (typeof item.imageDataURI === "string") {
    const match = item.imageDataURI.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      return {
        bytes: Buffer.from(match[2], "base64"),
        mediaType: match[1],
        ...(costUsd !== undefined ? { costUsd } : {}),
      };
    }
  }

  if (typeof item.imageURL === "string" && item.imageURL.trim().length > 0) {
    return {
      imageUrl: item.imageURL.trim(),
      ...(costUsd !== undefined ? { costUsd } : {}),
    };
  }

  throw new Error("Runware did not return an image asset.");
}

async function callRunwareImageInference(
  apiKey: string,
  task: Record<string, unknown>,
  signal?: AbortSignal
): Promise<unknown> {
  signal?.throwIfAborted();
  const res = await fetch(RUNWARE_API_URL, {
    signal,
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify([task]),
  });

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const errors =
      payload && typeof payload === "object"
        ? (payload as { errors?: Array<{ message?: string; code?: string }> })
            .errors
        : undefined;
    const detail =
      Array.isArray(errors) && errors[0]?.message
        ? `${errors[0].message}${errors[0].code ? ` (${errors[0].code})` : ""}`
        : `HTTP ${res.status}`;
    const err = new Error(`Runware request failed: ${detail}`) as Error & {
      statusCode?: number;
    };
    err.statusCode = res.status;
    throw err;
  }

  return payload;
}

function isRunwareAuthError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const statusCode = (err as { statusCode?: number }).statusCode;
  if (statusCode === 401 || statusCode === 403) return true;
  return /\b(401|403|unauthorized|forbidden|invalid api key|authentication)\b/i.test(
    err.message
  );
}

export function parseOpenAICompatibleImageResponse(
  payload: unknown
): { bytes: Buffer; mediaType: string } | { imageUrl: string } {
  if (!payload || typeof payload !== "object") {
    throw new Error("Image endpoint returned an invalid JSON payload.");
  }

  const record = payload as {
    data?: Array<Record<string, unknown>>;
    error?: { message?: string; code?: string | number } | string;
    errors?: Array<{ message?: string; code?: string }>;
  };

  if (record.error) {
    const msg =
      typeof record.error === "string"
        ? record.error
        : record.error.message || "Image generation failed.";
    throw new Error(`Image endpoint error: ${msg}`);
  }

  if (Array.isArray(record.errors) && record.errors.length > 0) {
    const first = record.errors[0];
    throw new Error(
      `Image endpoint error: ${first.message || "Image generation failed."}`
    );
  }

  const item = Array.isArray(record.data) ? record.data[0] : undefined;
  if (!item || typeof item !== "object") {
    throw new Error("Image endpoint did not return an image asset.");
  }

  if (typeof item.b64_json === "string" && item.b64_json.trim().length > 0) {
    const bytes = Buffer.from(item.b64_json.trim(), "base64");
    return { bytes, mediaType: detectImageMimeType(bytes) };
  }

  if (typeof item.url === "string" && item.url.trim().length > 0) {
    const trimmed = item.url.trim();
    const dataMatch = trimmed.match(/^data:([^;]+);base64,(.+)$/);
    if (dataMatch) {
      return {
        bytes: Buffer.from(dataMatch[2], "base64"),
        mediaType: dataMatch[1],
      };
    }
    return { imageUrl: trimmed };
  }

  throw new Error("Image endpoint did not return an image asset.");
}

async function callOpenAICompatibleImageGeneration({
  signal,
  url,
  apiKey,
  body,
  providerLabel,
  extraHeaders,
}: {
  signal?: AbortSignal;
  url: string;
  apiKey: string;
  body: Record<string, unknown>;
  providerLabel: string;
  extraHeaders?: Record<string, string>;
}): Promise<{ bytes: Buffer; mediaType: string }> {
  const send = async (payloadBody: Record<string, unknown>) => {
    signal?.throwIfAborted();
    const res = await fetch(url, {
      signal,
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...extraHeaders,
      },
      body: JSON.stringify(payloadBody),
    });
    const rawText = await res.text().catch(() => "");
    let payload: unknown = null;
    if (rawText) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
    }
    return { res, payload, rawText };
  };

  let { res, payload, rawText } = await send(body);
  if (!res.ok && res.status === 400 && "response_format" in body) {
    const retryBody = { ...body };
    delete retryBody.response_format;
    ({ res, payload, rawText } = await send(retryBody));
  }

  if (!res.ok) {
    let host: string | undefined;
    try {
      host = new URL(url).hostname;
    } catch {
      host = undefined;
    }
    if (res.status === 404 && isRefuselessBaseUrl(url)) {
      const err = new Error(
        "Refuseless does not expose an /images/generations endpoint (text models only). Choose another image provider such as Google Nano Banana, Runware, or OpenRouter in Settings."
      ) as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    const detail = formatUpstreamHttpError({
      status: res.status,
      headers: res.headers,
      payload,
      rawText,
      providerLabel: isRefuselessBaseUrl(url) ? "Refuseless" : providerLabel,
      host,
      secret: apiKey,
    });
    const err = new Error(`${providerLabel} image request failed: ${detail}`) as Error & {
      statusCode?: number;
    };
    err.statusCode = res.status;
    throw err;
  }

  const parsed = parseOpenAICompatibleImageResponse(payload);
  if ("imageUrl" in parsed) {
    const imgRes = await fetch(parsed.imageUrl, { signal });
    if (!imgRes.ok) {
      throw new Error(
        `Failed to download ${providerLabel} image (${imgRes.status}).`
      );
    }
    const downloadedBytes = Buffer.from(await imgRes.arrayBuffer());
    const contentType = imgRes.headers.get("content-type");
    const detectedType =
      contentType && contentType.startsWith("image/")
        ? contentType.split(";")[0].trim()
        : detectImageMimeType(downloadedBytes);
    return { bytes: downloadedBytes, mediaType: detectedType };
  }

  return parsed;
}

function pickDemoLocationArt(
  location: LocationProfile,
  demoArtHint?: string
): string {
  if (demoArtHint) {
    const h = demoArtHint.toLowerCase();
    if (h.includes("title")) return "/demo-art/title-canvas.jpg";
    if (h.includes("lantern") || h.includes("gallery") || h.includes("eclipse")) {
      return "/demo-art/lantern-gallery.jpg";
    }
    if (h.includes("causeway") || h.includes("submerged")) {
      return "/demo-art/submerged-causeway.jpg";
    }
    if (h.includes("harbor") || h.includes("archive")) {
      return "/demo-art/harbor-archive.jpg";
    }
  }
  const id = location.id.toLowerCase();
  if (id.includes("lantern") || id.includes("beacon") || id.includes("gallery") || id.includes("palace") || id.includes("eclipse")) {
    return "/demo-art/lantern-gallery.jpg";
  }
  if (id.includes("causeway") || id.includes("submerged") || id.includes("observatory") || id.includes("vault") || id.includes("pier")) {
    return "/demo-art/submerged-causeway.jpg";
  }
  if (id.includes("archive") || id.includes("harbor")) {
    return "/demo-art/harbor-archive.jpg";
  }
  const pool = [
    "/demo-art/harbor-archive.jpg",
    "/demo-art/lantern-gallery.jpg",
    "/demo-art/submerged-causeway.jpg",
  ];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return pool[hash % pool.length];
}

function pickDemoPortraitArt(character: CharacterProfile): string {
  const id = character.id.toLowerCase();
  if (id.includes("maren") || id.includes("vesper") || id.includes("sato")) {
    return "/demo-art/maren-vance.jpg";
  }
  if (id.includes("kestrel") || id.includes("sable")) {
    return "/demo-art/kestrel.jpg";
  }
  if (id.includes("solis") || id.includes("warden") || id.includes("nyx")) {
    return "/demo-art/warden-solis.jpg";
  }
  const pool = [
    "/demo-art/maren-vance.jpg",
    "/demo-art/kestrel.jpg",
    "/demo-art/warden-solis.jpg",
  ];
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return pool[hash % pool.length];
}

const FALLBACK_ART_STYLE =
  "Expressive impasto oil-on-canvas painting, heavy visible palette-knife brushwork, literary noir atmosphere";

function buildLocationPrompt(artStyle: string, location: LocationProfile, mood: SceneMood): string {
  const effectiveStyle = artStyle.trim() || FALLBACK_ART_STYLE;
  return [
    `Art style & medium (follow faithfully): ${effectiveStyle}.`,
    `Wide cinematic 16:9 environmental backdrop illustration. No text, no letters, no UI, no people in foreground. Strong focal composition on the left two-thirds so right side frames cleanly behind a dark dialogue column.`,
    `Location: ${location.name} — ${location.visualPrompt}.`,
    `Atmosphere/mood: ${mood}. Accent light near ${location.moodColor}.`,
  ].join(" ");
}

function buildPortraitPrompt(
  artStyle: string,
  character: CharacterProfile,
  expression: Expression,
  transparent: boolean
): string {
  const effectiveStyle = artStyle.trim() || FALLBACK_ART_STYLE;
  return [
    `Art style & medium (follow faithfully): ${effectiveStyle}.`,
    transparent
      ? `Half-body bust character portrait isolated cleanly on a transparent background. No text, no frame.`
      : `Expressive bust portrait with an abstract smeared painted backdrop matching ${character.accentColor}. No text, no border, no frame.`,
    `Character: ${character.name}, ${character.role}. ${character.visualPrompt}.`,
    `Facial expression: ${expression}. Keep silhouette, hair, clothing, and face strictly consistent.`,
  ].join(" ");
}

export function buildProtagonistBodyPrompt(
  artStyle: string,
  protagonist: ProtagonistProfile,
  equipped: EquippedLoadout,
  itemCatalog: Record<string, EquippableItemMeta>,
  conditionNote?: string,
  equippedItems?: Partial<Record<EquipmentSlot, OwnedItem>>
): string {
  const effectiveStyle = artStyle.trim() || FALLBACK_ART_STYLE;
  const describe = (slot: EquipmentSlot, emptyText = "none") => {
    const owned = equippedItems?.[slot];
    if (owned) {
      return `${owned.name} (${owned.visualDetail})`;
    }
    const name = equipped[slot];
    if (!name) return emptyText;
    const meta = itemCatalog[name] ?? inferItemMeta(name);
    return `${name} (${meta.visualDetail})`;
  };

  return [
    `Art style & medium (follow faithfully): ${effectiveStyle}.`,
    `Full-body head-to-toe 3:4 character portrait. Entire silhouette from top of head down to boots clearly visible with dark breathing room at top and bottom. Abstract dark smeared neutral backdrop matching the art style (no room scenery, no text, no letters, no border, no frame, no UI).`,
    `Protagonist: ${protagonist.name}, ${protagonist.archetype}. ${protagonist.visualPrompt}.`,
    `Headwear: ${describe("head", "bareheaded, no hat")}.`,
    `Outerwear: ${describe("outerwear", "NO outer coat or jacket")}.`,
    `Outfit & Footwear: ${describe("outfit", "simple dark worn travel clothing and leather boots")}.`,
    `Accessory: ${describe("accessory", "no scarf or pinned trinket")}.`,
    `Right hand holding: ${describe("rightHand", "empty relaxed right hand")}.`,
    `Left hand holding: ${describe("leftHand", "empty relaxed left hand")}.`,
    conditionNote ? `Physical condition & bearing: ${conditionNote}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

async function fetchReferenceImageBytes(
  url: string,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  try {
    if (url.toLowerCase().endsWith(".svg")) {
      return null;
    }
    if (url.startsWith("data:")) {
      const commaIdx = url.indexOf(",");
      if (commaIdx === -1) return null;
      return Buffer.from(url.slice(commaIdx + 1), "base64");
    }
    if (url.startsWith("/demo-art/")) {
      const safeName = path.basename(url.slice("/demo-art/".length));
      if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) return null;
      const fileBuf = await fs.readFile(
        path.join(process.cwd(), "public", "demo-art", safeName),
        { signal }
      );
      return new Uint8Array(fileBuf);
    }
    if (url.startsWith("/api/assets/")) {
      const parts = url.slice("/api/assets/".length).split("/");
      if (parts.length !== 2) return null;
      const localPath = getLocalAssetPath(parts[0], parts[1]);
      if (!localPath) return null;
      const fileBuf = await fs.readFile(localPath, { signal });
      return new Uint8Array(fileBuf);
    }
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return null;
    }
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return new Uint8Array(arr);
  } catch {
    signal?.throwIfAborted();
    return null;
  }
}

export function buildVoicePortraitPrompt(
  artStyle: string,
  voice: StoryVoice,
  storyGenre?: string,
  storyPremise?: string
): string {
  const effectiveStyle = artStyle.trim() || FALLBACK_ART_STYLE;
  const motif =
    voice.visualPrompt?.trim() ||
    synthesizeVoiceVisualPrompt(voice, storyGenre, storyPremise);
  return [
    `Vertical 3:4 expressionist surrealist psychological portrait inspired by Disco Elysium's iconic skill art — abstract-figurative painting of an inner psychological voice, NOT photorealism, NOT literal clip-art, NOT a generic human headshot.`,
    `Harmonize brushwork and texture with the story's visual style: ${effectiveStyle}.`,
    `Voice "${voice.name}" (${voice.persona}): ${motif}.`,
    `Monochromatic dominant pigment glow anchored around ${voice.color || "#d9a952"} emerging starkly out of a deep matte charcoal-obsidian canvas (#0d0c0b), dramatic chiaroscuro, heavy raw texture and fractured contours, centered vertical composition with generous dark breathing room.`,
    `Strictly ZERO text, ZERO letters, ZERO numbers, ZERO labels, ZERO borders, ZERO frames, ZERO UI.`,
  ].join(" ");
}

export interface GenerateAssetParams {
  signal?: AbortSignal;
  store: Pick<StoryStore, "saveAsset">;
  storyId: string;
  storyTitle?: string;
  storyGenre?: string;
  storyPremise?: string;
  artStyle: string;
  kind: "location" | "portrait" | "protagonist" | "voice";
  mood?: SceneMood;
  location?: LocationProfile;
  character?: CharacterProfile;
  expression?: Expression;
  protagonist?: ProtagonistProfile;
  equipped?: EquippedLoadout;
  equippedItems?: Partial<Record<EquipmentSlot, OwnedItem>>;
  itemCatalog?: Record<string, EquippableItemMeta>;
  conditionNote?: string;
  voice?: StoryVoice;
  demoArtHint?: string;
  modelConfig: ModelConfig;
  apiKeyOverride?: string;
  onUsage?: (usage: {
    inputTokens?: number;
    outputTokens?: number;
    images: number;
    exactCostUsd?: number;
  }) => void;
}

export async function generateAndStoreAsset(
  params: GenerateAssetParams
): Promise<string> {
  const {
    signal,
    store,
    storyId,
    storyTitle,
    storyGenre,
    storyPremise,
    artStyle,
    kind,
    mood = "mysterious",
    location,
    character,
    expression = "neutral",
    protagonist,
    equipped,
    equippedItems,
    itemCatalog,
    conditionNote,
    voice,
    demoArtHint,
    modelConfig,
    apiKeyOverride,
    onUsage,
  } = params;

  signal?.throwIfAborted();
  const transparent =
    kind === "portrait" && modelConfig.presentationMode === "vn-sprite";
  const cacheStamp = Date.now().toString(36);

  if (modelConfig.imageProvider === "mock") {
    if (kind === "location" && location) {
      return pickDemoLocationArt(location, demoArtHint);
    }
    if (kind === "voice" && voice) {
      return pickDemoVoicePortrait(voice);
    }
    if (kind === "protagonist") {
      return pickDemoProtagonistPortrait(
        storyTitle ?? "",
        equipped ?? {},
        protagonist?.visualPrompt
      );
    }
    if (character) {
      return pickDemoPortraitArt(character);
    }
    const svg = renderPortraitSvg(
      character ?? {
        id: "unknown",
        name: "Stranger",
        role: "Unknown",
        bio: "",
        visualPrompt: "",
        accentColor: "#c95d43",
        portraits: {},
      },
      expression,
      transparent
    );
    return store.saveAsset(
      storyId,
      `fallback_${cacheStamp}.svg`,
      Buffer.from(svg, "utf8"),
      "image/svg+xml"
    );
  }

  const prompt =
    kind === "location" && location
      ? buildLocationPrompt(artStyle, location, mood)
      : kind === "voice" && voice
        ? buildVoicePortraitPrompt(artStyle, voice, storyGenre, storyPremise)
        : kind === "protagonist" && protagonist
          ? buildProtagonistBodyPrompt(
              artStyle,
              protagonist,
              equipped ?? {},
              itemCatalog ?? {},
              conditionNote,
              equippedItems
            )
          : character
            ? buildPortraitPrompt(artStyle, character, expression, transparent)
            : "";

  let bytes: Buffer;
  let mediaType = "image/png";

  if (modelConfig.imageProvider === "google") {
    const google = createGoogleGenerativeAI({
      apiKey: getGoogleApiKey(apiKeyOverride),
    });

    // Multi-reference consistency when generating additional expression or attire variants.
    const refUrl =
      kind === "protagonist"
        ? protagonist?.bodyPortraitUrl
        : kind === "portrait" && character
          ? character.portraits.neutral ?? Object.values(character.portraits)[0]
          : undefined;
    const refBytes =
      refUrl && !refUrl.endsWith(".svg")
        ? await fetchReferenceImageBytes(refUrl, signal)
        : null;

    const result = await generateText({
      abortSignal: signal,
      model: google(modelConfig.imageModel),
      prompt: refBytes
        ? [
            {
              role: "user",
              content: [
                {
                  type: "image",
                  image: refBytes,
                },
                {
                  type: "text",
                  text:
                    kind === "protagonist"
                      ? `Preserve the exact person's face, hair, age, and build from the reference image, while strictly updating their worn clothes, headwear, accessories, and held items to match this prompt: ${prompt}`
                      : `Match the exact character appearance from the reference image. ${prompt}`,
                },
              ],
            },
          ]
        : prompt,
      providerOptions: {
        google: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: {
            aspectRatio: kind === "location" ? "16:9" : "3:4",
            imageSize: "1K",
            ...(transparent ? { background: "TRANSPARENT" } : {}),
          },
        },
      },
    });

    const imageFile = result.files.find((f) => f.mediaType.startsWith("image/"));
    if (!imageFile) {
      throw new Error(
        `Google model "${modelConfig.imageModel}" did not return an image asset.`
      );
    }
    bytes = Buffer.from(imageFile.uint8Array);
    mediaType = imageFile.mediaType;
    onUsage?.({
      inputTokens: result.usage?.inputTokens,
      outputTokens: result.usage?.outputTokens,
      images: 1,
    });
  } else if (modelConfig.imageProvider === "openai") {
    const openai = createOpenAI({
      apiKey: getOpenAIApiKey(apiKeyOverride),
    });
    const { image } = await generateImage({
      abortSignal: signal,
      model: openai.image(modelConfig.imageModel),
      prompt,
      aspectRatio: kind === "location" ? "16:9" : "3:4",
    });
    bytes = Buffer.from(image.uint8Array);
    mediaType = image.mediaType || "image/png";
    onUsage?.({ images: 1 });
  } else if (modelConfig.imageProvider === "runware") {
    const apiKey = getRunwareApiKey(apiKeyOverride);
    const refUrl =
      kind === "protagonist"
        ? protagonist?.bodyPortraitUrl
        : kind === "portrait" && character
          ? character.portraits.neutral ?? Object.values(character.portraits)[0]
          : undefined;
    const refBytes =
      refUrl && !refUrl.endsWith(".svg")
        ? await fetchReferenceImageBytes(refUrl, signal)
        : null;
    const refImageDataUri = refBytes
      ? `data:${detectImageMimeType(refBytes)};base64,${Buffer.from(refBytes).toString("base64")}`
      : undefined;

    const primaryTask = buildRunwareInferenceTask({
      model: modelConfig.imageModel,
      prompt,
      kind,
      refImageDataUri,
      taskUUID: crypto.randomUUID(),
    });

    let payload: unknown;
    try {
      payload = await callRunwareImageInference(apiKey, primaryTask, signal);
    } catch (err) {
      if (!refImageDataUri || isRunwareAuthError(err)) {
        throw err;
      }
      const fallbackTask = buildRunwareInferenceTask({
        model: modelConfig.imageModel,
        prompt,
        kind,
        taskUUID: crypto.randomUUID(),
      });
      payload = await callRunwareImageInference(apiKey, fallbackTask, signal);
    }

    let parsed:
      | { bytes: Buffer; mediaType: string; costUsd?: number }
      | { imageUrl: string; costUsd?: number };
    try {
      parsed = parseRunwareImageResponse(payload);
    } catch (err) {
      if (!refImageDataUri || isRunwareAuthError(err)) {
        throw err;
      }
      const fallbackTask = buildRunwareInferenceTask({
        model: modelConfig.imageModel,
        prompt,
        kind,
        taskUUID: crypto.randomUUID(),
      });
      const fallbackPayload = await callRunwareImageInference(
        apiKey,
        fallbackTask,
        signal
      );
      parsed = parseRunwareImageResponse(fallbackPayload);
    }

    if ("imageUrl" in parsed) {
      const imgRes = await fetch(parsed.imageUrl, { signal });
      if (!imgRes.ok) {
        throw new Error(
          `Failed to download Runware image (${imgRes.status}).`
        );
      }
      bytes = Buffer.from(await imgRes.arrayBuffer());
      const contentType = imgRes.headers.get("content-type");
      mediaType =
        contentType && contentType.startsWith("image/")
          ? contentType.split(";")[0].trim()
          : detectImageMimeType(bytes);
    } else {
      bytes = parsed.bytes;
      mediaType = parsed.mediaType;
    }
    onUsage?.({
      images: 1,
      ...(parsed.costUsd !== undefined ? { exactCostUsd: parsed.costUsd } : {}),
    });
  } else if (modelConfig.imageProvider === "openrouter") {
    const apiKey = getOpenRouterApiKey(apiKeyOverride);
    const result = await callOpenAICompatibleImageGeneration({
      signal,
      url: "https://openrouter.ai/api/v1/images/generations",
      apiKey,
      providerLabel: "OpenRouter",
      extraHeaders: { "X-Title": "Loom CYOA" },
      body: {
        model: modelConfig.imageModel,
        prompt,
        aspect_ratio: kind === "location" ? "16:9" : "3:4",
        n: 1,
        response_format: "b64_json",
      },
    });
    bytes = result.bytes;
    mediaType = result.mediaType;
    onUsage?.({ images: 1 });
  } else if (modelConfig.imageProvider === "custom") {
    const baseUrl = getCustomOpenAIBaseUrl(modelConfig.customBaseUrl);
    const apiKey = getCustomOpenAIApiKey(apiKeyOverride, baseUrl);
    const result = await callOpenAICompatibleImageGeneration({
      signal,
      url: `${baseUrl}/images/generations`,
      apiKey,
      providerLabel: "Custom",
      body: {
        model: modelConfig.imageModel,
        prompt,
        size: kind === "location" ? "1344x768" : "896x1152",
        n: 1,
        response_format: "b64_json",
      },
    });
    bytes = result.bytes;
    mediaType = result.mediaType;
    onUsage?.({ images: 1 });
  } else {
    const fal = createFal({
      apiKey: getFalApiKey(apiKeyOverride),
    });
    const { image } = await generateImage({
      abortSignal: signal,
      model: fal.image(modelConfig.imageModel),
      prompt,
      aspectRatio: kind === "location" ? "16:9" : "3:4",
    });
    bytes = Buffer.from(image.uint8Array);
    mediaType = image.mediaType || "image/png";
    onUsage?.({ images: 1 });
  }

  signal?.throwIfAborted();
  const ext = extForMediaType(mediaType);
  const fileKey =
    kind === "location" && location
      ? `loc_${location.id}_${cacheStamp}.${ext}`
      : kind === "voice" && voice
        ? `voice_${voice.id}_${cacheStamp}.${ext}`
        : kind === "protagonist"
          ? `protagonist_${cacheStamp}.${ext}`
          : `char_${character?.id ?? "unknown"}_${expression}_${transparent ? "sprite" : "card"}_${cacheStamp}.${ext}`;

  return store.saveAsset(storyId, fileKey, bytes, mediaType);
}
