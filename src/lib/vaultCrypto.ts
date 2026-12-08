/**
 * Elevate Encrypted Storage Crypto Engine
 *
 * Provides:
 * - `enc_v3_aes_`: Web Crypto AES-256-GCM authenticated encryption for async IndexedDB persistence
 * - `enc_v2_`: Synchronous FNV-1a keystream cipher fallback & legacy compatibility
 * - Safe transparent decoding for `enc_v3_aes_`, `enc_v2_`, and legacy plaintext values
 */

export const CIPHER_V2_PREFIX = 'enc_v2_';
export const CIPHER_V3_PREFIX = 'enc_v3_aes_';
const APP_SECRET_SALT = 'ELEVATE_SECURE_VAULT_CIPHER_2026_ALPHA9';
const MAGIC_PREFIX = 'ELV2_';

let cachedAesKeyPromise: Promise<CryptoKey | null> | null = null;
let cachedHardwareAesKeyPromise: Promise<CryptoKey | null> | null = null;
let activeHardwareSeedB64: string | null = null;

/**
 * Binds `vaultCrypto` AES-256-GCM encryption to a per-device AndroidKeyStore secret.
 */
export function setHardwareVaultKeySeed(seedB64: string | null | undefined): void {
  const clean = typeof seedB64 === 'string' ? seedB64.trim() : '';
  if (!clean || clean === activeHardwareSeedB64) return;
  activeHardwareSeedB64 = clean;
  cachedHardwareAesKeyPromise = null;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const CHUNK_SIZE = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += CHUNK_SIZE) {
    chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK_SIZE) as unknown as number[]));
  }
  return btoa(chunks.join(''));
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateKeyStream(nonce: string, length: number, salt: string = APP_SECRET_SALT): Uint8Array {
  const seed = `${nonce}:${salt}`;
  const keyStream = new Uint8Array(length);

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    h1 ^= seed.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= seed.charCodeAt(seed.length - 1 - i);
    h2 = Math.imul(h2, 0x01000193);
  }

  for (let i = 0; i < length; i++) {
    h1 = (h1 + h2 + i * 31) >>> 0;
    h2 = ((h2 << 7) | (h2 >>> 25)) ^ h1;
    keyStream[i] = (h1 ^ (h2 >>> 8) ^ (i & 0xff)) & 0xff;
  }
  return keyStream;
}

function computeChecksum(data: Uint8Array): string {
  let acc = 0x12345678;
  for (let i = 0; i < data.length; i++) {
    acc = ((acc << 5) - acc + data[i]) | 0;
  }
  return Math.abs(acc).toString(16).padStart(8, '0');
}

async function getLegacyAesGcmKey(): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  if (!cachedAesKeyPromise) {
    cachedAesKeyPromise = (async () => {
      try {
        const material = new TextEncoder().encode(`${APP_SECRET_SALT}:AES256GCM_V3`);
        const digest = await crypto.subtle.digest('SHA-256', material);
        return await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      } catch {
        return null;
      }
    })();
  }
  return cachedAesKeyPromise;
}

async function getHardwareAesGcmKey(): Promise<CryptoKey | null> {
  if (!activeHardwareSeedB64 || typeof crypto === 'undefined' || !crypto.subtle) return null;
  if (!cachedHardwareAesKeyPromise) {
    const seedSnapshot = activeHardwareSeedB64;
    cachedHardwareAesKeyPromise = (async () => {
      try {
        const material = new TextEncoder().encode(`${APP_SECRET_SALT}:${seedSnapshot}:HW_V1`);
        const digest = await crypto.subtle.digest('SHA-256', material);
        return await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
      } catch {
        return null;
      }
    })();
  }
  return cachedHardwareAesKeyPromise;
}

async function getAesGcmKey(): Promise<CryptoKey | null> {
  const hwKey = await getHardwareAesGcmKey();
  if (hwKey) return hwKey;
  return getLegacyAesGcmKey();
}

/**
 * Synchronous client-side cipher encryption (enc_v2_).
 */
