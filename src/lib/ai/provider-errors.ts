import { NextResponse } from "next/server";
import { MissingApiKeyError } from "./providers";
import { isRefuselessBaseUrl } from "./reasoning-options";

type HeaderLike =
  | Headers
  | Record<string, string | string[] | undefined>
  | null
  | undefined;

export interface ParsedProviderError {
  statusCode?: number;
  errorCode?: string;
  retryAfterSeconds?: number;
  isCloudflareChallenge: boolean;
  host?: string;
  rawDetail: string;
}

export interface FormattedProviderError {
  message: string;
  httpStatus: number;
  errorCode?: string;
  retryAfterSeconds?: number;
  isCloudflareChallenge?: boolean;
  isNonRetryable: boolean;
  isTransientRetryable: boolean;
  isCreditHoldError: boolean;
}

function getHeader(headers: HeaderLike, name: string): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(target) ?? undefined;
  }
  const rec = headers as Record<string, string | string[] | undefined>;
  for (const [k, v] of Object.entries(rec)) {
    if (k.toLowerCase() !== target) continue;
    if (Array.isArray(v)) return v[0];
    return typeof v === "string" ? v : undefined;
  }
  return undefined;
}

function redactSecret(message: string, secret?: string): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 4) return message;
  return message.split(trimmed).join("[redacted]");
}

function extractHostFromUrl(url?: string): string | undefined {
  if (!url?.trim()) return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

export function looksLikeHtmlBody(body?: string): boolean {
  if (!body) return false;
  const head = body.trimStart().slice(0, 250).toLowerCase();
  return (
    head.startsWith("<!doctype html") ||
    head.startsWith("<html") ||
    head.includes("<title>just a moment")
  );
}

export function detectCloudflareChallenge(input: {
  status?: number;
  headers?: HeaderLike;
  body?: string;
}): boolean {
  const cfMitigated = getHeader(input.headers, "cf-mitigated")?.toLowerCase();
  if (cfMitigated && cfMitigated.includes("challenge")) {
    return true;
  }

  const status = input.status;
  if (status !== 403 && status !== 503 && status !== 429) {
    return false;
  }

  const server = getHeader(input.headers, "server")?.toLowerCase() ?? "";
  const hasCfRay = Boolean(getHeader(input.headers, "cf-ray"));
  const isCloudflareEdge = server.includes("cloudflare") || hasCfRay;
  if (!isCloudflareEdge) return false;

  const contentType =
    getHeader(input.headers, "content-type")?.toLowerCase() ?? "";
  const body = input.body ?? "";
  if (contentType.includes("text/html")) return true;

  return /_cf_chl_opt|challenges\.cloudflare\.com|<title>Just a moment\.\.\.<\/title>|Attention Required!\s*\|\s*Cloudflare/i.test(
    body
  );
}

export function parseRetryAfterSeconds(headers?: HeaderLike): number | undefined {
  const raw = getHeader(headers, "retry-after")?.trim();
  if (!raw) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const secs = Number(raw);
    return Number.isFinite(secs) && secs > 0 ? secs : undefined;
  }
  const targetMs = Date.parse(raw);
  if (Number.isFinite(targetMs)) {
    const diffSecs = (targetMs - Date.now()) / 1000;
    return diffSecs > 0 ? diffSecs : undefined;
  }
  return undefined;
}

export function mapUpstreamErrorCodeToStatus(code?: string): number {
  const normalized = (code ?? "").trim().toLowerCase();
  switch (normalized) {
    case "bad_request":
    case "content_policy_violation":
    case "invalid_request_error":
      return 400;
    case "missing_api_key":
    case "invalid_key_format":
    case "invalid_key":
    case "key_revoked":
    case "key_expired":
      return 401;
    case "insufficient_credits":
    case "insufficient_credits_for_hold":
    case "key_budget_exceeded":
    case "key_daily_budget_exceeded":
      return 402;
    case "email_unverified":
    case "account_deleted":
    case "member_inactive":
      return 403;
    case "model_not_found":
      return 404;
    case "rate_limit_exceeded":
    case "model_busy":
    case "model_warming":
      return 429;
    case "upstream_error":
      return 502;
    case "gateway_down":
    case "gateway_error":
    case "model_unavailable":
    case "worker_unavailable":
      return 503;
    default:
      return 502;
  }
}

