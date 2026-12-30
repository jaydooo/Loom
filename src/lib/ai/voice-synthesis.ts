import crypto from "node:crypto";
import { getVoiceProviderMeta } from "../game/model-catalog";
import type { VoiceProviderId } from "../game/types";
import {
  getCustomOpenAIApiKey,
  getCustomVoiceBaseUrl,
  getDeepInfraApiKey,
  getElevenLabsApiKey,
  getFishAudioApiKey,
  getGoogleApiKey,
} from "./providers";
import { compileTextForVoiceProvider } from "./voice-markup";

const VOICE_TIMEOUT_MS = 25_000;
const FISH_FREE_PRIMARY_TIMEOUT_MS = 10_000;

async function requestFishTts(
  key: string,
  effectiveModel: string,
  voiceId: string,
  rawText: string,
  timeoutMs: number
): Promise<{ bytes: Buffer; contentType: string; ext: string }> {
  const compiledText = compileTextForVoiceProvider({
    text: rawText,
    provider: "fish",
    model: effectiveModel,
  });
  const res = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      model: effectiveModel,
    },
    body: JSON.stringify({
      text: compiledText,
      format: "mp3",
      ...(voiceId ? { reference_id: voiceId } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const upstream = await readUpstreamError(res, key);
    let detail = upstream;
    if (res.status === 429 && /-free\b/i.test(effectiveModel)) {
      detail +=
        " (Fish Audio free-tier fair-use rate limit — wait a moment or switch model to s3-pro)";
    } else if (res.status === 401 || res.status === 403) {
      detail += " (Check your FISH_AUDIO_API_KEY in Settings)";
    }
    const err = new Error(`Fish Audio TTS failed: ${detail}`) as Error & {
      statusCode?: number;
    };
    err.statusCode = res.status;
    throw err;
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0) {
    throw new Error("Fish Audio TTS returned empty audio.");
  }
  return { bytes, ...detectAudioMimeAndExt(bytes, res.headers.get("content-type")) };
}

function isTransientFishError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = (err as { statusCode?: number }).statusCode;
  if (status === 401 || status === 403) return false;
  if (status === 429 || (typeof status === "number" && status >= 500)) {
    return true;
  }
  if (typeof status === "number") return false;
  return (
    err.name === "TimeoutError" ||
    err.name === "AbortError" ||
    err.name === "TypeError" ||
    /\b(timeout|aborted|fetch failed|network|econnreset|etimedout)\b/i.test(
      err.message
    )
  );
}

function redactSecret(message: string, secret?: string): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 4) return message;
  return message.split(trimmed).join("[redacted]");
}

function stableHash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hasRiffWavHeader(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  );
}

