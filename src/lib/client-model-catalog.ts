import type {
  ApiKeyProvider,
  ImageProviderId,
  ProviderDiscoveryResult,
  TextProviderId,
} from "./game/types";

export const DISCOVERED_CATALOG_STORAGE_KEY = "loom_discovered_models_v2";

export function loadCachedDiscoveredCatalog(): Partial<
  Record<ApiKeyProvider, ProviderDiscoveryResult>
> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DISCOVERED_CATALOG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Partial<Record<ApiKeyProvider, ProviderDiscoveryResult>>;
  } catch {
    return {};
  }
}

export function saveCachedDiscoveredCatalog(
  catalog: Partial<Record<ApiKeyProvider, ProviderDiscoveryResult>>
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      DISCOVERED_CATALOG_STORAGE_KEY,
      JSON.stringify(catalog)
    );
  } catch {
    // Ignore storage quota / privacy-mode errors.
  }
}

/**
 * Filters models to the user's curated list when in "curated" mode, while
 * always keeping the currently active model visible so it never disappears.
 */
export function filterCuratedModels<T extends { id: string }>(
  models: T[],
  enabledIds: string[] | undefined,
  activeModelId: string,
  mode: "curated" | "all"
): T[] {
  if (mode === "all" || enabledIds === undefined) return models;
  const allowSet = new Set(enabledIds);
  return models.filter(
    (model) => allowSet.has(model.id) || (activeModelId && model.id === activeModelId)
  );
}

/**
 * Toggles a single model inside the curated list for a provider.
 * When a provider was previously uncurated (`undefined`), checking a model
 * starts an explicit curated list containing only `[modelId]`.
 */
export function toggleCuratedModelId<P extends TextProviderId | ImageProviderId>(
  currentMap: Partial<Record<P, string[]>> | undefined,
  provider: P,
  modelId: string
): Partial<Record<P, string[]>> {
  const existing = currentMap?.[provider];
  let nextList: string[];
  if (existing === undefined) {
    nextList = [modelId];
  } else if (existing.includes(modelId)) {
    nextList = existing.filter((id) => id !== modelId);
  } else {
    nextList = [...existing, modelId];
  }
  return {
    ...(currentMap ?? {}),
    [provider]: nextList,
  };
}

/**
 * Picks the first curated model available for a provider (falling back to the
 * first catalog model when uncurated or empty).
 */
export function pickPreferredModelForProvider(
  allModels: Array<{ id: string }>,
  enabledIds: string[] | undefined
): string {
  if (enabledIds && enabledIds.length > 0) {
    const present = allModels.find((m) => enabledIds.includes(m.id));
    if (present) return present.id;
    return enabledIds[0];
  }
  return allModels[0]?.id ?? "";
}
