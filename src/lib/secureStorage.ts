/**
 * Elevate Enterprise Encrypted IndexedDB Storage Vault
 *
 * High-capacity (GB-scale) encrypted client storage backed by IndexedDB (`MathMockPwaDB`)
 * with a synchronous L1 in-memory mirror hydrated before React mounts.
 *
 * Features:
 * - Zero 5 MB localStorage ceiling (`navigator.storage.persist()` + IndexedDB `encryptedVault`)
 * - Asynchronous Web Crypto AES-256-GCM encryption on disk (`enc_v3_aes_`) with `enc_v2_` fallback
 * - Synchronous L1 RAM reads/writes (`0ms` React initialization latency)
 * - Automatic, zero-data-loss migration & cleanup from legacy localStorage (preserving Firebase SDK keys)
 */

import {
  clearEncryptedVault,
  deleteEncryptedVaultEntry,
  getAllEncryptedVaultEntries,
  migrateAllLocalStorageToIndexedDB,
  putEncryptedVaultEntriesBatch,
  putEncryptedVaultEntry,
  requestPersistentStorage,
} from './indexedDbStorage';
import {
  CIPHER_V2_PREFIX,
  CIPHER_V3_PREFIX,
  decryptPayload,
  decryptPayloadAsync,
  encryptPayload,
  encryptPayloadAsync,
  generateKeyStream,
  isEncryptedString,
} from './vaultCrypto';

export { generateKeyStream, encryptPayload, decryptPayload };

const l1VaultMap = new Map<string, string>();
const pendingWritePromises = new Set<Promise<void>>();
let vaultInitPromise: Promise<void> | null = null;
let isVaultHydrated = false;

function isFirebaseSdkKey(key: string): boolean {
  return key.startsWith('firebase:');
}

function validateJsonString(key: string, val: string): string | null {
  const trimmed = val.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed);
    } catch {
      console.warn(`[SecureStorage] Purging corrupted non-JSON value for key: "${key}"`);
      return null;
    }
  }
  return val;
}

function trackPendingWrite(p: Promise<void>): void {
  pendingWritePromises.add(p);
  p.finally(() => {
    pendingWritePromises.delete(p);
  });
}

/**
 * Hydrates the synchronous L1 RAM cache from Encrypted IndexedDB (`encryptedVault`)
 * and automatically migrates + cleans up legacy non-Firebase localStorage keys.
 */
export async function initSecureVault(): Promise<void> {
  if (isVaultHydrated) return;
  if (vaultInitPromise) return vaultInitPromise;

  vaultInitPromise = (async () => {
    try {
      if (typeof indexedDB !== 'undefined') {
        requestPersistentStorage().catch(() => {});
        const alreadyMigrated =
          typeof localStorage !== 'undefined' && localStorage.getItem('elevate_idb_migrated_v1') === '1';
        if (!alreadyMigrated) {
          await migrateAllLocalStorageToIndexedDB().catch(() => {});
          try {
            localStorage.setItem('elevate_idb_migrated_v1', '1');
          } catch {}
        }

        const entries = await getAllEncryptedVaultEntries();
        await Promise.all(
          entries.map(async (entry) => {
            const decrypted = await decryptPayloadAsync(entry.value);
            if (decrypted === null && isEncryptedString(entry.value)) {
              console.warn(`[SecureStorage] Purging undecryptable vault key: "${entry.key}"`);
              deleteEncryptedVaultEntry(entry.key).catch(() => {});
              return;
            }
            if (decrypted !== null) {
              const valid = validateJsonString(entry.key, decrypted);
              if (valid === null) {
                deleteEncryptedVaultEntry(entry.key).catch(() => {});
              } else {
                l1VaultMap.set(entry.key, valid);
              }
            }
          })
        );
      }

      // Sweep remaining non-Firebase localStorage keys into Encrypted IndexedDB and remove them from localStorage
      if (typeof localStorage !== 'undefined' && typeof indexedDB !== 'undefined') {
        const legacyKeys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && !isFirebaseSdkKey(k)) {
            legacyKeys.push(k);
          }
        }

        const toPersist: Array<{ key: string; value: string }> = [];
        const migratedKeys: string[] = [];

        for (const key of legacyKeys) {
          try {
            const raw = localStorage.getItem(key);
            if (raw === null) {
              migratedKeys.push(key);
              continue;
            }
            const plain = await decryptPayloadAsync(raw);
            if (plain === null && isEncryptedString(raw)) {
              migratedKeys.push(key);
              continue;
            }
            if (plain !== null && !l1VaultMap.has(key)) {
              const valid = validateJsonString(key, plain);
              if (valid !== null) {
                l1VaultMap.set(key, valid);
                const sealed = await encryptPayloadAsync(valid);
                toPersist.push({ key, value: sealed });
              }
            }
            migratedKeys.push(key);
          } catch {}
        }

        if (toPersist.length > 0) {
          await putEncryptedVaultEntriesBatch(toPersist);
        }
        for (const key of migratedKeys) {
          try {
            localStorage.removeItem(key);
          } catch {}
        }
      }
    } catch (err) {
      console.warn('[SecureStorage] Vault hydration warning:', err);
    } finally {
      isVaultHydrated = true;
    }
  })();

  return vaultInitPromise;
}