function hasMp3Header(buf: Buffer): boolean {
  if (buf.length >= 3 && buf.subarray(0, 3).toString("ascii") === "ID3") {
    return true;
  }
  return buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

export function wrapPcmAsWav(
  pcmBytes: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Buffer {
  if (hasRiffWavHeader(pcmBytes) || hasMp3Header(pcmBytes)) {
    return pcmBytes;
  }
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmBytes.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmBytes.length, 40);
  return Buffer.concat([header, pcmBytes]);
}

export function buildAudioCacheKey(input: {
  nodeId: string;
  beatKey: string;
  provider: VoiceProviderId;
  model: string;
  voiceId: string;
  text: string;
}): string {
  const payload = JSON.stringify([
    "v2",
    input.nodeId,
    input.beatKey,
    input.provider,
    input.model,
    input.voiceId,
    input.text,
  ]);
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

export function resolveVoiceIdForRole(params: {
  provider: Exclude<VoiceProviderId, "off">;
  model?: string;
  narratorVoiceId?: string;
  innerVoicesUseNarrator: boolean;
  speakerType: "narration" | "dialogue" | "voice";
  speakerId?: string;
  characterVoiceId?: string;
  availableVoices?: Array<{ id: string }>;
}): string {
  const meta = getVoiceProviderMeta(params.provider);
  let roster =
    params.availableVoices && params.availableVoices.length > 0
      ? params.availableVoices.map((v) => v.id)
      : meta.voices.map((v) => v.id);

  if (params.provider === "deepinfra" && params.model) {
    const lowerModel = params.model.toLowerCase();
    if (lowerModel.includes("qwen3-tts")) {
      const qwenPool = roster.filter((id) =>
        /^(ryan|vivian|serena|uncle_fu|dylan|eric|aiden|ono_anna|sohee)$/i.test(id)
      );
      if (qwenPool.length > 0) roster = qwenPool;
    } else if (lowerModel.includes("kokoro")) {
      const kokoroPool = roster.filter((id) => /^(am|af|bm|bf)_/i.test(id));
      if (kokoroPool.length > 0) roster = kokoroPool;
    }
  }

  const narrator =
    params.narratorVoiceId?.trim() ||
    roster[0] ||
    meta.voices[0]?.id ||
    "";

  if (params.speakerType === "narration") {
    return narrator;
  }

  if (params.speakerType === "voice" && params.innerVoicesUseNarrator) {
    return narrator;
  }

  if (params.speakerType === "dialogue" && params.characterVoiceId?.trim()) {
    return params.characterVoiceId.trim();
  }

  const nonNarratorPool = roster.filter((id) => id && id !== narrator);
  if (nonNarratorPool.length === 0) {
    return narrator;
  }

  const hashKey = `${params.speakerType}:${params.speakerId || "unknown"}`;
  return nonNarratorPool[stableHash(hashKey) % nonNarratorPool.length];
}

function detectAudioMimeAndExt(
  bytes: Buffer,
  contentTypeHeader: string | null
): { contentType: string; ext: string } {
  const header = (contentTypeHeader ?? "").split(";")[0].trim().toLowerCase();
  if (header === "audio/wav" || header === "audio/x-wav" || hasRiffWavHeader(bytes)) {
    return { contentType: "audio/wav", ext: "wav" };
  }
  if (header === "audio/ogg") {
    return { contentType: "audio/ogg", ext: "ogg" };
  }
  if (header === "audio/webm") {
    return { contentType: "audio/webm", ext: "webm" };
  }
  return { contentType: "audio/mpeg", ext: "mp3" };
}

async function readUpstreamError(res: Response, secret?: string): Promise<string> {
  const rawText = await res.text().catch(() => "");
  let detail = `HTTP ${res.status}`;
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText) as {
        error?: { message?: string } | string;
        detail?: { message?: string } | string;
        message?: string;
      };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        detail = parsed.detail.trim();
      } else if (
        parsed.detail &&
        typeof parsed.detail === "object" &&
        typeof parsed.detail.message === "string"
      ) {
        detail = parsed.detail.message.trim();
      } else if (typeof parsed.error === "string" && parsed.error.trim()) {
        detail = parsed.error.trim();
      } else if (
        parsed.error &&
        typeof parsed.error === "object" &&
        typeof parsed.error.message === "string"
      ) {
        detail = parsed.error.message.trim();
      } else if (typeof parsed.message === "string" && parsed.message.trim()) {
        detail = parsed.message.trim();
      }
    } catch {
      detail = rawText.slice(0, 220).trim() || detail;
    }
  }
  return redactSecret(detail, secret);
}

