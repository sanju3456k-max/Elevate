/**
 * High-performance client-side document caching layer using IndexedDB.
 * Enables instant (<10ms) zero-latency offline loading for PDF notes and images.
 *
 * Security boundary:
 * - Batch PDFs/images (`encrypted: true`) are stored AES-256-GCM encrypted with salted SHA-256 cache keys.
 * - User personal Notes Studio documents (`encrypted: false` / omitted) stay unencrypted for max speed & resilience.
 */

import { hashCacheKeyAsync, openBinaryAsync, sealBinaryAsync } from './vaultCrypto';

const DB_NAME = 'theta_notes_document_cache';
const DB_VERSION = 1;
const STORE_NAME = 'documents';

interface CachedDocEntry {
  key: string;
  data: ArrayBuffer;
  contentType: string;
  etag?: string;
  size: number;
  cachedAt: number;
  encrypted?: boolean;
}

export interface DocumentCacheOptions {
  encrypted?: boolean;
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (event: any) => {
        const db = event.target?.result as IDBDatabase;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('cachedAt', 'cachedAt', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Retrieve cached document by key (Drive ID or URL).
 * When `options.encrypted` is true (batch notes), looks up the hashed key and AES-GCM decrypts the bytes.
 */
export async function getCachedDocument(
  key: string,
  options?: DocumentCacheOptions
): Promise<{ data: ArrayBuffer; contentType: string } | null> {
  const db = await openCacheDb();
  if (!db) return null;

  const expectEncrypted = Boolean(options?.encrypted);
  const storageKey = expectEncrypted ? await hashCacheKeyAsync(key) : key;

  const rawEntry = await new Promise<CachedDocEntry | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(storageKey);

      req.onsuccess = () => {
        const result = req.result as CachedDocEntry | undefined;
        if (result && result.data) {
          // If cached within the last 7 days, return it
          const isFresh = Date.now() - result.cachedAt < 7 * 24 * 60 * 60 * 1000;
          if (isFresh) {
            resolve(result);
            return;
          }
        }
        resolve(null);
      };

      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!rawEntry) return null;

  if (expectEncrypted) {
    const plainBuf = await openBinaryAsync(rawEntry.data);
    if (!plainBuf) return null;
    return { data: plainBuf, contentType: rawEntry.contentType };
  }

  return { data: rawEntry.data, contentType: rawEntry.contentType };
}

/**
 * Save document to IndexedDB cache.
 * Encrypts binary payload + hashes key when `options.encrypted` is true (batch PDFs).
 */
export async function saveCachedDocument(
  key: string,
  data: ArrayBuffer,
  contentType: string,
  etag?: string,
  options?: DocumentCacheOptions
): Promise<void> {
  // Avoid caching files larger than 40MB in client IndexedDB
  if (data.byteLength > 40 * 1024 * 1024) return;

  const db = await openCacheDb();
  if (!db) return;

  const shouldEncrypt = Boolean(options?.encrypted);
  const storageKey = shouldEncrypt ? await hashCacheKeyAsync(key) : key;
  const storedBuffer = shouldEncrypt ? await sealBinaryAsync(data) : data;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const entry: CachedDocEntry = {
        key: storageKey,
        data: storedBuffer,
        contentType,
        etag,
        size: storedBuffer.byteLength,
        cachedAt: Date.now(),
        encrypted: shouldEncrypt,
      };
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