/**
 * Waits for all queued background IndexedDB encrypted writes to commit.
 */
export async function flushSecureVaultWrites(): Promise<void> {
  if (pendingWritePromises.size === 0) return;
  await Promise.allSettled(Array.from(pendingWritePromises));
}

export function isSecureVaultHydrated(): boolean {
  return isVaultHydrated;
}

/**
 * Secure Storage Vault API
 * Synchronous L1 RAM mirror backed by GB-scale Encrypted IndexedDB (`encryptedVault`).
 */
export const secureStorage = {
  getItem(key: string): string | null {
    if (!key) return null;
    if (l1VaultMap.has(key)) {
      return l1VaultMap.get(key) ?? null;
    }

    // Fallback read if called before pre-boot hydration completes (or in SSR/Node without IDB)
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(key);
        if (raw === null) return null;
        const decrypted = decryptPayload(raw);
        if (decrypted === null && isEncryptedString(raw)) {
          try {
            localStorage.removeItem(key);
          } catch {}
          return null;
        }
        if (decrypted !== null) {
          const valid = validateJsonString(key, decrypted);
          if (valid === null) {
            try {
              localStorage.removeItem(key);
            } catch {}
            return null;
          }
          l1VaultMap.set(key, valid);
          return valid;
        }
      } catch (e) {
        console.warn(`[SecureStorage] Error reading key "${key}":`, e);
      }
    }
    return null;
  },

  setItem(key: string, value: string): void {
    if (!key) return;
    const strVal = typeof value === 'string' ? value : JSON.stringify(value);
    l1VaultMap.set(key, strVal);

    if (typeof localStorage !== 'undefined' && !isFirebaseSdkKey(key)) {
      try {
        if (localStorage.getItem(key) !== null) {
          localStorage.removeItem(key);
        }
      } catch {}
    }

    if (typeof indexedDB !== 'undefined') {
      const op = encryptPayloadAsync(strVal)
        .then((sealed) => putEncryptedVaultEntry(key, sealed))
        .catch((e) => {
          console.warn(`[SecureStorage] Async IndexedDB write failed for "${key}":`, e);
        });
      trackPendingWrite(op);
    }
  },

  removeItem(key: string): void {
    if (!key) return;
    l1VaultMap.delete(key);

    if (typeof localStorage !== 'undefined' && !isFirebaseSdkKey(key)) {
      try {
        localStorage.removeItem(key);
      } catch {}
    }

    if (typeof indexedDB !== 'undefined') {
      const op = deleteEncryptedVaultEntry(key).catch((e) => {
        console.warn(`[SecureStorage] Async IndexedDB delete failed for "${key}":`, e);
      });
      trackPendingWrite(op);
    }
  },

  clear(): void {
    l1VaultMap.clear();
    if (typeof localStorage !== 'undefined') {
      try {
        const toRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && !isFirebaseSdkKey(k)) toRemove.push(k);
        }
        toRemove.forEach((k) => localStorage.removeItem(k));
      } catch {}
    }
    if (typeof indexedDB !== 'undefined') {
      trackPendingWrite(clearEncryptedVault().catch(() => {}));
    }
  },

  keys(prefix?: string): string[] {
    const out: string[] = [];
    for (const k of l1VaultMap.keys()) {
      if (!prefix || k.startsWith(prefix)) {
        out.push(k);
      }
    }
    return out;
  },

  getJSON<T>(key: string, fallback?: T): T | null {
    const raw = this.getItem(key);
    if (!raw) return fallback ?? null;
    try {
      return JSON.parse(raw) as T;
    } catch (e) {
      console.warn(`[SecureStorage] Error parsing JSON for key "${key}":`, e);
      return fallback ?? null;
    }
  },

  setJSON<T>(key: string, value: T): void {
    try {
      const serialized = JSON.stringify(value);
      this.setItem(key, serialized);
    } catch (e) {
      console.warn(`[SecureStorage] Error saving JSON for key "${key}":`, e);
    }
  },

  isEncrypted(key: string): boolean {
    if (l1VaultMap.has(key)) return true;
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(key);
    return typeof raw === 'string' && (raw.startsWith(CIPHER_V3_PREFIX) || raw.startsWith(CIPHER_V2_PREFIX));
  },

  migrateLegacyKeys(keys: string[]): number {
    if (typeof localStorage === 'undefined') return 0;
    let count = 0;
    for (const key of keys) {
      if (!key || isFirebaseSdkKey(key)) continue;
      try {
        const raw = localStorage.getItem(key);
        if (raw !== null) {
          const plain = decryptPayload(raw) ?? raw;
          this.setItem(key, plain);
          count++;
        }
      } catch {}
    }
    return count;
  },
};
