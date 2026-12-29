import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { summarizeUsageEvents } from "@/lib/ai/usage-pricing";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const storyId = searchParams.get("storyId")?.trim() || undefined;
  const store = getStoryStore();

  const [events, stories] = await Promise.all([
    store.listUsageEvents(auth.user.id, { limit: 1000 }),
    store.listStories(auth.user.id),
  ]);

  const storyTitles: Record<string, string> = {};
  for (const s of stories) {
    storyTitles[s.id] = s.title;
  }

  return NextResponse.json(
    summarizeUsageEvents(events, storyTitles, storyId)
  );
}

export async function DELETE(request: Request) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const storyId = searchParams.get("storyId")?.trim() || undefined;
  const store = getStoryStore();

  await store.clearUsageEvents(auth.user.id, storyId);
  return NextResponse.json({ ok: true });
}
