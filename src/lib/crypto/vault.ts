import crypto from "node:crypto";
import type { ApiKeyBag, ApiKeyHints, ApiKeyProvider } from "../game/types";

const KEY_PROVIDERS: readonly ApiKeyProvider[] = [
  "google",
  "anthropic",
  "openai",
  "openrouter",
  "custom",
  "fal",
  "runware",
  "elevenlabs",
  "fish",
  "deepinfra",
];

function deriveVaultKey(): Buffer {
  const secret =
    process.env.LOOM_VAULT_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.APP_PASSCODE?.trim() ||
    "loom-local-dev-vault-key-v1";
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      secret,
      "loom-api-key-vault-salt-v1",
      "loom-vault-aes-256-gcm",
      32
    )
  );
}

function sanitizeBag(bag: ApiKeyBag): ApiKeyBag {
  const cleaned: ApiKeyBag = {};
  for (const provider of KEY_PROVIDERS) {
    const val = bag[provider]?.trim();
    if (val) {
      cleaned[provider] = val;
    }
  }
  return cleaned;
}

export function encryptApiKeys(bag: ApiKeyBag): string | null {
  const cleaned = sanitizeBag(bag);
  if (Object.keys(cleaned).length === 0) return null;

  const key = deriveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(cleaned), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptApiKeys(blob: string | null | undefined): ApiKeyBag {
  if (!blob || typeof blob !== "string") return {};
  const parts = blob.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") return {};

  try {
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const ciphertext = Buffer.from(parts[3], "base64");
    if (iv.length !== 12 || tag.length !== 16) return {};

    const key = deriveVaultKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    const parsed = JSON.parse(decrypted.toString("utf8")) as ApiKeyBag;
    if (!parsed || typeof parsed !== "object") return {};
    return sanitizeBag(parsed);
  } catch {
    return {};
  }
}

export function maskApiKey(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length >= 6) {
    return `••••${trimmed.slice(-4)}`;
  }
  return "••••";
}

export function maskApiKeyBag(bag: ApiKeyBag): ApiKeyHints {
  const hints: ApiKeyHints = {};
  for (const provider of KEY_PROVIDERS) {
    const masked = maskApiKey(bag[provider]);
    if (masked) hints[provider] = masked;
  }
  return hints;
}

export function mergeApiKeyBag(
  existing: ApiKeyBag,
  setKeys?: ApiKeyBag,
  clearKeys?: ApiKeyProvider[]
): ApiKeyBag {
  const merged: ApiKeyBag = { ...sanitizeBag(existing) };
  if (clearKeys) {
    for (const provider of clearKeys) {
      delete merged[provider];
    }
  }
  if (setKeys) {
    for (const provider of KEY_PROVIDERS) {
      const val = setKeys[provider]?.trim();
      if (val) {
        merged[provider] = val;
      }
    }
  }
  return merged;
}
