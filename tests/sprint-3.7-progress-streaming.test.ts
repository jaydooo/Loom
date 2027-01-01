import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { POST as createStoryPost } from "@/app/api/stories/route";
import { DEFAULT_MODEL_CONFIG } from "@/lib/game/model-catalog";
import { getStoryStore } from "@/lib/storage";
import { SupabaseStoryStore } from "@/lib/storage/supabase-store";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Story } from "@/lib/game/types";
import {
  NDJSON_CONTENT_TYPE,
  encodeNdjsonLine,
  readNdjsonProgressStream,
  type StreamProgressPayload,
} from "@/lib/stream-progress";

function makeChunkedNdjsonResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": `${NDJSON_CONTENT_TYPE}; charset=utf-8` },
  });
}

describe("Sprint 3.7 — NDJSON Progress Stream Helper", () => {
  it("reads chunked NDJSON progress events even when split mid-line and resolves done payload", async () => {
    const line1 = new TextDecoder().decode(
      encodeNdjsonLine({
        type: "progress",
        step: "opening",
        percent: 12,
        label: "Writing opening…",
      })
    );
    const line2 = new TextDecoder().decode(
      encodeNdjsonLine({
        type: "progress",
        step: "art",
        percent: 66,
        completed: 1,
        total: 2,
        label: "Painting art (1 of 2)…",
      })
    );
    const line3 = new TextDecoder().decode(
      encodeNdjsonLine({
        type: "done",
        data: { storyId: "story-abc" },
      })
    );

    const combined = line1 + line2 + line3;
    const mid = Math.floor(line1.length / 2);
    const res = makeChunkedNdjsonResponse([
      combined.slice(0, mid),
      combined.slice(mid, line1.length + 10),
      combined.slice(line1.length + 10),
    ]);

    const seen: StreamProgressPayload[] = [];
    const data = await readNdjsonProgressStream<{ storyId: string }>(res, (evt) =>
      seen.push(evt)
    );

    assert.equal(data.storyId, "story-abc");
    assert.equal(seen.length, 2);
    assert.equal(seen[0].step, "opening");
    assert.equal(seen[0].percent, 12);
    assert.equal(seen[1].step, "art");
    assert.equal(seen[1].completed, 1);
    assert.equal(seen[1].total, 2);
  });

  it("throws server error event from NDJSON stream and falls back cleanly for plain JSON", async () => {
    const errRes = makeChunkedNdjsonResponse([
      new TextDecoder().decode(
        encodeNdjsonLine({
          type: "progress",
          step: "opening",
          percent: 12,
          label: "Writing…",
        })
      ),
      new TextDecoder().decode(
        encodeNdjsonLine({
          type: "error",
          error: "Provider temporarily busy.",
          status: 503,
        })
      ),
    ]);

    await assert.rejects(
      () => readNdjsonProgressStream(errRes, () => {}),
      /Provider temporarily busy\./
    );

    const jsonRes = new Response(JSON.stringify({ ok: true, id: 7 }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
    const parsed = await readNdjsonProgressStream<{ ok: boolean; id: number }>(
      jsonRes,
      () => {
        throw new Error("Should not emit progress for plain JSON");
      }
    );
    assert.deepEqual(parsed, { ok: true, id: 7 });
  });
});

describe("Sprint 3.7 — POST /api/stories streaming and backward compatibility", () => {
  let tmpDir = "";
  let prevBackend: string | undefined;
  let prevDataDir: string | undefined;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "loom-s37-"));
    prevBackend = process.env.LOOM_STORAGE_BACKEND;
    prevDataDir = process.env.LOOM_DATA_DIR;
    process.env.LOOM_STORAGE_BACKEND = "local";
    process.env.LOOM_DATA_DIR = tmpDir;
  });

  after(async () => {
    if (prevBackend === undefined) delete process.env.LOOM_STORAGE_BACKEND;
    else process.env.LOOM_STORAGE_BACKEND = prevBackend;
    if (prevDataDir === undefined) delete process.env.LOOM_DATA_DIR;
    else process.env.LOOM_DATA_DIR = prevDataDir;
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const validBody = {
    title: "Signal at Low Tide",
    genre: "Coastal Noir",
    premise: "A decommissioned harbor radio begins reading tomorrow's names aloud.",
    artStyle: "Impasto coastal oil noir",
    modelConfig: {
      ...DEFAULT_MODEL_CONFIG,
      textProvider: "mock" as const,
      imageProvider: "mock" as const,
      mockLatencyMs: 100,
    },
  };

  const filesIn = (folder: string) =>
    fs.readdir(path.join(tmpDir, folder), { recursive: true }).catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return [];
        throw err;
      }
    );
  const stories = () => filesIn("stories");

  it("does not save a cancelled opening, even when artwork finishes immediately", async () => {
    const before = await stories();
    const controller = new AbortController();
    const create = (signal?: AbortSignal) => createStoryPost(new Request(
      "http://127.0.0.1/api/stories",
      {
        method: "POST",
        signal,
        headers: { Accept: NDJSON_CONTENT_TYPE, "Content-Type": "application/json" },
        body: JSON.stringify(validBody),
      }
    ));
    const response = await create(controller.signal);
    const events: string[] = [];
    await assert.rejects(readNdjsonProgressStream(response, ({ step }) => {
      events.push(step);
      if (step === "art") controller.abort();
    }), /Connection closed/);
    assert.ok(events.includes("art"));
    assert.ok(!events.includes("saving"));
    assert.deepEqual(await stories(), before);

    const retry = await readNdjsonProgressStream<{ story: Story }>(
      await create(), () => {}
    );
    assert.deepEqual((await stories()).sort(), [...before, retry.story.id + ".json"].sort());
  });

  for (const source of ["request", "reader"] as const) {
    it(`stops every in-flight painting when the ${source} is cancelled`, async (t) => {
      const before = await filesIn("assets");
      const saves = await stories();
      const usage = () => getStoryStore().listUsageEvents("local-default");
      const previousUsage = await usage();
      const controller = new AbortController();
      const signals: (AbortSignal | null | undefined)[] = [];
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => { resume = resolve; });
      // Simulate a provider that finishes despite cancellation.
      t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
        signals.push(init?.signal);
        // Finish one painting before request cancellation. Keep all pending
        // for the reader-only case to verify cancellation before any write.
        if (source === "reader" || signals.length > 1) await pending;
        return Response.json({ data: [{ b64_json: "aW1hZ2U=" }] });
      });
      const response = await createStoryPost(new Request("http://127.0.0.1/api/stories", {
        method: "POST",
        signal: controller.signal,
        headers: { Accept: NDJSON_CONTENT_TYPE, "Content-Type": "application/json" },
        body: JSON.stringify({
          ...validBody,
          modelConfig: {
            ...validBody.modelConfig,
            imageProvider: "custom",
            customBaseUrl: "http://127.0.0.1:1234/v1",
          },
        }),
      }));
      const reader = response.body!.getReader();
      const decode = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value));
      assert.equal((await decode()).step, "opening");
      assert.equal((await decode()).step, "art");
      assert.ok(signals.length > 1);
      let cancelled: Promise<void> | undefined;
      if (source === "request") {
        assert.equal((await decode()).completed, 1);
        assert.ok((await filesIn("assets")).length > before.length);
        controller.abort();
      } else {
        cancelled = reader.cancel();
      }
      const allAborted = signals.every((signal) => signal?.aborted);
      resume();
      await cancelled;
      assert.equal((await reader.read()).done, true);
      assert.ok(allAborted, "each painting must receive the cancellation signal");
      assert.deepEqual(await filesIn("assets"), before);
      assert.deepEqual(await stories(), saves);
      const addedUsage = (await usage()).filter(
        (event) => !previousUsage.some((old) => old.id === event.id)
      );
      assert.equal(addedUsage.length, signals.length);
      assert.ok(addedUsage.every((event) => event.storyId === null));
    });
  }

  it("targets only the opening's uploaded files in simulated cloud storage", async () => {
    const removed: string[] = [];
    const client = {
      storage: {
        from(bucket: string) {
          assert.equal(bucket, "loom-assets");
          return {
            async remove(paths: string[]) {
              removed.push(...paths);
              return { error: null };
            },
          };
        },
      },
    } as unknown as SupabaseClient;
    const store = new SupabaseStoryStore("", "", client);
    await store.discardOpeningAssets("story-new", ["loc_harbor.png", "voice 1.jpg"]);
    assert.deepEqual(removed, ["story-new/loc_harbor.png", "story-new/voice_1.jpg"]);
  });

  it("keeps plain JSON 201 response unchanged when Accept does not request NDJSON", async () => {
    const req = new Request("http://127.0.0.1:3000/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validBody),
    });

    const res = await createStoryPost(req);
    assert.equal(res.status, 201);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    const json = (await res.json()) as { story: Story };
    assert.ok(json.story.id.startsWith("story-"));
    assert.equal(json.story.title, validBody.title);
  });

  it("streams real opening -> art -> saving milestones over NDJSON and persists story", async () => {
    const req = new Request("http://127.0.0.1:3000/api/stories", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: NDJSON_CONTENT_TYPE,
      },
      body: JSON.stringify(validBody),
    });

    const res = await createStoryPost(req);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /application\/x-ndjson/);

    const events: StreamProgressPayload[] = [];
    const data = await readNdjsonProgressStream<{ story: Story }>(res, (evt) =>
      events.push(evt)
    );

    assert.ok(data.story.id.startsWith("story-"));
    assert.ok(events.some((e) => e.step === "opening"));
    assert.ok(events.some((e) => e.step === "art"));
    assert.ok(events.some((e) => e.step === "saving"));

    const percents = events
      .map((e) => e.percent)
      .filter((p): p is number => typeof p === "number");
    for (let i = 1; i < percents.length; i++) {
      assert.ok(
        percents[i] >= percents[i - 1],
        `Expected non-decreasing progress percent, saw ${percents.join(", ")}`
      );
    }

    const savedPath = path.join(tmpDir, "stories", `${data.story.id}.json`);
    const savedRaw = await fs.readFile(savedPath, "utf8");
    assert.ok(savedRaw.includes(validBody.title));
  });

  it("still returns HTTP 400 JSON before streaming on invalid request bodies", async () => {
    const req = new Request("http://127.0.0.1:3000/api/stories", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: NDJSON_CONTENT_TYPE,
      },
      body: JSON.stringify({ title: "" }),
    });

    const res = await createStoryPost(req);
    assert.equal(res.status, 400);
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
  });
});
