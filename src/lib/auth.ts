import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import type { AuthMode, AuthUser } from "./game/types";

const SESSION_COOKIE_NAME = "loom_session";
const ACCESS_COOKIE = "loom_sb_access";
const REFRESH_COOKIE = "loom_sb_refresh";

const LOCAL_DEFAULT_USER: AuthUser = {
  id: "local-default",
  email: "local@loom",
  displayName: "Local Player",
};

export interface AuthContext {
  mode: AuthMode;
  authRequired: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

function getSupabaseUrl(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
}

function getSupabaseAnonKey(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";
}

function getSupabaseServiceKey(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
}

export function isSupabaseAuthEnabled(): boolean {
  return Boolean(
    getSupabaseUrl() && (getSupabaseServiceKey() || getSupabaseAnonKey())
  );
}

export function createSupabaseAuthClient(): SupabaseClient {
  const url = getSupabaseUrl();
  const key = getSupabaseAnonKey() || getSupabaseServiceKey();
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function createSupabaseAdminClient(): SupabaseClient {
  const url = getSupabaseUrl();
  const key = getSupabaseServiceKey() || getSupabaseAnonKey();
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function mapSupabaseUser(raw: {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): AuthUser {
  const metaName =
    typeof raw.user_metadata?.display_name === "string"
      ? raw.user_metadata.display_name.trim()
      : "";
  const email = raw.email?.trim() || "";
  const fallbackName = email.includes("@") ? email.split("@")[0] : "Player";
  return {
    id: raw.id,
    email,
    displayName: metaName || fallbackName,
  };
}

function computeSessionToken(passcode: string): string {
  return crypto
    .createHmac("sha256", passcode)
    .update("loom-cyoa-authenticated-session-v1")
    .digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function setSupabaseAuthCookies(
  response: NextResponse,
  accessToken: string,
  refreshToken: string
): void {
  const secure = process.env.NODE_ENV === "production";
  response.cookies.set(ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  response.cookies.set(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export function clearAuthCookies(response: NextResponse): void {
  const secure = process.env.NODE_ENV === "production";
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, SESSION_COOKIE_NAME]) {
    response.cookies.set(name, "", {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: 0,
    });
  }
}

export function verifyPasscode(input: string): boolean {
  const expected = process.env.APP_PASSCODE?.trim();
  if (!expected) return true;
  return safeEqual(input.trim(), expected);
}

export function makeSessionToken(): string {
  const expected = process.env.APP_PASSCODE?.trim() ?? "";
  return computeSessionToken(expected);
}

export async function getAuthContext(): Promise<AuthContext> {
  if (isSupabaseAuthEnabled()) {
    const cookieStore = await cookies();
    const accessToken = cookieStore.get(ACCESS_COOKIE)?.value;
    const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;
    const authClient = createSupabaseAuthClient();

    if (accessToken) {
      const { data, error } = await authClient.auth.getUser(accessToken);
      if (!error && data.user) {
        return {
          mode: "supabase-auth",
          authRequired: true,
          authenticated: true,
          user: mapSupabaseUser(data.user),
        };
      }
    }

    if (refreshToken) {
      const { data, error } = await authClient.auth.refreshSession({
        refresh_token: refreshToken,
      });
      if (!error && data.session && data.user) {
        try {
          const secure = process.env.NODE_ENV === "production";
          cookieStore.set(ACCESS_COOKIE, data.session.access_token, {
            httpOnly: true,
            sameSite: "lax",
            secure,
            path: "/",
            maxAge: 60 * 60 * 24 * 7,
          });
          cookieStore.set(REFRESH_COOKIE, data.session.refresh_token, {
            httpOnly: true,
            sameSite: "lax",
            secure,
            path: "/",
            maxAge: 60 * 60 * 24 * 30,
          });
        } catch {
          // Read-only cookie context (e.g., Server Component render).
        }
        return {
          mode: "supabase-auth",
          authRequired: true,
          authenticated: true,
          user: mapSupabaseUser(data.user),
        };
      }
    }

    return {
      mode: "supabase-auth",
      authRequired: true,
      authenticated: false,
      user: null,
    };
  }

  const expected = process.env.APP_PASSCODE?.trim();
  if (!expected) {
    return {
      mode: "none",
      authRequired: false,
      authenticated: true,
      user: LOCAL_DEFAULT_USER,
    };
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const ok = Boolean(token && safeEqual(token, computeSessionToken(expected)));
  return {
    mode: "passcode",
    authRequired: true,
    authenticated: ok,
    user: ok ? LOCAL_DEFAULT_USER : null,
  };
}

export function isAuthRequired(): boolean {
  if (isSupabaseAuthEnabled()) return true;
  return Boolean(process.env.APP_PASSCODE && process.env.APP_PASSCODE.trim());
}

export async function isRequestAuthorized(): Promise<boolean> {
  const ctx = await getAuthContext();
  return ctx.authenticated;
}

export { ACCESS_COOKIE, REFRESH_COOKIE, SESSION_COOKIE_NAME };
