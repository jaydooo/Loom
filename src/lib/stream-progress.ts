export const NDJSON_CONTENT_TYPE = "application/x-ndjson";

export interface StreamProgressPayload {
  step: string;
  label: string;
  detail?: string;
  percent?: number;
  completed?: number;
  total?: number;
}

export type StreamProgressEvent<TResult> =
  | ({ type: "progress" } & StreamProgressPayload)
  | { type: "done"; data: TResult }
  | { type: "error"; error: string; status?: number };

const encoder = new TextEncoder();

export function wantsNdjsonStream(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept.toLowerCase().includes(NDJSON_CONTENT_TYPE);
}

export function encodeNdjsonLine<TResult>(
  event: StreamProgressEvent<TResult>
): Uint8Array {
  return encoder.encode(`${JSON.stringify(event)}\n`);
}

/**
 * Reads an NDJSON progress stream returned by an API route, forwarding each
 * `progress` event to `onProgress` and resolving with the final `done.data`.
 * Falls back to standard JSON parsing when the response is plain JSON.
 */
export async function readNdjsonProgressStream<TResult>(
  res: Response,
  onProgress: (event: StreamProgressPayload) => void
): Promise<TResult> {
  const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Request failed (${res.status}).`);
  }

  if (!contentType.includes(NDJSON_CONTENT_TYPE) || !res.body) {
    return (await res.json()) as TResult;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload: { hasValue: boolean; value?: TResult } = { hasValue: false };

  const handleLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line) return;
    let parsed: StreamProgressEvent<TResult>;
    try {
      parsed = JSON.parse(line) as StreamProgressEvent<TResult>;
    } catch {
      return;
    }
    if (parsed.type === "progress") {
      onProgress({
        step: parsed.step,
        label: parsed.label,
        ...(parsed.detail ? { detail: parsed.detail } : {}),
        ...(typeof parsed.percent === "number"
          ? { percent: parsed.percent }
          : {}),
        ...(typeof parsed.completed === "number"
          ? { completed: parsed.completed }
          : {}),
        ...(typeof parsed.total === "number" ? { total: parsed.total } : {}),
      });
    } else if (parsed.type === "error") {
      throw new Error(parsed.error || "Request failed.");
    } else if (parsed.type === "done") {
      donePayload = { hasValue: true, value: parsed.data };
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        handleLine(line);
        newlineIdx = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      handleLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  if (!donePayload.hasValue) {
    throw new Error("Connection closed before finishing. Please try again.");
  }
  return donePayload.value as TResult;
}
