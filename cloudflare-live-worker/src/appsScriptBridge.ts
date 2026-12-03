export interface EncryptedBridgeEnvelope {
  version: 1;
  timestamp: number;
  nonce: string;
  ciphertextB64: string;
  signature: string;
}

export interface BridgeD1PreparedStatement {
  bind(...values: unknown[]): BridgeD1PreparedStatement;
  run(): Promise<{ meta?: { changes?: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}

export interface BridgeD1Database {
  prepare(query: string): BridgeD1PreparedStatement;
}

export interface BridgeAuditEntry {
  direction: "inbound_gas" | "outbound_gas";
  action: string;
  actorEmail?: string | null;
  status: "ok" | "rejected" | "error";
  detail?: Record<string, unknown>;
}

const MAX_CLOCK_SKEW_MS = 90_000;
const NONCE_TTL_MS = 120_000;
const MAX_CIPHERTEXT_B64_LEN = 4_000_000;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function hmacSha256Bytes(key: CryptoKey, message: string): Promise<Uint8Array> {
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(message));
  return new Uint8Array(sig);
}

export async function deriveBridgeKeys(
  hmacSecret: string,
  explicitEncKey?: string
): Promise<{ hmacKey: CryptoKey; encKey: CryptoKey; encKeyString: string }> {
  const cleanHmac = String(hmacSecret || "").trim();
  if (!cleanHmac) {
    throw new Error("APPS_SCRIPT_HMAC_SECRET is not configured.");
  }

  let encKeyString = String(explicitEncKey || "").trim();
  if (!encKeyString) {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      textEncoder.encode(`elevate-aes-key-v1:${cleanHmac}`)
    );
    encKeyString = bytesToHex(new Uint8Array(digest));
  }

  const [hmacKey, encKey] = await Promise.all([
    importHmacKey(cleanHmac),
    importHmacKey(encKeyString),
  ]);
  return { hmacKey, encKey, encKeyString };
}

/**
 * Constant-time hex string equality check.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const normA = String(a || "").trim().toLowerCase();
  const normB = String(b || "").trim().toLowerCase();
  if (normA.length === 0 || normA.length !== normB.length) return false;
  let diff = 0;
  for (let i = 0; i < normA.length; i++) {
    diff |= normA.charCodeAt(i) ^ normB.charCodeAt(i);
  }
  return diff === 0;
}

export function generateBridgeNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return uint8ToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function xorWithKeystream(
  encKey: CryptoKey,
  nonce: string,
  inputBytes: Uint8Array
): Promise<Uint8Array> {
  const out = new Uint8Array(inputBytes.length);
  const blockCount = Math.ceil(inputBytes.length / 32);
  let offset = 0;
  for (let blockIdx = 0; blockIdx < blockCount; blockIdx++) {
    const stream = await hmacSha256Bytes(encKey, `${blockIdx}:${nonce}`);
    const take = Math.min(32, inputBytes.length - offset);
    for (let j = 0; j < take; j++) {
      out[offset + j] = inputBytes[offset + j] ^ stream[j];
    }
    offset += take;
  }
  return out;
}

/**
 * Encrypts a JSON-serializable payload with HMAC-SHA256-CTR and signs the envelope
 * (Encrypt-then-MAC) using the exact protocol supported natively by Google Apps Script Utilities.
 */
export async function encryptAndSignBridgePayload<T>(
  payload: T,
  secrets: { hmacSecret: string; encSecret?: string },
  options?: { timestamp?: number; nonce?: string }
): Promise<EncryptedBridgeEnvelope> {
  const { hmacKey, encKey } = await deriveBridgeKeys(secrets.hmacSecret, secrets.encSecret);
  const timestamp = options?.timestamp ?? Date.now();
  const nonce = options?.nonce ?? generateBridgeNonce();
  const plainBytes = textEncoder.encode(JSON.stringify(payload));
  const cipherBytes = await xorWithKeystream(encKey, nonce, plainBytes);
  const ciphertextB64 = uint8ToBase64(cipherBytes);
  const canonical = `v1.${timestamp}.${nonce}.${ciphertextB64}`;
  const signature = bytesToHex(await hmacSha256Bytes(hmacKey, canonical));

  return {
    version: 1,
    timestamp,
    nonce,
    ciphertextB64,
    signature,
  };
}

/**
 * Verifies timestamp freshness, constant-time HMAC signature, optional one-time nonce
 * claimer, and decrypts the bridge payload.
 */
export async function verifyAndDecryptBridgeEnvelope<T = Record<string, unknown>>(
  envelope: unknown,
  secrets: { hmacSecret: string; encSecret?: string },
  options?: {
    nowMs?: number;
    maxSkewMs?: number;
    claimNonce?: (nonce: string, expiresAtMs: number) => Promise<boolean>;
  }
): Promise<
  | { ok: true; payload: T; timestamp: number; nonce: string }
  | { ok: false; status: number; reason: string }
