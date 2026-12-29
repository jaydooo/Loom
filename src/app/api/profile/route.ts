import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/auth";
import { maskApiKeyBag } from "@/lib/crypto/vault";
import { PatchProfileSchema } from "@/lib/game/schema";
import { getStoryStore } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const store = getStoryStore();
  const profile = await store.getProfile(auth.user.id);
  const displayName = profile?.displayName || auth.user.displayName;

  return NextResponse.json({
    user: { ...auth.user, displayName },
    displayName,
    defaultModelConfig: profile?.defaultModelConfig ?? null,
    savedKeyHints: maskApiKeyBag(profile?.apiKeys ?? {}),
  });
}

export async function PATCH(request: Request) {
  const auth = await getAuthContext();
  if (!auth.authenticated || !auth.user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = PatchProfileSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid profile update.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const store = getStoryStore();
  const updated = await store.upsertProfile(auth.user.id, parsed.data);

  return NextResponse.json({
    ok: true,
    displayName: updated.displayName || auth.user.displayName,
    defaultModelConfig: updated.defaultModelConfig ?? null,
    savedKeyHints: maskApiKeyBag(updated.apiKeys),
  });
}