function extractErrorFieldsFromPayload(payload: unknown): {
  code?: string;
  message?: string;
} {
  if (!payload || typeof payload !== "object") return {};
  const rec = payload as {
    error?: { code?: unknown; message?: unknown; type?: unknown } | string;
    errors?: Array<{ code?: unknown; message?: unknown }>;
    detail?: { code?: unknown; message?: unknown } | string;
    message?: unknown;
    code?: unknown;
  };

  if (typeof rec.error === "string" && rec.error.trim()) {
    return {
      code: typeof rec.code === "string" ? rec.code.trim() : undefined,
      message: rec.error.trim(),
    };
  }
  if (rec.error && typeof rec.error === "object") {
    return {
      code:
        typeof rec.error.code === "string" && rec.error.code.trim()
          ? rec.error.code.trim()
          : typeof rec.code === "string"
            ? rec.code.trim()
            : undefined,
      message:
        typeof rec.error.message === "string" && rec.error.message.trim()
          ? rec.error.message.trim()
          : undefined,
    };
  }
  if (Array.isArray(rec.errors) && rec.errors[0]) {
    const first = rec.errors[0];
    return {
      code:
        typeof first.code === "string" && first.code.trim()
          ? first.code.trim()
          : undefined,
      message:
        typeof first.message === "string" && first.message.trim()
          ? first.message.trim()
          : undefined,
    };
  }
  if (typeof rec.detail === "string" && rec.detail.trim()) {
    return { message: rec.detail.trim() };
  }
  if (rec.detail && typeof rec.detail === "object") {
    return {
      code:
        typeof rec.detail.code === "string" && rec.detail.code.trim()
          ? rec.detail.code.trim()
          : undefined,
      message:
        typeof rec.detail.message === "string" && rec.detail.message.trim()
          ? rec.detail.message.trim()
          : undefined,
    };
  }
  if (typeof rec.message === "string" && rec.message.trim()) {
    return {
      code:
        typeof rec.code === "string" && rec.code.trim()
          ? rec.code.trim()
          : undefined,
      message: rec.message.trim(),
    };
  }
  return {};
}

function buildActionableCodeMessage(input: {
  errorCode?: string;
  detail?: string;
  providerLabel: string;
  retryAfterSeconds?: number;
  host?: string;
}): string | null {
  const code = input.errorCode?.trim().toLowerCase();
  if (!code) return null;
  const suffix = input.detail ? ` (${input.detail})` : "";
  const waitText = input.retryAfterSeconds
    ? ` Try again in ~${Math.max(1, Math.round(input.retryAfterSeconds))}s.`
    : "";

  switch (code) {
    case "missing_api_key":
      return `${input.providerLabel} did not receive an API key. Check your key in Settings.`;
    case "invalid_key_format":
      return isRefuselessBaseUrl(input.host)
        ? `${input.providerLabel} rejected the API key format. Refuseless keys must start with "abl_".`
        : `${input.providerLabel} rejected the API key format${suffix}.`;
    case "invalid_key":
      return `${input.providerLabel} rejected the API key (invalid or unknown key). Check your key in Settings.`;
    case "key_revoked":
      return `${input.providerLabel} reports this API key has been revoked. Generate a new key in your provider dashboard.`;
    case "key_expired":
      return `${input.providerLabel} reports this API key has expired${suffix}.`;
    case "email_unverified":
      return `${input.providerLabel} blocked this request because the account email is unverified. Verify your email with ${input.providerLabel} and try again.`;
    case "account_deleted":
      return `${input.providerLabel} reports the account for this API key has been deleted.`;
    case "member_inactive":
      return `${input.providerLabel} reports this workspace member is inactive or suspended.`;
    case "insufficient_credits":
      return `${input.providerLabel} account is out of credits. Top up your balance and retry.`;
    case "insufficient_credits_for_hold":
      return `${input.providerLabel} balance is too low to reserve the temporary hold for this request. Top up credits or lower Reasoning Effort in Settings.`;
    case "key_budget_exceeded":
      return `${input.providerLabel} API key has reached its total spend budget.`;
    case "key_daily_budget_exceeded":
      return `${input.providerLabel} API key has reached its daily spend budget.${waitText}`;
    case "model_not_found":
      return `${input.providerLabel} could not find that model${suffix}. Refresh Models in Settings and verify the Model ID.`;
    case "content_policy_violation":
      return `${input.providerLabel}'s safety classifier blocked this prompt or response (not charged). Rephrase or adjust the tone.`;
    case "model_warming":
      return `${input.providerLabel} is warming up the model server.${waitText || " Retry in ~30s."}`;
    case "model_busy":
      return `${input.providerLabel}'s model server is busy right now.${waitText || " Retry shortly."}`;
    case "rate_limit_exceeded":
      return `${input.providerLabel} rate limit reached.${waitText || " Wait a moment and retry."}`;
    case "model_unavailable":
    case "worker_unavailable":
      return `${input.providerLabel} has no model capacity available right now. Retry shortly.`;
    case "gateway_down":
    case "gateway_error":
    case "upstream_error":
      return `${input.providerLabel} experienced an upstream server error${suffix}. Retry shortly.`;
    default:
      return null;
  }
}