> {
  if (!envelope || typeof envelope !== "object") {
    return { ok: false, status: 400, reason: "Invalid bridge envelope." };
  }
  const env = envelope as Partial<EncryptedBridgeEnvelope>;
  if (env.version !== 1) {
    return { ok: false, status: 400, reason: "Unsupported bridge envelope version." };
  }
  if (typeof env.timestamp !== "number" || !Number.isFinite(env.timestamp)) {
    return { ok: false, status: 400, reason: "Missing or invalid timestamp." };
  }
  if (typeof env.nonce !== "string" || !/^[a-zA-Z0-9_-]{12,64}$/.test(env.nonce)) {
    return { ok: false, status: 400, reason: "Missing or invalid nonce format." };
  }
  if (
    typeof env.ciphertextB64 !== "string" ||
    env.ciphertextB64.length === 0 ||
    env.ciphertextB64.length > MAX_CIPHERTEXT_B64_LEN
  ) {
    return { ok: false, status: 400, reason: "Invalid encrypted payload size." };
  }
  if (typeof env.signature !== "string" || !/^[a-fA-F0-9]{64}$/.test(env.signature)) {
    return { ok: false, status: 401, reason: "Missing or malformed signature." };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const maxSkewMs = options?.maxSkewMs ?? MAX_CLOCK_SKEW_MS;
  if (Math.abs(nowMs - env.timestamp) > maxSkewMs) {
    return { ok: false, status: 401, reason: "Request timestamp expired or skewed." };
  }

  const { hmacKey, encKey } = await deriveBridgeKeys(secrets.hmacSecret, secrets.encSecret);
  const canonical = `v1.${env.timestamp}.${env.nonce}.${env.ciphertextB64}`;
  const expectedSig = bytesToHex(await hmacSha256Bytes(hmacKey, canonical));
  if (!timingSafeEqualHex(expectedSig, env.signature)) {
    return { ok: false, status: 401, reason: "Invalid HMAC signature." };
  }

  if (options?.claimNonce) {
    const claimed = await options.claimNonce(env.nonce, nowMs + NONCE_TTL_MS);
    if (!claimed) {
      return { ok: false, status: 401, reason: "Replay detected: nonce already used." };
    }
  }

  try {
    const cipherBytes = base64ToUint8(env.ciphertextB64);
    const plainBytes = await xorWithKeystream(encKey, env.nonce, cipherBytes);
    const decoded = textDecoder.decode(plainBytes);
    const parsed = JSON.parse(decoded) as T;
    return { ok: true, payload: parsed, timestamp: env.timestamp, nonce: env.nonce };
  } catch {
    return { ok: false, status: 400, reason: "Failed to decrypt bridge payload." };
  }
}

export async function claimD1BridgeNonce(
  db: BridgeD1Database | undefined,
  nonce: string,
  expiresAtMs: number
): Promise<boolean> {
  if (!db) return true;
  const nowMs = Date.now();
  try {
    // Opportunistically clean expired nonces so table stays compact
    await db
      .prepare("DELETE FROM apps_script_nonces WHERE expires_at < ?")
      .bind(nowMs)
      .run()
      .catch(() => {});

    const res = await db
      .prepare(
        `INSERT INTO apps_script_nonces (nonce, expires_at)
         VALUES (?, ?)
         ON CONFLICT(nonce) DO NOTHING`
      )
      .bind(nonce, expiresAtMs)
      .run();

    const changes = Number((res as { meta?: { changes?: number } })?.meta?.changes ?? 0);
    return changes === 1;
  } catch (err) {
    // If migration 0004 has not yet been applied, fail open ONLY if table truly doesn't exist
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("no such table")) {
      return true;
    }
    return false;
  }
}

export async function recordAppsScriptAudit(
  db: BridgeD1Database | undefined,
  entry: BridgeAuditEntry
): Promise<void> {
  if (!db) return;
  try {
    const id = `gas_${Date.now()}_${generateBridgeNonce().slice(0, 8)}`;
    await db
      .prepare(
        `INSERT INTO apps_script_audit_logs (id, direction, action, actor_email, status, detail_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        entry.direction,
        entry.action.slice(0, 64),
        entry.actorEmail || null,
        entry.status,
        entry.detail ? JSON.stringify(entry.detail).slice(0, 4000) : null,
        new Date().toISOString()
      )
      .run();
  } catch {
    // Audit logging should never crash the bridge request path
  }
}

export async function listRecentAppsScriptAudits(
  db: BridgeD1Database | undefined,
  limit = 20
): Promise<
  Array<{
    id: string;
    direction: string;
    action: string;
    actorEmail: string | null;
    status: string;
    detailJson: string | null;
    createdAt: string;
  }>
> {
  if (!db) return [];
  try {
    const safeLimit = Math.max(1, Math.min(50, limit));
    const res = await db
      .prepare(
        `SELECT id, direction, action, actor_email, status, detail_json, created_at
         FROM apps_script_audit_logs
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .bind(safeLimit)
      .all<{
        id: string;
        direction: string;
        action: string;
        actor_email: string | null;
        status: string;
        detail_json: string | null;
        created_at: string;
      }>();

    return (res.results || []).map((r) => ({
      id: r.id,
      direction: r.direction,
      action: r.action,
      actorEmail: r.actor_email,
      status: r.status,
      detailJson: r.detail_json,
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}
