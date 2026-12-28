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
import type {
  CharacterProfile,
  EquippedLoadout,
  EquippableItemMeta,
  Expression,
  LocationProfile,
  ModelConfig,
  ProtagonistProfile,
  SceneMood,
} from "../game/types";
import { getLocalAssetPath } from "../storage/file-store";
import type { StoryStore } from "../storage/types";
import { getFalApiKey, getGoogleApiKey, getOpenAIApiKey } from "./providers";
import { renderPortraitSvg } from "./svg-art";

function extForMediaType(mediaType: string): string {
  if (mediaType.includes("svg")) return "svg";
  if (mediaType.includes("webp")) return "webp";
  if (mediaType.includes("jpeg") || mediaType.includes("jpg")) return "jpg";
  return "png";
}

function pickDemoLocationArt(location: LocationProfile): string {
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

function buildLocationPrompt(artStyle: string, location: LocationProfile, mood: SceneMood): string {
  return [
    `Wide cinematic 16:9 expressive impasto oil-on-canvas painting. Heavy visible palette-knife brushwork, literary noir atmosphere. No text, no letters, no UI, no people in foreground. Strong focal composition on the left two-thirds so right side frames cleanly behind a dark dialogue column.`,
    `Art style: ${artStyle}.`,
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
  return [
    transparent
      ? `Half-body bust oil-painted character portrait isolated cleanly on a transparent background. No text, no frame.`
      : `Expressive impasto oil-on-canvas bust portrait inspired by literary noir paintings. Heavy visible brushstrokes, abstract smeared painted backdrop matching ${character.accentColor}. No text, no border, no frame.`,
    `Art style: ${artStyle}.`,
    `Character: ${character.name}, ${character.role}. ${character.visualPrompt}.`,
    `Facial expression: ${expression}. Keep silhouette, hair, clothing, and face strictly consistent.`,
  ].join(" ");
}

function buildProtagonistBodyPrompt(
  artStyle: string,
  protagonist: ProtagonistProfile,
  equipped: EquippedLoadout,
  itemCatalog: Record<string, EquippableItemMeta>,
  conditionNote?: string
): string {
  const describe = (name?: string | null, emptyText = "none") => {
    if (!name) return emptyText;
    const meta = itemCatalog[name] ?? inferItemMeta(name);
    return `${name} (${meta.visualDetail})`;
  };

  return [
    `Full-body head-to-toe 3:4 expressive impasto oil-on-canvas character portrait inspired by Disco Elysium. Entire silhouette from top of head down to boots clearly visible with dark painted breathing room at top and bottom. Heavy visible palette-knife brushwork against an abstract dark smeared charcoal-and-umber canvas background (no scenery, no room details, no text, no letters, no border, no frame, no UI).`,
    `Art style: ${artStyle}.`,
    `Protagonist: ${protagonist.name}, ${protagonist.archetype}. ${protagonist.visualPrompt}.`,
    `Headwear: ${describe(equipped.head, "bareheaded, no hat")}.`,
    `Outerwear: ${describe(equipped.outerwear, "NO outer coat or jacket")}.`,
    `Outfit & Footwear: ${describe(equipped.outfit, "simple dark worn travel clothing and leather boots")}.`,
    `Accessory: ${describe(equipped.accessory, "no scarf or pinned trinket")}.`,
    `Right hand holding: ${describe(equipped.rightHand, "empty relaxed right hand")}.`,
    `Left hand holding: ${describe(equipped.leftHand, "empty relaxed left hand")}.`,
    conditionNote ? `Physical condition & bearing: ${conditionNote}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

async function fetchReferenceImageBytes(url: string): Promise<Uint8Array | null> {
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
        path.join(process.cwd(), "public", "demo-art", safeName)
      );
      return new Uint8Array(fileBuf);
    }
    if (url.startsWith("/api/assets/")) {
      const parts = url.slice("/api/assets/".length).split("/");
      if (parts.length !== 2) return null;
      const localPath = getLocalAssetPath(parts[0], parts[1]);
      if (!localPath) return null;
      const fileBuf = await fs.readFile(localPath);
      return new Uint8Array(fileBuf);
    }
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return null;
    }
    const res = await fetch(url);
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return new Uint8Array(arr);
  } catch {
    return null;
  }
}

export interface GenerateAssetParams {
  store: StoryStore;
  storyId: string;
  storyTitle?: string;
  artStyle: string;
  kind: "location" | "portrait" | "protagonist";
  mood?: SceneMood;
  location?: LocationProfile;
  character?: CharacterProfile;
  expression?: Expression;
  protagonist?: ProtagonistProfile;
  equipped?: EquippedLoadout;
  itemCatalog?: Record<string, EquippableItemMeta>;
  conditionNote?: string;
  modelConfig: ModelConfig;
  apiKeyOverride?: string;
}

export async function generateAndStoreAsset(
  params: GenerateAssetParams
): Promise<string> {
  const {
    store,
    storyId,
    storyTitle,
    artStyle,
    kind,
    mood = "mysterious",
    location,
    character,
    expression = "neutral",
    protagonist,
    equipped,
    itemCatalog,
    conditionNote,
    modelConfig,
    apiKeyOverride,
  } = params;

  const transparent =
    kind === "portrait" && modelConfig.presentationMode === "vn-sprite";
  const cacheStamp = Date.now().toString(36);

  if (modelConfig.imageProvider === "mock") {
    if (kind === "location" && location) {
      return pickDemoLocationArt(location);
    }
    if (kind === "protagonist") {
      return pickDemoProtagonistPortrait(storyTitle ?? "", equipped ?? {});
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
      : kind === "protagonist" && protagonist
        ? buildProtagonistBodyPrompt(
            artStyle,
            protagonist,
            equipped ?? {},
            itemCatalog ?? {},
            conditionNote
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
        ? await fetchReferenceImageBytes(refUrl)
        : null;

    const result = await generateText({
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
  } else if (modelConfig.imageProvider === "openai") {
    const openai = createOpenAI({
      apiKey: getOpenAIApiKey(apiKeyOverride),
    });
    const { image } = await generateImage({
      model: openai.image(modelConfig.imageModel),
      prompt,
      aspectRatio: kind === "location" ? "16:9" : "3:4",
    });
    bytes = Buffer.from(image.uint8Array);
    mediaType = image.mediaType || "image/png";
  } else {
    const fal = createFal({
      apiKey: getFalApiKey(apiKeyOverride),
    });
    const { image } = await generateImage({
      model: fal.image(modelConfig.imageModel),
      prompt,
      aspectRatio: kind === "location" ? "16:9" : "3:4",
    });
    bytes = Buffer.from(image.uint8Array);
    mediaType = image.mediaType || "image/png";
  }

  const ext = extForMediaType(mediaType);
  const fileKey =
    kind === "location" && location
      ? `loc_${location.id}_${cacheStamp}.${ext}`
      : kind === "protagonist"
        ? `protagonist_${cacheStamp}.${ext}`
        : `char_${character?.id ?? "unknown"}_${expression}_${transparent ? "sprite" : "card"}_${cacheStamp}.${ext}`;

  return store.saveAsset(storyId, fileKey, bytes, mediaType);
}
