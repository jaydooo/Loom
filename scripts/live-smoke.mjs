#!/usr/bin/env node
/**
 * Live end-to-end HTTP smoke harness for Loom.
 * Runs the real multi-turn story pipeline (plus optional live image generation and
 * Fish Audio s3-pro-free narration/cache checks) against a local server or Vercel URL,
 * snapshots Usage & Spend deltas, and deletes temporary test stories automatically
 * unless --keep-story is passed.
 *
 * Usage:
 *   npm run test:live
 *   npm run test:live -- --providers mock
 *   npm run test:precommit
 *   npm run test:live -- --providers google --model google=gemini-3.1-flash-lite --turns 3 --with-art --with-voice
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

const DEFAULT_MODELS = {
  mock: "loom-demo-v1",
  custom: "deepseek-v4.1-flash-abliterated",
  google: "gemini-3.1-flash-lite",
  openrouter: "deepseek/deepseek-chat-v3-0324",
  openai: "gpt-4.1-mini",
  anthropic: "claude-haiku-4-5",
  runware: "openai:gpt-4.1-mini",
};

const DEFAULT_IMAGE_MODELS = {
  google: "gemini-3.1-flash-lite-image",
  runware: "meta:muse@image-2",
  openrouter: "google/gemini-2.5-flash-image",
  openai: "gpt-image-1",
  fal: "fal-ai/flux/schnell",
};

const FISH_STOCK_VOICE_ID = "933563129e564b19a115bedd57b7406a";

const ENV_KEY_NAMES = {
  custom: ["CUSTOM_OPENAI_API_KEY", "REFUSELESS_API_KEY"],
  google: ["GOOGLE_GENERATIVE_AI_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  runware: ["RUNWARE_API_KEY"],
  fal: ["FAL_KEY", "FAL_API_KEY"],
  fish: ["FISH_AUDIO_API_KEY"],
  elevenlabs: ["ELEVENLABS_API_KEY"],
  deepinfra: ["DEEPINFRA_API_KEY"],
};

const LIVE_TEXT_PROVIDERS = [
  "custom",
  "google",
  "openrouter",
  "openai",
  "anthropic",
  "runware",
];

const LIVE_IMAGE_PRIORITY = ["google", "runware", "openrouter", "openai", "fal"];

function loadDotEnvLocal() {
  const envPath = path.join(PROJECT_ROOT, ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!key || Object.prototype.hasOwnProperty.call(process.env, key)) continue;
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function parseArgs(argv) {
  const opts = {
    baseUrl: process.env.LOOM_BASE_URL?.trim() || "http://127.0.0.1:3000",
    providers: "auto",
    models: { ...DEFAULT_MODELS },
    effort: "default",
    customBaseUrl:
      process.env.CUSTOM_OPENAI_BASE_URL?.trim() ||
      "https://api.refuseless.com/v1",
    turns: 3,
    imageProvider: "",
    imageModel: "",
    voiceProvider: "",
    voiceModel: "",
    voiceId: "",
    withArt: false,
    fullArt: false,
    withVoice: false,
    keepStory: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base-url" && argv[i + 1]) {
      opts.baseUrl = argv[++i].trim();
    } else if (arg === "--providers" && argv[i + 1]) {
      opts.providers = argv[++i].trim();
    } else if (arg === "--model" && argv[i + 1]) {
      const pair = argv[++i].trim();
      const eq = pair.indexOf("=");
      if (eq > 0) {
        opts.models[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
      }
    } else if (arg === "--custom-base-url" && argv[i + 1]) {
      opts.customBaseUrl = argv[++i].trim();
    } else if (arg === "--effort" && argv[i + 1]) {
      const candidate = argv[++i].trim().toLowerCase();
      if (
        ["default", "none", "minimal", "low", "medium", "high", "xhigh"].includes(
          candidate
        )
      ) {
        opts.effort = candidate;
      }
    } else if (arg === "--turns" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i].trim(), 10);
      if (Number.isFinite(parsed)) {
        opts.turns = Math.min(Math.max(parsed, 2), 6);
      }
    } else if (arg === "--image-provider" && argv[i + 1]) {
      opts.imageProvider = argv[++i].trim();
    } else if (arg === "--image-model" && argv[i + 1]) {
      opts.imageModel = argv[++i].trim();
    } else if (arg === "--voice-provider" && argv[i + 1]) {
      opts.voiceProvider = argv[++i].trim();
    } else if (arg === "--voice-model" && argv[i + 1]) {
      opts.voiceModel = argv[++i].trim();
    } else if (arg === "--voice-id" && argv[i + 1]) {
      opts.voiceId = argv[++i].trim();
    } else if (arg === "--with-art") {
      opts.withArt = true;
    } else if (arg === "--full-art") {
      opts.withArt = true;
      opts.fullArt = true;
    } else if (arg === "--with-voice") {
      opts.withVoice = true;
    } else if (arg === "--keep-story") {
      opts.keepStory = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: npm run test:live -- [options]
  --base-url <url>           Target Loom server (default: http://127.0.0.1:3000)
  --providers <csv|auto>     Text providers to test (default: auto; accepts mock,custom,google,openrouter,openai,anthropic,runware)
  --model <provider>=<id>    Override text model ID for a provider (repeatable)
  --effort <level>           Reasoning effort: default,none,minimal,low,medium,high,xhigh
  --custom-base-url <url>    Override custom OpenAI-compatible base URL
  --turns <n>                Total story turns to verify, 2-6 (default: 3)
  --image-provider <id>      Image provider for --with-art (default: auto, preferring google)
  --image-model <id>         Image model ID override for --with-art
  --voice-provider <id>      Voice provider for --with-voice (default: fish when configured)
  --voice-model <id>         Voice model ID override (default: s3-pro-free for fish)
  --voice-id <id>            Voice ID override (defaults to saved narrator voice or Fish stock voice)
  --with-art                 Generate & verify 1 live uncached location image (minimal cost)
  --full-art                 Generate & verify all 3 live uncached images (location, protagonist, inner voice)
  --with-voice               Generate & verify live narration, cache hit, and Turn 2 voice audio
  --keep-story               Do not delete temporary test stories`);
      process.exit(0);
    }
  }

  opts.baseUrl = opts.baseUrl.replace(/\/+$/, "");
  return opts;
}

function getEnvKeyForProvider(provider) {
  const names = ENV_KEY_NAMES[provider] || [];
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  return undefined;
}

function hasProviderKey(provider, status) {
  if (!provider || provider === "mock" || provider === "off") return false;
  return (
    Boolean(getEnvKeyForProvider(provider)) ||
    Boolean(status.configuredProviders?.[provider]) ||
    Boolean(status.profileKeys?.[provider])
  );
}

function formatDuration(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function formatUsd(amount) {
  const n = typeof amount === "number" && Number.isFinite(amount) ? amount : 0;
  return `$${n.toFixed(4)}`;
}

function buildCookieJar() {
  const jar = new Map();
  return {
    ingest(response) {
      const list =
        typeof response.headers.getSetCookie === "function"
          ? response.headers.getSetCookie()
          : [];
      for (const raw of list) {
        const first = raw.split(";")[0];
        const eq = first.indexOf("=");
        if (eq > 0) {
          const name = first.slice(0, eq).trim();
          const val = first.slice(eq + 1).trim();
          if (val) jar.set(name, val);
          else jar.delete(name);
        }
      }
    },
    header() {
      if (jar.size === 0) return "";
      return Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
  };
}

function buildBaseHeaders(jar, extra = {}) {
  const headers = { ...extra };
  const cookie = jar.header();
  if (cookie) headers.Cookie = cookie;
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  return headers;
}

async function fetchJson(baseUrl, jar, route, init = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...init,
    headers: buildBaseHeaders(jar, {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    }),
  });
  jar.ingest(res);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, json, text };
}

async function fetchAssetBytes(baseUrl, jar, assetUrl, expectedPrefix, minBytes) {
  const resolved = /^https?:\/\//i.test(assetUrl)
    ? assetUrl
    : `${baseUrl}${assetUrl.startsWith("/") ? assetUrl : `/${assetUrl}`}`;
  const res = await fetch(resolved, {
    method: "GET",
    headers: buildBaseHeaders(jar),
  });
  jar.ingest(res);
  if (!res.ok) {
    throw new Error(`Asset fetch failed (${res.status}) for ${assetUrl}.`);
  }
  const contentType = (res.headers.get("content-type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!contentType.startsWith(expectedPrefix)) {
    throw new Error(
      `Expected ${expectedPrefix}* content-type for ${assetUrl}, got "${contentType || "empty"}".`
    );
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength < minBytes) {
    throw new Error(
      `Asset payload too small (${buf.byteLength} bytes < ${minBytes}) for ${assetUrl}.`
    );
  }
  const sizeKb =
    buf.byteLength >= 1024
      ? `${Math.round(buf.byteLength / 1024)} KB`
      : `${buf.byteLength} B`;
  return { contentType, sizeKb, bytes: buf.byteLength };
}

function buildClientError(res, json, text) {
  if (json && typeof json.error === "string" && json.error.trim()) {
    return `HTTP ${res.status} — ${json.error.trim()}`;
  }
  const snippet = (text || "").replace(/\s+/g, " ").trim().slice(0, 180);
  return `HTTP ${res.status}${snippet ? ` — ${snippet}` : ""}`;
}

function resolveMediaConfig(opts, status) {
  const imageProvider =
    opts.imageProvider ||
    LIVE_IMAGE_PRIORITY.find((p) => hasProviderKey(p, status)) ||
    "";
  const imageModel =
    opts.imageModel ||
    (imageProvider ? DEFAULT_IMAGE_MODELS[imageProvider] || "" : "");

  const voiceProvider =
    opts.voiceProvider || (hasProviderKey("fish", status) ? "fish" : "off");
  const voiceModel =
    opts.voiceModel || (voiceProvider === "fish" ? "s3-pro-free" : "");
  const savedVoiceId =
    voiceProvider !== "off" &&
    voiceProvider === status.defaultModelConfig?.voiceProvider
      ? status.defaultModelConfig?.narratorVoiceId?.trim() || ""
      : "";
  const voiceId =
    opts.voiceId ||
    savedVoiceId ||
    (voiceProvider === "fish" ? FISH_STOCK_VOICE_ID : "");

  return { imageProvider, imageModel, voiceProvider, voiceModel, voiceId };
}

function makeModelConfig(provider, opts, mediaConfig) {
  const useLiveArt =
    Boolean(opts.withArt) &&
    provider !== "mock" &&
    Boolean(mediaConfig?.imageProvider);
  const useLiveVoice =
    Boolean(opts.withVoice) &&
    provider !== "mock" &&
    Boolean(mediaConfig?.voiceProvider) &&
    mediaConfig.voiceProvider !== "off";

  return {
    textProvider: provider,
    textModel: opts.models[provider] || DEFAULT_MODELS[provider] || "",
    reasoningEffort: opts.effort || "default",
    ...(provider === "custom" ? { customBaseUrl: opts.customBaseUrl } : {}),
    imageProvider: useLiveArt ? mediaConfig.imageProvider : "mock",
    imageModel: useLiveArt ? mediaConfig.imageModel : "loom-oil-demo-v1",
    presentationMode: "framed-card",
    dialogueLayout: "disco-tape",
    visualTheme: "disco-noir",
    enableInnerVoices: true,
    enableSkillChecks: true,
    stepReveal: true,
    showLookaheadPips: true,
    mockLatencyMs: 120,
    enableVoiceNarration: useLiveVoice,
    voiceProvider: useLiveVoice ? mediaConfig.voiceProvider : "off",
    voiceModel: useLiveVoice ? mediaConfig.voiceModel : "",
    ...(useLiveVoice && mediaConfig.voiceId
      ? { narratorVoiceId: mediaConfig.voiceId }
      : {}),
    voiceScope: "all",
    voiceAutoPlay: true,
    innerVoicesUseNarrator: true,
  };
}

async function ensureAuth(baseUrl, jar) {
  let { res, json, text } = await fetchJson(baseUrl, jar, "/api/status", {
    method: "GET",
  });
  if (!res.ok || !json) {
    throw new Error(
      `Could not reach ${baseUrl}/api/status (${buildClientError(res, json, text)}).`
    );
  }

  if (json.authRequired && !json.authenticated) {
    if (json.authMode === "supabase-auth") {
      const email = process.env.LOOM_TEST_EMAIL?.trim();
      const password = process.env.LOOM_TEST_PASSWORD?.trim();
      if (!email || !password) {
        throw new Error(
          `Target requires Supabase sign-in. Set LOOM_TEST_EMAIL and LOOM_TEST_PASSWORD in .env.local or your shell.`
        );
      }
      const authRes = await fetchJson(baseUrl, jar, "/api/auth", {
        method: "POST",
        body: JSON.stringify({ action: "signin", email, password }),
      });
      if (!authRes.res.ok) {
        throw new Error(
          `Sign-in failed (${buildClientError(authRes.res, authRes.json, authRes.text)}).`
        );
      }
    } else {
      const passcode = process.env.APP_PASSCODE?.trim();
      if (!passcode) {
        throw new Error(
          `Target requires passcode authentication. Set APP_PASSCODE in .env.local or your shell.`
        );
      }
      const authRes = await fetchJson(baseUrl, jar, "/api/auth", {
        method: "POST",
        body: JSON.stringify({ passcode }),
      });
      if (!authRes.res.ok) {
        throw new Error(
          `Passcode sign-in failed (${buildClientError(authRes.res, authRes.json, authRes.text)}).`
        );
      }
    }

    ({ res, json, text } = await fetchJson(baseUrl, jar, "/api/status", {
      method: "GET",
    }));
    if (!res.ok || !json?.authenticated) {
      throw new Error(
        `Authentication check failed after sign-in (${buildClientError(res, json, text)}).`
      );
    }
  }

  return json;
}

async function fetchUsageAllTime(baseUrl, jar) {
  try {
    const { res, json } = await fetchJson(baseUrl, jar, "/api/usage", {
      method: "GET",
    });
    if (!res.ok || !json?.allTime) return null;
    return json.allTime;
  } catch {
    return null;
  }
}

async function runStep(label, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - started;
    console.log(
      `  PASS  ${label.padEnd(20)} ${formatDuration(ms).padStart(7)}${detail ? `  · ${detail}` : ""}`
    );
    return { ok: true, ms };
  } catch (err) {
    const ms = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `  FAIL  ${label.padEnd(20)} ${formatDuration(ms).padStart(7)}  · ${msg}`
    );
    return { ok: false, ms, error: msg };
  }
}

async function runProviderPipeline(baseUrl, jar, provider, opts, status) {
  const mediaConfig = resolveMediaConfig(opts, status);
  const useLiveArt = opts.withArt && provider !== "mock";
  const useLiveVoice = opts.withVoice && provider !== "mock";
  const modelConfig = makeModelConfig(provider, opts, mediaConfig);

  const envTextKey = provider !== "mock" ? getEnvKeyForProvider(provider) : undefined;
  const envImageKey =
    useLiveArt && mediaConfig.imageProvider
      ? getEnvKeyForProvider(mediaConfig.imageProvider)
      : undefined;
  const envVoiceKey =
    useLiveVoice && mediaConfig.voiceProvider !== "off"
      ? getEnvKeyForProvider(mediaConfig.voiceProvider)
      : undefined;

  const textHeaders = envTextKey ? { "x-loom-text-key": envTextKey } : {};
  const imageHeaders = envImageKey ? { "x-loom-image-key": envImageKey } : {};
  const voiceHeaders = envVoiceKey ? { "x-loom-voice-key": envVoiceKey } : {};

  const bannerParts = [`Provider: ${provider} / ${modelConfig.textModel}`];
  if (opts.effort && opts.effort !== "default") {
    bannerParts.push(`Effort: ${opts.effort}`);
  }
  if (useLiveArt) {
    bannerParts.push(
      `Art: ${mediaConfig.imageProvider || "none"} / ${mediaConfig.imageModel || "none"} (${opts.fullArt ? "full: 3" : "minimal: 1"})`
    );
  }
  if (useLiveVoice) {
    bannerParts.push(
      `Voice: ${mediaConfig.voiceProvider} / ${mediaConfig.voiceModel || "default"}`
    );
  }
  bannerParts.push(`Turns: ${opts.turns}`);
  console.log(`\n▶ ${bannerParts.join(" | ")}`);

  if (useLiveArt && !mediaConfig.imageProvider) {
    console.error(
      "  FAIL  art-config              0ms  · No live image provider key detected."
    );
    return false;
  }
  if (useLiveVoice && mediaConfig.voiceProvider === "off") {
    console.error(
      "  FAIL  voice-config            0ms  · No live voice provider key detected."
    );
    return false;
  }

  let selectedSeed = null;
  let selectedVibe = null;
  let selectedChar = null;
  let patchedBlueprint = null;
  let createdStory = null;
  let createdStoryId = null;
  let rootNode = null;
  let currentNode = null;
  let allOk = true;

  try {
    // 01 world-pitch
    const s1 = await runStep("01 world-pitch", async () => {
      const { res, json, text } = await fetchJson(
        baseUrl,
        jar,
        "/api/stories/session-zero/pitch",
        {
          method: "POST",
          headers: textHeaders,
          body: JSON.stringify({
            stage: "world",
            prompt: "rainy coastal noir mystery with an impossible radio signal",
            surpriseMe: false,
            messages: [],
            modelConfig,
          }),
        }
      );
      if (!res.ok) throw new Error(buildClientError(res, json, text));
      if (!json?.gmReply || !Array.isArray(json.seeds) || json.seeds.length < 1) {
        throw new Error("Missing gmReply or world seeds array.");
      }
      selectedSeed = json.seeds[0];
      return `${json.seeds.length} seeds ("${selectedSeed.title}")`;
    });
    if (!s1.ok) return false;

    // 02 art-vibes
    const s2 = await runStep("02 art-vibes", async () => {
      const { res, json, text } = await fetchJson(
        baseUrl,
        jar,
        "/api/stories/session-zero/art-vibes",
        {
          method: "POST",
          headers: textHeaders,
          body: JSON.stringify({
            title: selectedSeed.title,
            genre: selectedSeed.genre,
            premise: selectedSeed.pitch,
            locationName: selectedSeed.locationName,
            locationDescription: selectedSeed.locationDescription,
            modelConfig,
          }),
        }
      );
      if (!res.ok) throw new Error(buildClientError(res, json, text));
      if (!Array.isArray(json?.candidates) || json.candidates.length < 1) {
        throw new Error("Missing art vibe candidates.");
      }
      selectedVibe = json.candidates[0];
      return `${json.candidates.length} vibes ("${selectedVibe.name}")`;
    });
    if (!s2.ok) allOk = false;

    // 03 character-pitch
    const s3 = await runStep("03 character-pitch", async () => {
      const { res, json, text } = await fetchJson(
        baseUrl,
        jar,
        "/api/stories/session-zero/pitch",
        {
          method: "POST",
          headers: textHeaders,
          body: JSON.stringify({
            stage: "character",
            selectedWorld: selectedSeed,
            prompt: "",
            surpriseMe: true,
            messages: [],
            modelConfig,
          }),
        }
      );
      if (!res.ok) throw new Error(buildClientError(res, json, text));
      if (
        !Array.isArray(json?.characters) ||
        json.characters.length < 1 ||
        !Array.isArray(json.characters[0]?.voices) ||
        json.characters[0].voices.length < 1
      ) {
        throw new Error("Missing characters or bespoke inner voices.");
      }
      selectedChar = json.characters[0];
      return `${json.characters.length} chars ("${selectedChar.name}", ${selectedChar.voices.length} voices)`;
    });
    if (!s3.ok) return false;

    const baseBlueprint = {
      openingHook: selectedSeed.openingHook,
      ...(selectedSeed.directorNotes
        ? { directorNotes: selectedSeed.directorNotes }
        : {}),
      toneDials: selectedSeed.toneDials,
      castMode: "gm-auto",
      location: {
        id: selectedSeed.id || "opening-scene",
        name: selectedSeed.locationName,
        description: selectedSeed.locationDescription,
        visualPrompt: selectedSeed.locationVisualPrompt,
        moodColor: selectedSeed.moodColor,
      },
      protagonist: {
        name: selectedChar.name,
        archetype: selectedChar.archetype,
        flaw: selectedChar.flaw,
        appearance: selectedChar.appearance,
        visualPrompt: selectedChar.visualPrompt,
        conditionNote: selectedChar.conditionNote,
        goalOrSecret: selectedChar.goalOrSecret,
        startingGear: Object.values(selectedChar.startingEquipped || {}).filter(
          Boolean
        ),
        startingEquipped: selectedChar.startingEquipped,
      },
      cast: [],
      voices: selectedChar.voices,
      gmQuestions: [],
    };

    // 04 folio-tweak
    const s4 = await runStep("04 folio-tweak", async () => {
      const { res, json, text } = await fetchJson(
        baseUrl,
        jar,
        "/api/stories/session-zero",
        {
          method: "POST",
          headers: textHeaders,
          body: JSON.stringify({
            messages: [
              {
                role: "user",
                text: "Sharpen the opening hook with an unexpected witness.",
              },
            ],
            title: selectedSeed.title,
            genre: selectedSeed.genre,
            premise: selectedSeed.pitch,
            artStyle: selectedVibe?.artStyle || selectedSeed.artStyle,
            openingHook: selectedSeed.openingHook,
            toneDials: selectedSeed.toneDials,
            castMode: "gm-auto",
            existingBlueprint: baseBlueprint,
            modelConfig,
          }),
        }
      );
      if (!res.ok) throw new Error(buildClientError(res, json, text));
      if (!json?.blueprint?.openingHook || !json?.gmReply) {
        throw new Error("Missing patched blueprint or gmReply.");
      }
      patchedBlueprint = json.blueprint;
      return json.patchSummary || "folio patched";
    });
    if (!s4.ok) {
      allOk = false;
      patchedBlueprint = baseBlueprint;
    }

    // 05 create-story (defer live image painting to 06a/06b/06c so those test uncached generate-asset)
    const createModelConfig = useLiveArt
      ? { ...modelConfig, imageProvider: "mock", imageModel: "loom-oil-demo-v1" }
      : modelConfig;
    const s5 = await runStep("05 create-story", async () => {
      const { res, json, text } = await fetchJson(baseUrl, jar, "/api/stories", {
        method: "POST",
        headers: textHeaders,
        body: JSON.stringify({
          title: selectedSeed.title,
          genre: selectedSeed.genre,
          premise: selectedSeed.pitch,
          artStyle: selectedVibe?.artStyle || selectedSeed.artStyle,
          openingHook: patchedBlueprint.openingHook,
          toneDials: patchedBlueprint.toneDials || selectedSeed.toneDials,
          castMode: "gm-auto",
          modelConfig: createModelConfig,
          protagonistSeed: {
            name: patchedBlueprint.protagonist.name,
            archetype: patchedBlueprint.protagonist.archetype,
            flaw: patchedBlueprint.protagonist.flaw,
            appearance: patchedBlueprint.protagonist.appearance,
            visualPrompt: patchedBlueprint.protagonist.visualPrompt,
            startingEquipped: patchedBlueprint.protagonist.startingEquipped,
          },
          customVoices: patchedBlueprint.voices.map((v) => ({
            name: v.name,
            persona: v.persona,
            color: v.color,
            startingLevel: v.startingLevel,
            ...(v.visualPrompt ? { visualPrompt: v.visualPrompt } : {}),
          })),
          blueprint: patchedBlueprint,
        }),
      });
      if (!res.ok) throw new Error(buildClientError(res, json, text));
      const story = json?.story;
      if (!story?.id) throw new Error("Missing story.id in response.");
      createdStory = story;
      createdStoryId = story.id;
      rootNode = story.nodes?.[story.rootNodeId];
      currentNode = rootNode;
      if (
        !rootNode?.narration ||
        !Array.isArray(rootNode.choices) ||
        rootNode.choices.length < 2
      ) {
        throw new Error("Root node missing narration or at least 2 choices.");
      }
      return `${story.id} (${rootNode.choices.length} choices, ${(story.voices || []).length} voices)`;
    });
    if (!s5.ok) return false;

    // 06 live in-story image checks
    if (useLiveArt) {
      const s6a = await runStep("06a art-location", async () => {
        if (!rootNode.locationId) {
          throw new Error("Root node missing locationId.");
        }
        const { res, json, text } = await fetchJson(
          baseUrl,
          jar,
          `/api/stories/${createdStoryId}/generate-asset`,
          {
            method: "POST",
            headers: imageHeaders,
            body: JSON.stringify({
              kind: "location",
              targetId: rootNode.locationId,
              force: true,
              modelConfig,
            }),
          }
        );
        if (!res.ok) throw new Error(buildClientError(res, json, text));
        if (!json?.url) throw new Error("Missing location image url.");
        if (json.cached !== false) {
          throw new Error(`Expected cached=false on location art, got ${json.cached}.`);
        }
        if (!String(json.url).startsWith("/api/assets/")) {
          throw new Error(`Expected live /api/assets/ URL for location art, got ${json.url}.`);
        }
        const asset = await fetchAssetBytes(baseUrl, jar, json.url, "image/", 4096);
        return `${asset.contentType}, ${asset.sizeKb} (${rootNode.locationId})`;
      });
      if (!s6a.ok) allOk = false;

      if (opts.fullArt) {
        const s6b = await runStep("06b art-protagonist", async () => {
          const { res, json, text } = await fetchJson(
            baseUrl,
            jar,
            `/api/stories/${createdStoryId}/generate-asset`,
            {
              method: "POST",
              headers: imageHeaders,
              body: JSON.stringify({
                kind: "protagonist",
                targetId: "protagonist",
                nodeId: rootNode.id,
                force: true,
                modelConfig,
              }),
            }
          );
          if (!res.ok) throw new Error(buildClientError(res, json, text));
          if (!json?.url) throw new Error("Missing protagonist image url.");
          if (json.cached !== false) {
            throw new Error(`Expected cached=false on protagonist art, got ${json.cached}.`);
          }
          if (!String(json.url).startsWith("/api/assets/")) {
            throw new Error(`Expected live /api/assets/ URL for protagonist art, got ${json.url}.`);
          }
          const asset = await fetchAssetBytes(baseUrl, jar, json.url, "image/", 4096);
          return `${asset.contentType}, ${asset.sizeKb}`;
        });
        if (!s6b.ok) allOk = false;

        const s6c = await runStep("06c art-voice", async () => {
          const firstVoice = createdStory.voices?.[0];
          if (!firstVoice?.id) {
            throw new Error("Story missing inner voices.");
          }
          const { res, json, text } = await fetchJson(
            baseUrl,
            jar,
            `/api/stories/${createdStoryId}/generate-asset`,
            {
              method: "POST",
              headers: imageHeaders,
              body: JSON.stringify({
                kind: "voice",
                targetId: firstVoice.id,
                force: true,
                modelConfig,
              }),
            }
          );
          if (!res.ok) throw new Error(buildClientError(res, json, text));
          if (!json?.url) throw new Error("Missing inner voice image url.");
          if (json.cached !== false) {
            throw new Error(`Expected cached=false on voice art, got ${json.cached}.`);
          }
          if (!String(json.url).startsWith("/api/assets/")) {
            throw new Error(`Expected live /api/assets/ URL for voice art, got ${json.url}.`);
          }
          const asset = await fetchAssetBytes(baseUrl, jar, json.url, "image/", 4096);
          return `${asset.contentType}, ${asset.sizeKb} ("${firstVoice.name}")`;
        });
        if (!s6c.ok) allOk = false;
      }
    }

    // 07 live in-story Turn 1 narration + cache hit
    if (useLiveVoice) {
      const t1Payload = {
        nodeId: rootNode.id,
        beatKey: "narration",
        speakerType: "narration",
        text: rootNode.narration.slice(0, 180).trim(),
        modelConfig,
      };
      const s7a = await runStep("07a narrate-t1", async () => {
        const { res, json, text } = await fetchJson(
          baseUrl,
          jar,
          `/api/stories/${createdStoryId}/narrate`,
          {
            method: "POST",
            headers: voiceHeaders,
            body: JSON.stringify(t1Payload),
          }
        );
        if (!res.ok) throw new Error(buildClientError(res, json, text));
        if (!json?.url) throw new Error("Missing audio url.");
        if (json.cached !== false) {
          throw new Error(`Expected cached=false on first synthesis, got ${json.cached}.`);
        }
        const asset = await fetchAssetBytes(baseUrl, jar, json.url, "audio/", 500);
        return `model=${json.model || modelConfig.voiceModel}, ${asset.contentType}, ${asset.sizeKb}, ${t1Payload.text.length} chars`;
      });
      if (!s7a.ok) allOk = false;

      if (s7a.ok) {
        const s7b = await runStep("07b narrate-cache", async () => {
          const { res, json, text } = await fetchJson(
            baseUrl,
            jar,
            `/api/stories/${createdStoryId}/narrate`,
            {
              method: "POST",
              headers: voiceHeaders,
              body: JSON.stringify(t1Payload),
            }
          );
          if (!res.ok) throw new Error(buildClientError(res, json, text));
          if (json?.cached !== true) {
            throw new Error(`Expected cached=true on repeat request, got ${json?.cached}.`);
          }
          return "cache hit";
        });
        if (!s7b.ok) allOk = false;
      }
    }

    // 08 multi-turn prefetch + commit loop (+ Turn 2 voice check)
    for (let turn = 2; turn <= opts.turns; turn += 1) {
      let nextNode = null;
      const sp = await runStep(`08 prefetch-t${turn}`, async () => {
        const choiceId = currentNode.choices?.[0]?.id;
        if (!choiceId) {
          throw new Error(`Node ${currentNode.id} missing choices.`);
        }
        const { res, json, text } = await fetchJson(
          baseUrl,
          jar,
          `/api/stories/${createdStoryId}/prefetch`,
          {
            method: "POST",
            headers: textHeaders,
            body: JSON.stringify({
              parentNodeId: currentNode.id,
              choiceId,
              modelConfig,
            }),
          }
        );
        if (!res.ok) throw new Error(buildClientError(res, json, text));
        const node = json?.node;
        if (!node?.narration || !Array.isArray(node.choices) || node.choices.length < 2) {
          throw new Error(`Turn ${turn} node missing narration or choices.`);
        }
        const expectedDepth = turn - 1;
        if (node.depth !== expectedDepth) {
          throw new Error(`Expected depth ${expectedDepth}, received ${node.depth}.`);
        }
        nextNode = node;
        return `depth ${node.depth} ("${node.sceneTitle}", ${node.choices.length} choices)`;
      });
      if (!sp.ok || !nextNode) {
        allOk = false;
        break;
      }

      const sc = await runStep(`08 commit-t${turn}`, async () => {
        const { res, json, text } = await fetchJson(
          baseUrl,
          jar,
          `/api/stories/${createdStoryId}/commit`,
          {
            method: "POST",
            body: JSON.stringify({ nodeId: nextNode.id }),
          }
        );
        if (!res.ok) throw new Error(buildClientError(res, json, text));
        if (json?.currentNodeId !== nextNode.id) {
          throw new Error(
            `Expected currentNodeId=${nextNode.id}, received ${json?.currentNodeId}.`
          );
        }
        if (
          !Array.isArray(json?.visitedNodeIds) ||
          !json.visitedNodeIds.includes(nextNode.id)
        ) {
          throw new Error(`visitedNodeIds missing committed node ${nextNode.id}.`);
        }
        return `visited=${json.visitedNodeIds.length}`;
      });
      if (!sc.ok) {
        allOk = false;
        break;
      }

      currentNode = nextNode;

      if (turn === 2 && useLiveVoice) {
        const sn2 = await runStep("08 narrate-t2", async () => {
          const firstLine =
            Array.isArray(currentNode.dialogue) && currentNode.dialogue[0]?.text?.trim()
              ? currentNode.dialogue[0]
              : null;
          const payload = firstLine
            ? {
                nodeId: currentNode.id,
                beatKey: "dialogue-0",
                speakerType: "dialogue",
                ...(firstLine.characterId ? { speakerId: firstLine.characterId } : {}),
                text: firstLine.text.slice(0, 160).trim(),
                modelConfig,
              }
            : {
                nodeId: currentNode.id,
                beatKey: "narration",
                speakerType: "narration",
                text: currentNode.narration.slice(0, 160).trim(),
                modelConfig,
              };
          const { res, json, text } = await fetchJson(
            baseUrl,
            jar,
            `/api/stories/${createdStoryId}/narrate`,
            {
              method: "POST",
              headers: voiceHeaders,
              body: JSON.stringify(payload),
            }
          );
          if (!res.ok) throw new Error(buildClientError(res, json, text));
          if (!json?.url) throw new Error("Missing Turn 2 audio url.");
          const asset = await fetchAssetBytes(baseUrl, jar, json.url, "audio/", 500);
          return `${payload.speakerType}, model=${json.model || modelConfig.voiceModel}, ${asset.contentType}, ${asset.sizeKb}, ${payload.text.length} chars`;
        });
        if (!sn2.ok) allOk = false;
      }
    }

    // 09 verify-story persistence
    const s9 = await runStep("09 verify-story", async () => {
      const { res, json, text } = await fetchJson(
        baseUrl,
        jar,
        `/api/stories/${createdStoryId}`,
        { method: "GET" }
      );
      if (!res.ok) throw new Error(buildClientError(res, json, text));
      const story = json?.story;
      if (!story) throw new Error("Missing story object in GET response.");
      if (story.currentNodeId !== currentNode.id) {
        throw new Error(
          `Persisted currentNodeId=${story.currentNodeId}, expected ${currentNode.id}.`
        );
      }
      if (!Array.isArray(story.visitedNodeIds) || story.visitedNodeIds.length < opts.turns) {
        throw new Error(
          `Expected at least ${opts.turns} visited nodes, got ${story.visitedNodeIds?.length ?? 0}.`
        );
      }
      if (useLiveArt) {
        const locUrl = story.locations?.[rootNode.locationId]?.imageUrl;
        if (!locUrl || !String(locUrl).startsWith("/api/assets/")) {
          throw new Error("Persisted story missing live location imageUrl.");
        }
        if (opts.fullArt) {
          const protUrl = story.protagonist?.bodyPortraitUrl;
          const voiceUrl = story.voices?.[0]?.portraitUrl;
          if (!protUrl) throw new Error("Persisted story missing protagonist bodyPortraitUrl.");
          if (!voiceUrl) throw new Error("Persisted story missing inner voice portraitUrl.");
        }
      }
      let castSummary = "";
      if (useLiveVoice && mediaConfig.voiceProvider !== "off") {
        const chars = Object.values(story.characters || {});
        if (chars.length === 0) {
          throw new Error("Persisted story missing characters for voice casting check.");
        }
        const seenVoices = new Set();
        const collisions = [];
        for (const ch of chars) {
          const vp = ch.voiceProfile;
          if (!vp || !vp.gender || !vp.age) {
            throw new Error(`Character "${ch.id}" missing voiceProfile.`);
          }
          const assigned = ch.voiceAssignments?.[mediaConfig.voiceProvider];
          if (!assigned) {
            throw new Error(
              `Character "${ch.id}" missing voiceAssignments.${mediaConfig.voiceProvider}.`
            );
          }
          if (mediaConfig.voiceId && assigned === mediaConfig.voiceId) {
            collisions.push(`${ch.id} collided with narrator`);
          }
          if (seenVoices.has(assigned)) {
            collisions.push(`${ch.id} duplicated voice ${assigned}`);
          }
          seenVoices.add(assigned);
        }
        if (collisions.length > 0) {
          throw new Error(`Voice casting collisions: ${collisions.join("; ")}`);
        }
        castSummary = `, cast=${seenVoices.size} distinct trait-matched voices`;
      }
      return `nodes=${Object.keys(story.nodes || {}).length}, visited=${story.visitedNodeIds.length}${useLiveArt ? (opts.fullArt ? ", 3 art URLs persisted" : ", 1 live art URL persisted") : ""}${castSummary}`;
    });
    if (!s9.ok) allOk = false;
  } finally {
    if (createdStoryId && !opts.keepStory) {
      const s10 = await runStep("10 cleanup", async () => {
        const { res, json, text } = await fetchJson(
          baseUrl,
          jar,
          `/api/stories/${createdStoryId}`,
          { method: "DELETE" }
        );
        if (!res.ok) throw new Error(buildClientError(res, json, text));
        const listRes = await fetchJson(baseUrl, jar, "/api/stories", {
          method: "GET",
        });
        if (!listRes.res.ok) {
          throw new Error(
            `Cleanup list check failed (${buildClientError(listRes.res, listRes.json, listRes.text)}).`
          );
        }
        const stories = Array.isArray(listRes.json?.stories)
          ? listRes.json.stories
          : [];
        if (stories.some((s) => s.id === createdStoryId)) {
          throw new Error(`Story ${createdStoryId} still appears in GET /api/stories.`);
        }
        return `deleted ${createdStoryId}`;
      });
      if (!s10.ok) allOk = false;
    }
  }

  return allOk;
}

async function runOptionalArtCheck(baseUrl, jar, opts, status) {
  const mediaConfig = resolveMediaConfig(opts, status);
  const picked = mediaConfig.imageProvider;
  if (!picked) {
    console.log("\n▶ Art preview: skipped (no live image provider key detected)");
    return true;
  }
  const model = mediaConfig.imageModel;
  const envKey = getEnvKeyForProvider(picked);
  console.log(`\n▶ Art preview: ${picked} / ${model}`);
  const result = await runStep("preview-art", async () => {
    const { res, json, text } = await fetchJson(
      baseUrl,
      jar,
      "/api/stories/preview-art",
      {
        method: "POST",
        headers: envKey ? { "x-loom-image-key": envKey } : {},
        body: JSON.stringify({
          kind: "location",
          title: "Smoke Check Harbor",
          genre: "Coastal Noir",
          artStyle:
            "Expressive impasto oil-on-canvas painting, amber lamplight and wet slate fog",
          location: {
            id: "smoke-harbor",
            name: "Smoke Harbor",
            description: "Rain-streaked quay at dusk.",
            moodColor: "#d9a952",
            mood: "mysterious",
          },
          modelConfig: {
            ...makeModelConfig("mock", { ...opts, withArt: false, withVoice: false }),
            imageProvider: picked,
            imageModel: model,
          },
        }),
      }
    );
    if (!res.ok) throw new Error(buildClientError(res, json, text));
    if (!json?.url) throw new Error("Missing image url.");
    const asset = await fetchAssetBytes(baseUrl, jar, json.url, "image/", 4096);
    return `${asset.contentType}, ${asset.sizeKb}`;
  });
  return result.ok;
}

async function runOptionalVoiceCheck(baseUrl, jar, opts, status) {
  const mediaConfig = resolveMediaConfig(opts, status);
  const provider = mediaConfig.voiceProvider;
  if (!provider || provider === "off") {
    console.log("\n▶ Voice preview: skipped (no live voice provider key detected)");
    return true;
  }
  const envKey = getEnvKeyForProvider(provider);
  console.log(`\n▶ Voice preview: ${provider} / ${mediaConfig.voiceModel || "default"}`);
  const result = await runStep("voice-preview", async () => {
    const res = await fetch(`${baseUrl}/api/voice/preview`, {
      method: "POST",
      headers: buildBaseHeaders(jar, {
        "Content-Type": "application/json",
        ...(envKey ? { "x-loom-voice-key": envKey } : {}),
      }),
      body: JSON.stringify({
        voiceProvider: provider,
        voiceModel: mediaConfig.voiceModel || "s3-pro-free",
        voiceId: mediaConfig.voiceId || "",
      }),
    });
    jar.ingest(res);
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      let json = null;
      try {
        json = JSON.parse(txt);
      } catch {
        json = null;
      }
      throw new Error(buildClientError(res, json, txt));
    }
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.startsWith("audio/")) {
      throw new Error(`Expected audio/* content-type, got "${contentType}".`);
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength <= 100) {
      throw new Error(`Audio payload too small (${buf.byteLength} bytes).`);
    }
    return `${contentType}, ${Math.round(buf.byteLength / 1024)} KB`;
  });
  return result.ok;
}

function printUsageDelta(before, after) {
  if (!after) return;
  const base = before || {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    images: 0,
    characters: 0,
    costUsd: 0,
  };
  const dCalls = (after.calls ?? 0) - (base.calls ?? 0);
  const dIn = (after.inputTokens ?? 0) - (base.inputTokens ?? 0);
  const dOut = (after.outputTokens ?? 0) - (base.outputTokens ?? 0);
  const dImages = (after.images ?? 0) - (base.images ?? 0);
  const dChars = (after.characters ?? 0) - (base.characters ?? 0);
  const dCost = (after.costUsd ?? 0) - (base.costUsd ?? 0);
  console.log("\n▶ Usage & Spend Delta");
  console.log(
    `  calls=+${dCalls}  in=+${dIn} tok  out=+${dOut} tok  images=+${dImages}  voice=+${dChars} chars  estCost=+${formatUsd(dCost)}`
  );
}

async function main() {
  loadDotEnvLocal();
  const opts = parseArgs(process.argv.slice(2));
  const jar = buildCookieJar();

  console.log(`Loom Live Smoke Harness -> ${opts.baseUrl}`);
  const status = await ensureAuth(opts.baseUrl, jar);

  let targetProviders;
  if (opts.providers === "auto") {
    targetProviders = LIVE_TEXT_PROVIDERS.filter((p) => hasProviderKey(p, status));
    if (targetProviders.length === 0) {
      console.error(
        "\nNo live text provider keys detected under --providers auto."
      );
      console.error(
        "Either run with --providers mock, save keys in local Settings -> API Keys, add keys to .env.local, or set LOOM_TEST_EMAIL + LOOM_TEST_PASSWORD against a cloud deployment."
      );
      process.exit(1);
    }
  } else {
    targetProviders = opts.providers
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const beforeUsage = await fetchUsageAllTime(opts.baseUrl, jar);
  const usingLiveText = targetProviders.some((p) => p !== "mock");

  let overallOk = true;
  for (const provider of targetProviders) {
    const ok = await runProviderPipeline(opts.baseUrl, jar, provider, opts, status);
    if (!ok) overallOk = false;
  }

  if (opts.withArt && !usingLiveText) {
    const artOk = await runOptionalArtCheck(opts.baseUrl, jar, opts, status);
    if (!artOk) overallOk = false;
  }

  if (opts.withVoice && !usingLiveText) {
    const voiceOk = await runOptionalVoiceCheck(opts.baseUrl, jar, opts, status);
    if (!voiceOk) overallOk = false;
  }

  const afterUsage = await fetchUsageAllTime(opts.baseUrl, jar);
  printUsageDelta(beforeUsage, afterUsage);

  console.log(
    overallOk
      ? "\nALL LIVE SMOKE CHECKS PASSED."
      : "\nONE OR MORE LIVE SMOKE CHECKS FAILED."
  );
  process.exit(overallOk ? 0 : 1);
}

main().catch((err) => {
  console.error(`\nFatal error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
