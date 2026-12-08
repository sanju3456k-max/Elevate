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
  alg?: string;
  n: string;
  e: string;
}

const FIREBASE_PROJECT_ID_DEFAULT = "mock-math-test";
const GOOGLE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const DEFAULT_ADMIN_EMAILS = ["sanju3456k@gmail.com"];

let cachedKeys: Map<string, CryptoKey> = new Map();
let cacheExpiresAt = 0;

function base64UrlToUint8Array(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart<T>(part: string): T | null {
  try {
    const bytes = base64UrlToUint8Array(part);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

async function getGooglePublicKey(kid: string): Promise<CryptoKey | null> {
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
    const nextMap = new Map<string, CryptoKey>();
    for (const jwk of data.keys || []) {
      if (!jwk.kid || jwk.kty !== "RSA") continue;
      const key = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"]
      );
      nextMap.set(jwk.kid, key);
    }

    cachedKeys = nextMap;
    cacheExpiresAt = now + ttlSeconds * 1000;
    return cachedKeys.get(kid) || null;
  } catch {
    return cachedKeys.get(kid) || null;
  }
}

/**
 * Verifies a Firebase ID token (RS256) and rejects anonymous/unauthenticated sessions.
 */
export async function verifyFirebaseToken(
  token: string,
  projectId = FIREBASE_PROJECT_ID_DEFAULT,
  allowEmulator = false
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

  if (!header || !payload) return null;
  const isEmulatorToken = allowEmulator && header.alg === "none";
  if (!isEmulatorToken && (header.alg !== "RS256" || !header.kid)) return null;
  const validProjectIds = isEmulatorToken ? new Set([projectId, "demo-no-project"]) : new Set([projectId]);
  if (!payload.aud || !validProjectIds.has(payload.aud)) return null;
  if (!payload.iss || !validProjectIds.has(payload.iss.replace("https://securetoken.google.com/", ""))) return null;
  if (!payload.sub || typeof payload.sub !== "string") return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) return null;

  // Restrict to signed-in non-anonymous users
  const provider = payload.firebase?.sign_in_provider || null;
  if (provider === "anonymous") return null;

  if (!isEmulatorToken) {
    const publicKey = await getGooglePublicKey(header.kid!);
    if (!publicKey) return null;

    const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sigBytes = base64UrlToUint8Array(sigB64);
    const isValid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      sigBytes,
      signedBytes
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

export function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export function resolveUserRole(
  user: VerifiedFirebaseUser,
  extraAdminEmails?: string
): "admin" | "student" {
  if (!user.email || !user.emailVerified) return "student";
  const allowlist = new Set(DEFAULT_ADMIN_EMAILS);
  if (extraAdminEmails) {
    for (const item of extraAdminEmails.split(",")) {
      const normalized = item.trim().toLowerCase();
      if (normalized) allowlist.add(normalized);
    }
  }
  return allowlist.has(user.email) ? "admin" : "student";
}

export function isOriginAllowed(origin: string | null, extraAllowedOrigins?: string): boolean {
  if (!origin) return true; // Non-browser or same-origin requests without Origin header
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (/^https?:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(origin)) {
    return true;
  }
  if (origin === "https://localhost" || origin === "capacitor://localhost") return true;

  const defaultAllowed = new Set([
    "https://mock-math-test.web.app",
    "https://mock-math-test.firebaseapp.com",
    "https://labselevate.vercel.app",
  ]);
  if (extraAllowedOrigins) {
    for (const item of extraAllowedOrigins.split(",")) {
      const normalized = item.trim().replace(/\/+$/, "");
      if (normalized) defaultAllowed.add(normalized);
    }
  }
  return defaultAllowed.has(origin.replace(/\/+$/, ""));
}

export function buildCorsHeaders(
  request: Request,
  extraAllowedOrigins?: string
): Record<string, string> {
  const origin = request.headers.get("Origin");
  const base: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-YouTube-Api-Key",
    Vary: "Origin",
  };
  if (origin && isOriginAllowed(origin, extraAllowedOrigins)) {
    base["Access-Control-Allow-Origin"] = origin;
  }
  return base;
}
