import { NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import { CommitSchema } from "@/lib/game/schema";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!(await isRequestAuthorized())) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = CommitSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid commit payload.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const store = getStoryStore();
  const result = await store.updateCursor(id, parsed.data.nodeId);
  if (!result) {
    return NextResponse.json(
      { error: "Story or node not found." },
      { status: 404 }
    );
  }

  return NextResponse.json(result);
}
