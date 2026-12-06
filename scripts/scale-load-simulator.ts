/**
 * Elevate Platform — 2,000-Student / 300-Item Local Consumption Simulator
 *
 * Simulates concurrent daily student activity against local emulators ONLY:
 * - Local Firebase Auth Emulator (127.0.0.1:9099) — real student JWTs
 * - Local Firebase Firestore Emulator (127.0.0.1:8080) — real firestore.rules enforced
 * - Local Cloudflare Worker + D1/KV/DO (127.0.0.1:8787)
 * - Local Express Drive PDF Proxy (127.0.0.1:3000/api/drive/stream)
 *
 * Outputs exact Firebase, Cloudflare, and Drive cache consumption to
 * `local-consumption-report.json` with ZERO cloud quota usage.
 */

import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2).reduce<Record<string, string>>((acc, curr) => {
  if (curr.startsWith('--')) {
    const [key, val] = curr.replace(/^--/, '').split('=');
    acc[key] = val || 'true';
  }
  return acc;
}, {});

const TOTAL_STUDENTS = parseInt(args.students || '2000', 10);
const CONCURRENCY = parseInt(args.concurrency || '150', 10);
const VIDEOS_PER_DAY = parseInt(args.videosPerDay || '3', 10);
const NOTES_PER_DAY = parseInt(args.notesPerDay || '3', 10);
const TESTS_PER_DAY = parseInt(args.testsPerDay || '3', 10);
const APP_URL = (args.target || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const WORKER_URL = (args.worker || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const AUTH_EMU_URL = (args.authEmulator || 'http://127.0.0.1:9099').replace(/\/+$/, '');
const AUTO_CLEANUP = args.cleanup === 'true';

const rawEmulatorHost = String(
  process.env.FIRESTORE_EMULATOR_HOST || (args.local === 'true' ? '127.0.0.1:8080' : '')
).trim();

if (
  !rawEmulatorHost ||
  (!rawEmulatorHost.startsWith('127.0.0.1') && !rawEmulatorHost.startsWith('localhost'))
) {
  console.error(
    '❌ Safety Guard: scale-load-simulator.ts only runs against the local Firestore Emulator (--local or FIRESTORE_EMULATOR_HOST=127.0.0.1:8080).'
  );
  process.exit(1);
}

let configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
if (!fs.existsSync(configPath)) {
  configPath = path.resolve(
    process.cwd(),
    'Remix-Remix-Remix-Remix-Remix-Remix-Math-Mock-Test-Practice-2026-10-20-0d7ca',
    'firebase-applet-config.json'
  );
}
if (!fs.existsSync(configPath)) {
  console.error('❌ firebase-applet-config.json not found.');
  process.exit(1);
}

const fbConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const projectId = fbConfig.projectId || 'mock-math-test';
const apiKey = fbConfig.apiKey || 'fake-api-key';
const fsBaseUrl = `http://${rawEmulatorHost}/v1/projects/${projectId}/databases/(default)/documents`;

const consumption = {
  auth: {
    emulatorTokensMinted: 0,
    authErrors: 0,
  },
  firestore: {
    reads: 0,
    writes: 0,
    deletes: 0,
    bytesRead: 0,
    bytesWritten: 0,
    errors: 0,
  },
  cloudflare: {
    totalRequests: 0,
    successRequests: 0,
    failedRequests: 0,
    byRoute: {} as Record<string, number>,
  },
  driveProxy: {
    totalPdfRequests: 0,
    validPdfResponses: 0,
    failedPdfResponses: 0,
    cacheHits: 0,
    cacheMisses: 0,
    bytesStreamed: 0,
  },
  oneSignal: {
    stubbedRegistrations: 0,
    externalCalls: 0,
  },
};

const latenciesMs: number[] = [];

function pickItemIndex(totalItems: number): number {
  if (Math.random() < 0.4) {
    return Math.floor(Math.random() * Math.min(15, totalItems)) + 1;
  }
  return Math.floor(Math.random() * totalItems) + 1;
}

function toFsVal(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  return { stringValue: String(val) };
}

function toFsFields(obj: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFsVal(v);
  }
  return fields;
}

async function mintEmulatorStudentSession(studentIndex: number): Promise<{ uid: string; idToken: string } | null> {
  const email = `scale_student_${String(studentIndex).padStart(4, '0')}@elevate.local`;
  const password = 'LocalTestPassword123!';
  try {
    // Try signInWithPassword first, fallback to signUp in Auth Emulator
    let res = await fetch(
      `${AUTH_EMU_URL}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      }
    );
    if (!res.ok) {
      res = await fetch(
        `${AUTH_EMU_URL}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, returnSecureToken: true }),
        }
      );
    }
    if (!res.ok) {
      consumption.auth.authErrors += 1;
      return null;
    }
    const data = (await res.json()) as { localId?: string; idToken?: string };
    if (!data.localId || !data.idToken) {
      consumption.auth.authErrors += 1;
      return null;
    }
    consumption.auth.emulatorTokensMinted += 1;
    return { uid: data.localId, idToken: data.idToken };
  } catch {
    consumption.auth.authErrors += 1;
    return null;
  }
}

