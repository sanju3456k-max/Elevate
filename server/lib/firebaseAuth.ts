import crypto from "crypto";

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  signInProvider: string | null;
}

interface JwkKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
}

const FIREBASE_PROJECT_ID_DEFAULT = process.env.FIREBASE_PROJECT_ID || "mock-math-test";
const GOOGLE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const DEFAULT_ADMIN_EMAILS = ["sanju3456k@gmail.com"];

let cachedKeys = new Map<string, crypto.KeyObject>();
let cacheExpiresAt = 0;

function decodeJwtPart<T>(part: string): T | null {
  try {
    const json = Buffer.from(part, "base64url").toString("utf8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function getGooglePublicKey(kid: string): Promise<crypto.KeyObject | null> {
  const now = Date.now();
  if (now < cacheExpiresAt && cachedKeys.has(kid)) {
    return cachedKeys.get(kid) || null;
  }
  try {
    const res = await fetch(GOOGLE_JWKS_URL);
    if (!res.ok) return cachedKeys.get(kid) || null;
    const cc = res.headers.get("Cache-Control") || "";
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const ttlSeconds = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

    const data = (await res.json()) as { keys?: JwkKey[] };
    const nextMap = new Map<string, crypto.KeyObject>();
    for (const jwk of data.keys || []) {
      if (!jwk.kid || jwk.kty !== "RSA") continue;
      const keyObj = crypto.createPublicKey({
        key: { kty: "RSA", n: jwk.n, e: jwk.e },
        format: "jwk",
      });
      nextMap.set(jwk.kid, keyObj);
    }
    cachedKeys = nextMap;
    cacheExpiresAt = now + ttlSeconds * 1000;
    return cachedKeys.get(kid) || null;
  } catch {
    return cachedKeys.get(kid) || null;
  }
}

export async function verifyFirebaseToken(
  token: string,
  projectId = FIREBASE_PROJECT_ID_DEFAULT
): Promise<VerifiedFirebaseUser | null> {
  const trimmed = String(token || "").trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeJwtPart<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    firebase?: { sign_in_provider?: string };
  }>(payloadB64);

  const isEmulatorToken =
    Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST) && header.alg === "none";

  if (!header || !payload) return null;
  if (!isEmulatorToken && (header.alg !== "RS256" || !header.kid)) return null;
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (!payload.sub || typeof payload.sub !== "string") return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) return null;

  const provider = payload.firebase?.sign_in_provider || null;
  if (provider === "anonymous") return null;

  if (!isEmulatorToken) {
    const publicKey = await getGooglePublicKey(header.kid!);
    if (!publicKey) return null;

    const sigBuf = Buffer.from(sigB64, "base64url");
    const isValid = crypto.verify(
      "RSA-SHA256",
      Buffer.from(`${headerB64}.${payloadB64}`),
      publicKey,
      sigBuf
    );
    if (!isValid) return null;
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email.toLowerCase().trim() : null,
    emailVerified: Boolean(payload.email_verified),
    name: typeof payload.name === "string" ? payload.name.trim() : null,
    signInProvider: provider,
  };
}

export function resolveUserRole(user: VerifiedFirebaseUser): "admin" | "student" {
  if (!user.email || !user.emailVerified) return "student";
  const allowlist = new Set(DEFAULT_ADMIN_EMAILS);
  const extra = process.env.ADMIN_EMAILS || "";
  for (const item of extra.split(",")) {
    const normalized = item.trim().toLowerCase();
    if (normalized) allowlist.add(normalized);
  }
  return allowlist.has(user.email) ? "admin" : "student";
}

export function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (origin === "https://localhost" || origin === "capacitor://localhost") return true;

  const allowed = new Set([
    "https://mock-math-test.web.app",
    "https://mock-math-test.firebaseapp.com",
    "https://labselevate.vercel.app",
  ]);
  const extra = process.env.ALLOWED_ORIGINS || "";
  for (const item of extra.split(",")) {
    const normalized = item.trim().replace(/\/+$/, "");
    if (normalized) allowed.add(normalized);
  }
  return allowed.has(origin.replace(/\/+$/, ""));
}
