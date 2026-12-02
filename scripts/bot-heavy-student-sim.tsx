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

// Virtual Clock for simulating 20 real hours across 18 app opens cleanly
let virtualNowMs = Date.now();
const RealDate = Date;
class VirtualDate extends RealDate {
  constructor(...args: any[]) {
    if (args.length === 0) super(virtualNowMs);
    else super(...(args as [any]));
  }
  static now() {
    return virtualNowMs;
  }
}
(globalThis as any).Date = VirtualDate;

// Happy-DOM setup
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

interface NetHit {
  phase: string;
  target: 'cloudflare' | 'other';
  method: string;
  path: string;
  status: number;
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
  const res = await origFetch(input as any, init);

  let target: NetHit['target'] = 'other';
  let pathOnly = urlStr;
  try {
    const u = new URL(urlStr, 'http://localhost:3000');
    pathOnly = u.pathname;
    if (u.hostname.includes('workers.dev') || u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
      if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/ws')) target = 'cloudflare';
    }
  } catch {}

  netHits.push({
    phase: activePhase,
    target,
    method,
    path: pathOnly,
    status: res.status,
    cfCache: res.headers.get('cf-cache-status') || '-',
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

(globalThis as any).__ELEVATE_AUDIT_FS__ = {
  record(op: FsOp['op'], docs: number, pathStr: string, err?: string) {
    fsOps.push({ phase: activePhase, op, docs, path: pathStr, err });
  },
};

const flush = (ms = 50) => new Promise((r) => setTimeout(r, ms));

async function runHeavyStudent20HrDay() {
  const firestoreSpyPlugin = {
    name: 'elevate-heavy-sim-fs-spy',
    enforce: 'pre' as const,
    resolveId(source: string) {
      if (source === '/__audit_fs_spy') return '\0audit-fs-spy';
      return null;
    },
    transform(code: string, id: string) {
      const normId = id.replace(/\\/g, '/');
      if (!normId.includes('/node_modules/') && normId.includes('/src/') && (code.includes("'firebase/firestore'") || code.includes('"firebase/firestore"'))) {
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
          try { const snap = await orig.getDoc(ref); spy()?.record('getDoc', 1, p); return snap; }
          catch (e) { spy()?.record('getDoc', 1, p, String(e?.code || 'err')); throw e; }
        }
        export async function getDocs(q) {
          const p = refPath(q);
          try { const snap = await orig.getDocs(q); spy()?.record('getDocs', Math.max(1, snap?.size || 0), p); return snap; }
          catch (e) { spy()?.record('getDocs', 1, p, String(e?.code || 'err')); throw e; }
        }
        export function onSnapshot(refOrQuery, ...rest) {
          const p = refPath(refOrQuery);
          let first = true;
          const wrappedArgs = rest.map((arg, idx) => {
            if (typeof arg !== 'function') return arg;
            if (idx === 0) {
              return (snap) => {
                const count = typeof snap?.size === 'number' ? Math.max(1, snap.size) : 1;
                spy()?.record(first ? 'onSnapshot_init' : 'onSnapshot_delta', count, p);
                first = false;
                return arg(snap);
              };
            }
            return (err) => { spy()?.record('onSnapshot_init', 1, p, String(err?.code || 'err')); return arg(err); };
          });
          return orig.onSnapshot(refOrQuery, ...wrappedArgs);
        }
        export async function setDoc(ref, data, options) {
          const p = refPath(ref);
          try { const r = await orig.setDoc(ref, data, options); spy()?.record('setDoc', 1, p); return r; }
          catch (e) { spy()?.record('setDoc', 1, p, String(e?.code || 'err')); throw e; }
        }
        export async function updateDoc(ref, data, ...rest) {
          const p = refPath(ref);
          try { const r = await orig.updateDoc(ref, data, ...rest); spy()?.record('updateDoc', 1, p); return r; }
          catch (e) { spy()?.record('updateDoc', 1, p, String(e?.code || 'err')); throw e; }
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
    const { cfFetchLeaderboardSummary, cfFetchCatalogTest } = cfMod;

    let capturedLms: any = null;
    function ProbeConsumer() {
      capturedLms = useApp();
      return React.createElement('div', { id: 'probe-ok' }, 'ok');
    }

    const container = document.createElement('div');
    document.body.appendChild(container);

    // Simulate 18 app opens spread realistically across 20 real hours:
    // Mix of short gaps (3m, 10m) and long gaps (35m, 1h, 2h, 4.5h)
    const openOffsetsMin = [
      0, 4, 14, 35, 70, 120, 165, 210, 275, // Morning + 1-hr rush + mid-day
      360, 430, 510, 600, 720, 840, 960, 1080, 1180, // Afternoon -> late night (20h)
    ];

    const startVirtualMs = virtualNowMs;
    const probeTestId = `audit_sim_test_1`;

    for (let i = 0; i < openOffsetsMin.length; i++) {
      virtualNowMs = startVirtualMs + openOffsetsMin[i] * 60 * 1000;
      activePhase = `open_${i + 1}`;
      const root = createRoot(container);
      root.render(React.createElement(AppProvider, null, React.createElement(ProbeConsumer)));
      await flush(i === 0 ? 2200 : 1750);

      // Watch 1 video during opens #2, #5, #9, #14 (4 videos total across day)
      if (i === 1 || i === 4 || i === 8 || i === 13) {
        const bId = capturedLms?.batches?.[0]?.id || 'batch_1794899971089';
        await capturedLms?.loadCurriculumForBatch?.(bId);
        await requestPlaybackToken(
          { id: 'audit_student', name: 'Audit', email: '', phone: '', role: 'student', enrolledBatchIds: [bId] },
          bId,
          { id: `lec_${i}`, batchId: bId, chapterId: 'ch_1', title: `Lec ${i}`, videoUrl: 'https://youtu.be/dQw4w9WgXcQ', duration: '15m', isFreePreview: true },
          true
        );
      }

      // Take a test + check leaderboard during opens #5 (1-hr rush) and #12 (evening)
      if (i === 4 || i === 11) {
        const tId = capturedLms?.batchTests?.[0]?.testId || capturedLms?.batchTests?.[0]?.id || 'test-1795939171612';
        await cfFetchCatalogTest(tId).catch(() => null);
        await cfFetchLeaderboardSummary(probeTestId, 50).catch(() => null);
      }

      // Extra leaderboard rank checks on opens #6, #13
      if (i === 5 || i === 12) {
        await cfFetchLeaderboardSummary(probeTestId, 50).catch(() => null);
      }

      root.unmount();
      await flush(80);
    }

    const totalCfHttp = netHits.filter((h) => h.target === 'cloudflare').length;
    const totalWs = wsConnects.length;
    const fsReads = fsOps
      .filter((f) => f.op === 'getDoc' || f.op === 'getDocs' || f.op === 'onSnapshot_init' || f.op === 'onSnapshot_delta')
      .reduce((acc, f) => acc + f.docs, 0);
    const fsWrites = fsOps
      .filter((f) => f.op === 'setDoc' || f.op === 'updateDoc')
      .reduce((acc, f) => acc + f.docs, 0);

    const routeBreakdown: Record<string, number> = {};
    netHits
      .filter((h) => h.target === 'cloudflare')
      .forEach((h) => {
        const k = `${h.method} ${h.path} (${h.status})`;
        routeBreakdown[k] = (routeBreakdown[k] || 0) + 1;
      });

    const fsBreakdown: Record<string, number> = {};
    fsOps.forEach((f) => {
      const k = `${f.op}:${f.path}${f.err ? '[ERR]' : ''}`;
      fsBreakdown[k] = (fsBreakdown[k] || 0) + f.docs;
    });

    console.log('\n========================================================================');
    console.log('🧪 REAL 20-HOUR HEAVY STUDENT SIMULATION (18 Opens · 4 Videos · 2 Tests · 4 Ranks)');
    console.log('========================================================================');
    console.log(`Cloudflare HTTP Requests:   ${totalCfHttp}`);
    console.log(`Cloudflare WebSocket (DO):  ${totalWs}`);
    console.log(`Cloudflare Route Breakdown:`, routeBreakdown);
    console.log(`Firestore Reads (Guest):    ${fsReads}`);
    console.log(`Firestore Writes (Guest):   ${fsWrites} (+2 per signed-in test -> add ~2-4 writes)`);
    console.log(`Firestore Ops Breakdown:`, fsBreakdown);
    console.log('========================================================================');

    // Clear virtual clock before live fetch probe
    (globalThis as any).Date = RealDate;

    // 1-Hour Rush Burst Simulation (100 concurrent simulated student fetches in parallel burst -> Edge Cache verification)
    const liveUrl = (process.env.VITE_LIVE_API_URL || '').replace(/\/+$/, '');
    if (liveUrl) {
      console.log(`\n⚡ Simulating 1-Hour Post-Upload Burst (100 simultaneous student requests) -> ${liveUrl}`);
      let total = 0, ok = 0, fail = 0;
      const cacheStats: Record<string, number> = {};
      const latencies: number[] = [];
      const burstHit = async (p: string) => {
        const t0 = RealDate.now();
        try {
          const r = await origFetch(`${liveUrl}${p}`);
          latencies.push(RealDate.now() - t0);
          total++;
          const cs = r.headers.get('cf-cache-status') || 'NONE';
          cacheStats[cs] = (cacheStats[cs] || 0) + 1;
          if (r.ok || r.status === 404) ok++; else fail++;
          await r.arrayBuffer().catch(() => {});
        } catch { total++; fail++; }
      };
      let idx = 0;
      await Promise.all(
        Array.from({ length: 20 }, async () => {
          while (idx < 100) {
            const cur = idx++;
            await Promise.all([
              burstHit('/api/bootstrap/public'),
              burstHit('/api/live/active'),
              burstHit('/api/catalog/batches/batch_1796068684950/manifest'),
              burstHit('/api/catalog/batches/batch_1794899971089/curriculum?guestOnly=1'),
              burstHit('/api/catalog/tests/test-1795939171612'),
              ...(cur % 2 === 0 ? [burstHit(`/api/leaderboards/${probeTestId}?limit=50`)] : []),
            ]);
          }
        })
      );
      const s = [...latencies].sort((a, b) => a - b);
      console.log(
        `✅ 1-Hr Burst Probe: ${ok}/${total} OK (fail=${fail}) | p50=${s[Math.floor(s.length * 0.5)] || 0}ms, p95=${s[Math.floor(s.length * 0.95)] || 0}ms`
      );
      console.log('   CF-Cache-Status:', cacheStats);
    }
  } finally {
    (globalThis as any).Date = RealDate;
    await vite.close();
  }
}

runHeavyStudent20HrDay()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Simulation error:', err);
    process.exit(1);
  });