export function encryptPayload(plainText: string): string {
  if (typeof plainText !== 'string') {
    plainText = JSON.stringify(plainText);
  }
  if (!plainText) return '';

  try {
    const tagged = `${MAGIC_PREFIX}${plainText}`;
    const plainBytes = new TextEncoder().encode(tagged);
    const nonce = Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
    const keyStream = generateKeyStream(nonce, plainBytes.length, APP_SECRET_SALT);

    const cipherBytes = new Uint8Array(plainBytes.length);
    for (let i = 0; i < plainBytes.length; i++) {
      cipherBytes[i] = plainBytes[i] ^ keyStream[i];
    }

    const checksum = computeChecksum(cipherBytes);
    const b64 = bytesToBase64(cipherBytes);
    return `${CIPHER_V2_PREFIX}${nonce}_${checksum}_${b64}`;
  } catch (err) {
    console.warn('[VaultCrypto] Sync encryption failed, fallback to raw:', err);
    return plainText;
  }
}

/**
 * Synchronous client-side cipher decryption (enc_v2_ & legacy plaintext).
 */
export function decryptPayload(cipherOrRaw: string | null): string | null {
  if (cipherOrRaw === null || typeof cipherOrRaw !== 'string') return null;
  const trimmed = cipherOrRaw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith(CIPHER_V3_PREFIX)) return null;
  if (!trimmed.startsWith(CIPHER_V2_PREFIX)) return trimmed;

  try {
    const payload = trimmed.slice(CIPHER_V2_PREFIX.length);
    const parts = payload.split('_');
    if (parts.length < 3) return null;

    const nonce = parts[0];
    const expectedChecksum = parts[1];
    const b64 = parts.slice(2).join('_');
    const cipherBytes = base64ToBytes(b64);

    if (computeChecksum(cipherBytes) !== expectedChecksum) {
      console.warn('[VaultCrypto] Integrity checksum mismatch on enc_v2 ciphertext');
    }

    const candidateSalts: string[] = [APP_SECRET_SALT];
    if (typeof window !== 'undefined') {
      try {
        const nav = window.navigator;
        const host = window.location.hostname || 'localhost';
        const lang = nav.language || 'en';
        const w = window.screen?.width || 0;
        const h = window.screen?.height || 0;
        candidateSalts.push(`${host}:${lang}:${w}x${h}:${APP_SECRET_SALT}`);
        candidateSalts.push(`${host}:${lang}:${h}x${w}:${APP_SECRET_SALT}`);
        candidateSalts.push(`${host}:${lang}:${APP_SECRET_SALT}`);
        candidateSalts.push(`localhost:${lang}:${w}x${h}:${APP_SECRET_SALT}`);
        candidateSalts.push(`localhost:${lang}:${h}x${w}:${APP_SECRET_SALT}`);
        candidateSalts.push(`labselevate.vercel.app:${lang}:${w}x${h}:${APP_SECRET_SALT}`);
        candidateSalts.push(`labselevate.vercel.app:${lang}:${h}x${w}:${APP_SECRET_SALT}`);
      } catch {}
    }

    for (const salt of candidateSalts) {
      try {
        const keyStream = generateKeyStream(nonce, cipherBytes.length, salt);
        const plainBytes = new Uint8Array(cipherBytes.length);
        for (let i = 0; i < cipherBytes.length; i++) {
          plainBytes[i] = cipherBytes[i] ^ keyStream[i];
        }

        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(plainBytes);
        if (decoded.startsWith(MAGIC_PREFIX)) {
          return decoded.slice(MAGIC_PREFIX.length);
        }
        if (decoded.includes('\uFFFD') || decoded.includes('\u0000')) continue;

        const firstChar = decoded.trim().charAt(0);
        if (firstChar === '{' || firstChar === '[' || firstChar === '"') {
          try {
            JSON.parse(decoded);
            return decoded;
          } catch {
            continue;
          }
        }

        if (
          decoded === 'true' ||
          decoded === 'false' ||
          decoded === 'null' ||
          decoded === 'light' ||
          decoded === 'dark' ||
          !isNaN(Number(decoded))
        ) {
          return decoded;
        }

        const isCleanAscii = /^[a-zA-Z0-9_\-\s.,:;!?@()]+$/.test(decoded.trim());
        if (isCleanAscii && decoded.trim().length > 0) {
          return decoded;
        }
      } catch {}
    }

    console.warn('[VaultCrypto] Decryption failed for all candidate salts, returning null');
    return null;
  } catch (err) {
    console.warn('[VaultCrypto] Decryption exception, returning null:', err);
    return null;
  }
}