export async function synthesizeSpeech(params: {
  provider: Exclude<VoiceProviderId, "off">;
  model: string;
  voiceId: string;
  text: string;
  apiKey?: string;
  customBaseUrl?: string;
  styleHint?: string;
}): Promise<{
  bytes: Buffer;
  contentType: string;
  ext: string;
  modelUsed: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}> {
  const { provider, text } = params;
  const meta = getVoiceProviderMeta(provider);
  const model = params.model.trim() || meta.models[0]?.id || "";
  const voiceId = params.voiceId.trim();

  if (provider === "elevenlabs") {
    const key = getElevenLabsApiKey(params.apiKey);
    const effectiveVoice = voiceId || "JBFqnCBsd6RMkjVDRZzb";
    const effectiveModel = model || "eleven_flash_v2_5";
    const compiledText = compileTextForVoiceProvider({
      text,
      provider: "elevenlabs",
      model: effectiveModel,
    });
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(effectiveVoice)}`,
      {
        method: "POST",
        headers: {
          "xi-api-key": key,
          Accept: "audio/mpeg",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: compiledText,
          model_id: effectiveModel,
        }),
        signal: AbortSignal.timeout(VOICE_TIMEOUT_MS),
      }
    );
    if (!res.ok) {
      throw new Error(`ElevenLabs TTS failed: ${await readUpstreamError(res, key)}`);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    return {
      bytes,
      contentType: "audio/mpeg",
      ext: "mp3",
      modelUsed: effectiveModel,
    };
  }

  if (provider === "fish") {
    const key = getFishAudioApiKey(params.apiKey);
    const effectiveModel = model || "s3-pro-free";
    if (effectiveModel === "s3-pro-free") {
      try {
        const audio = await requestFishTts(
          key,
          "s3-pro-free",
          voiceId,
          text,
          FISH_FREE_PRIMARY_TIMEOUT_MS
        );
        return { ...audio, modelUsed: "s3-pro-free" };
      } catch (err) {
        if (!isTransientFishError(err)) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          "[voice] Fish s3-pro-free failed/timed out; falling back to free s2.1-pro-free:",
          msg
        );
        const fallbackAudio = await requestFishTts(
          key,
          "s2.1-pro-free",
          voiceId,
          text,
          VOICE_TIMEOUT_MS
        );
        return { ...fallbackAudio, modelUsed: "s2.1-pro-free" };
      }
    }
    const audio = await requestFishTts(
      key,
      effectiveModel,
      voiceId,
      text,
      VOICE_TIMEOUT_MS
    );
    return { ...audio, modelUsed: effectiveModel };
  }

  if (provider === "google") {
    const key = getGoogleApiKey(params.apiKey);
    const effectiveModel = model || "gemini-3.8-flash-tts";
    const compiledText = compileTextForVoiceProvider({
      text,
      provider: "google",
      model: effectiveModel,
    });
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(effectiveModel)}:generateContent`,
      {
        method: "POST",
        headers: {
          "x-goog-api-key": key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: compiledText }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voiceId || "Charon",
                },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(VOICE_TIMEOUT_MS),
      }
    );

    if (!res.ok) {
      throw new Error(`Google Gemini TTS failed: ${await readUpstreamError(res, key)}`);
    }

    const payload = (await res.json().catch(() => null)) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { data?: string; mimeType?: string };
          }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    } | null;

    const part = payload?.candidates?.[0]?.content?.parts?.find(
      (p) => typeof p.inlineData?.data === "string" && p.inlineData.data.length > 0
    );
    if (!part?.inlineData?.data) {
      throw new Error("Google Gemini TTS did not return audio data (check moderation or voice name).");
    }

    const rawBytes = Buffer.from(part.inlineData.data, "base64");
    const mime = (part.inlineData.mimeType ?? "").toLowerCase();
    const rateMatch = mime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    const wavBytes =
      mime.includes("l16") || mime.includes("pcm") || !hasRiffWavHeader(rawBytes)
        ? wrapPcmAsWav(rawBytes, sampleRate, 1, 16)
        : rawBytes;
    const usageMeta = payload?.usageMetadata;
    const usage =
      typeof usageMeta?.promptTokenCount === "number" ||
      typeof usageMeta?.candidatesTokenCount === "number"
        ? {
            inputTokens: usageMeta?.promptTokenCount,
            outputTokens: usageMeta?.candidatesTokenCount,
          }
        : undefined;
    return {
      bytes: wavBytes,
      contentType: "audio/wav",
      ext: "wav",
      modelUsed: effectiveModel,
      ...(usage ? { usage } : {}),
    };
  }

  if (provider === "deepinfra") {
    const key = getDeepInfraApiKey(params.apiKey);
    const effectiveModel = model || "hexgrad/Kokoro-82M";
    const compiledText = compileTextForVoiceProvider({
      text,
      provider: "deepinfra",
      model: effectiveModel,
    });
    const res = await fetch("https://api.deepinfra.com/v1/openai/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: effectiveModel,
        input: compiledText,
        ...(voiceId ? { voice: voiceId } : {}),
        response_format: "mp3",
      }),
      signal: AbortSignal.timeout(VOICE_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`DeepInfra TTS failed: ${await readUpstreamError(res, key)}`);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    const detected = detectAudioMimeAndExt(bytes, res.headers.get("content-type"));
    return { bytes, ...detected, modelUsed: effectiveModel };
  }

  // Custom OpenAI-compatible /audio/speech endpoint
  const baseUrl = getCustomVoiceBaseUrl(params.customBaseUrl);
  const key = getCustomOpenAIApiKey(params.apiKey, baseUrl);
  const effectiveModel = model || "kokoro";
  const compiledText = compileTextForVoiceProvider({
    text,
    provider: "custom",
    model: effectiveModel,
  });
  const res = await fetch(`${baseUrl}/audio/speech`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: effectiveModel,
      input: compiledText,
      ...(voiceId ? { voice: voiceId } : {}),
      response_format: "mp3",
    }),
    signal: AbortSignal.timeout(VOICE_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Custom TTS failed: ${await readUpstreamError(res, key)}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  const detected = detectAudioMimeAndExt(bytes, res.headers.get("content-type"));
  return { bytes, ...detected, modelUsed: effectiveModel };
}
