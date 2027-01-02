import crypto from "crypto";

export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export type SessionUser = {
  id: string;
  email: string;
  name?: string;
  role: string;
};

// Read on each call so a missing secret never breaks the build, only sign-in.
function getSecret(): string | null {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    console.error("SESSION_SECRET is not set; sign-in is disabled.");
    return null;
  }
  return secret;
}

export function hasSessionSecret(): boolean {
  return getSecret() !== null;
}

function sign(data: string, secret: string): Buffer {
  return crypto.createHmac("sha256", secret).update(data).digest();
}

export function createSessionToken(
  payload: object,
  maxAgeSeconds: number = SESSION_MAX_AGE_SECONDS,
): string {
  const secret = getSecret();
  if (!secret) throw new Error("SESSION_SECRET is not set");

  const exp = Math.floor(Date.now() / 1000) + maxAgeSeconds;
  const data = JSON.stringify({ ...payload, exp });
  const sig = sign(data, secret).toString("hex");
  return Buffer.from(JSON.stringify({ data, sig })).toString("base64url");
}

/** Returns the signed payload, or null if forged, expired or unverifiable. */
export function verifySessionToken<T>(token: string): T | null {
  const secret = getSecret();
  if (!secret) return null;

  try {
    const raw = Buffer.from(token, "base64url").toString("utf8");
    const { data, sig } = JSON.parse(raw);
    const given = Buffer.from(sig, "hex");
    const expected = sign(data, secret);
    if (
      given.length !== expected.length ||
      !crypto.timingSafeEqual(given, expected)
    ) {
      return null;
    }

    const { exp, ...payload } = JSON.parse(data);
    if (typeof exp !== "number" || exp <= Date.now() / 1000) return null;
    return payload as T;
  } catch {
    return null;
  }
}