/**
 * Asynchronous authenticated AES-256-GCM encryption for IndexedDB disk storage.
 * Falls back cleanly to `enc_v2_` when Web Crypto SubtleCrypto is unavailable.
 */
export async function encryptPayloadAsync(plainText: string): Promise<string> {
  if (typeof plainText !== 'string') {
    plainText = JSON.stringify(plainText);
  }
  if (!plainText) return '';

  try {
    const key = await getAesGcmKey();
    if (key && typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(plainText);
      const buf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
      const ivB64 = bytesToBase64(iv);
      const cipherB64 = bytesToBase64(new Uint8Array(buf));
      return `${CIPHER_V3_PREFIX}${ivB64}_${cipherB64}`;
    }
  } catch (err) {
    console.warn('[VaultCrypto] AES-GCM encryption fallback to enc_v2:', err);
  }

  return encryptPayload(plainText);
}

/**
 * Asynchronous decryption supporting AES-256-GCM (`enc_v3_aes_`), `enc_v2_`, and legacy plaintext.
 */
export async function decryptPayloadAsync(cipherOrRaw: string | null | undefined): Promise<string | null> {
  if (cipherOrRaw === null || cipherOrRaw === undefined || typeof cipherOrRaw !== 'string') return null;
  const trimmed = cipherOrRaw.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith(CIPHER_V3_PREFIX)) {
    try {
      const body = trimmed.slice(CIPHER_V3_PREFIX.length);
      const sep = body.indexOf('_');
      if (sep <= 0) return null;
      const iv = base64ToBytes(body.slice(0, sep));
      const cipherBytes = base64ToBytes(body.slice(sep + 1));

      const hwKey = await getHardwareAesGcmKey();
      if (hwKey) {
        try {
          const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, hwKey, cipherBytes);
          return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(plainBuf));
        } catch {
          // Fall through to legacy key for seamless migration
        }
      }

      const legacyKey = await getLegacyAesGcmKey();
      if (!legacyKey) return null;
      const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, legacyKey, cipherBytes);
      return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(plainBuf));
    } catch (err) {
      console.warn('[VaultCrypto] AES-GCM decryption failed, returning null:', err);
      return null;
    }
  }

  return decryptPayload(trimmed);
}

export async function sealJsonAsync(value: unknown): Promise<string> {
  return encryptPayloadAsync(JSON.stringify(value));
}

export async function unsealJsonAsync<T = unknown>(
  record: { encData?: string; data?: T; value?: T } | null | undefined
): Promise<T | null> {
  if (!record) return null;
  if (typeof record.encData === 'string' && record.encData.length > 0) {
    const plain = await decryptPayloadAsync(record.encData);
    if (!plain) return null;
    try {
      return JSON.parse(plain) as T;
    } catch {
      return null;
    }
  }
  if (record.data !== undefined) return record.data;
  if (record.value !== undefined) return record.value;
  return null;
}

export function isEncryptedString(raw: unknown): boolean {
  return typeof raw === 'string' && (raw.startsWith(CIPHER_V3_PREFIX) || raw.startsWith(CIPHER_V2_PREFIX));
}

const BIN_MAGIC_V3 = new Uint8Array([0x45, 0x4c, 0x56, 0x42, 0x33, 0x00, 0x00, 0x00]); // "ELVB3\0\0\0"
const BIN_MAGIC_V2 = new Uint8Array([0x45, 0x4c, 0x56, 0x42, 0x32, 0x00, 0x00, 0x00]); // "ELVB2\0\0\0"