/**
 * Wraps `fetch` for OpenAI-compatible providers so delayed error JSON delivered
 * inside an HTTP 200 OK response (documented Refuseless behavior after ~10s) is
 * converted into the proper HTTP error status before the AI SDK validates the body.
 */
export function createProviderAwareFetch(options: {
  providerLabel: string;
  inspect200Errors?: boolean;
  baseFetch?: typeof fetch;
}): typeof fetch {
  const baseFetch = options.baseFetch ?? fetch;

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await baseFetch(input, init);
    if (!options.inspect200Errors || !res.ok) {
      return res;
    }

    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("text/event-stream")) {
      return res;
    }

    const bodyText = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return new Response(bodyText, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    }

    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      "error" in parsed &&
      Boolean((parsed as { error?: unknown }).error) &&
      !Array.isArray((parsed as { choices?: unknown }).choices)
    ) {
      const fields = extractErrorFieldsFromPayload(parsed);
      const mappedStatus = mapUpstreamErrorCodeToStatus(fields.code);
      return new Response(bodyText, {
        status: mappedStatus,
        statusText: fields.code || "Upstream Error",
        headers: res.headers,
      });
    }

    return new Response(bodyText, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  };
}

function unwrapRootApiError(err: unknown): {
  node: Record<string, unknown> | null;
  message: string;
} {
  let cursor: unknown = err;
  let fallbackMessage = err instanceof Error ? err.message : "";
  const seen = new Set<unknown>();

  while (cursor && typeof cursor === "object" && !seen.has(cursor)) {
    seen.add(cursor);
    const rec = cursor as Record<string, unknown>;

    if (typeof rec.message === "string" && rec.message.trim()) {
      fallbackMessage = rec.message.trim();
    }

    // AI SDK RetryError wraps the last attempt error in `lastError` or `errors`.
    if (rec.lastError && typeof rec.lastError === "object") {
      cursor = rec.lastError;
      continue;
    }
    if (Array.isArray(rec.errors) && rec.errors.length > 0) {
      const last = rec.errors[rec.errors.length - 1];
      if (last && typeof last === "object") {
        cursor = last;
        continue;
      }
    }

    const hasApiFields =
      typeof rec.statusCode === "number" ||
      typeof rec.status === "number" ||
      typeof rec.responseBody === "string" ||
      rec.responseHeaders != null;
    if (hasApiFields) {
      return { node: rec, message: fallbackMessage };
    }

    if (rec.cause && typeof rec.cause === "object") {
      cursor = rec.cause;
      continue;
    }
    break;
  }

  return { node: null, message: fallbackMessage };
}

export function extractUpstreamErrorInfo(err: unknown): ParsedProviderError {
  const { node, message } = unwrapRootApiError(err);
  const statusCode =
    node && typeof node.statusCode === "number"
      ? node.statusCode
      : node && typeof node.status === "number"
        ? node.status
        : undefined;
  const responseHeaders = (node?.responseHeaders ?? undefined) as HeaderLike;
  const responseBody =
    typeof node?.responseBody === "string" ? node.responseBody : undefined;
  const host = extractHostFromUrl(
    typeof node?.url === "string" ? node.url : undefined
  );

  let parsedBody: unknown = node?.data;
  if (!parsedBody && responseBody && !looksLikeHtmlBody(responseBody)) {
    try {
      parsedBody = JSON.parse(responseBody);
    } catch {
      parsedBody = undefined;
    }
  }

  const fields = extractErrorFieldsFromPayload(parsedBody);
  const errorCode =
    fields.code ??
    (typeof node?.code === "string" ? node.code : undefined);
  const retryAfterSeconds = parseRetryAfterSeconds(responseHeaders);
  const isCloudflareChallenge = detectCloudflareChallenge({
    status: statusCode,
    headers: responseHeaders,
    body: responseBody ?? message,
  });

  const rawDetail =
    fields.message ||
    (message && !looksLikeHtmlBody(message) ? message : "") ||
    (responseBody && !looksLikeHtmlBody(responseBody)
      ? responseBody.slice(0, 220).trim()
      : "") ||
    (statusCode ? `HTTP ${statusCode}` : "Provider request failed.");

  return {
    statusCode,
    errorCode,
    retryAfterSeconds,
    isCloudflareChallenge,
    host,
    rawDetail,
  };
}