async function meteredGetDoc(docPath: string, idToken: string) {
  const start = performance.now();
  try {
    const res = await fetch(`${fsBaseUrl}/${docPath}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    consumption.firestore.reads += 1;
    if (res.ok) {
      const text = await res.text();
      consumption.firestore.bytesRead += Buffer.byteLength(text, 'utf8');
    } else if (res.status !== 404) {
      consumption.firestore.errors += 1;
    }
    latenciesMs.push(performance.now() - start);
  } catch {
    consumption.firestore.errors += 1;
  }
}

async function meteredSetDoc(docPath: string, data: Record<string, unknown>, idToken: string) {
  const start = performance.now();
  try {
    const body = JSON.stringify({ fields: toFsFields(data) });
    const res = await fetch(`${fsBaseUrl}/${docPath}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body,
    });
    consumption.firestore.writes += 1;
    consumption.firestore.bytesWritten += Buffer.byteLength(body, 'utf8');
    if (!res.ok) {
      consumption.firestore.errors += 1;
    }
    latenciesMs.push(performance.now() - start);
  } catch {
    consumption.firestore.errors += 1;
  }
}

async function meteredDeleteDoc(docPath: string, idToken: string) {
  try {
    const res = await fetch(`${fsBaseUrl}/${docPath}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    consumption.firestore.deletes += 1;
    if (!res.ok && res.status !== 404) {
      consumption.firestore.errors += 1;
    }
  } catch {
    consumption.firestore.errors += 1;
  }
}

async function trackWorkerFetch(route: string, clientIp: string, idToken?: string): Promise<boolean> {
  const start = performance.now();
  consumption.cloudflare.totalRequests += 1;
  const baseRoute = route.split('?')[0];
  consumption.cloudflare.byRoute[baseRoute] = (consumption.cloudflare.byRoute[baseRoute] || 0) + 1;
  let ok = false;
  try {
    const headers: Record<string, string> = { 'x-forwarded-for': clientIp };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    const res = await fetch(`${WORKER_URL}${route}`, { headers });
    if (res.ok || res.status < 500) {
      consumption.cloudflare.successRequests += 1;
      ok = res.ok;
    } else {
      consumption.cloudflare.failedRequests += 1;
    }
  } catch {
    consumption.cloudflare.failedRequests += 1;
  }
  latenciesMs.push(performance.now() - start);
  return ok;
}

async function trackDrivePdfFetch(noteNum: number, clientIp: string) {
  const start = performance.now();
  const nIdx = String(noteNum).padStart(3, '0');
  const driveUrl = `https://drive.google.com/file/d/local_drive_pdf_${nIdx}/view`;
  consumption.driveProxy.totalPdfRequests += 1;
  try {
    const res = await fetch(
      `${APP_URL}/api/drive/stream?url=${encodeURIComponent(driveUrl)}`,
      { headers: { 'x-forwarded-for': clientIp } }
    );
    const cacheStatus = (res.headers.get('x-drive-cache') || '').toUpperCase();
    if (cacheStatus === 'HIT') consumption.driveProxy.cacheHits += 1;
    else if (cacheStatus === 'MISS') consumption.driveProxy.cacheMisses += 1;

    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      consumption.driveProxy.bytesStreamed += buf.length;
      if (buf.subarray(0, 5).toString('utf8') === '%PDF-') {
        consumption.driveProxy.validPdfResponses += 1;
      } else {
        consumption.driveProxy.failedPdfResponses += 1;
      }
    } else {
      consumption.driveProxy.failedPdfResponses += 1;
    }
  } catch {
    consumption.driveProxy.failedPdfResponses += 1;
  }
  latenciesMs.push(performance.now() - start);
}

async function simulateStudent(studentIndex: number): Promise<void> {
  const session = await mintEmulatorStudentSession(studentIndex);
  if (!session) return;
  const { uid, idToken } = session;
  const clientIp = `10.88.${Math.floor(studentIndex / 254)}.${(studentIndex % 254) + 1}`;
  const cleanupPaths: string[] = [];

  // 1. Session Boot (Catalog-First via Cloudflare Worker, Firestore fallback only on Worker miss)
  const [, catalogOk] = await Promise.all([
    trackWorkerFetch('/api/bootstrap/public?instituteId=elevate', clientIp),
    trackWorkerFetch('/api/catalog/published?instituteId=elevate', clientIp),
    trackWorkerFetch('/api/enrollments/me?instituteId=elevate', clientIp, idToken),
    trackWorkerFetch('/api/announcements?instituteId=elevate', clientIp),
    trackWorkerFetch('/api/live/active?instituteId=elevate', clientIp),
    meteredGetDoc('test_leaderboards/MASTER_CATALOG', idToken),
  ]);
  if (!catalogOk) {
    await meteredGetDoc('batches/batch_scale_300', idToken);
  }
  consumption.oneSignal.stubbedRegistrations += 1;

  // 2. Watch 3 Videos/day
  for (let v = 0; v < VIDEOS_PER_DAY; v++) {
    const vidNum = pickItemIndex(300);
    const vidId = `vid_scale_${String(vidNum).padStart(3, '0')}`;
    await trackWorkerFetch('/api/video-metadata?id=WUvTyaaNkzM', clientIp);
    const progPath = `users/${uid}/watch_progress/${vidId}`;
    await meteredSetDoc(
      progPath,
      {
        uid,
        videoId: vidId,
        batchId: 'batch_scale_300',
        watchedSeconds: Math.floor(Math.random() * 1800) + 60,
        updatedAtMs: Date.now(),
      },
      idToken
    );
    if (AUTO_CLEANUP) cleanupPaths.push(progPath);
  }

  // 3. Open 3 Google Drive PDF Notes/day (concurrent safe proxy test)
  for (let n = 0; n < NOTES_PER_DAY; n++) {
    const noteNum = pickItemIndex(300);
    await trackDrivePdfFetch(noteNum, clientIp);
  }

  // 4. Attempt 3 Tests/day
  for (let t = 0; t < TESTS_PER_DAY; t++) {
    const testNum = pickItemIndex(300);
    const testId = `scale_test_${String(testNum).padStart(3, '0')}`;
    await meteredGetDoc(`batches/batch_scale_300/tests/${testId}`, idToken);

    const attemptPath = `users/${uid}/attempts/${testId}`;
    const score = Math.floor(Math.random() * 101);
    await meteredSetDoc(
      attemptPath,
      {
        uid,
        testId,
        batchId: 'batch_scale_300',
        score,
        totalMarks: 100,
        submittedAtMs: Date.now(),
      },
      idToken
    );
    await meteredGetDoc(`test_leaderboards/${testId}`, idToken);
    if (AUTO_CLEANUP) cleanupPaths.push(attemptPath);
  }

  if (AUTO_CLEANUP) {
    for (const p of cleanupPaths) {
      await meteredDeleteDoc(p, idToken);
    }
  }
}

function percentile(sorted: number[], pct: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((pct / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function run() {
  console.log(`\n🚀 Starting ${TOTAL_STUDENTS}-Student Local Scale Simulation (Zero Cloud Quota)`);
  console.log(`   Students: ${TOTAL_STUDENTS} | Concurrency: ${CONCURRENCY}`);
  console.log(`   Per-Student Daily Load: ${VIDEOS_PER_DAY} videos, ${NOTES_PER_DAY} Drive PDF notes, ${TESTS_PER_DAY} tests\n`);

  try {
    await fetch(`${WORKER_URL}/cdn-cgi/local/explorer/api/local/observability/clear`, {
      method: 'POST',
    });
  } catch {}

  const startedAt = Date.now();
  let nextStudent = 1;

  const workers = Array.from({ length: Math.min(CONCURRENCY, TOTAL_STUDENTS) }, async () => {
    while (true) {
      const idx = nextStudent++;
      if (idx > TOTAL_STUDENTS) break;
      await simulateStudent(idx);
      if (idx % 250 === 0 || idx === TOTAL_STUDENTS) {
        console.log(`   ...completed ${idx}/${TOTAL_STUDENTS} virtual students`);
      }
    }
  });

  await Promise.all(workers);
  const elapsedMs = Date.now() - startedAt;

  let wranglerSpansCount = 0;
  try {
    const obsRes = await fetch(
      `${WORKER_URL}/cdn-cgi/local/explorer/api/local/observability/query`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sql: 'SELECT COUNT(*) AS span_count FROM spans',
        }),
      }
    );
    if (obsRes.ok) {
      const obsData = (await obsRes.json()) as any;
      wranglerSpansCount = Number(obsData?.result?.[0]?.span_count || obsData?.rows?.[0]?.span_count || 0);
    }
  } catch {}

  const sortedLat = [...latenciesMs].sort((a, b) => a - b);
  const driveTotal = consumption.driveProxy.cacheHits + consumption.driveProxy.cacheMisses;
  const driveHitRatePct =
    driveTotal > 0 ? Number(((consumption.driveProxy.cacheHits / driveTotal) * 100).toFixed(1)) : 0;

  const report = {
    generatedAt: new Date().toISOString(),
    zeroCloudQuota: true,
    config: {
      totalStudents: TOTAL_STUDENTS,
      concurrency: CONCURRENCY,
      videosPerDay: VIDEOS_PER_DAY,
      notesPerDay: NOTES_PER_DAY,
      testsPerDay: TESTS_PER_DAY,
      elapsedSeconds: Number((elapsedMs / 1000).toFixed(2)),
    },
    consumption,
    perStudentDailyAverage: {
      firestoreReads: Number((consumption.firestore.reads / TOTAL_STUDENTS).toFixed(2)),
      firestoreWrites: Number((consumption.firestore.writes / TOTAL_STUDENTS).toFixed(2)),
      cloudflareRequests: Number((consumption.cloudflare.totalRequests / TOTAL_STUDENTS).toFixed(2)),
      drivePdfRequests: Number((consumption.driveProxy.totalPdfRequests / TOTAL_STUDENTS).toFixed(2)),
    },
    driveCacheAnalysis: {
      hitRatePercent: driveHitRatePct,
      upstreamMisses: consumption.driveProxy.cacheMisses,
      cacheHits: consumption.driveProxy.cacheHits,
    },
    wranglerObservability: {
      capturedSpanCount: wranglerSpansCount,
    },
    latencyMs: {
      p50: percentile(sortedLat, 50),
      p95: percentile(sortedLat, 95),
      p99: percentile(sortedLat, 99),
    },
  };

  const reportPath = path.resolve(process.cwd(), 'local-consumption-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n==============================================================');
  console.log('📊 LOCAL CONSUMPTION REPORT (ZERO CLOUD QUOTA)');
  console.log(`   Elapsed: ${report.config.elapsedSeconds}s | Latency p50=${report.latencyMs.p50}ms, p95=${report.latencyMs.p95}ms, p99=${report.latencyMs.p99}ms`);
  console.log(`   🔐 Auth Emulator:      Tokens=${consumption.auth.emulatorTokensMinted}, Errors=${consumption.auth.authErrors}`);
  console.log(`   🔥 Firestore Emulator: Reads=${consumption.firestore.reads} (${report.perStudentDailyAverage.firestoreReads}/student), Writes=${consumption.firestore.writes} (${report.perStudentDailyAverage.firestoreWrites}/student), Errors=${consumption.firestore.errors}`);
  console.log(`   ☁️  Cloudflare Local:  Requests=${consumption.cloudflare.totalRequests} (${report.perStudentDailyAverage.cloudflareRequests}/student), Success=${consumption.cloudflare.successRequests}, Failed=${consumption.cloudflare.failedRequests}`);
  console.log(`   📄 Drive PDF Proxy:    Requests=${consumption.driveProxy.totalPdfRequests}, ValidPDF=${consumption.driveProxy.validPdfResponses}, CacheHitRate=${driveHitRatePct}% (Hits=${consumption.driveProxy.cacheHits}, UpstreamMisses=${consumption.driveProxy.cacheMisses})`);
  console.log(`   🔔 OneSignal Stubbed:  ${consumption.oneSignal.stubbedRegistrations} (External calls: 0)`);
  console.log(`   📁 Saved full report:  ${reportPath}`);
  console.log('==============================================================\n');
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Simulation failed:', err);
  process.exit(1);
});
