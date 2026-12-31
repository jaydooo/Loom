import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { APICallError, RetryError, type LanguageModel } from "ai";
import {
  buildTextProviderOptions,
  getLookaheadConcurrencyForConfig,
  getReasoningEffortOptionsForModel,
  isRefuselessBaseUrl,
  isUnsupportedReasoningParamError,
  normalizeReasoningEffortForModel,
  refuselessSupportsOff,
  resolveMaxOutputTokensForEffort,
} from "@/lib/ai/reasoning-options";
import {
  createProviderAwareFetch,
  detectCloudflareChallenge,
  formatProviderError,
  formatUpstreamHttpError,
  mapUpstreamErrorCodeToStatus,
  toProviderApiErrorResponse,
} from "@/lib/ai/provider-errors";
import {
  classifyOpenAICompatibleModels,
  discoverProviderModels,
  mergeWithPresets,
} from "@/lib/ai/model-discovery";
import { resolveTextModel } from "@/lib/ai/providers";
import { generateStructuredWithFallback } from "@/lib/ai/story-generator";

function makeFakeModel(
  handler: (callIndex: number, options: Record<string, unknown>) => Promise<{
    content: Array<{ type: "text"; text: string }>;
    finishReason: { unified: "stop" | "length" | "error"; raw?: string };
    usage?: {
      inputTokens: { total: number; noCache: number; cacheRead: number; cacheWrite: number };
      outputTokens: { total: number; text: number; reasoning: number };
    };
    providerMetadata?: Record<string, Record<string, unknown>>;
    warnings: [];
  }>
): { model: LanguageModel; calls: Array<Record<string, unknown>> } {
  const calls: Array<Record<string, unknown>> = [];
  let idx = 0;
  const fake = {
    specificationVersion: "v4",
    provider: "custom.chat",
    modelId: "deepseek-v4.1-flash-abliterated",
    supportedUrls: {},
    doGenerate: async (options: Record<string, unknown>) => {
      calls.push(options);
      const current = idx++;
      return handler(current, options);
    },
    doStream: async () => {
      throw new Error("Streaming not implemented in fake model");
    },
  };
  return { model: fake as unknown as LanguageModel, calls };
}

const DEFAULT_USAGE = {
  inputTokens: { total: 100, noCache: 80, cacheRead: 20, cacheWrite: 0 },
  outputTokens: { total: 50, text: 40, reasoning: 10 },
};

