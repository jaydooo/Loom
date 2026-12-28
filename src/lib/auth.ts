import crypto from "node:crypto";
import { cookies } from "next/headers";

const SESSION_COOKIE_NAME = "loom_session";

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

export function isAuthRequired(): boolean {
  return Boolean(process.env.APP_PASSCODE && process.env.APP_PASSCODE.trim());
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

export async function isRequestAuthorized(): Promise<boolean> {
  const expected = process.env.APP_PASSCODE?.trim();
  if (!expected) return true;

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return false;
  return safeEqual(token, computeSessionToken(expected));
}

export { SESSION_COOKIE_NAME };
