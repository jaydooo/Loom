#!/usr/bin/env node
/**
 * Live end-to-end HTTP smoke harness for Loom.
 * Runs the real 7-step story pipeline against a local server or Vercel Preview/Production URL,
 * supports optional Fish Audio s3-pro-free voice & live art checks, and deletes temporary
 * test stories automatically unless --keep-story is passed.
 *
 * Usage:
 *   npm run test:live
 *   npm run test:live -- --providers mock
 *   npm run test:live -- --providers custom,google --base-url https://your-preview.vercel.app
 *   npm run test:live -- --model custom=deepseek-v4.1-flash-abliterated --with-voice --with-art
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

const ENV_KEY_NAMES = {
  custom: ["CUSTOM_OPENAI_API_KEY", "REFUSELESS_API_KEY"],
  google: ["GOOGLE_GENERATIVE_AI_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  runware: ["RUNWARE_API_KEY"],
  fish: ["FISH_AUDIO_API_KEY"],
};

const LIVE_TEXT_PROVIDERS = [
  "custom",
  "google",
  "openrouter",
  "openai",
  "anthropic",
  "runware",
];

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
    customBaseUrl:
      process.env.CUSTOM_OPENAI_BASE_URL?.trim() ||
      "https://api.refuseless.com/v1",
    withArt: false,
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
    } else if (arg === "--with-art") {
      opts.withArt = true;
    } else if (arg === "--with-voice") {
      opts.withVoice = true;
    } else if (arg === "--keep-story") {
      opts.keepStory = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: npm run test:live -- [options]
  --base-url <url>           Target Loom server (default: http://127.0.0.1:3000)
  --providers <csv|auto>     Providers to test (default: auto; accepts mock,custom,google,openrouter,openai,anthropic,runware)
  --model <provider>=<id>    Override model ID for a provider (repeatable)
  --custom-base-url <url>    Override custom OpenAI-compatible base URL
  --with-art                 Also run a live preview-art check
  --with-voice               Also run Fish Audio s3-pro-free preview check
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

function formatDuration(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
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

function buildClientError(res, json, text) {
  if (json && typeof json.error === "string" && json.error.trim()) {
    return `HTTP ${res.status} — ${json.error.trim()}`;
  }
  const snippet = (text || "").replace(/\s+/g, " ").trim().slice(0, 180);
  return `HTTP ${res.status}${snippet ? ` — ${snippet}` : ""}`;
}

function makeModelConfig(provider, opts) {
  return {
    textProvider: provider,
    textModel: opts.models[provider] || DEFAULT_MODELS[provider] || "",
    ...(provider === "custom" ? { customBaseUrl: opts.customBaseUrl } : {}),
    imageProvider: "mock",
    imageModel: "loom-oil-demo-v1",
    presentationMode: "framed-card",
    dialogueLayout: "disco-tape",
    visualTheme: "disco-noir",
    enableInnerVoices: true,
    enableSkillChecks: true,
    stepReveal: true,
    showLookaheadPips: true,
    mockLatencyMs: 120,
    enableVoiceNarration: false,
    voiceProvider: "off",
    voiceModel: "",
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

async function runProviderPipeline(baseUrl, jar, provider, opts) {
  const modelConfig = makeModelConfig(provider, opts);
  const envKey = provider !== "mock" ? getEnvKeyForProvider(provider) : undefined;
  const keyHeaders = envKey ? { "x-loom-text-key": envKey } : {};
  console.log(`\n▶ Provider: ${provider} / ${modelConfig.textModel}`);

  let selectedSeed = null;
  let selectedVibe = null;
  let selectedChar = null;
  let patchedBlueprint = null;
  let createdStoryId = null;
  let rootNode = null;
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
          headers: keyHeaders,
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
          headers: keyHeaders,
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
          headers: keyHeaders,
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
          headers: keyHeaders,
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

    // 05 create-story
    const s5 = await runStep("05 create-story", async () => {
      const { res, json, text } = await fetchJson(baseUrl, jar, "/api/stories", {
        method: "POST",
        headers: keyHeaders,
        body: JSON.stringify({
          title: selectedSeed.title,
          genre: selectedSeed.genre,
          premise: selectedSeed.pitch,
          artStyle: selectedVibe?.artStyle || selectedSeed.artStyle,
          openingHook: patchedBlueprint.openingHook,
          toneDials: patchedBlueprint.toneDials || selectedSeed.toneDials,
          castMode: "gm-auto",
          modelConfig,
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
      createdStoryId = story.id;
      rootNode = story.nodes?.[story.rootNodeId];
      if (!rootNode?.narration || !Array.isArray(rootNode.choices) || rootNode.choices.length < 2) {
        throw new Error("Root node missing narration or at least 2 choices.");
      }
      return `${story.id} (${rootNode.choices.length} choices, ${(story.voices || []).length} voices)`;
    });
    if (!s5.ok) return false;

    // 06 prefetch-turn2
    const s6 = await runStep("06 prefetch-turn2", async () => {
      const choiceId = rootNode.choices[0].id;
      const { res, json, text } = await fetchJson(
        baseUrl,
        jar,
        `/api/stories/${createdStoryId}/prefetch`,
        {
          method: "POST",
          headers: keyHeaders,
          body: JSON.stringify({
            parentNodeId: rootNode.id,
            choiceId,
            modelConfig,
          }),
        }
      );
      if (!res.ok) throw new Error(buildClientError(res, json, text));
      const node = json?.node;
      if (!node?.narration || !Array.isArray(node.choices) || node.choices.length < 2) {
        throw new Error("Turn 2 node missing narration or choices.");
      }
      if (node.depth !== 1) {
        throw new Error(`Expected depth 1, received ${node.depth}.`);
      }
      return `depth ${node.depth} ("${node.sceneTitle}", ${node.choices.length} choices)`;
    });
    if (!s6.ok) allOk = false;
  } finally {
    if (createdStoryId && !opts.keepStory) {
      const s7 = await runStep("07 cleanup", async () => {
        const { res, json, text } = await fetchJson(
          baseUrl,
          jar,
          `/api/stories/${createdStoryId}`,
          { method: "DELETE" }
        );
        if (!res.ok) throw new Error(buildClientError(res, json, text));
        return `deleted ${createdStoryId}`;
      });
      if (!s7.ok) allOk = false;
    }
  }

  return allOk;
}

async function runOptionalArtCheck(baseUrl, jar, status) {
  const imageCandidates = ["runware", "google", "openrouter", "openai", "fal"];
  const picked = imageCandidates.find(
    (p) =>
      Boolean(getEnvKeyForProvider(p)) ||
      Boolean(status.configuredProviders?.[p]) ||
      Boolean(status.profileKeys?.[p])
  );
  if (!picked) {
    console.log("\n▶ Art preview: skipped (no live image provider key detected)");
    return true;
  }
  const modelMap = {
    runware: "google:4@1",
    google: "gemini-3.1-flash-image-preview",
    openrouter: "google/gemini-2.5-flash-image",
    openai: "gpt-image-1",
    fal: "fal-ai/flux/schnell",
  };
  const envKey = getEnvKeyForProvider(picked);
  console.log(`\n▶ Art preview: ${picked} / ${modelMap[picked]}`);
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
            ...makeModelConfig("mock", { models: DEFAULT_MODELS }),
            imageProvider: picked,
            imageModel: modelMap[picked],
          },
        }),
      }
    );
    if (!res.ok) throw new Error(buildClientError(res, json, text));
    if (!json?.url) throw new Error("Missing image url.");
    return "image returned";
  });
  return result.ok;
}

async function runOptionalVoiceCheck(baseUrl, jar) {
  const envKey = getEnvKeyForProvider("fish");
  console.log("\n▶ Voice preview: fish / s3-pro-free ($0 dev tier)");
  const result = await runStep("voice-preview", async () => {
    const res = await fetch(`${baseUrl}/api/voice/preview`, {
      method: "POST",
      headers: buildBaseHeaders(jar, {
        "Content-Type": "application/json",
        ...(envKey ? { "x-loom-voice-key": envKey } : {}),
      }),
      body: JSON.stringify({
        voiceProvider: "fish",
        voiceModel: "s3-pro-free",
        voiceId: "",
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

async function main() {
  loadDotEnvLocal();
  const opts = parseArgs(process.argv.slice(2));
  const jar = buildCookieJar();

  console.log(`Loom Live Smoke Harness -> ${opts.baseUrl}`);
  const status = await ensureAuth(opts.baseUrl, jar);

  let targetProviders;
  if (opts.providers === "auto") {
    targetProviders = LIVE_TEXT_PROVIDERS.filter(
      (p) =>
        Boolean(getEnvKeyForProvider(p)) ||
        Boolean(status.configuredProviders?.[p]) ||
        Boolean(status.profileKeys?.[p])
    );
    if (targetProviders.length === 0) {
      console.error(
        "\nNo live text provider keys detected under --providers auto."
      );
      console.error(
        "Either run with --providers mock, add keys to .env.local (e.g. GOOGLE_GENERATIVE_AI_API_KEY / CUSTOM_OPENAI_API_KEY), or set LOOM_TEST_EMAIL + LOOM_TEST_PASSWORD against a cloud deployment."
      );
      process.exit(1);
    }
  } else {
    targetProviders = opts.providers
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  let overallOk = true;
  for (const provider of targetProviders) {
    const ok = await runProviderPipeline(opts.baseUrl, jar, provider, opts);
    if (!ok) overallOk = false;
  }

  if (opts.withArt) {
    const artOk = await runOptionalArtCheck(opts.baseUrl, jar, status);
    if (!artOk) overallOk = false;
  }

  const hasFishKey =
    Boolean(getEnvKeyForProvider("fish")) ||
    Boolean(status.configuredProviders?.fish) ||
    Boolean(status.profileKeys?.fish);
  const usingLiveText = targetProviders.some((p) => p !== "mock");
  if (opts.withVoice || (usingLiveText && hasFishKey)) {
    const voiceOk = await runOptionalVoiceCheck(opts.baseUrl, jar);
    if (!voiceOk) overallOk = false;
  }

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
