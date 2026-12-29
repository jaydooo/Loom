import { NextResponse } from "next/server";
import {
  clearAuthCookies,
  createSupabaseAdminClient,
  createSupabaseAuthClient,
  isAuthRequired,
  isSupabaseAuthEnabled,
  makeSessionToken,
  SESSION_COOKIE_NAME,
  setSupabaseAuthCookies,
  verifyPasscode,
} from "@/lib/auth";
import { AuthRequestSchema } from "@/lib/game/schema";
import { getStoryStore } from "@/lib/storage";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (isSupabaseAuthEnabled()) {
    const parsed = AuthRequestSchema.safeParse(rawBody);
    if (!parsed.success || !("action" in parsed.data)) {
      return NextResponse.json(
        { error: "Enter a valid email and password (8+ characters for sign up)." },
        { status: 400 }
      );
    }

    const store = getStoryStore();
    const authClient = createSupabaseAuthClient();

    if (parsed.data.action === "signup") {
      const { email, password, displayName } = parsed.data;
      const derivedName =
        displayName?.trim() ||
        (email.includes("@") ? email.split("@")[0] : "Player");
      const adminClient = createSupabaseAdminClient();
      const { data: created, error: createError } =
        await adminClient.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { display_name: derivedName },
        });

      if (createError || !created.user) {
        const message = createError?.message || "Could not create account.";
        const isDuplicate = /already|exists|registered/i.test(message);
        return NextResponse.json(
          {
            error: isDuplicate
              ? "An account with this email already exists. Try signing in."
              : message,
          },
          { status: isDuplicate ? 409 : 400 }
        );
      }

      await store.upsertProfile(created.user.id, { displayName: derivedName });

      const { data: signedIn, error: signInError } =
        await authClient.auth.signInWithPassword({ email, password });
      if (signInError || !signedIn.session || !signedIn.user) {
        return NextResponse.json(
          { error: signInError?.message || "Account created, please sign in." },
          { status: 500 }
        );
      }

      const response = NextResponse.json({
        ok: true,
        authenticated: true,
        user: {
          id: signedIn.user.id,
          email: signedIn.user.email ?? email,
          displayName: derivedName,
        },
      });
      setSupabaseAuthCookies(
        response,
        signedIn.session.access_token,
        signedIn.session.refresh_token
      );
      return response;
    }

    // Sign in existing account
    const { email, password } = parsed.data;
    const { data, error } = await authClient.auth.signInWithPassword({
      email,
      password,
    });
    if (error || !data.session || !data.user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const metaName =
      typeof data.user.user_metadata?.display_name === "string"
        ? data.user.user_metadata.display_name.trim()
        : "";
    const existingProfile = await store.getProfile(data.user.id);
    const displayName =
      existingProfile?.displayName ||
      metaName ||
      (email.includes("@") ? email.split("@")[0] : "Player");
    if (!existingProfile) {
      await store.upsertProfile(data.user.id, { displayName });
    }

    const response = NextResponse.json({
      ok: true,
      authenticated: true,
      user: {
        id: data.user.id,
        email: data.user.email ?? email,
        displayName,
      },
    });
    setSupabaseAuthCookies(
      response,
      data.session.access_token,
      data.session.refresh_token
    );
    return response;
  }

  // Legacy single-passcode / local mode
  if (!isAuthRequired()) {
    return NextResponse.json({ ok: true, authRequired: false });
  }

  const passcode =
    rawBody &&
    typeof rawBody === "object" &&
    typeof (rawBody as { passcode?: unknown }).passcode === "string"
      ? (rawBody as { passcode: string }).passcode
      : "";
  if (!verifyPasscode(passcode)) {
    return NextResponse.json({ error: "Incorrect passcode." }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true, authenticated: true });
  response.cookies.set(SESSION_COOKIE_NAME, makeSessionToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  clearAuthCookies(response);
  return response;
}
