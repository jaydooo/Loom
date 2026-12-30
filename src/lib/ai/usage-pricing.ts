import type {
  UsageBucketSummary,
  UsageCostSource,
  UsageEventRecord,
  UsageKind,
  UsageModelBreakdown,
  UsageStoryBreakdown,
  UsageSummaryResponse,
} from "../game/types";

function nonNeg(value: number | undefined | null): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function getTextRatesPerMillion(model: string): {
  input: number;
  output: number;
  cachedInput: number;
} {
  const m = model.toLowerCase();
  if (m.includes("3.5-flash-lite")) {
    return { input: 0.3, output: 2.5, cachedInput: 0.03 };
  }
  if (m.includes("3.1-flash-lite")) {
    return { input: 0.25, output: 1.5, cachedInput: 0.025 };
  }
  if (m.includes("flash-lite")) {
    return { input: 0.1, output: 0.4, cachedInput: 0.01 };
  }
  if (m.includes("gemini-3.8-flash") || m.includes("gemini")) {
    return { input: 0.75, output: 3.75, cachedInput: 0.075 };
  }
  if (m.includes("haiku")) {
    return { input: 0.1, output: 0.5, cachedInput: 0.01 };
  }
  if (m.includes("sonnet")) {
    return { input: 2.0, output: 10.0, cachedInput: 0.1 };
  }
  if (m.includes("opus")) {
    return { input: 15.0, output: 75.0, cachedInput: 1.5 };
  }
  if (m.includes("luna")) {
    return { input: 0.1, output: 0.5, cachedInput: 0.01 };
  }
  if (m.includes("sol")) {
    return { input: 4.0, output: 15.0, cachedInput: 0.4 };
  }
  if (m.includes("astra")) {
    return { input: 10.0, output: 50.0, cachedInput: 1.0 };
  }
  if (m.includes("deepseek")) {
    return { input: 0.225, output: 0.9, cachedInput: 0.0045 };
  }
  if (m.includes("glm")) {
    return { input: 0.5, output: 2.0, cachedInput: 0.05 };
  }
  return { input: 0.5, output: 2.0, cachedInput: 0.05 };
}

export function estimateTextCostUsd(input: {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  exactCostUsd?: number;
}): { costUsd: number; costSource: UsageCostSource } {
  if (input.provider === "mock") {
    return { costUsd: 0, costSource: "free" };
  }
  if (
    typeof input.exactCostUsd === "number" &&
    Number.isFinite(input.exactCostUsd) &&
    input.exactCostUsd >= 0
  ) {
    return { costUsd: input.exactCostUsd, costSource: "exact" };
  }

  const totalIn = nonNeg(input.inputTokens);
  const cached = Math.min(nonNeg(input.cachedInputTokens), totalIn);
  const uncached = Math.max(0, totalIn - cached);
  const out = nonNeg(input.outputTokens);
  const rates = getTextRatesPerMillion(input.model);
  const costUsd =
    (uncached * rates.input +
      cached * rates.cachedInput +
      out * rates.output) /
    1_000_000;

  return { costUsd, costSource: "estimated" };
}

export function estimateImageCostUsd(input: {
  provider: string;
  model: string;
  images: number;
  outputTokens?: number;
  exactCostUsd?: number;
}): { costUsd: number; costSource: UsageCostSource } {
  if (input.provider === "mock") {
    return { costUsd: 0, costSource: "free" };
  }
  if (
    typeof input.exactCostUsd === "number" &&
    Number.isFinite(input.exactCostUsd) &&
    input.exactCostUsd >= 0
  ) {
    return { costUsd: input.exactCostUsd, costSource: "exact" };
  }

  const count = nonNeg(input.images) || 1;
  const m = input.model.toLowerCase();
  const outTokens = nonNeg(input.outputTokens);

  if (m.includes("muse")) {
    return { costUsd: 0.01 * count, costSource: "estimated" };
  }
  if (m.includes("3.1-flash-lite-image")) {
    if (outTokens > 0) {
      return {
        costUsd: (outTokens * 30) / 1_000_000,
        costSource: "estimated",
      };
    }
    return { costUsd: 0.034 * count, costSource: "estimated" };
  }
  if (m.includes("2.5-flash-image")) {
    if (outTokens > 0) {
      return {
        costUsd: (outTokens * 30) / 1_000_000,
        costSource: "estimated",
      };
    }
    return { costUsd: 0.039 * count, costSource: "estimated" };
  }
  if (m.includes("3-pro-image")) {
    if (outTokens > 0) {
      return {
        costUsd: (outTokens * 120) / 1_000_000,
        costSource: "estimated",
      };
    }
    return { costUsd: 0.134 * count, costSource: "estimated" };
  }
  if (m.includes("3.1-flash-image")) {
    if (outTokens > 0) {
      return {
        costUsd: (outTokens * 60) / 1_000_000,
        costSource: "estimated",
      };
    }
    return { costUsd: 0.067 * count, costSource: "estimated" };
  }
  if (m.includes("nano-banana") || m.includes("imagen")) {
    if (outTokens > 0) {
      return {
        costUsd: (outTokens * 30) / 1_000_000,
        costSource: "estimated",
      };
    }
    return { costUsd: 0.0336 * count, costSource: "estimated" };
  }
  if (m.includes("gpt-image")) {
    return { costUsd: 0.035 * count, costSource: "estimated" };
  }
  if (m.includes("klein")) {
    return { costUsd: 0.01 * count, costSource: "estimated" };
  }
  if (m.includes("flux") || m.includes("seedream") || m.includes("qwen-image")) {
    return { costUsd: 0.04 * count, costSource: "estimated" };
  }
  return { costUsd: 0.03 * count, costSource: "estimated" };
}

