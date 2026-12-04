/**
 * Node-optimized "Still Adapter" runtime for cloudflare-live-worker.
 *
 * Compiles the real TypeScript Worker (`cloudflare-live-worker/src/index.ts`) via
 * local `esbuild`, wires real in-memory SQLite (`node:sqlite`) for D1 and DO SqlStorage,
 * emulates KV (with `cacheTtl` hot caching), Edge Cache (`caches.default`), Durable
 * Objects (`LIVE_DIRECTORY`, `LIVE_ROOM`, `TEST_LEADERBOARD`), RS256 Firebase JWT mocks,
 * and external thumbnail fetch mocks—all synchronized to a deterministic `VirtualNow` clock
 * so a 15-hour multi-student simulation executes in seconds with zero live quota usage.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync, createSign, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const requireFromHere = createRequire(import.meta.url);

export interface TelemetryCounters {
  workerRequests: number;
  workerCpuMs: number;
  workerResponseBytes: number;
  edgeCacheHits: number;
  edgeCacheMisses: number;
  edgeCachePuts: number;
  edgeCacheDeletes: number;
  kvOriginReads: number;
  kvEdgeCachedHits: number;
  kvWrites: number;
  kvDeletes: number;
  kvBytesRead: number;
  kvBytesWritten: number;
  d1Queries: number;
  d1RowsRead: number;
  d1RowsWritten: number;
  d1BytesReturned: number;
  doInvocations: number;
  doWsUpgrades: number;
  doWsMessages: number;
  doSqlQueries: number;
  doSqlRowsRead: number;
  doSqlRowsWritten: number;
  externalSubrequests: number;
  endpointBreakdown: Record<
    string,
    {
      requests: number;
      edgeHits: number;
      kvOriginReads: number;
      d1Queries: number;
      d1RowsRead: number;
      doInvocations: number;
      bytes: number;
      statuses: Record<number, number>;
    }
  >;
}

export function createEmptyTelemetry(): TelemetryCounters {
  return {
    workerRequests: 0,
    workerCpuMs: 0,
    workerResponseBytes: 0,
    edgeCacheHits: 0,
    edgeCacheMisses: 0,
    edgeCachePuts: 0,
    edgeCacheDeletes: 0,
    kvOriginReads: 0,
    kvEdgeCachedHits: 0,
    kvWrites: 0,
    kvDeletes: 0,
    kvBytesRead: 0,
    kvBytesWritten: 0,
    d1Queries: 0,
    d1RowsRead: 0,
    d1RowsWritten: 0,
    d1BytesReturned: 0,
    doInvocations: 0,
    doWsUpgrades: 0,
    doWsMessages: 0,
    doSqlQueries: 0,
    doSqlRowsRead: 0,
    doSqlRowsWritten: 0,
    externalSubrequests: 0,
    endpointBreakdown: {},
  };
}

export interface StillAdapterHandle {
  fetch(urlOrPath: string, init?: RequestInit): Promise<{
    status: number;
    headers: Headers;
    text: string;
    json: any;
    bytes: number;
    cacheLayer: string;
  }>;
  openWebSocket(urlOrPath: string): Promise<{
    close(): void;
    isOpen: boolean;
  }>;
  createStudentJwt(uid: string, email: string, name: string): string;
  advanceClockMs(ms: number): void;
  setClockMs(ms: number): void;
  getClockMs(): number;
  resetTelemetry(): void;
  getTelemetry(): TelemetryCounters;
  flushWaitUntil(): Promise<void>;
  close(): void;
}

class SimWebSocket {
  private attachment: unknown = null;
  public closed = false;
  public readyState = 1; // OPEN
  public onMessageFromServer?: (data: string) => void;

  constructor(private onAnyMessageCounter: () => void) {}

  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }

  send(data: string | ArrayBuffer): void {
    this.onAnyMessageCounter();
    if (this.onMessageFromServer) {
      this.onMessageFromServer(typeof data === 'string' ? data : new TextDecoder().decode(data));
    }
  }

  close(_code?: number, _reason?: string): void {
    this.closed = true;
    this.readyState = 3;
  }
}

export async function createCfStillAdapter(options: {
  workerDir: string;
  initialTimeMs: number;
}): Promise<StillAdapterHandle> {
  const { workerDir } = options;
  let currentNowMs = options.initialTimeMs;
  const telemetry = createEmptyTelemetry();
  let activeEndpointKey = 'INIT';

  const recordEndpoint = (
    ep: string,
    patch: Partial<{
      requests: number;
      edgeHits: number;
      kvOriginReads: number;
      d1Queries: number;
      d1RowsRead: number;
      doInvocations: number;
      bytes: number;
      status: number;
    }>
  ) => {
    const slot =
      telemetry.endpointBreakdown[ep] ||
      (telemetry.endpointBreakdown[ep] = {
        requests: 0,
        edgeHits: 0,
        kvOriginReads: 0,
        d1Queries: 0,
        d1RowsRead: 0,
        doInvocations: 0,
        bytes: 0,
        statuses: {},
      });
    slot.requests += patch.requests || 0;
    slot.edgeHits += patch.edgeHits || 0;
    slot.kvOriginReads += patch.kvOriginReads || 0;
    slot.d1Queries += patch.d1Queries || 0;
    slot.d1RowsRead += patch.d1RowsRead || 0;
    slot.doInvocations += patch.doInvocations || 0;
    slot.bytes += patch.bytes || 0;
    if (typeof patch.status === 'number') {
      slot.statuses[patch.status] = (slot.statuses[patch.status] || 0) + 1;
    }
  };

  // --- 1. Synchronized VirtualDate override inside Node ---
  const RealDate = globalThis.Date;
  const VirtualDate = class extends RealDate {
    constructor(...args: any[]) {
      if (args.length === 0) {
        super(currentNowMs);
      } else {
        // @ts-ignore
        super(...args);
      }
    }
    static now(): number {
      return currentNowMs;
    }
  } as unknown as DateConstructor;
  Object.setPrototypeOf(VirtualDate, RealDate);
  globalThis.Date = VirtualDate;

  // --- 2. Generate ephemeral RS256 keypair for genuine verifyFirebaseToken checks ---
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, any>;
  const KID = 'sim_kid_1';
  const projectId = 'mock-math-test';

  function base64Url(buf: Buffer | string): string {
    const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8');
    return raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function createStudentJwt(uid: string, email: string, name: string): string {
    const nowSec = Math.floor(currentNowMs / 1000);
    const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KID }));
    const payload = base64Url(
      JSON.stringify({
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        auth_time: nowSec - 60,
        user_id: uid,
        sub: uid,
        iat: nowSec - 60,
        exp: nowSec + 3600 * 72,
        email,
        email_verified: true,
        name,
        firebase: { sign_in_provider: 'google.com' },
      })
    );
    const signingInput = `${header}.${payload}`;
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    const signature = base64Url(signer.sign(privateKey));
    return `${signingInput}.${signature}`;
  }

  // --- 3. Real SQLite D1 Adapter (`node:sqlite` + 0001..0004 migrations) ---
  const db = new DatabaseSync(':memory:');
  const migrationsDir = path.join(workerDir, 'migrations');
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const mf of migrationFiles) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, mf), 'utf8');
    db.exec(sqlText);
  }

  const estimateScanRows = (sql: string, returnedCount: number): number => {
    const clean = sql.trim().replace(/\s+/g, ' ');
    const upper = clean.toUpperCase();
    if (!upper.startsWith('SELECT')) return 0;
    try {
      const planRows = db.prepare(`EXPLAIN QUERY PLAN ${clean}`).all() as Array<{ detail?: string }>;
      const planText = planRows.map((r) => String(r.detail || '')).join(' | ');
      const scanMatch = planText.match(/SCAN\s+([a-zA-Z0-9_]+)/i);
      if (scanMatch && scanMatch[1] && !planText.includes('USING INDEX') && !planText.includes('USING COVERING INDEX')) {
        const tbl = scanMatch[1];
        const cntRow = db.prepare(`SELECT COUNT(*) AS c FROM "${tbl}"`).get() as { c?: number } | undefined;
        return Math.max(returnedCount, Number(cntRow?.c || 0));
      }
    } catch {
      // ignore parameterized EXPLAIN edge errors
    }
    return Math.max(returnedCount, 1);
  };

  class SimD1PreparedStatement {
    private params: unknown[] = [];
    constructor(private sql: string) {}
    bind(...values: unknown[]) {
      this.params = values.map((v) => (v === undefined ? null : v));
      return this;
    }
    private execSelect() {
      const stmt = db.prepare(this.sql);
      const rows = stmt.all(...(this.params as any[])) as any[];
      const rowsRead = estimateScanRows(this.sql, rows.length);
      const bytes = Buffer.byteLength(JSON.stringify(rows), 'utf8');
      telemetry.d1Queries += 1;
      telemetry.d1RowsRead += rowsRead;
      telemetry.d1BytesReturned += bytes;
      recordEndpoint(activeEndpointKey, { d1Queries: 1, d1RowsRead: rowsRead });
      return rows;
    }
    async all<T = any>() {
      const rows = this.execSelect();
      return { success: true, results: rows as T[], meta: { rows_read: rows.length, rows_written: 0 } };
    }
    async first<T = any>(colName?: string): Promise<T | null> {
      const rows = this.execSelect();
      if (!rows.length) return null;
      if (colName) return (rows[0]?.[colName] ?? null) as T | null;
      return rows[0] as T;
    }
    async run() {
      const stmt = db.prepare(this.sql);
      const res = stmt.run(...(this.params as any[]));
      const changes = Number(res?.changes || 0);
      telemetry.d1Queries += 1;
      telemetry.d1RowsWritten += changes;
      recordEndpoint(activeEndpointKey, { d1Queries: 1 });
      return { success: true, meta: { rows_read: 0, rows_written: changes, changes } };
    }
  }

  const d1Adapter = {
    prepare(sql: string) {
      return new SimD1PreparedStatement(sql);
    },
    async batch(stmts: SimD1PreparedStatement[]) {
      const results = [];
      for (const s of stmts) {
        const isSelect = s['sql'].trim().toUpperCase().startsWith('SELECT');
        results.push(isSelect ? await s.all() : await s.run());
      }
      return results;
    },
    async exec(sql: string) {
      db.exec(sql);
      return { count: 1, duration: 0 };
    },
  };

  // --- 4. Instrumented KV Namespace with `cacheTtl` colo cache ---
  const kvStore = new Map<string, { value: string; expiresAtMs: number | null }>();
  const kvEdgeCache = new Map<string, { value: string; cachedUntilMs: number }>();

  const kvAdapter = {
    async get(key: string, opts?: any): Promise<any> {
      const type = typeof opts === 'string' ? opts : opts?.type || 'text';
      const cacheTtlSec = typeof opts === 'object' && opts?.cacheTtl ? Number(opts.cacheTtl) : 0;

      if (cacheTtlSec > 0) {
        const hot = kvEdgeCache.get(key);
        if (hot && hot.cachedUntilMs > currentNowMs) {
          telemetry.kvEdgeCachedHits += 1;
          telemetry.kvBytesRead += Buffer.byteLength(hot.value, 'utf8');
          if (type === 'json') {
            try {
              return JSON.parse(hot.value);
            } catch {
              return null;
            }
          }
          return hot.value;
        }
      }

      telemetry.kvOriginReads += 1;
      recordEndpoint(activeEndpointKey, { kvOriginReads: 1 });

      const entry = kvStore.get(key);
      if (!entry || (entry.expiresAtMs !== null && entry.expiresAtMs <= currentNowMs)) {
        if (entry) kvStore.delete(key);
        return null;
      }

      telemetry.kvBytesRead += Buffer.byteLength(entry.value, 'utf8');
      if (cacheTtlSec > 0) {
        kvEdgeCache.set(key, { value: entry.value, cachedUntilMs: currentNowMs + cacheTtlSec * 1000 });
      }
      if (type === 'json') {
        try {
          return JSON.parse(entry.value);
        } catch {
          return null;
        }
      }
      return entry.value;
    },
    async put(key: string, value: string | ArrayBuffer, opts?: { expirationTtl?: number }): Promise<void> {
      const str = typeof value === 'string' ? value : Buffer.from(value).toString('utf8');
      const expiresAtMs = opts?.expirationTtl ? currentNowMs + opts.expirationTtl * 1000 : null;
      kvStore.set(key, { value: str, expiresAtMs });
      kvEdgeCache.delete(key);
      telemetry.kvWrites += 1;
      telemetry.kvBytesWritten += Buffer.byteLength(str, 'utf8');
    },
    async delete(key: string): Promise<void> {
      kvStore.delete(key);
      kvEdgeCache.delete(key);
      telemetry.kvDeletes += 1;
    },
    async list() {
      return {
        keys: Array.from(kvStore.keys()).map((name) => ({ name })),
        list_complete: true,
        cursor: '',
      };
    },
  };

  // --- 5. Edge Cache (`caches.default`) tied cleanly to `currentNowMs` ---
  const edgeCacheMap = new Map<string, { status: number; headers: [string, string][]; body: Uint8Array; expiresAtMs: number }>();

  function parseMaxAgeSeconds(cacheControl: string | null): number {
    if (!cacheControl) return 0;
    const smax = cacheControl.match(/s-maxage=(\d+)/i);
    if (smax) return Number(smax[1]);
    const max = cacheControl.match(/max-age=(\d+)/i);
    if (max) return Number(max[1]);
    return 0;
  }

  const edgeCacheShim = {
    async match(req: Request | string): Promise<Response | undefined> {
      const key = typeof req === 'string' ? req : req.url;
      const entry = edgeCacheMap.get(key);
      if (!entry) {
        telemetry.edgeCacheMisses += 1;
        return undefined;
      }
      if (entry.expiresAtMs <= currentNowMs) {
        edgeCacheMap.delete(key);
        telemetry.edgeCacheMisses += 1;
        return undefined;
      }
      telemetry.edgeCacheHits += 1;
      recordEndpoint(activeEndpointKey, { edgeHits: 1 });
      const headers = new Headers(entry.headers);
      headers.set('CF-Cache-Status', 'HIT');
      return new Response(entry.body, { status: entry.status, headers });
    },
    async put(req: Request | string, res: Response): Promise<void> {
      const key = typeof req === 'string' ? req : req.url;
      const maxAgeSec = parseMaxAgeSeconds(res.headers.get('Cache-Control'));
      if (maxAgeSec <= 0) return;
      const buf = new Uint8Array(await res.clone().arrayBuffer());
      const headers: [string, string][] = [];
      res.headers.forEach((v, k) => headers.push([k, v]));
      edgeCacheMap.set(key, {
        status: res.status,
        headers,
        body: buf,
        expiresAtMs: currentNowMs + maxAgeSec * 1000,
      });
      telemetry.edgeCachePuts += 1;
    },
    async delete(req: Request | string): Promise<boolean> {
      const key = typeof req === 'string' ? req : req.url;
      telemetry.edgeCacheDeletes += 1;
      return edgeCacheMap.delete(key);
    },
  };

  // --- 6. Compile real Worker TS with virtual `cloudflare:workers` shim via esbuild ---
  const esbuildPath = path.join(workerDir, 'node_modules', 'esbuild', 'lib', 'main.js');
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const scratchDir = path.join(path.dirname(workerDir), '.sim-cache');
  fs.mkdirSync(scratchDir, { recursive: true });
  const bundledWorkerFile = path.join(scratchDir, `worker-bundle-${randomUUID()}.mjs`);

  await esbuild.build({
    entryPoints: [path.join(workerDir, 'src', 'index.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    outfile: bundledWorkerFile,
    plugins: [
      {
        name: 'cf-workers-shim',
        setup(build: any) {
          build.onResolve({ filter: /^cloudflare:workers$/ }, () => ({
            path: 'cloudflare:workers',
            namespace: 'cf-shim',
          }));
          build.onLoad({ filter: /.*/, namespace: 'cf-shim' }, () => ({
            contents: `export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }`,
            loader: 'js',
          }));
        },
      },
    ],
  });

  // --- 7. Mock WebSocketPair, caches, and upstream fetch (JWKS & YouTube thumbs) ---
  let pendingWebSockets: SimWebSocket[] = [];
  (globalThis as any).WebSocketPair = class {
    constructor() {
      const clientWs = new SimWebSocket(() => {
        telemetry.doWsMessages += 1;
      });
      const serverWs = clientWs; // shared endpoint for broadcast tracking
      // Keep client reference accessible
      (this as any)[0] = clientWs;
      (this as any)[1] = serverWs;
    }
  };
  (globalThis as any).caches = { default: edgeCacheShim };

  const fakeThumbJpeg = new Uint8Array(6400).fill(0xff); // ~6.4 KB realistic YouTube hqdefault thumb
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://www.googleapis.com/service_accounts/v1/jwk/')) {
      telemetry.externalSubrequests += 1;
      return new Response(JSON.stringify({ keys: [{ ...publicJwk, kid: KID, kty: 'RSA', use: 'sig', alg: 'RS256' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' },
      });
    }
    if (urlStr.startsWith('https://i.ytimg.com/')) {
      telemetry.externalSubrequests += 1;
      return new Response(fakeThumbJpeg, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    if (urlStr.startsWith('https://www.youtube.com/oembed')) {
      telemetry.externalSubrequests += 1;
      return new Response(
        JSON.stringify({ title: 'Mock Calculus Lecture', author_name: 'Elevate Math', provider_name: 'YouTube' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (urlStr.startsWith('https://firestore.googleapis.com/')) {
      telemetry.externalSubrequests += 1;
      return new Response(JSON.stringify({ error: { code: 404, message: 'Mocked' } }), { status: 404 });
    }
    return origFetch(input, init);
  };

  // --- 8. Import compiled Worker bundle & instantiate Durable Object namespaces ---
  const workerMod = await import(pathToFileURL(bundledWorkerFile).href);
  const workerDefault = workerMod.default;
  const DOClasses: Record<string, any> = {
    LiveDirectoryDO: workerMod.LiveDirectoryDO,
    LiveRoomDO: workerMod.LiveRoomDO,
    TestLeaderboardDO: workerMod.TestLeaderboardDO,
  };

  function createDoNamespace(className: string, getEnv: () => any) {
    const instances = new Map<string, { instance: any; sockets: Set<SimWebSocket>; doDb: DatabaseSync; kv: Map<string, any> }>();

    const getOrCreate = async (idName: string) => {
      let rec = instances.get(idName);
      if (!rec) {
        const doDb = new DatabaseSync(':memory:');
        const kv = new Map<string, any>();
        const sockets = new Set<SimWebSocket>();
        const blockPromises: Promise<unknown>[] = [];

        const sqlProxy = {
          exec(query: string, ...bindings: unknown[]) {
            telemetry.doSqlQueries += 1;
            const clean = query.trim();
            const upper = clean.toUpperCase();
            if (upper.startsWith('CREATE') || upper.startsWith('DROP') || upper.startsWith('PRAGMA')) {
              doDb.exec(clean);
              return { rowsWritten: 0, toArray: () => [] };
            }
            const stmt = doDb.prepare(clean);
            if (upper.startsWith('SELECT')) {
              const rows = stmt.all(...(bindings as any[])) as any[];
              telemetry.doSqlRowsRead += Math.max(rows.length, 1);
              return { rowsWritten: 0, toArray: () => rows };
            }
            const res = stmt.run(...(bindings as any[]));
            const written = Number(res?.changes || 0);
            telemetry.doSqlRowsWritten += written;
            return { rowsWritten: written, toArray: () => [] };
          },
        };

        const ctxState = {
          id: { toString: () => idName, name: idName },
          storage: {
            sql: sqlProxy,
            async get(k: string) {
              return kv.has(k) ? kv.get(k) : undefined;
            },
            async put(k: string, v: unknown) {
              kv.set(k, v);
            },
            async delete(k: string) {
              return kv.delete(k);
            },
            async setAlarm() {},
          },
          blockConcurrencyWhile(fn: () => Promise<unknown>) {
            const p = fn();
            blockPromises.push(p);
            return p;
          },
          acceptWebSocket(ws: SimWebSocket) {
            sockets.add(ws);
            pendingWebSockets.push(ws);
          },
          getWebSockets() {
            return Array.from(sockets).filter((s) => !s.closed);
          },
        };

        const Cls = DOClasses[className];
        const instance = new Cls(ctxState, getEnv());
        if (blockPromises.length) await Promise.all(blockPromises);
        rec = { instance, sockets, doDb, kv };
        instances.set(idName, rec);
      }
      return rec;
    };

    return {
      idFromName(name: string) {
        return { toString: () => name, name };
      },
      get(id: { toString(): string }) {
        const idName = id.toString();
        return new Proxy(
          {},
          {
            get(_target, prop: string) {
              return async (...args: unknown[]) => {
                const rec = await getOrCreate(idName);
                telemetry.doInvocations += 1;
                recordEndpoint(activeEndpointKey, { doInvocations: 1 });
                if (prop === 'fetch') {
                  const req = args[0] as Request | string;
                  const reqObj = typeof req === 'string' ? new Request(req) : req;
                  if (reqObj.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
                    telemetry.doWsUpgrades += 1;
                  }
                  return rec.instance.fetch(reqObj);
                }
                if (typeof rec.instance[prop] === 'function') {
                  return rec.instance[prop](...args);
                }
                throw new Error(`DO ${className} missing method ${prop}`);
              };
            },
          }
        );
      },
    };
  }

  let envObj: any;
  envObj = {
    ELEVATE_DB: d1Adapter,
    ELEVATE_CATALOG_KV: kvAdapter,
    LIVE_DIRECTORY: createDoNamespace('LiveDirectoryDO', () => envObj),
    LIVE_ROOM: createDoNamespace('LiveRoomDO', () => envObj),
    TEST_LEADERBOARD: createDoNamespace('TestLeaderboardDO', () => envObj),
    FIREBASE_PROJECT_ID: projectId,
    ALLOWED_ORIGINS: '*',
    ADMIN_EMAILS: 'admin@elevate.test',
  };

  const waitUntilQueue: Promise<unknown>[] = [];
  const ctxShim = {
    waitUntil(p: Promise<unknown>) {
      waitUntilQueue.push(p.catch(() => {}));
    },
    passThroughOnException() {},
  };

  const normalizeEndpoint = (pathname: string): string => {
    if (pathname.startsWith('/api/catalog/batches/') && pathname.endsWith('/manifest')) {
      return 'GET /api/catalog/batches/:id/manifest';
    }
    if (pathname.startsWith('/api/catalog/batches/') && pathname.endsWith('/curriculum')) {
      return 'GET /api/catalog/batches/:id/curriculum';
    }
    if (pathname.startsWith('/api/catalog/tests/')) return 'GET /api/catalog/tests/:id';
    if (pathname.startsWith('/api/leaderboards/') && pathname.endsWith('/submit')) {
      return 'POST /api/leaderboards/:id/submit';
    }
    if (pathname.startsWith('/api/leaderboards/')) return 'GET /api/leaderboards/:id';
    return pathname;
  };

  const ORIGIN = 'https://elevate-live-chat.elevate-live-chat.workers.dev';

  const handle: StillAdapterHandle = {
    async fetch(urlOrPath: string, init: RequestInit = {}) {
      const fullUrl = urlOrPath.startsWith('http')
        ? urlOrPath
        : `${ORIGIN}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;
      const u = new URL(fullUrl);
      const epKey = `${(init.method || 'GET').toUpperCase()} ${normalizeEndpoint(u.pathname)}`;
      activeEndpointKey = epKey;

      const headers = new Headers(init.headers || {});
      if (!headers.has('Origin')) headers.set('Origin', 'https://mock-math-test.web.app');

      const req = new Request(fullUrl, { ...init, headers });
      const prevEdgeHits = telemetry.edgeCacheHits;
      const prevKvHits = telemetry.kvEdgeCachedHits;
      const prevKvReads = telemetry.kvOriginReads;
      const prevD1 = telemetry.d1Queries;
      const prevDo = telemetry.doInvocations;

      const t0 = performance.now();
      const res: Response = await workerDefault.fetch(req, envObj, ctxShim);
      const cpuMs = performance.now() - t0;

      const buf = new Uint8Array(await res.arrayBuffer());
      const text = new TextDecoder().decode(buf);
      let json: any = null;
      if ((res.headers.get('Content-Type') || '').includes('application/json')) {
        try {
          json = JSON.parse(text);
        } catch {}
      }

      telemetry.workerRequests += 1;
      telemetry.workerCpuMs += cpuMs;
      telemetry.workerResponseBytes += buf.byteLength;
      recordEndpoint(epKey, {
        requests: 1,
        bytes: buf.byteLength,
        status: res.status,
      });

      const cacheLayer =
        res.headers.get('X-Elevate-Cache') ||
        (telemetry.edgeCacheHits > prevEdgeHits
          ? 'EDGE'
          : telemetry.kvEdgeCachedHits > prevKvHits
          ? 'KV-CACHE'
          : telemetry.kvOriginReads > prevKvReads
          ? 'KV'
          : telemetry.d1Queries > prevD1
          ? 'D1'
          : telemetry.doInvocations > prevDo
          ? 'DO'
          : 'STATELESS');

      return { status: res.status, headers: res.headers, text, json, bytes: buf.byteLength, cacheLayer };
    },

    async openWebSocket(urlOrPath: string) {
      const fullUrl = urlOrPath.startsWith('http')
        ? urlOrPath
        : `${ORIGIN}${urlOrPath.startsWith('/') ? '' : '/'}${urlOrPath}`;
      activeEndpointKey = 'WS /ws';
      const req = new Request(fullUrl, {
        method: 'GET',
        headers: { Upgrade: 'websocket', Origin: 'https://mock-math-test.web.app' },
      });
      const prevPendingCount = pendingWebSockets.length;
      telemetry.workerRequests += 1;
      recordEndpoint('WS /ws', { requests: 1, status: 101 });
      await workerDefault.fetch(req, envObj, ctxShim);
      const ws = pendingWebSockets.length > prevPendingCount ? pendingWebSockets[pendingWebSockets.length - 1] : null;
      return {
        get isOpen() {
          return Boolean(ws && !ws.closed);
        },
        close() {
          if (ws) ws.close(1000, 'sim close');
        },
      };
    },

    createStudentJwt,
    advanceClockMs(ms: number) {
      currentNowMs += ms;
    },
    setClockMs(ms: number) {
      currentNowMs = ms;
    },
    getClockMs() {
      return currentNowMs;
    },
    resetTelemetry() {
      const fresh = createEmptyTelemetry();
      Object.assign(telemetry, fresh);
    },
    getTelemetry() {
      return structuredClone(telemetry);
    },
    async flushWaitUntil() {
      while (waitUntilQueue.length > 0) {
        const batch = waitUntilQueue.splice(0, waitUntilQueue.length);
        await Promise.all(batch);
      }
    },
    close() {
      globalThis.Date = RealDate;
      globalThis.fetch = origFetch;
      try {
        db.close();
      } catch {}
      try {
        fs.unlinkSync(bundledWorkerFile);
      } catch {}
    },
  };

  return handle;
}
