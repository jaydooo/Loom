import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { CommitSchema } from "@/lib/game/schema";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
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
  const result = await store.commitNode(
    id,
    {
      nodeId: parsed.data.nodeId,
      mode: parsed.data.mode ?? "advance",
      expectedParentNodeId: parsed.data.expectedParentNodeId,
      expectedParentRevision: parsed.data.expectedParentRevision,
    },
    auth.user.id
  );

  if (result.status === "not_found") {
    return NextResponse.json(
      { error: "Story or node not found." },
      { status: 404 }
    );
  }

  if (result.status === "conflict") {
    const message =
      result.reason === "cursor_mismatch"
        ? "This story moved forward in another tab or window. Reloading latest scene."
        : result.reason === "uncommitted_rewind_target"
          ? "Cannot rewind to an uncommitted draft."
          : result.reason === "stale_draft_revision"
          ? "Your gear or stats changed before this choice locked in. Updating this scene."
          : result.reason === "check_unavailable"
            ? "That check is locked or already spent on this timeline."
            : "This choice no longer matches the current scene.";
    return NextResponse.json(
      {
        error: message,
        code: result.reason,
        currentNodeId: result.currentNodeId,
        visitedNodeIds: result.visitedNodeIds,
        updatedAt: result.updatedAt,
      },
      { status: 409 }
    );
  }

  return NextResponse.json({
    currentNodeId: result.currentNodeId,
    visitedNodeIds: result.visitedNodeIds,
    updatedAt: result.updatedAt,
    wasDraft: result.wasDraft,
    node: result.node,
    activeWorld: result.activeWorld,
  });
}