export function estimateVoiceCostUsd(input: {
  provider: string;
  model: string;
  characters: number;
  inputTokens?: number;
  outputTokens?: number;
  cached?: boolean;
}): { costUsd: number; costSource: UsageCostSource } {
  if (input.cached || input.provider === "off") {
    return { costUsd: 0, costSource: "free" };
  }

  const chars = nonNeg(input.characters);
  const inTokens = nonNeg(input.inputTokens);
  const outTokens = nonNeg(input.outputTokens);
  const m = input.model.toLowerCase();

  if (input.provider === "google") {
    if (outTokens > 0) {
      const outRate = m.includes("lite") ? 6.0 : 9.0;
      const costUsd = (inTokens * 0.5 + outTokens * outRate) / 1_000_000;
      return { costUsd, costSource: "estimated" };
    }
    return { costUsd: (chars * 12.6) / 1_000_000, costSource: "estimated" };
  }
  if (input.provider === "elevenlabs") {
    const rate = /(flash|turbo)/i.test(m) ? 40 : 80;
    return { costUsd: (chars * rate) / 1_000_000, costSource: "estimated" };
  }
  if (input.provider === "fish") {
    if (/-free\b/i.test(m)) {
      return { costUsd: 0, costSource: "free" };
    }
    const rate = /drama/i.test(m) ? 50 : 15;
    return { costUsd: (chars * rate) / 1_000_000, costSource: "estimated" };
  }
  if (input.provider === "deepinfra") {
    const rate = /qwen/i.test(m) ? 10 : 1;
    return { costUsd: (chars * rate) / 1_000_000, costSource: "estimated" };
  }
  return { costUsd: chars / 1_000_000, costSource: "estimated" };
}

function createEmptyBucket(): UsageBucketSummary {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedInputTokens: 0,
    reasoningTokens: 0,
    characters: 0,
    images: 0,
    costUsd: 0,
    exactCostUsd: 0,
    estimatedCostUsd: 0,
  };
}

function addEventToBucket(
  bucket: UsageBucketSummary,
  event: UsageEventRecord
): void {
  bucket.calls += 1;
  bucket.inputTokens += nonNeg(event.inputTokens);
  bucket.outputTokens += nonNeg(event.outputTokens);
  bucket.cachedInputTokens += nonNeg(event.cachedInputTokens);
  bucket.reasoningTokens += nonNeg(event.reasoningTokens);
  bucket.characters += nonNeg(event.characters);
  bucket.images += nonNeg(event.images);
  const cost = nonNeg(event.costUsd);
  bucket.costUsd += cost;
  if (event.costSource === "exact") {
    bucket.exactCostUsd += cost;
  } else if (event.costSource === "estimated") {
    bucket.estimatedCostUsd += cost;
  }
}

export function summarizeUsageEvents(
  events: UsageEventRecord[],
  storyTitles: Record<string, string>,
  filterStoryId?: string,
  now = new Date()
): UsageSummaryResponse {
  const todayPrefix = now.toISOString().slice(0, 10);
  const monthPrefix = now.toISOString().slice(0, 7);

  const today = createEmptyBucket();
  const thisMonth = createEmptyBucket();
  const allTime = createEmptyBucket();
  const byKind: Record<UsageKind, UsageBucketSummary> = {
    text: createEmptyBucket(),
    image: createEmptyBucket(),
    voice: createEmptyBucket(),
  };

  const modelMap = new Map<string, UsageModelBreakdown>();
  const storyMap = new Map<string, UsageStoryBreakdown>();
  const storyTotal = filterStoryId ? createEmptyBucket() : undefined;

  const sorted = [...events].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );

  for (const event of sorted) {
    if (filterStoryId && event.storyId === filterStoryId && storyTotal) {
      addEventToBucket(storyTotal, event);
    }

    addEventToBucket(allTime, event);
    if (event.createdAt.startsWith(monthPrefix)) {
      addEventToBucket(thisMonth, event);
    }
    if (event.createdAt.startsWith(todayPrefix)) {
      addEventToBucket(today, event);
    }

    if (event.kind in byKind) {
      addEventToBucket(byKind[event.kind], event);
    }

    const modelKey = `${event.kind}::${event.provider}::${event.model}`;
    let modelBucket = modelMap.get(modelKey);
    if (!modelBucket) {
      modelBucket = {
        ...createEmptyBucket(),
        kind: event.kind,
        provider: event.provider,
        model: event.model || "default",
      };
      modelMap.set(modelKey, modelBucket);
    }
    addEventToBucket(modelBucket, event);

    if (event.storyId) {
      let storyBucket = storyMap.get(event.storyId);
      if (!storyBucket) {
        storyBucket = {
          ...createEmptyBucket(),
          storyId: event.storyId,
          storyTitle: storyTitles[event.storyId] || event.storyId,
        };
        storyMap.set(event.storyId, storyBucket);
      }
      addEventToBucket(storyBucket, event);
    }
  }

  return {
    today,
    thisMonth,
    allTime,
    byKind,
    byModel: Array.from(modelMap.values()).sort((a, b) => b.costUsd - a.costUsd),
    byStory: Array.from(storyMap.values()).sort((a, b) => b.costUsd - a.costUsd),
    recent: sorted.slice(0, 20),
    ...(storyTotal ? { storyTotal } : {}),
  };
}