export function formatUpstreamHttpError(input: {
  status: number;
  headers?: HeaderLike;
  payload?: unknown;
  rawText?: string;
  providerLabel: string;
  host?: string;
  secret?: string;
}): string {
  const retryAfterSeconds = parseRetryAfterSeconds(input.headers);
  const resolvedHost = input.host;

  if (
    detectCloudflareChallenge({
      status: input.status,
      headers: input.headers,
      body: input.rawText,
    })
  ) {
    const target = resolvedHost ? `${input.providerLabel} (${resolvedHost})` : input.providerLabel;
    return redactSecret(
      `${target} is currently blocked by a Cloudflare browser verification challenge (HTTP ${input.status}). Server-side API requests cannot solve JavaScript/cookie checks — switch providers temporarily or check the provider's status/support.`,
      input.secret
    );
  }

  let parsedPayload = input.payload;
  if (!parsedPayload && input.rawText && !looksLikeHtmlBody(input.rawText)) {
    try {
      parsedPayload = JSON.parse(input.rawText);
    } catch {
      parsedPayload = undefined;
    }
  }

  const fields = extractErrorFieldsFromPayload(parsedPayload);
  const codeMsg = buildActionableCodeMessage({
    errorCode: fields.code,
    detail: fields.message,
    providerLabel: input.providerLabel,
    retryAfterSeconds,
    host: resolvedHost,
  });
  if (codeMsg) {
    return redactSecret(codeMsg, input.secret);
  }

  if (fields.message) {
    return redactSecret(fields.message, input.secret);
  }

  if (looksLikeHtmlBody(input.rawText)) {
    return redactSecret(
      `${input.providerLabel} returned an unexpected HTML error page (HTTP ${input.status}).`,
      input.secret
    );
  }

  if (input.rawText?.trim()) {
    return redactSecret(input.rawText.trim().slice(0, 240), input.secret);
  }

  return `HTTP ${input.status}`;
}