function hasMagicHeader(bytes: Uint8Array, magic: Uint8Array): boolean {
  if (bytes.byteLength < magic.byteLength) return false;
  for (let i = 0; i < magic.byteLength; i++) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

/**
 * Encrypts binary payloads (e.g. cached batch PDFs/images) in-place as AES-256-GCM ArrayBuffer
 * without base64 bloat, with an XOR keystream fallback when SubtleCrypto is unavailable.
 */
export async function sealBinaryAsync(plain: ArrayBuffer): Promise<ArrayBuffer> {
  const plainBytes = new Uint8Array(plain);
  try {
    const key = await getAesGcmKey();
    if (key && typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
      const cipherBytes = new Uint8Array(cipherBuf);
      const out = new Uint8Array(BIN_MAGIC_V3.length + iv.length + cipherBytes.length);
      out.set(BIN_MAGIC_V3, 0);
      out.set(iv, BIN_MAGIC_V3.length);
      out.set(cipherBytes, BIN_MAGIC_V3.length + iv.length);
      return out.buffer;
    }
  } catch (err) {
    console.warn('[VaultCrypto] Binary AES-GCM fallback to ELVB2:', err);
  }

  const nonceStr = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  const nonceBytes = new TextEncoder().encode(nonceStr);
  const keyStream = generateKeyStream(nonceStr, plainBytes.length, APP_SECRET_SALT);
  const out = new Uint8Array(BIN_MAGIC_V2.length + nonceBytes.length + plainBytes.length);
  out.set(BIN_MAGIC_V2, 0);
  out.set(nonceBytes, BIN_MAGIC_V2.length);
  const offset = BIN_MAGIC_V2.length + nonceBytes.length;
  for (let i = 0; i < plainBytes.length; i++) {
    out[offset + i] = plainBytes[i] ^ keyStream[i];
  }
  return out.buffer;
}

/**
 * Decrypts binary payloads created by `sealBinaryAsync`.
 * Returns `null` if the buffer is unencrypted or authentication fails.
 */
export async function openBinaryAsync(cipherBuf: ArrayBuffer): Promise<ArrayBuffer | null> {
  if (!cipherBuf || cipherBuf.byteLength < 16) return null;
  const bytes = new Uint8Array(cipherBuf);

  if (hasMagicHeader(bytes, BIN_MAGIC_V3)) {
    try {
      const ivStart = BIN_MAGIC_V3.length;
      const ivEnd = ivStart + 12;
      if (bytes.byteLength <= ivEnd) return null;
      const iv = bytes.slice(ivStart, ivEnd);
      const cipherBytes = bytes.slice(ivEnd);

      const hwKey = await getHardwareAesGcmKey();
      if (hwKey) {
        try {
          return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, hwKey, cipherBytes);
        } catch {
          // Fall through to legacy key
        }
      }

      const legacyKey = await getLegacyAesGcmKey();
      if (!legacyKey) return null;
      return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, legacyKey, cipherBytes);
    } catch (err) {
      console.warn('[VaultCrypto] Binary AES-GCM decryption failed:', err);
      return null;
    }
  }

  if (hasMagicHeader(bytes, BIN_MAGIC_V2)) {
    try {
      const nonceStart = BIN_MAGIC_V2.length;
      const nonceEnd = nonceStart + 8;
      if (bytes.byteLength <= nonceEnd) return null;
      const nonceStr = new TextDecoder().decode(bytes.slice(nonceStart, nonceEnd));
      const payloadLen = bytes.byteLength - nonceEnd;
      const keyStream = generateKeyStream(nonceStr, payloadLen, APP_SECRET_SALT);
      const out = new Uint8Array(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        out[i] = bytes[nonceEnd + i] ^ keyStream[i];
      }
      return out.buffer;
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Computes a deterministic salted hash key so batch document IDs / Drive IDs are not stored plaintext in IndexedDB keys.
 */
export async function hashCacheKeyAsync(rawKey: string): Promise<string> {
  const input = `${APP_SECRET_SALT}:CACHE_KEY:${rawKey}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `bdoc_${hex}`;
    }
  } catch {}
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `bdoc_${(h >>> 0).toString(16).padStart(8, '0')}`;
}
