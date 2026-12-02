import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { Window } from 'happy-dom';
import { createServer } from 'vite';

// Load .env
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf-8'));
  Object.entries(parsed).forEach(([k, v]) => {
    if (!process.env[k]) process.env[k] = v;
  });
}

// Happy-DOM globals
const happyWin = new Window({ url: 'http://localhost:3000/', width: 1280, height: 900 });
happyWin.document.open();
happyWin.document.write('<!DOCTYPE html><html><head></head><body></body></html>');
happyWin.document.close();
(globalThis as any).window = happyWin;
(globalThis as any).document = happyWin.document;
(globalThis as any).localStorage = happyWin.localStorage;
(globalThis as any).sessionStorage = happyWin.sessionStorage;
(globalThis as any).HTMLElement = happyWin.HTMLElement;
(globalThis as any).Element = happyWin.Element;
(globalThis as any).Node = happyWin.Node;
(globalThis as any).MutationObserver = happyWin.MutationObserver;
(globalThis as any).DOMParser = happyWin.DOMParser;
(globalThis as any).CustomEvent = happyWin.CustomEvent;
(globalThis as any).KeyboardEvent = happyWin.KeyboardEvent;
(globalThis as any).MouseEvent = happyWin.MouseEvent;
(globalThis as any).getComputedStyle = happyWin.getComputedStyle.bind(happyWin);
(globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as any;
(globalThis as any).cancelAnimationFrame = (id: any) => clearTimeout(id);
(globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
(globalThis as any).IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
if (!(happyWin as any).matchMedia) {
  (happyWin as any).matchMedia = () => ({
    matches: false, media: '', onchange: null,
    addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  });
}
(globalThis as any).matchMedia = (happyWin as any).matchMedia;

// Network & Firestore Spy Registries
interface NetHit {
  phase: string;
  target: 'cloudflare' | 'firebase-auth' | 'other';
  method: string;
  path: string;
  status: number;
  durationMs: number;
  cfCache: string;
}

interface FsOp {
  phase: string;
  op: 'getDoc' | 'getDocs' | 'onSnapshot_init' | 'onSnapshot_delta' | 'setDoc' | 'updateDoc' | 'deleteDoc';
  docs: number;
  path: string;
  err?: string;
}

const netHits: NetHit[] = [];
const wsConnects: { phase: string; url: string }[] = [];
const fsOps: FsOp[] = [];
let activePhase = 'boot';

const origFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const method = (init?.method || (typeof input === 'object' && 'method' in input ? input.method : 'GET') || 'GET').toUpperCase();
  const t0 = Date.now();
  const res = await origFetch(input as any, init);
  const dt = Date.now() - t0;

  let target: NetHit['target'] = 'other';
  let pathOnly = urlStr;
  try {
    const u = new URL(urlStr, 'http://localhost:3000');
    pathOnly = u.pathname + (u.search ? u.search.slice(0, 50) : '');
    if (u.hostname.includes('workers.dev') || u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
      if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/ws')) target = 'cloudflare';
    } else if (u.hostname.includes('identitytoolkit.googleapis.com') || u.hostname.includes('securetoken.googleapis.com')) {
      target = 'firebase-auth';
    }
  } catch {}

  netHits.push({
    phase: activePhase,
    target,
    method,
    path: pathOnly,
    status: res.status,
    durationMs: dt,
    cfCache: res.headers.get('cf-cache-status') || res.headers.get('cache-control') || '-',
  });
  return res;
};

const OrigWS = globalThis.WebSocket;
if (OrigWS) {
  (globalThis as any).WebSocket = class TrackedWebSocket extends OrigWS {
    constructor(url: string | URL, protocols?: string | string[]) {
      wsConnects.push({ phase: activePhase, url: String(url) });
      super(url as any, protocols as any);
    }
  };
}

// Expose global Firestore spy recorder so our Vite virtual wrapper reports every SDK call
(globalThis as any).__ELEVATE_AUDIT_FS__ = {
  record(op: FsOp['op'], docs: number, pathStr: string, err?: string) {
    fsOps.push({ phase: activePhase, op, docs, path: pathStr, err });
  },
};

const flush = (ms = 50) => new Promise((r) => setTimeout(r, ms));

function summarizePhase(phaseKey: string, title: string) {
  const cf = netHits.filter((h) => h.phase === phaseKey && h.target === 'cloudflare');
  const ws = wsConnects.filter((w) => w.phase === phaseKey).length;
  const fOps = fsOps.filter((f) => f.phase === phaseKey);

  const fsReads = fOps
    .filter((f) => f.op === 'getDoc' || f.op === 'getDocs' || f.op === 'onSnapshot_init' || f.op === 'onSnapshot_delta')
    .reduce((acc, f) => acc + f.docs, 0);
  const fsWrites = fOps
    .filter((f) => f.op === 'setDoc' || f.op === 'updateDoc')
    .reduce((acc, f) => acc + f.docs, 0);
  const fsListenerAttaches = fOps.filter((f) => f.op === 'onSnapshot_init').length;
  const fsErrors = fOps.filter((f) => f.err).length;

  const cfRoutes: Record<string, number> = {};
  cf.forEach((h) => {
    const clean = h.path.split('?')[0];
    cfRoutes[`${h.method} ${clean} (${h.status})`] = (cfRoutes[`${h.method} ${clean} (${h.status})`] || 0) + 1;
  });

  const fsBreakdown: Record<string, number> = {};
  fOps.forEach((f) => {
    const key = `${f.op}:${f.path}${f.err ? '[ERR]' : ''}`;
    fsBreakdown[key] = (fsBreakdown[key] || 0) + f.docs;
  });

  console.log(`\n📊 [${title}]`);
  console.log(`   Cloudflare -> HTTP Reqs: ${cf.length} | WS Connects: ${ws}`);
  if (Object.keys(cfRoutes).length > 0) console.log(`      Routes:`, cfRoutes);
  console.log(`   Firestore  -> Total Reads: ${fsReads} (onSnapshot: ${fsListenerAttaches}) | Writes: ${fsWrites} | Errors: ${fsErrors}`);
  if (Object.keys(fsBreakdown).length > 0) console.log(`      Ops:`, fsBreakdown);

  return { cfReqs: cf.length, ws, fsReads, fsWrites };
}

async function runSingleUserAuditWithVite() {
  // Build in-memory Vite server so import.meta.env is real AND firebase/firestore imports are wrapped
  const firestoreSpyPlugin = {
    name: 'elevate-firestore-audit-spy',
    enforce: 'pre' as const,
    resolveId(source: string) {
      if (source === '/__audit_fs_spy') {
        return '\0audit-fs-spy';
      }
      return null;
    },
    transform(code: string, id: string) {
      const normId = id.replace(/\\/g, '/');
      if (
        !normId.includes('/node_modules/') &&
        normId.includes('/src/') &&
        (code.includes("'firebase/firestore'") || code.includes('"firebase/firestore"'))
      ) {
        return code.replace(/(['"])firebase\/firestore\1/g, "'/__audit_fs_spy'");
      }
      return null;
    },
    load(id: string) {
      if (id !== '\0audit-fs-spy') return null;
      return `
        export * from 'firebase/firestore';
        import * as orig from 'firebase/firestore';
        const spy = () => globalThis.__ELEVATE_AUDIT_FS__;
        function refPath(r) {
          try { return r?.path || r?._query?.path?.canonicalString?.() || 'query/doc'; } catch { return 'unknown'; }
        }
        export async function getDoc(ref) {
          const p = refPath(ref);
          try {
            const snap = await orig.getDoc(ref);
            spy()?.record('getDoc', 1, p);
            return snap;
          } catch (e) {
            spy()?.record('getDoc', 1, p, String(e?.code || e?.message || 'err'));
            throw e;
          }
        }
        export async function getDocs(q) {
          const p = refPath(q);
          try {
            const snap = await orig.getDocs(q);
            spy()?.record('getDocs', Math.max(1, snap?.size || 0), p);
            return snap;
          } catch (e) {
            spy()?.record('getDocs', 1, p, String(e?.code || e?.message || 'err'));
            throw e;
          }
        }
        export function onSnapshot(refOrQuery, ...rest) {
          const p = refPath(refOrQuery);
          let first = true;
          const wrappedArgs = rest.map((arg) => {
            if (typeof arg !== 'function') return arg;
            const idx = rest.indexOf(arg);
            if (idx === 0) {
              return (snap) => {
                const count = typeof snap?.size === 'number' ? Math.max(1, snap.size) : 1;
                spy()?.record(first ? 'onSnapshot_init' : 'onSnapshot_delta', count, p);
                first = false;
                return arg(snap);
              };
            }
            return (err) => {
              spy()?.record('onSnapshot_init', 1, p, String(err?.code || err?.message || 'err'));
              return arg(err);
            };
          });
          return orig.onSnapshot(refOrQuery, ...wrappedArgs);
        }
        export async function setDoc(ref, data, options) {
          const p = refPath(ref);
          try {
            const r = await orig.setDoc(ref, data, options);
            spy()?.record('setDoc', 1, p);
            return r;
          } catch (e) {
            spy()?.record('setDoc', 1, p, String(e?.code || e?.message || 'err'));
            throw e;
          }
        }
        export async function updateDoc(ref, data, ...rest) {
          const p = refPath(ref);
          try {
            const r = await orig.updateDoc(ref, data, ...rest);
            spy()?.record('updateDoc', 1, p);
            return r;
          } catch (e) {
            spy()?.record('updateDoc', 1, p, String(e?.code || e?.message || 'err'));
            throw e;
          }
        }
        export async function deleteDoc(ref) {
          const p = refPath(ref);
          try {
            const r = await orig.deleteDoc(ref);
            spy()?.record('deleteDoc', 1, p);
            return r;
          } catch (e) {
            spy()?.record('deleteDoc', 1, p, String(e?.code || e?.message || 'err'));
            throw e;
          }
        }
      `;
    },
  };

  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    plugins: [firestoreSpyPlugin],
    logLevel: 'silent',
  });

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const lmsMod = await vite.ssrLoadModule('/src/lms/LmsContext.tsx');
    const tokenMod = await vite.ssrLoadModule('/src/lms/playbackTokenService.ts');
    const batchSyncMod = await vite.ssrLoadModule('/src/lib/batchCloudSync.ts');
    const cfMod = await vite.ssrLoadModule('/src/lib/cloudflareApiClient.ts');

    const { AppProvider, useApp } = lmsMod;
    const { requestPlaybackToken } = tokenMod;
    const { fetchBatchCurriculumFromFirestore } = batchSyncMod;
    const { cfSubmitLeaderboardEntry, cfFetchLeaderboardSummary, cfFetchCatalogTest } = cfMod;

    let capturedLms: any = null;
    function ProbeConsumer() {
      capturedLms = useApp();
      return React.createElement('div', { id: 'probe-ok' }, 'ok');
    }

    // --- 1. Cold App Open ---
    activePhase = 'open_1_cold';
    const container = document.createElement('div');
    document.body.appendChild(container);
    let root = createRoot(container);
    root.render(React.createElement(AppProvider, null, React.createElement(ProbeConsumer)));
    await flush(3200);
    const s1 = summarizePhase('open_1_cold', '1. Cold App Open');

    // --- 2. Watch 3 Videos ---
    activePhase = 'videos_3';
    const firstBatchId = capturedLms?.batches?.[0]?.id || 'batch_testing_01';
    const curr = await fetchBatchCurriculumFromFirestore(firstBatchId, true).catch(() => ({ chapters: [], lectures: [] }));
    for (let i = 0; i < 3; i++) {
      await requestPlaybackToken(
        { id: 'audit_student', name: 'Audit', email: '', phone: '', role: 'student', enrolledBatchIds: [firstBatchId] },
        firstBatchId,
        { id: `lec_${i}`, batchId: firstBatchId, chapterId: 'ch_1', title: `Lec ${i}`, videoUrl: 'https://youtu.be/dQw4w9WgXcQ', duration: '10m', isFreePreview: true },
        true
      );
    }
    console.log(`   (Curriculum returned ${curr.chapters.length} chapters + ${curr.lectures.length} lectures)`);
    const s2 = summarizePhase('videos_3', '2. Watch 3 Videos (1 Curriculum Scan + 3 Playback Tokens)');

    // --- 3. Attempt 3 Tests + Leaderboards ---
    activePhase = 'tests_3';
    const probeTestId = `audit_quota_probe_${Date.now()}`;
    const firstTestId = capturedLms?.batchTests?.[0]?.testId || capturedLms?.batchTests?.[0]?.id || '';
    if (firstTestId) {
      await cfFetchCatalogTest(firstTestId).catch(() => null);
    }
    for (let i = 1; i <= 3; i++) {
      await cfSubmitLeaderboardEntry(`${probeTestId}_${i}`, {
        userId: `audit_user_${i}`,
        userName: 'Quota Audit Bot',
        score: 40,
        totalPoints: 50,
        percentage: 80,
        timeSpentSeconds: 300,
        completedAt: new Date().toISOString(),
        testTitle: `Audit Probe ${i}`,
        isGuest: true,
      });
      await cfFetchLeaderboardSummary(`${probeTestId}_${i}`, 50);
    }
    const s3 = summarizePhase('tests_3', '3. Attempt 3 Tests + Rank Views (Cloudflare DO + D1)');

    root.unmount();
    await flush(250);

    // --- 4. Warm Re-Open #2 (With localStorage Caches Preserved) ---
    activePhase = 'open_2_warm';
    root = createRoot(container);
    root.render(React.createElement(AppProvider, null, React.createElement(ProbeConsumer)));
    await flush(2500);
    const s4 = summarizePhase('open_2_warm', '4. Warm Re-Open #2 (Cached)');
    root.unmount();

    const totalCf = s1.cfReqs + s2.cfReqs + s3.cfReqs + s4.cfReqs;
    const totalWs = s1.ws + s2.ws + s3.ws + s4.ws;
    const totalFsReads = s1.fsReads + s2.fsReads + s3.fsReads + s4.fsReads;
    const totalFsWrites = s1.fsWrites + s2.fsWrites + s3.fsWrites + s4.fsWrites;

    console.log('\n========================================================================');
    console.log('📌 MEASURED 1-STUDENT DAY TOTALS (2 opens · 3 videos · 3 tests)');
    console.log(`   Cloudflare HTTP Reqs: ${totalCf} | WebSocket Connects: ${totalWs}`);
    console.log(`   Firestore Reads:      ${totalFsReads} | Firestore Writes: ${totalFsWrites}`);
    console.log('========================================================================');
  } finally {
    await vite.close();
  }
}

async function runCloudflareProbe(targetBaseUrl: string, usersCount: number, concurrency: number, label: string) {
  console.log(`\n🚀 Running [${label}] (${usersCount} simulated student journeys, concurrency=${concurrency}) against ${targetBaseUrl}...`);
  const probeId = `audit_scale_${Date.now()}`;
  const latencies: number[] = [];
  let totalReqs = 0;
  let okReqs = 0;
  let failReqs = 0;
  let rateLimited = 0;
  const cacheStatusCounts: Record<string, number> = {};

  const hit = async (pathUrl: string, method = 'GET', body?: string) => {
    const t0 = Date.now();
    try {
      const res = await origFetch(`${targetBaseUrl}${pathUrl}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body,
      });
      latencies.push(Date.now() - t0);
      totalReqs++;
      const cs = res.headers.get('cf-cache-status') || 'NONE';
      cacheStatusCounts[cs] = (cacheStatusCounts[cs] || 0) + 1;
      if (res.ok || res.status === 404) okReqs++;
      else {
        failReqs++;
        if (res.status === 429 || res.status === 1027) rateLimited++;
      }
      await res.arrayBuffer().catch(() => {});
    } catch {
      totalReqs++;
      failReqs++;
    }
  };

  let cursor = 0;
  const tStart = Date.now();

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= usersCount) return;
      await Promise.all([
        hit('/api/announcements'),
        hit('/api/live/active'),
        hit('/api/catalog/batches/batch_testing_01/manifest'),
        hit('/api/remedial/student?batchIds=batch_testing_01'),
      ]);
      await Promise.all([
        hit('/api/announcements'),
        hit('/api/catalog/batches/batch_testing_01/manifest'),
        hit(`/api/leaderboards/${probeId}?limit=50`),
      ]);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = ((Date.now() - tStart) / 1000).toFixed(2);
  const sorted = [...latencies].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)] || 0;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
  console.log(
    `✅ [${label}] Done in ${elapsedSec}s | Reqs: ${totalReqs} (OK/404: ${okReqs}, Fail: ${failReqs}, RateLimit: ${rateLimited}) | p50: ${p50}ms, p95: ${p95}ms`
  );
  console.log(`   CF-Cache-Status breakdown:`, cacheStatusCounts);
}

async function main() {
  const args = process.argv.slice(2);
  const localPortArg = args.find((a) => a.startsWith('--local-port='));
  const liveUsersArg = args.find((a) => a.startsWith('--live-users='));
  const localUsersArg = args.find((a) => a.startsWith('--local-users='));

  const liveUrl = (process.env.VITE_LIVE_API_URL || '').replace(/\/+$/, '');
  const liveUsers = liveUsersArg ? Number(liveUsersArg.split('=')[1]) : 50;
  const localPort = localPortArg ? Number(localPortArg.split('=')[1]) : 0;
  const localUsers = localUsersArg ? Number(localUsersArg.split('=')[1]) : 5000;

  console.log('========================================================================');
  console.log('🧪 ELEVATE BOT QUOTA & REAL-WORLD ACTIVITY TELEMETRY AUDIT');
  console.log(`🌐 Live Cloudflare Worker: ${liveUrl || '(none)'}`);
  console.log('========================================================================');

  if (!localPort) {
    await runSingleUserAuditWithVite();
    if (liveUrl && liveUsers > 0) {
      await runCloudflareProbe(liveUrl, liveUsers, 10, `Live Micro-Probe (${liveUsers} users)`);
    }
  } else {
    const localUrl = `http://127.0.0.1:${localPort}`;
    await runCloudflareProbe(localUrl, localUsers, 50, `Local Wrangler Stress (${localUsers} users)`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('Quota audit bot error:', err);
  process.exit(1);
});