describe("Sprint 3.5 — Reasoning Effort & Payload Mapping", () => {
  it("enforces Refuseless reasoning enum (off/low/high/max) and model-specific off support", () => {
    assert.equal(isRefuselessBaseUrl(undefined), true);
    assert.equal(isRefuselessBaseUrl("https://api.refuseless.com/v1"), true);
    assert.equal(isRefuselessBaseUrl("https://api.deepseek.com/v1"), false);

    // DeepSeek V4.1 & Gemma Storyteller support off
    assert.equal(refuselessSupportsOff("deepseek-v4.1-flash-abliterated"), true);
    assert.equal(refuselessSupportsOff("gemma-4-26b-storyteller"), true);
    assert.deepEqual(
      getReasoningEffortOptionsForModel("custom", "deepseek-v4.1-flash-abliterated", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }).levels,
      ["default", "none", "low", "high", "max"]
    );

    // GLM & Kimi cannot disable thinking
    assert.equal(refuselessSupportsOff("glm-5.3-abliterated"), false);
    assert.equal(refuselessSupportsOff("kimi-k3.1-pro-abliterated"), false);
    assert.deepEqual(
      getReasoningEffortOptionsForModel("custom", "glm-5.3-abliterated", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }).levels,
      ["default", "low", "high", "max"]
    );

    // Legacy saved values clamp strictly to valid Refuseless values
    assert.equal(
      normalizeReasoningEffortForModel("custom", "glm-5.3-abliterated", "medium", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      "low"
    );
    assert.equal(
      normalizeReasoningEffortForModel("custom", "glm-5.3-abliterated", "none", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      "low"
    );
    assert.equal(
      normalizeReasoningEffortForModel("custom", "deepseek-v4.1-flash-abliterated", "xhigh", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      "max"
    );

    assert.deepEqual(
      buildTextProviderOptions("custom", "deepseek-v4.1-flash-abliterated", "none", {
        customBaseUrl: "https://api.refuseless.com/v1",
        promptCacheKey: "loom-story-abc",
      }),
      {
        custom: {
          reasoningEffort: "off",
          prompt_cache_key: "loom-story-abc",
        },
      }
    );
    assert.deepEqual(
      buildTextProviderOptions("custom", "glm-5.3-abliterated", "none", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      { custom: { reasoningEffort: "low" } }
    );
    assert.deepEqual(
      buildTextProviderOptions("custom", "glm-5.3-abliterated", "medium", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      { custom: { reasoningEffort: "low" } }
    );
    assert.deepEqual(
      buildTextProviderOptions("custom", "glm-5.3-abliterated", "minimal", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      { custom: { reasoningEffort: "low" } }
    );
    assert.deepEqual(
      buildTextProviderOptions("custom", "glm-5.3-abliterated", "xhigh", {
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      { custom: { reasoningEffort: "max" } }
    );
    assert.deepEqual(
      buildTextProviderOptions("custom", "glm-5.3-abliterated", "default", {
        customBaseUrl: "https://api.refuseless.com/v1",
        promptCacheKey: "loom-session-zero",
      }),
      { custom: { prompt_cache_key: "loom-session-zero" } }
    );

    // Non-Refuseless custom endpoint does not send Refuseless prompt_cache_key or "off"
    assert.deepEqual(
      buildTextProviderOptions("custom", "deepseek-flash", "none", {
        customBaseUrl: "https://api.deepseek.com/v1",
        promptCacheKey: "loom-story-xyz",
      }),
      { custom: { reasoningEffort: "none" } }
    );
  });

  it("maps OpenRouter to nested reasoning.effort without duplicate reasoning_effort", async () => {
    const opts = buildTextProviderOptions("openrouter", "openai/gpt-6-luna", "high");
    assert.deepEqual(opts, {
      openrouter: {
        reasoning: {
          effort: "high",
        },
      },
    });
    assert.equal("reasoningEffort" in (opts!.openrouter as object), false);

    // Verify through real @ai-sdk/openai-compatible prepareRequest serialization
    const model = resolveTextModel("openrouter", "openai/gpt-6-luna", "sk-or-test-key");
    const prepared = await (model as unknown as {
      prepareRequest: (input: Record<string, unknown>) => Promise<{ body: Record<string, unknown> }>;
    }).prepareRequest({
      prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      providerOptions: opts,
    });
    assert.deepEqual(prepared.body.reasoning, { effort: "high" });
    assert.equal(prepared.body.reasoning_effort, undefined);

    // Verify Refuseless prompt_cache_key and reasoning_effort pass cleanly through SDK
    const refModel = resolveTextModel(
      "custom",
      "deepseek-v4.1-flash-abliterated",
      "abl_test-key",
      "https://api.refuseless.com/v1"
    );
    const refPrepared = await (refModel as unknown as {
      prepareRequest: (input: Record<string, unknown>) => Promise<{ body: Record<string, unknown> }>;
    }).prepareRequest({
      prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      providerOptions: buildTextProviderOptions("custom", "deepseek-v4.1-flash-abliterated", "none", {
        customBaseUrl: "https://api.refuseless.com/v1",
        promptCacheKey: "loom-story-123",
      }),
    });
    assert.equal(refPrepared.body.reasoning_effort, "off");
    assert.equal(refPrepared.body.prompt_cache_key, "loom-story-123");
  });

  it("maps Google, OpenAI, Anthropic, and Runware reasoning efforts accurately", () => {
    // Google
    assert.deepEqual(
      getReasoningEffortOptionsForModel("google", "gemini-2.5-pro").levels,
      ["default", "low", "medium", "high", "xhigh"]
    );
    assert.deepEqual(
      buildTextProviderOptions("google", "gemini-2.5-pro", "none"),
      { google: { thinkingConfig: { thinkingBudget: 128 } } }
    );
    assert.deepEqual(
      buildTextProviderOptions("google", "gemini-3.8-flash", "minimal"),
      { google: { thinkingConfig: { thinkingLevel: "low" } } }
    );
    assert.deepEqual(
      buildTextProviderOptions("google", "gemini-helium", "max"),
      { google: { thinkingConfig: { thinkingLevel: "xhigh" } } }
    );

    // OpenAI
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "gpt-6-luna").levels,
      ["default", "none", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      getReasoningEffortOptionsForModel("openai", "gpt-6.2-sol").levels,
      ["default", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      buildTextProviderOptions("openai", "gpt-6.2-sol", "none"),
      { openai: { reasoningEffort: "low" } }
    );
    assert.deepEqual(
      buildTextProviderOptions("openai", "gpt-6-luna", "max"),
      { openai: { reasoningEffort: "max" } }
    );

    // Anthropic
    assert.deepEqual(
      getReasoningEffortOptionsForModel("anthropic", "claude-sonnet-5-6").levels,
      ["default", "low", "medium", "high", "xhigh", "max"]
    );
    assert.deepEqual(
      buildTextProviderOptions("anthropic", "claude-sonnet-5-6", "max"),
      { anthropic: { effort: "max" } }
    );

    // Runware
    assert.deepEqual(
      getReasoningEffortOptionsForModel("runware", "zai:glm@5.4").levels,
      ["default", "low", "medium", "high"]
    );
    assert.deepEqual(
      buildTextProviderOptions("runware", "zai:glm@5.4", "max"),
      { runware: { reasoningEffort: "high" } }
    );

    assert.equal(resolveMaxOutputTokensForEffort(8192, "max"), 16384);
    assert.equal(resolveMaxOutputTokensForEffort(8192, "high"), 12288);
    assert.equal(resolveMaxOutputTokensForEffort(8192, "low"), 8192);
  });

  it("uses gentle lookahead concurrency on Refuseless only", () => {
    assert.equal(
      getLookaheadConcurrencyForConfig({
        textProvider: "custom",
        customBaseUrl: "https://api.refuseless.com/v1",
      }),
      2
    );
    assert.equal(
      getLookaheadConcurrencyForConfig({
        textProvider: "custom",
        customBaseUrl: undefined,
      }),
      2
    );
    assert.equal(
      getLookaheadConcurrencyForConfig({
        textProvider: "custom",
        customBaseUrl: "https://api.deepseek.com/v1",
      }),
      Number.POSITIVE_INFINITY
    );
    assert.equal(
      getLookaheadConcurrencyForConfig({
        textProvider: "google",
        customBaseUrl: undefined,
      }),
      Number.POSITIVE_INFINITY
    );
  });
});

describe("Sprint 3.5 — Provider Error Detection & Delayed HTTP 200 Errors", () => {
  it("converts Refuseless delayed HTTP 200 error JSON into typed HTTP statuses", async () => {
    const cases: Array<[string, number]> = [
      ["model_busy", 429],
      ["content_policy_violation", 400],
      ["insufficient_credits", 402],
      ["upstream_error", 502],
    ];

    for (const [code, expectedStatus] of cases) {
      assert.equal(mapUpstreamErrorCodeToStatus(code), expectedStatus);
      const wrappedFetch = createProviderAwareFetch({
        providerLabel: "Refuseless",
        inspect200Errors: true,
        baseFetch: async () =>
          new Response(
            JSON.stringify({
              error: { code, message: `Upstream ${code}`, type: "api_error" },
            }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            }
          ),
      });

      const res = await wrappedFetch("https://api.refuseless.com/v1/chat/completions", {
        method: "POST",
      });
      assert.equal(res.status, expectedStatus);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(body.error.code, code);
    }

    // Normal 200 chat completion passes through untouched
    const normalFetch = createProviderAwareFetch({
      providerLabel: "Refuseless",
      inspect200Errors: true,
      baseFetch: async () =>
        new Response(
          JSON.stringify({
            id: "chatcmpl-1",
            choices: [{ index: 0, message: { role: "assistant", content: "{\"ok\":true}" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        ),
    });
    const okRes = await normalFetch("https://api.refuseless.com/v1/chat/completions");
    assert.equal(okRes.status, 200);

    // SSE stream passes through untouched
    const sseFetch = createProviderAwareFetch({
      providerLabel: "Refuseless",
      inspect200Errors: true,
      baseFetch: async () =>
        new Response("data: {\"ok\":true}\n\ndata: [DONE]\n\n", {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
    });
    const sseRes = await sseFetch("https://api.refuseless.com/v1/chat/completions");
    assert.equal(sseRes.status, 200);
    assert.equal(sseRes.headers.get("content-type"), "text/event-stream");
  });

  it("detects Cloudflare Managed Challenge HTML and produces clear plain-English errors", async () => {
    const cfHtml = `<!DOCTYPE html><html><head><title>Just a moment...</title></head><body><script>window._cf_chl_opt = {};</script></body></html>`;
    assert.equal(
      detectCloudflareChallenge({
        status: 403,
        headers: {
          "cf-mitigated": "challenge",
          server: "cloudflare",
          "content-type": "text/html; charset=UTF-8",
        },
        body: cfHtml,
      }),
      true
    );

    const apiErr = new APICallError({
      message: "",
      url: "https://api.refuseless.com/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 403,
      responseHeaders: {
        "cf-mitigated": "challenge",
        server: "cloudflare",
        "content-type": "text/html; charset=UTF-8",
      },
      responseBody: cfHtml,
    });

    const formatted = formatProviderError(apiErr);
    assert.equal(formatted.isCloudflareChallenge, true);
    assert.equal(formatted.isNonRetryable, true);
    assert.equal(formatted.httpStatus, 502);
    assert.match(formatted.message, /Cloudflare/i);
    assert.match(formatted.message, /api\.refuseless\.com/i);
    assert.doesNotMatch(formatted.message, /<!DOCTYPE|_cf_chl_opt/i);

    // RetryError wrapping APICallError unwraps cleanly
    const wrapped = new RetryError({
      message: "Failed after 3 attempts",
      reason: "maxRetriesExceeded",
      errors: [apiErr],
    });
    const wrappedRes = toProviderApiErrorResponse(wrapped, {
      fallbackMessage: "Failed",
      logTag: "test",
    });
    assert.equal(wrappedRes.status, 502);
    const json = (await wrappedRes.json()) as { error: string };
    assert.match(json.error, /Cloudflare/i);

    // Discovery formatter never leaks HTML
    const discoveryMsg = formatUpstreamHttpError({
      status: 403,
      headers: new Headers({
        "cf-mitigated": "challenge",
        server: "cloudflare",
        "content-type": "text/html; charset=UTF-8",
      }),
      rawText: cfHtml,
      providerLabel: "Refuseless",
      host: "api.refuseless.com",
      secret: "abl_supersecret",
    });
    assert.match(discoveryMsg, /Cloudflare/i);
    assert.doesNotMatch(discoveryMsg, /abl_supersecret|<!DOCTYPE/i);
  });

  it("maps Refuseless error codes to actionable guidance and safe API statuses", () => {
    const cases: Array<{
      code: string;
      status: number;
      expectedHttp: number;
      pattern: RegExp;
      headers?: Record<string, string>;
      nonRetryable?: boolean;
      transient?: boolean;
      creditHold?: boolean;
    }> = [
      {
        code: "invalid_key_format",
        status: 401,
        expectedHttp: 502,
        pattern: /abl_/,
        nonRetryable: true,
      },
      {
        code: "email_unverified",
        status: 403,
        expectedHttp: 502,
        pattern: /email is unverified/i,
        nonRetryable: true,
      },
      {
        code: "insufficient_credits_for_hold",
        status: 402,
        expectedHttp: 402,
        pattern: /temporary hold/i,
        nonRetryable: true,
        creditHold: true,
      },
      {
        code: "model_warming",
        status: 429,
        expectedHttp: 429,
        headers: { "retry-after": "30" },
        pattern: /warming up.*30s/i,
        transient: true,
      },
      {
        code: "content_policy_violation",
        status: 400,
        expectedHttp: 400,
        pattern: /safety classifier/i,
        nonRetryable: true,
      },
      {
        code: "model_not_found",
        status: 404,
        expectedHttp: 400,
        pattern: /could not find that model/i,
        nonRetryable: true,
      },
    ];

    for (const c of cases) {
      const err = new APICallError({
        message: c.code,
        url: "https://api.refuseless.com/v1/chat/completions",
        requestBodyValues: {},
        statusCode: c.status,
        responseHeaders: c.headers,
        responseBody: JSON.stringify({ error: { code: c.code, message: c.code } }),
      });
      const out = formatProviderError(err, { providerLabel: "Refuseless" });
      assert.equal(out.httpStatus, c.expectedHttp, `httpStatus for ${c.code}`);
      assert.notEqual(out.httpStatus, 401, "Never return 401 for upstream errors");
      assert.notEqual(out.httpStatus, 409, "Never return 409 for upstream errors");
      assert.match(out.message, c.pattern, `message for ${c.code}`);
      if (c.nonRetryable !== undefined) {
        assert.equal(out.isNonRetryable, c.nonRetryable, `isNonRetryable for ${c.code}`);
      }
      if (c.transient !== undefined) {
        assert.equal(out.isTransientRetryable, c.transient, `isTransientRetryable for ${c.code}`);
      }
      if (c.creditHold !== undefined) {
        assert.equal(out.isCreditHoldError, c.creditHold, `isCreditHoldError for ${c.code}`);
      }
    }

    assert.equal(
      isUnsupportedReasoningParamError(
        Object.assign(
          new Error("reasoning_effort must be one of: off, low, high, max"),
          { statusCode: 400 }
        )
      ),
      true
    );
    assert.equal(
      isUnsupportedReasoningParamError(
        Object.assign(new Error("content_policy_violation"), { statusCode: 400 })
      ),
      false
    );
  });
});

describe("Sprint 3.5 — generateStructuredWithFallback Resilience", () => {
  const SimpleSchema = z.object({ narration: z.string() });

  it("retries transient model_warming honoring retry-after and records Refuseless exactCostUsd", async () => {
    const delays: number[] = [];
    const { model, calls } = makeFakeModel(async (callIndex) => {
      if (callIndex === 0) {
        throw new APICallError({
          message: "model warming",
          url: "https://api.refuseless.com/v1/chat/completions",
          requestBodyValues: {},
          statusCode: 429,
          responseHeaders: { "retry-after": "2" },
          responseBody: JSON.stringify({
            error: { code: "model_warming", message: "Cold pod starting" },
          }),
        });
      }
      return {
        content: [{ type: "text", text: JSON.stringify({ narration: "Rain falls on the pier." }) }],
        finishReason: { unified: "stop" },
        usage: DEFAULT_USAGE,
        providerMetadata: { custom: { usage: { cost: 0.0042 } } },
        warnings: [],
      };
    });

    const res = await generateStructuredWithFallback({
      model,
      provider: "custom",
      modelId: "deepseek-v4.1-flash-abliterated",
      customBaseUrl: "https://api.refuseless.com/v1",
      reasoningEffort: "low",
      system: "sys",
      prompt: "prompt",
      schema: SimpleSchema,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });

    assert.equal(calls.length, 2);
    assert.deepEqual(delays, [2000]);
    assert.equal(res.data.narration, "Rain falls on the pier.");
    assert.equal(res.usage.exactCostUsd, 0.0042);
  });

  it("fails fast without fallback retries on Cloudflare 403, content_policy_violation, and model_not_found", async () => {
    const fatalErrors = [
      new APICallError({
        message: "",
        url: "https://api.refuseless.com/v1/chat/completions",
        requestBodyValues: {},
        statusCode: 403,
        responseHeaders: { "cf-mitigated": "challenge", server: "cloudflare" },
        responseBody: "<html><title>Just a moment...</title></html>",
      }),
      new APICallError({
        message: "blocked",
        url: "https://api.refuseless.com/v1/chat/completions",
        requestBodyValues: {},
        statusCode: 400,
        responseBody: JSON.stringify({
          error: { code: "content_policy_violation", message: "Blocked" },
        }),
      }),
      new APICallError({
        message: "missing model",
        url: "https://api.refuseless.com/v1/chat/completions",
        requestBodyValues: {},
        statusCode: 404,
        responseBody: JSON.stringify({
          error: { code: "model_not_found", message: "Unknown model" },
        }),
      }),
    ];

    for (const fatalErr of fatalErrors) {
      const { model, calls } = makeFakeModel(async () => {
        throw fatalErr;
      });
      await assert.rejects(() =>
        generateStructuredWithFallback({
          model,
          provider: "custom",
          modelId: "deepseek-v4.1-flash-abliterated",
          customBaseUrl: "https://api.refuseless.com/v1",
          system: "sys",
          prompt: "prompt",
          schema: SimpleSchema,
          sleepFn: async () => {},
        })
      );
      assert.equal(calls.length, 1, "Fatal error must fail on first call without retries");
    }
  });

  it("retries once at maxOutputTokens=4096 on insufficient_credits_for_hold", async () => {
    const { model, calls } = makeFakeModel(async (callIndex) => {
      if (callIndex === 0) {
        throw new APICallError({
          message: "insufficient_credits_for_hold",
          url: "https://api.refuseless.com/v1/chat/completions",
          requestBodyValues: {},
          statusCode: 402,
          responseBody: JSON.stringify({
            error: {
              code: "insufficient_credits_for_hold",
              message: "Balance below this request's hold",
            },
          }),
        });
      }
      return {
        content: [{ type: "text", text: JSON.stringify({ narration: "Recovered with smaller hold." }) }],
        finishReason: { unified: "stop" },
        usage: DEFAULT_USAGE,
        warnings: [],
      };
    });

    const res = await generateStructuredWithFallback({
      model,
      provider: "custom",
      modelId: "deepseek-v4.1-flash-abliterated",
      customBaseUrl: "https://api.refuseless.com/v1",
      reasoningEffort: "high",
      maxOutputTokens: 8192,
      system: "sys",
      prompt: "prompt",
      schema: SimpleSchema,
      sleepFn: async () => {},
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0].maxOutputTokens, 12288);
    assert.equal(calls[1].maxOutputTokens, 4096);
    assert.equal(res.data.narration, "Recovered with smaller hold.");
  });

  it("falls back cleanly with reasoning off after length truncation", async () => {
    const { model, calls } = makeFakeModel(async (callIndex) => {
      if (callIndex === 0) {
        return {
          content: [{ type: "text", text: '{"narration":"Cut off mid-sent' }],
          finishReason: { unified: "length" },
          usage: DEFAULT_USAGE,
          warnings: [],
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify({ narration: "Complete beat." }) }],
        finishReason: { unified: "stop" },
        usage: DEFAULT_USAGE,
        warnings: [],
      };
    });

    const res = await generateStructuredWithFallback({
      model,
      provider: "custom",
      modelId: "deepseek-v4.1-flash-abliterated",
      customBaseUrl: "https://api.refuseless.com/v1",
      reasoningEffort: "high",
      system: "sys",
      prompt: "prompt",
      schema: SimpleSchema,
      sleepFn: async () => {},
    });

    assert.equal(calls.length, 2);
    assert.equal(
      (calls[1].providerOptions as { custom?: { reasoningEffort?: string } })?.custom
        ?.reasoningEffort,
      "off"
    );
    assert.equal(res.data.narration, "Complete beat.");
  });
});

describe("Sprint 3.5 — Model Discovery Metadata & Cloudflare Formatting", () => {
  it("extracts Refuseless /v1/models metadata and preserves it through mergeWithPresets", () => {
    const classified = classifyOpenAICompatibleModels([
      {
        id: "glm-5.3-flash-abliterated",
        owned_by: "refuseless",
        abliterated: true,
        context_length: 1048576,
        max_output_tokens: 131072,
        reasoning_efforts: ["low", "high", "max"],
        reasoning_default: "low",
        pricing: { input_per_m: 0.3, output_per_m: 1.2 },
      },
    ]);

    assert.equal(classified.textModels.length, 1);
    const live = classified.textModels[0];
    assert.equal(live.abliterated, true);
    assert.equal(live.contextLength, 1048576);
    assert.equal(live.maxOutputTokens, 131072);
    assert.deepEqual(live.reasoningEfforts, ["low", "high", "max"]);
    assert.equal(live.reasoningDefault, "low");
    assert.match(live.note ?? "", /Abliterated.*1049K ctx.*\$0\.30\/\$1\.20.*low\/high\/max/);

    const merged = mergeWithPresets(classified.textModels, [
      { id: "glm-5.3-flash-abliterated", label: "Preset", note: "old" },
    ]);
    assert.deepEqual(merged[0].reasoningEfforts, ["low", "high", "max"]);
    assert.equal(merged[0].maxOutputTokens, 131072);
  });

  it("formats Cloudflare 403 challenge cleanly in discoverProviderModels", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("<!DOCTYPE html><title>Just a moment...</title>", {
        status: 403,
        headers: {
          "cf-mitigated": "challenge",
          server: "cloudflare",
          "content-type": "text/html; charset=UTF-8",
        },
      })) as typeof fetch;

    try {
      const result = await discoverProviderModels("custom", "abl_test-secret-123", {
        customBaseUrl: "https://api.refuseless.com/v1",
      });
      assert.equal(result.ok, false);
      assert.match(result.error ?? "", /Cloudflare/i);
      assert.doesNotMatch(result.error ?? "", /abl_test-secret-123|<!DOCTYPE/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