export function formatProviderError(
  err: unknown,
  options?: { providerLabel?: string; fallbackMessage?: string }
): FormattedProviderError {
  if (err instanceof MissingApiKeyError) {
    return {
      message: err.message,
      httpStatus: 400,
      isNonRetryable: true,
      isTransientRetryable: false,
      isCreditHoldError: false,
    };
  }

  const parsed = extractUpstreamErrorInfo(err);
  const providerLabel =
    options?.providerLabel ||
    (parsed.host && isRefuselessBaseUrl(parsed.host) ? "Refuseless" : "Provider");
  const code = parsed.errorCode?.toLowerCase();
  const rawStatus = parsed.statusCode;

  const isCreditHoldError =
    code === "insufficient_credits_for_hold" ||
    /insufficient_credits_for_hold|below this request's hold/i.test(
      parsed.rawDetail
    );

  const isAuthOrAccountError =
    rawStatus === 401 ||
    rawStatus === 403 ||
    code === "missing_api_key" ||
    code === "invalid_key_format" ||
    code === "invalid_key" ||
    code === "key_revoked" ||
    code === "key_expired" ||
    code === "email_unverified" ||
    code === "account_deleted" ||
    code === "member_inactive" ||
    /\b(401|403|unauthorized|forbidden|invalid api key|incorrect api key|authentication)\b/i.test(
      parsed.rawDetail
    );

  const isHardCreditError =
    !isCreditHoldError &&
    (rawStatus === 402 ||
      code === "insufficient_credits" ||
      code === "key_budget_exceeded" ||
      code === "key_daily_budget_exceeded");

  const isPolicyOrNotFoundError =
    rawStatus === 404 ||
    code === "model_not_found" ||
    code === "content_policy_violation";

  const isNonRetryable =
    parsed.isCloudflareChallenge ||
    isAuthOrAccountError ||
    isHardCreditError ||
    isCreditHoldError ||
    isPolicyOrNotFoundError ||
    (err instanceof Error && err.name === "AbortError");

  const isTransientNetworkError =
    !isNonRetryable &&
    rawStatus === undefined &&
    ((err instanceof Error && err.name === "TimeoutError") ||
      /\b(econnreset|etimedout|epipe|fetch failed|socket hang up|network error)\b/i.test(
        parsed.rawDetail
      ));

  const isTransientRetryable =
    !isNonRetryable &&
    (isTransientNetworkError ||
      rawStatus === 429 ||
      rawStatus === 502 ||
      rawStatus === 503 ||
      rawStatus === 504 ||
      code === "model_warming" ||
      code === "model_busy" ||
      code === "rate_limit_exceeded" ||
      code === "upstream_error" ||
      code === "gateway_down" ||
      code === "gateway_error" ||
      code === "model_unavailable" ||
      code === "worker_unavailable");

  let message: string;
  if (parsed.isCloudflareChallenge) {
    const target = parsed.host ? `${providerLabel} (${parsed.host})` : providerLabel;
    message = `${target} is currently blocked by a Cloudflare browser verification challenge (HTTP ${rawStatus ?? 403}). Server-side API requests cannot solve JavaScript/cookie checks — switch providers temporarily or check the provider's status/support.`;
  } else {
    const codeMsg = buildActionableCodeMessage({
      errorCode: parsed.errorCode,
      detail: parsed.rawDetail,
      providerLabel,
      retryAfterSeconds: parsed.retryAfterSeconds,
      host: parsed.host,
    });
    if (codeMsg) {
      message = codeMsg;
    } else if (rawStatus && looksLikeHtmlBody(parsed.rawDetail)) {
      message = `${providerLabel} returned an unexpected HTML error page (HTTP ${rawStatus}).`;
    } else if (parsed.rawDetail.trim()) {
      message = parsed.rawDetail.trim();
    } else {
      message =
        options?.fallbackMessage ||
        (rawStatus
          ? `${providerLabel} request failed (HTTP ${rawStatus}).`
          : "Provider request failed.");
    }
  }

  // Never emit HTTP 401 (reserved for Loom session auth) or 409 (reserved for
  // Loom branch/revision conflicts) for upstream provider failures.
  let httpStatus = 500;
  if (parsed.isCloudflareChallenge) {
    httpStatus = 502;
  } else if (isHardCreditError || isCreditHoldError) {
    httpStatus = 402;
  } else if (
    rawStatus === 429 ||
    code === "model_warming" ||
    code === "model_busy" ||
    code === "rate_limit_exceeded"
  ) {
    httpStatus = 429;
  } else if (
    code === "content_policy_violation" ||
    code === "model_not_found" ||
    code === "bad_request" ||
    rawStatus === 400 ||
    rawStatus === 404
  ) {
    httpStatus = 400;
  } else if (
    isAuthOrAccountError ||
    rawStatus === 502 ||
    rawStatus === 503 ||
    rawStatus === 504 ||
    code === "upstream_error" ||
    code === "gateway_down" ||
    code === "gateway_error" ||
    code === "model_unavailable" ||
    code === "worker_unavailable"
  ) {
    httpStatus = 502;
  }

  return {
    message,
    httpStatus,
    ...(parsed.errorCode ? { errorCode: parsed.errorCode } : {}),
    ...(parsed.retryAfterSeconds !== undefined
      ? { retryAfterSeconds: parsed.retryAfterSeconds }
      : {}),
    ...(parsed.isCloudflareChallenge ? { isCloudflareChallenge: true } : {}),
    isNonRetryable,
    isTransientRetryable,
    isCreditHoldError,
  };
}

export function toProviderApiErrorResponse(
  err: unknown,
  options: {
    fallbackMessage: string;
    logTag: string;
    providerLabel?: string;
    requestSignal?: AbortSignal;
  }
): NextResponse {
  if (
    options.requestSignal?.aborted ||
    (err instanceof Error && err.name === "AbortError")
  ) {
    return new NextResponse(null, { status: 499 });
  }
  if (err instanceof MissingApiKeyError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  const formatted = formatProviderError(err, {
    providerLabel: options.providerLabel,
    fallbackMessage: options.fallbackMessage,
  });
  console.error(`[${options.logTag}] failed:`, formatted.message);
  return NextResponse.json(
    {
      error: formatted.message,
      ...(formatted.errorCode ? { code: formatted.errorCode } : {}),
    },
    { status: formatted.httpStatus }
  );
}
