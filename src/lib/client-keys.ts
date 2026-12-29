import type {
  ApiKeyBag,
  ImageProviderId,
  TextProviderId,
  VoiceProviderId,
} from "./game/types";

const STORAGE_KEY = "loom_api_keys_v1";

export function loadStoredApiKeys(): ApiKeyBag {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as ApiKeyBag;
  } catch {
    return {};
  }
}

export function saveStoredApiKeys(keys: ApiKeyBag): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

export function buildProviderKeyHeaders(
  textProvider?: TextProviderId,
  imageProvider?: ImageProviderId
): Record<string, string> {
  const keys = loadStoredApiKeys();
  const headers: Record<string, string> = {};
  if (textProvider && textProvider !== "mock" && keys[textProvider]) {
    headers["x-loom-text-key"] = keys[textProvider] as string;
  }
  if (imageProvider && imageProvider !== "mock" && keys[imageProvider]) {
    headers["x-loom-image-key"] = keys[imageProvider] as string;
  }
  return headers;
}

export function buildVoiceKeyHeader(
  voiceProvider?: VoiceProviderId
): Record<string, string> {
  if (!voiceProvider || voiceProvider === "off") return {};
  const keys = loadStoredApiKeys();
  const value = keys[voiceProvider]?.trim();
  if (!value) return {};
  return { "x-loom-voice-key": value };
}
