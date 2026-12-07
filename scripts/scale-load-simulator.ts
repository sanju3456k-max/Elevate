/**
 * Elevate Platform — Production-Accurate 2,000-Device Local Emulator Simulator
 *
 * Simulates 2,000 real student devices with isolated per-device local storage (`DeviceStorage`):
 * - Cold Open (#1): empty cache -> Worker catalog/curriculum/manifest/thumb + Auth + Firestore profile & beacons
 * - Warm Opens (#2-#10): 5-min TTL + beacon match -> skips heavy catalog downloads (counts Device Cache HITs & bytes saved)
 * - Content Actions: 3 video watches, 3 Drive PDF opens, 3 test attempts (15-20 Qs) + leaderboard entries
 * - Outputs `local-consumption-report.json` + `scripts/local-traffic-visualizer.html` with ZERO cloud quota.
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
const OPENS_PER_STUDENT = parseInt(args.opens || '10', 10);
const CONCURRENCY = parseInt(args.concurrency || '100', 10);
const VIDEOS_PER_DAY = parseInt(args.videosPerDay || '3', 10);
const NOTES_PER_DAY = parseInt(args.notesPerDay || '3', 10);
const TESTS_PER_DAY = parseInt(args.testsPerDay || '3', 10);
const RELOAD_OPENS = args.reloadOpens === 'true';
const COMPARE_DAYS = args.compareDays === 'true';
const EXPLICIT_BATCH_ID = String(args.batch || '').trim();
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
    coldOpenRequests: 0,
    warmOpenRequests: 0,
    actionRequests: 0,
    successRequests: 0,
    failedRequests: 0,
    edgeCacheHits: 0,
    bytesTransferred: 0,
    byRoute: {} as Record<string, number>,
    byStatus: {} as Record<string, number>,
  },
  deviceCache: {
    warmOpenHits: 0,
    skippedHeavyCalls: 0,
    estimatedBytesSaved: 0,
    totalDevices: 0,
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
const deviceTotalBytesList: number[] = [];
const deviceCatalogBytesList: number[] = [];
const deviceProgressBytesList: number[] = [];
const deviceTestCacheBytesList: number[] = [];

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
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((v) => toFsVal(v)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFsVal(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFsFields(obj: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFsVal(v);
  }
  return fields;
}

class DeviceStorage {
  private store = new Map<string, string>();
  set(key: string, value: unknown): void {
    const str = typeof value === 'string' ? value : JSON.stringify(value);
    this.store.set(key, str);
  }
  get(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  measure(batchId: string): { total: number; catalog: number; progress: number; tests: number } {
    let total = 0;
    let catalog = 0;
    let progress = 0;
    let tests = 0;
    for (const [k, v] of this.store.entries()) {
      const b = Buffer.byteLength(k, 'utf8') + Buffer.byteLength(v, 'utf8');
      total += b;
      if (k.startsWith(`batch_${batchId}_test_`)) {
        tests += b;
      } else if (k.includes('progress') || k.includes('attempts') || k.includes('user')) {
        progress += b;
      } else {
        catalog += b;
      }
    }
    return { total, catalog, progress, tests };
  }
}

async function mintEmulatorStudentSession(
  studentIndex: number
): Promise<{ uid: string; idToken: string; email: string; displayName: string } | null> {
  const email = `scale_student_${String(studentIndex).padStart(4, '0')}@elevate.local`;
  const displayName = `Scale Student ${String(studentIndex).padStart(4, '0')}`;
  const password = 'LocalTestPassword123!';
  try {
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
          body: JSON.stringify({ email, password, displayName, returnSecureToken: true }),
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
    return { uid: data.localId, idToken: data.idToken, email, displayName };
  } catch {
    consumption.auth.authErrors += 1;
    return null;
  }
}

async function meteredGetDoc(docPath: string, idToken: string): Promise<{ ok: boolean; json: any }> {
  const start = performance.now();
  try {
    const res = await fetch(`${fsBaseUrl}/${docPath}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    consumption.firestore.reads += 1;
    let json: any = null;
    if (res.ok) {
      const text = await res.text();
      consumption.firestore.bytesRead += Buffer.byteLength(text, 'utf8');
      try {
        json = JSON.parse(text);
      } catch {}
    } else if (res.status !== 404) {
      consumption.firestore.errors += 1;
    }
    latenciesMs.push(performance.now() - start);
    return { ok: res.ok, json };
  } catch {
    consumption.firestore.errors += 1;
    return { ok: false, json: null };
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

async function trackWorkerFetch(
  route: string,
  clientIp: string,
  phase: 'cold' | 'warm' | 'action',
  idToken?: string
): Promise<{ ok: boolean; text: string; bytes: number }> {
  const start = performance.now();
  consumption.cloudflare.totalRequests += 1;
  if (phase === 'cold') consumption.cloudflare.coldOpenRequests += 1;
  else if (phase === 'warm') consumption.cloudflare.warmOpenRequests += 1;
  else consumption.cloudflare.actionRequests += 1;

  const baseRoute = route.split('?')[0];
  consumption.cloudflare.byRoute[baseRoute] = (consumption.cloudflare.byRoute[baseRoute] || 0) + 1;
  let ok = false;
  let text = '';
  let bytes = 0;
  try {
    const headers: Record<string, string> = { 'x-forwarded-for': clientIp };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    const res = await fetch(`${WORKER_URL}${route}`, { headers });
    const statusKey = String(res.status);
    consumption.cloudflare.byStatus[statusKey] = (consumption.cloudflare.byStatus[statusKey] || 0) + 1;
    const cacheHdr = (
      res.headers.get('x-elevate-cache') ||
      res.headers.get('cf-cache-status') ||
      res.headers.get('x-cache') ||
      ''
    ).toUpperCase();
    if (cacheHdr.includes('HIT')) {
      consumption.cloudflare.edgeCacheHits += 1;
    }
    if (res.ok || res.status < 500) {
      consumption.cloudflare.successRequests += 1;
      ok = res.ok;
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        bytes = buf.length;
        consumption.cloudflare.bytesTransferred += bytes;
        if (res.headers.get('content-type')?.includes('application/json')) {
          text = buf.toString('utf8');
        }
      }
    } else {
      consumption.cloudflare.failedRequests += 1;
    }
  } catch {
    consumption.cloudflare.failedRequests += 1;
  }
  latenciesMs.push(performance.now() - start);
  return { ok, text, bytes };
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

async function resolveTargetBatchId(): Promise<string> {
  if (EXPLICIT_BATCH_ID) return EXPLICIT_BATCH_ID;
  try {
    const res = await fetch(`${fsBaseUrl}/batches?pageSize=50`, {
      headers: { Authorization: 'Bearer owner' },
    });
    if (res.ok) {
      const json = (await res.json()) as any;
      const docs = Array.isArray(json.documents) ? json.documents : [];
      const testingDoc = docs.find((d: any) =>
        String(d?.fields?.title?.stringValue || '').toLowerCase().includes('testing')
      );
      if (testingDoc) return testingDoc.name.split('/').pop();
      if (docs[0]) return docs[0].name.split('/').pop();
    }
  } catch {}
  return 'batch_scale_300';
}

async function simulateStudent(studentIndex: number, targetBatchId: string): Promise<void> {
  const session = await mintEmulatorStudentSession(studentIndex);
  if (!session) return;
  const { uid, idToken, email, displayName } = session;
  const clientIp = `10.88.${Math.floor(studentIndex / 254)}.${(studentIndex % 254) + 1}`;
  const cleanupPaths: string[] = [];
  const device = new DeviceStorage();
  const nowIso = new Date().toISOString();

  // ===========================================================================
  // OPEN #1: COLD DEVICE BOOT (Empty secureStorage)
  // ===========================================================================
  const [bootRes, pubRes, enrRes, annRes, liveRes, currRes, manRes, , , policySnap, beaconSnap] =
    await Promise.all([
      trackWorkerFetch('/api/bootstrap/public?instituteId=elevate', clientIp, 'cold'),
      trackWorkerFetch('/api/catalog/published?instituteId=elevate', clientIp, 'cold'),
      trackWorkerFetch('/api/enrollments/me?instituteId=elevate', clientIp, 'cold', idToken),
      trackWorkerFetch('/api/announcements?instituteId=elevate', clientIp, 'cold'),
      trackWorkerFetch(
        `/api/live/active?instituteId=elevate&role=student&batchIds=${encodeURIComponent(targetBatchId)}`,
        clientIp,
        'cold',
        idToken
      ),
      trackWorkerFetch(
        `/api/catalog/batches/${encodeURIComponent(targetBatchId)}/curriculum?guestOnly=0`,
        clientIp,
        'cold',
        idToken
      ),
      trackWorkerFetch(
        `/api/catalog/batches/${encodeURIComponent(targetBatchId)}/manifest`,
        clientIp,
        'cold',
        idToken
      ),
      trackWorkerFetch(
        `/api/catalog/batches/${encodeURIComponent(targetBatchId)}/lectures/vid_scale_001/thumb`,
        clientIp,
        'cold'
      ),
      meteredGetDoc(`users/${uid}`, idToken),
      meteredGetDoc('master_catalog/lms_guest_policy', idToken),
      meteredGetDoc('master_catalog/batch_catalog_meta', idToken),
    ]);

  // Write real UI-compatible student profile doc
  await meteredSetDoc(
    `users/${uid}`,
    {
      uid,
      id: uid,
      name: displayName,
      email,
      role: 'student',
      enrolledBatchIds: [targetBatchId],
      updatedAt: nowIso,
    },
    idToken
  );

  // Populate device secureStorage from Cold Open #1 payloads
  const coldHeavyBytes =
    (bootRes.bytes || 0) +
    (pubRes.bytes || 0) +
    (annRes.bytes || 0) +
    (currRes.bytes || 0) +
    (manRes.bytes || 0);

  device.set('elevatelabs_user_v2', { id: uid, name: displayName, email, role: 'student', enrolledBatchIds: [targetBatchId] });
  if (pubRes.text) device.set('elevatelabs_batches_v2', pubRes.text);
  if (currRes.text) {
    try {
      const parsedCurr = JSON.parse(currRes.text);
      device.set('elevatelabs_chapters_v2', parsedCurr.chapters || []);
      device.set('elevatelabs_lectures_v2', parsedCurr.lectures || []);
    } catch {
      device.set('elevatelabs_chapters_v2', currRes.text);
    }
  }
  if (manRes.text) device.set('elevatelabs_batch_tests_v2', manRes.text);
  if (policySnap.ok) {
    device.set('elevatelabs_guest_access_mode', policySnap.json?.fields?.globalGuestAccessMode?.stringValue || 'specific_batches');
  }
  const serverBeacon = beaconSnap.json?.fields?.lastUpdatedAt?.stringValue || nowIso;
  device.set('elevatelabs_catalog_beacon', serverBeacon);
  device.set(`math_mock_batch_curr_time_${targetBatchId}`, String(Date.now()));
  device.set(`math_mock_batch_curr_access_${targetBatchId}`, 'v2:true');

  consumption.oneSignal.stubbedRegistrations += 1;

  // ===========================================================================
  // OPENS #2..#N: WARM DEVICE RE-OPENS (5-min TTL + Beacon Match)
  // ===========================================================================
  for (let openIdx = 1; openIdx < OPENS_PER_STUDENT; openIdx++) {
    const lastSyncAt = Number(device.get(`math_mock_batch_curr_time_${targetBatchId}`) || 0);
    const cacheFresh = lastSyncAt > 0 && Date.now() - lastSyncAt < 5 * 60 * 1000 && !RELOAD_OPENS;

    if (cacheFresh) {
      consumption.deviceCache.warmOpenHits += 1;
      // 5 heavy catalog/curriculum endpoints skipped locally on device!
      consumption.deviceCache.skippedHeavyCalls += 5;
      consumption.deviceCache.estimatedBytesSaved += coldHeavyBytes;

      await Promise.all([
        trackWorkerFetch(
          `/api/live/active?instituteId=elevate&role=student&batchIds=${encodeURIComponent(targetBatchId)}`,
          clientIp,
          'warm',
          idToken
        ),
        trackWorkerFetch('/api/enrollments/me?instituteId=elevate', clientIp, 'warm', idToken),
      ]);
    } else {
      await Promise.all([
        trackWorkerFetch('/api/bootstrap/public?instituteId=elevate', clientIp, 'warm'),
        trackWorkerFetch('/api/catalog/published?instituteId=elevate', clientIp, 'warm'),
        trackWorkerFetch('/api/enrollments/me?instituteId=elevate', clientIp, 'warm', idToken),
        trackWorkerFetch('/api/live/active?instituteId=elevate&role=student', clientIp, 'warm', idToken),
        trackWorkerFetch(`/api/catalog/batches/${encodeURIComponent(targetBatchId)}/curriculum?guestOnly=0`, clientIp, 'warm', idToken),
        trackWorkerFetch(`/api/catalog/batches/${encodeURIComponent(targetBatchId)}/manifest`, clientIp, 'warm', idToken),
      ]);
    }
  }

  // ===========================================================================
  // CONTENT ACTIONS: 3 VIDEOS, 3 PDF NOTES, 3 MOCK TEST ATTEMPTS
  // ===========================================================================
  const progressMap: Record<string, unknown> = {};
  for (let v = 0; v < VIDEOS_PER_DAY; v++) {
    const vidNum = pickItemIndex(300);
    const vidId = `vid_scale_${String(vidNum).padStart(3, '0')}`;
    await trackWorkerFetch('/api/video-metadata?id=WUvTyaaNkzM', clientIp, 'action');
    const currentSeconds = Math.floor(Math.random() * 1800) + 300;
    const totalSeconds = currentSeconds + 120;
    const progObj = {
      lectureId: vidId,
      batchId: targetBatchId,
      currentSeconds,
      totalSeconds,
      isCompleted: true,
      updatedAt: new Date().toISOString(),
    };
    progressMap[vidId] = progObj;
    const progPath = `users/${uid}/watch_progress/${vidId}`;
    await meteredSetDoc(progPath, progObj, idToken);
    if (AUTO_CLEANUP) cleanupPaths.push(progPath);
  }
  device.set('elevatelabs_progress_v2', progressMap);

  for (let n = 0; n < NOTES_PER_DAY; n++) {
    const noteNum = pickItemIndex(300);
    await trackDrivePdfFetch(noteNum, clientIp);
  }

  const attemptsList: unknown[] = [];
  for (let t = 0; t < TESTS_PER_DAY; t++) {
    const testNum = pickItemIndex(300);
    const testId = `scale_test_${String(testNum).padStart(3, '0')}`;
    const testRes = await trackWorkerFetch(`/api/catalog/tests/${encodeURIComponent(testId)}`, clientIp, 'action', idToken);

    let testTitle = `Mock Test ${String(testNum).padStart(3, '0')}`;
    let testTopic = 'Mathematics';
    let qCount = 16;
    if (testRes.ok && testRes.text) {
      device.set(`batch_${targetBatchId}_test_${testId}`, testRes.text);
      try {
        const parsedTest = JSON.parse(testRes.text);
        testTitle = parsedTest.title || testTitle;
        testTopic = parsedTest.topic || testTopic;
        qCount = Array.isArray(parsedTest.questions) ? parsedTest.questions.length : parsedTest.questionCount || qCount;
      } catch {}
    } else {
      await meteredGetDoc(`batches/${targetBatchId}/tests/${testId}`, idToken);
    }

    const totalPoints = qCount * 4;
    const correctCount = Math.max(1, Math.floor(qCount * (0.45 + Math.random() * 0.5)));
    const score = correctCount * 4;
    const percentage = Math.round((score / totalPoints) * 100);
    const answers: Record<string, number> = {};
    for (let q = 1; q <= qCount; q++) {
      answers[`${testId}_q${q}`] = q % 4;
    }

    const completedAt = new Date().toISOString();
    const attemptObj = {
      id: `${uid}_${testId}`,
      testId,
      testTitle,
      testTopic,
      batchId: targetBatchId,
      userId: uid,
      userName: displayName,
      userEmail: email,
      score,
      totalPoints,
      percentage,
      passed: percentage >= 40,
      timeSpentSeconds: 420 + Math.floor(Math.random() * 900),
      attemptMode: 'online',
      answers,
      completedAt,
      createdAt: completedAt,
      accuracy: percentage,
    };
    attemptsList.push(attemptObj);

    const attemptPath = `users/${uid}/attempts/${testId}`;
    await meteredSetDoc(attemptPath, attemptObj, idToken);
    await meteredGetDoc(`test_leaderboards/${testId}`, idToken);
    await meteredSetDoc(
      `test_leaderboards/${testId}/entries/${uid}`,
      {
        userId: uid,
        userName: displayName,
        score,
        totalPoints,
        percentage,
        timeSpentSeconds: attemptObj.timeSpentSeconds,
        completedAt,
      },
      idToken
    );
    if (AUTO_CLEANUP) cleanupPaths.push(attemptPath);
  }
  device.set('elevatelabs_attempts_v2', attemptsList);

  const mem = device.measure(targetBatchId);
  deviceTotalBytesList.push(mem.total);
  deviceCatalogBytesList.push(mem.catalog);
  deviceProgressBytesList.push(mem.progress);
  deviceTestCacheBytesList.push(mem.tests);
  consumption.deviceCache.totalDevices += 1;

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

function avgNum(arr: number[]): number {
  if (arr.length === 0) return 0;
  return Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2));
}

function buildVisualizerHtml(report: any): string {
  const topRoutes = Object.entries(report.consumption.cloudflare.byRoute as Record<string, number>)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  const maxRouteCount = topRoutes[0]?.[1] || 1;
  const fbReadPct = Math.min(100, Number(((report.consumption.firestore.reads / 50000) * 100).toFixed(1)));
  const fbWritePct = Math.min(100, Number(((report.consumption.firestore.writes / 20000) * 100).toFixed(1)));
  const cfWorkerPct = Math.min(100, Number(((report.consumption.cloudflare.totalRequests / 100000) * 100).toFixed(1)));

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Elevate 2,000-Device Local Traffic & Storage Report</title>
<style>
  body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f7fb;color:#1b1f27;margin:0;padding:24px}
  .wrap{max-width:1100px;margin:0 auto;display:grid;gap:18px}
  .card{background:#fff;border-radius:20px;padding:20px 24px;box-shadow:0 2px 10px rgba(0,0,0,.06)}
  h1{margin:0 0 6px;font-size:22px}
  h2{margin:0 0 14px;font-size:16px;color:#0b57d0}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
  .stat{background:#f8fafd;border-radius:14px;padding:14px 16px}
  .label{font-size:12px;color:#5f6368;font-weight:600}
  .val{font-size:24px;font-weight:800;margin-top:4px}
  .sub{font-size:12px;color:#5f6368;margin-top:4px}
  .bar-row{margin:10px 0}
  .bar-head{display:flex;justify-content:space-between;font-size:13px;font-weight:600;margin-bottom:4px}
  .track{height:10px;background:#e6ecf5;border-radius:999px;overflow:hidden}
  .fill{height:100%;background:#0b57d0;border-radius:999px}
  .fill.green{background:#188038}
  .fill.amber{background:#e37400}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">
    <h1>Elevate Production-Accurate 2,000-Device Benchmark</h1>
    <div class="sub">Batch: <b>${report.config.targetBatchId}</b> | Students: <b>${report.config.totalStudents}</b> | Opens/Student: <b>${report.config.opensPerStudent}</b> (${report.config.totalAppOpens.toLocaleString()} opens) | Elapsed: <b>${report.config.elapsedSeconds}s</b></div>
  </div>

  <div class="grid">
    <div class="card stat"><div class="label">Cold Open vs Warm Cache HITs</div><div class="val">${report.consumption.deviceCache.warmOpenHits.toLocaleString()}</div><div class="sub">${report.consumption.deviceCache.skippedHeavyCalls.toLocaleString()} heavy APIs skipped (${(report.consumption.deviceCache.estimatedBytesSaved / (1024 * 1024)).toFixed(1)} MB saved)</div></div>
    <div class="card stat"><div class="label">Avg Device Storage (300-item Batch)</div><div class="val">${(report.deviceStorageBytes.avgTotal / 1024).toFixed(1)} KB</div><div class="sub">Catalog ${(report.deviceStorageBytes.avgCatalog / 1024).toFixed(1)} KB • Progress ${(report.deviceStorageBytes.avgProgress / 1024).toFixed(1)} KB • Tests ${(report.deviceStorageBytes.avgTests / 1024).toFixed(1)} KB</div></div>
    <div class="card stat"><div class="label">Firestore Reads / Writes</div><div class="val">${report.consumption.firestore.reads.toLocaleString()} / ${report.consumption.firestore.writes.toLocaleString()}</div><div class="sub">${report.perStudentDailyAverage.firestoreReads} reads & ${report.perStudentDailyAverage.firestoreWrites} writes per student</div></div>
    <div class="card stat"><div class="label">Cloudflare Worker Requests</div><div class="val">${report.consumption.cloudflare.totalRequests.toLocaleString()}</div><div class="sub">Cold: ${report.consumption.cloudflare.coldOpenRequests.toLocaleString()} • Warm: ${report.consumption.cloudflare.warmOpenRequests.toLocaleString()} • Actions: ${report.consumption.cloudflare.actionRequests.toLocaleString()}</div></div>
  </div>

  <div class="card">
    <h2>Free-Tier Daily Quota Utilization (2,000 Students × 10 Opens)</h2>
    <div class="bar-row"><div class="bar-head"><span>Firebase Firestore Reads (50,000/day)</span><span>${report.consumption.firestore.reads.toLocaleString()} (${fbReadPct}%)</span></div><div class="track"><div class="fill green" style="width:${fbReadPct}%"></div></div></div>
    <div class="bar-row"><div class="bar-head"><span>Firebase Firestore Writes (20,000/day)</span><span>${report.consumption.firestore.writes.toLocaleString()} (${fbWritePct}%)</span></div><div class="track"><div class="fill amber" style="width:${fbWritePct}%"></div></div></div>
    <div class="bar-row"><div class="bar-head"><span>Cloudflare Workers (100,000/day)</span><span>${report.consumption.cloudflare.totalRequests.toLocaleString()} (${cfWorkerPct}%)</span></div><div class="track"><div class="fill" style="width:${cfWorkerPct}%"></div></div></div>
  </div>

  <div class="card">
    <h2>Top Cloudflare Routes & Drive PDF Proxy (${report.driveCacheAnalysis.hitRatePercent}% Cache Hit)</h2>
    ${topRoutes
      .map(
        ([route, cnt]) =>
          `<div class="bar-row"><div class="bar-head"><span>${route}</span><span>${cnt.toLocaleString()}</span></div><div class="track"><div class="fill" style="width:${Math.round((cnt / maxRouteCount) * 100)}%"></div></div></div>`
      )
      .join('')}
    <div class="sub" style="margin-top:12px">Latency: p50=${report.latencyMs.p50}ms • p95=${report.latencyMs.p95}ms • p99=${report.latencyMs.p99}ms</div>
  </div>
</div>
</body>
</html>`;
}

function snapshotConsumption() {
  return JSON.parse(JSON.stringify(consumption));
}

function resetConsumptionCounters() {
  consumption.auth.emulatorTokensMinted = 0;
  consumption.auth.authErrors = 0;
  consumption.firestore.reads = 0;
  consumption.firestore.writes = 0;
  consumption.firestore.deletes = 0;
  consumption.firestore.bytesRead = 0;
  consumption.firestore.bytesWritten = 0;
  consumption.firestore.errors = 0;
  consumption.cloudflare.totalRequests = 0;
  consumption.cloudflare.coldOpenRequests = 0;
  consumption.cloudflare.warmOpenRequests = 0;
  consumption.cloudflare.actionRequests = 0;
  consumption.cloudflare.successRequests = 0;
  consumption.cloudflare.failedRequests = 0;
  consumption.cloudflare.edgeCacheHits = 0;
  consumption.cloudflare.bytesTransferred = 0;
  consumption.cloudflare.byRoute = {};
  consumption.cloudflare.byStatus = {};
  consumption.deviceCache.warmOpenHits = 0;
  consumption.deviceCache.skippedHeavyCalls = 0;
  consumption.deviceCache.estimatedBytesSaved = 0;
  consumption.deviceCache.totalDevices = 0;
  consumption.driveProxy.totalPdfRequests = 0;
  consumption.driveProxy.validPdfResponses = 0;
  consumption.driveProxy.failedPdfResponses = 0;
  consumption.driveProxy.cacheHits = 0;
  consumption.driveProxy.cacheMisses = 0;
  consumption.driveProxy.bytesStreamed = 0;
  consumption.oneSignal.stubbedRegistrations = 0;
  consumption.oneSignal.externalCalls = 0;
  latenciesMs.length = 0;
  deviceTotalBytesList.length = 0;
  deviceCatalogBytesList.length = 0;
  deviceProgressBytesList.length = 0;
  deviceTestCacheBytesList.length = 0;
}

async function trackWorkerPost(
  route: string,
  bodyObj: Record<string, unknown>,
  clientIp: string,
  idToken?: string
): Promise<boolean> {
  const start = performance.now();
  consumption.cloudflare.totalRequests += 1;
  consumption.cloudflare.actionRequests += 1;
  const baseRoute = route.split('?')[0];
  consumption.cloudflare.byRoute[baseRoute] = (consumption.cloudflare.byRoute[baseRoute] || 0) + 1;
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-forwarded-for': clientIp,
    };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    const res = await fetch(`${WORKER_URL}${route}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
    });
    const statusKey = String(res.status);
    consumption.cloudflare.byStatus[statusKey] = (consumption.cloudflare.byStatus[statusKey] || 0) + 1;
    if (res.ok || res.status < 500) {
      consumption.cloudflare.successRequests += 1;
      latenciesMs.push(performance.now() - start);
      return res.ok;
    }
    consumption.cloudflare.failedRequests += 1;
  } catch {
    consumption.cloudflare.failedRequests += 1;
  }
  latenciesMs.push(performance.now() - start);
  return false;
}

async function runStudentContentActions(params: {
  uid: string;
  idToken: string;
  email: string;
  displayName: string;
  clientIp: string;
  targetBatchId: string;
  device: DeviceStorage;
  videoIds: number[];
  noteIds: number[];
  testIds: number[];
  useCloudflareLeaderboard: boolean;
}) {
  const { uid, idToken, email, displayName, clientIp, targetBatchId, device, videoIds, noteIds, testIds, useCloudflareLeaderboard } = params;
  const progressRaw = device.get('elevatelabs_progress_v2');
  const progressMap: Record<string, any> = progressRaw ? JSON.parse(progressRaw) : {};

  for (const vidNum of videoIds) {
    const vidId = `vid_scale_${String(vidNum).padStart(3, '0')}`;
    await trackWorkerFetch('/api/video-metadata?id=WUvTyaaNkzM', clientIp, 'action');
    if (progressMap[vidId]?.isCompleted) {
      // Already completed on Day 1 -> 0 Firestore milestone writes!
      consumption.deviceCache.skippedHeavyCalls += 1;
      continue;
    }
    const currentSeconds = Math.floor(Math.random() * 1800) + 300;
    const progObj = {
      lectureId: vidId,
      batchId: targetBatchId,
      currentSeconds,
      totalSeconds: currentSeconds + 120,
      isCompleted: true,
      updatedAt: new Date().toISOString(),
    };
    progressMap[vidId] = progObj;
    await meteredSetDoc(`users/${uid}/watch_progress/${vidId}`, progObj, idToken);
  }
  device.set('elevatelabs_progress_v2', progressMap);

  for (const noteNum of noteIds) {
    await trackDrivePdfFetch(noteNum, clientIp);
  }

  const attemptsRaw = device.get('elevatelabs_attempts_v2');
  const attemptsList: any[] = attemptsRaw ? JSON.parse(attemptsRaw) : [];

  for (const testNum of testIds) {
    const testId = `scale_test_${String(testNum).padStart(3, '0')}`;
    const cachedTest = device.get(`batch_${targetBatchId}_test_${testId}`);
    if (cachedTest) {
      // Cached Day 1 test review -> 0 Worker & 0 Firestore reads/writes!
      consumption.deviceCache.warmOpenHits += 1;
      consumption.deviceCache.skippedHeavyCalls += 1;
      consumption.deviceCache.estimatedBytesSaved += Buffer.byteLength(cachedTest, 'utf8');
      continue;
    }

    const testRes = await trackWorkerFetch(`/api/catalog/tests/${encodeURIComponent(testId)}`, clientIp, 'action', idToken);
    let testTitle = `Mock Test ${String(testNum).padStart(3, '0')}`;
    let testTopic = 'Mathematics';
    let qCount = 16;
    if (testRes.ok && testRes.text) {
      device.set(`batch_${targetBatchId}_test_${testId}`, testRes.text);
      try {
        const parsedTest = JSON.parse(testRes.text);
        testTitle = parsedTest.title || testTitle;
        testTopic = parsedTest.topic || testTopic;
        qCount = Array.isArray(parsedTest.questions) ? parsedTest.questions.length : parsedTest.questionCount || qCount;
      } catch {}
    } else {
      await meteredGetDoc(`batches/${targetBatchId}/tests/${testId}`, idToken);
    }

    const totalPoints = qCount * 4;
    const score = Math.max(1, Math.floor(qCount * (0.45 + Math.random() * 0.5))) * 4;
    const percentage = Math.round((score / totalPoints) * 100);
    const answers: Record<string, number> = {};
    for (let q = 1; q <= qCount; q++) answers[`${testId}_q${q}`] = q % 4;

    const completedAt = new Date().toISOString();
    const attemptObj = {
      id: `${uid}_${testId}`,
      testId,
      testTitle,
      testTopic,
      batchId: targetBatchId,
      userId: uid,
      userName: displayName,
      userEmail: email,
      score,
      totalPoints,
      percentage,
      passed: percentage >= 40,
      timeSpentSeconds: 420 + Math.floor(Math.random() * 900),
      attemptMode: 'online',
      answers,
      completedAt,
      createdAt: completedAt,
      accuracy: percentage,
    };
    attemptsList.push(attemptObj);
    await meteredSetDoc(`users/${uid}/attempts/${testId}`, attemptObj, idToken);

    const lbEntry = {
      userId: uid,
      userName: displayName,
      score,
      totalPoints,
      percentage,
      timeSpentSeconds: attemptObj.timeSpentSeconds,
      completedAt,
      batchId: targetBatchId,
      isGuest: false,
    };
    let cfLbOk = false;
    if (useCloudflareLeaderboard) {
      cfLbOk = await trackWorkerPost(`/api/leaderboards/${encodeURIComponent(testId)}/submit`, lbEntry, clientIp, idToken);
      if (cfLbOk) {
        await trackWorkerFetch(`/api/leaderboards/${encodeURIComponent(testId)}?limit=100`, clientIp);
      }
    }
    if (!cfLbOk) {
      await meteredGetDoc(`test_leaderboards/${testId}`, idToken);
      await meteredSetDoc(`test_leaderboards/${testId}/entries/${uid}`, lbEntry, idToken);
    }
  }
  device.set('elevatelabs_attempts_v2', attemptsList);
}

async function runDayComparison(targetBatchId: string) {
  console.log(`\n🚀 Starting Day 1 vs Day 2 Comparison (${TOTAL_STUDENTS} Devices, Batch: ${targetBatchId})\n`);
  const deviceStates = new Map<
    number,
    { uid: string; idToken: string; email: string; displayName: string; clientIp: string; device: DeviceStorage }
  >();

  // --- DAY 1: FIRST-EVER COLD VISIT ---
  resetConsumptionCounters();
  const d1Start = Date.now();
  let next1 = 1;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, TOTAL_STUDENTS) }, async () => {
      while (true) {
        const idx = next1++;
        if (idx > TOTAL_STUDENTS) break;
        const session = await mintEmulatorStudentSession(idx);
        if (!session) continue;
        const clientIp = `10.88.${Math.floor(idx / 254)}.${(idx % 254) + 1}`;
        const device = new DeviceStorage();
        const nowIso = new Date().toISOString();

        const [bootRes, pubRes, , annRes, , currRes, manRes, , , policySnap, beaconSnap] = await Promise.all([
          trackWorkerFetch('/api/bootstrap/public?instituteId=elevate', clientIp, 'cold'),
          trackWorkerFetch('/api/catalog/published?instituteId=elevate', clientIp, 'cold'),
          trackWorkerFetch('/api/enrollments/me?instituteId=elevate', clientIp, 'cold', session.idToken),
          trackWorkerFetch('/api/announcements?instituteId=elevate', clientIp, 'cold'),
          trackWorkerFetch(`/api/live/active?instituteId=elevate&role=student&batchIds=${encodeURIComponent(targetBatchId)}`, clientIp, 'cold', session.idToken),
          trackWorkerFetch(`/api/catalog/batches/${encodeURIComponent(targetBatchId)}/curriculum?guestOnly=0`, clientIp, 'cold', session.idToken),
          trackWorkerFetch(`/api/catalog/batches/${encodeURIComponent(targetBatchId)}/manifest`, clientIp, 'cold', session.idToken),
          trackWorkerFetch(`/api/catalog/batches/${encodeURIComponent(targetBatchId)}/lectures/vid_scale_001/thumb`, clientIp, 'cold'),
          meteredGetDoc(`users/${session.uid}`, session.idToken),
          meteredGetDoc('master_catalog/lms_guest_policy', session.idToken),
          meteredGetDoc('master_catalog/batch_catalog_meta', session.idToken),
        ]);
        await meteredSetDoc(
          `users/${session.uid}`,
          { uid: session.uid, id: session.uid, name: session.displayName, email: session.email, role: 'student', enrolledBatchIds: [targetBatchId], updatedAt: nowIso },
          session.idToken
        );
        device.set('elevatelabs_user_v2', { id: session.uid, name: session.displayName, email: session.email, role: 'student', enrolledBatchIds: [targetBatchId] });
        if (pubRes.text) device.set('elevatelabs_batches_v2', pubRes.text);
        if (bootRes.text) device.set('elevatelabs_bootstrap_v2', bootRes.text);
        if (annRes.text) device.set('elevatelabs_announcements_v2', annRes.text);
        if (currRes.text) device.set('elevatelabs_curriculum_v2', currRes.text);
        if (manRes.text) device.set('elevatelabs_batch_tests_v2', manRes.text);
        if (policySnap.ok) device.set('elevatelabs_guest_access_mode', 'specific_batches');
        device.set('elevatelabs_catalog_beacon', beaconSnap.json?.fields?.lastUpdatedAt?.stringValue || nowIso);

        await runStudentContentActions({
          ...session,
          clientIp,
          targetBatchId,
          device,
          videoIds: [1, 2, 3],
          noteIds: [1, 2, 3],
          testIds: [1, 2, 3],
          useCloudflareLeaderboard: true,
        });
        const mem = device.measure(targetBatchId);
        deviceTotalBytesList.push(mem.total);
        consumption.deviceCache.totalDevices += 1;
        deviceStates.set(idx, { ...session, clientIp, device });
        if (idx % 500 === 0 || idx === TOTAL_STUDENTS) console.log(`   [Day 1] ${idx}/${TOTAL_STUDENTS} devices`);
      }
    })
  );
  const day1 = {
    elapsedSeconds: Number(((Date.now() - d1Start) / 1000).toFixed(2)),
    avgDeviceBytes: avgNum(deviceTotalBytesList),
    consumption: snapshotConsumption(),
  };

  // --- DAY 2: RETURNING STUDENT (24h LATER, SAME BATCH) ---
  // Re-uses cached profile, policy, and Day 1 items (#1) + attempts NEW Videos #4-6, PDFs #4-6, Tests #4-6
  resetConsumptionCounters();
  const d2Start = Date.now();
  let next2 = 1;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, TOTAL_STUDENTS) }, async () => {
      while (true) {
        const idx = next2++;
        if (idx > TOTAL_STUDENTS) break;
        const st = deviceStates.get(idx);
        if (!st) continue;
        // Day 2 boot: 1 beacon check (matches cached beacon -> skips batches/bootstrap/announcements), 0 profile write, Edge refresh
        const beaconSnap = await meteredGetDoc('master_catalog/batch_catalog_meta', st.idToken);
        const serverBeacon = beaconSnap.json?.fields?.lastUpdatedAt?.stringValue || '';
        const localBeacon = st.device.get('elevatelabs_catalog_beacon') || '';
        if (serverBeacon && localBeacon && serverBeacon === localBeacon) {
          consumption.deviceCache.warmOpenHits += 1;
          consumption.deviceCache.skippedHeavyCalls += 3; // skipped batches, bootstrap, announcements
        }
        await Promise.all([
          trackWorkerFetch(`/api/live/active?instituteId=elevate&role=student&batchIds=${encodeURIComponent(targetBatchId)}`, st.clientIp, 'warm', st.idToken),
          trackWorkerFetch('/api/enrollments/me?instituteId=elevate', st.clientIp, 'warm', st.idToken),
          trackWorkerFetch(`/api/catalog/batches/${encodeURIComponent(targetBatchId)}/curriculum?guestOnly=0`, st.clientIp, 'warm', st.idToken),
          trackWorkerFetch(`/api/catalog/batches/${encodeURIComponent(targetBatchId)}/manifest`, st.clientIp, 'warm', st.idToken),
        ]);

        // Re-view 1 cached Day 1 video (#1), 1 cached Day 1 PDF (#1), 1 cached Day 1 test (#1) + attempt NEW #4, #5, #6
        await runStudentContentActions({
          uid: st.uid,
          idToken: st.idToken,
          email: st.email,
          displayName: st.displayName,
          clientIp: st.clientIp,
          targetBatchId,
          device: st.device,
          videoIds: [1, 4, 5, 6],
          noteIds: [1, 4, 5, 6],
          testIds: [1, 4, 5, 6],
          useCloudflareLeaderboard: true,
        });
        const mem = st.device.measure(targetBatchId);
        deviceTotalBytesList.push(mem.total);
        consumption.deviceCache.totalDevices += 1;
        if (idx % 500 === 0 || idx === TOTAL_STUDENTS) console.log(`   [Day 2] ${idx}/${TOTAL_STUDENTS} devices`);
      }
    })
  );
  const day2 = {
    elapsedSeconds: Number(((Date.now() - d2Start) / 1000).toFixed(2)),
    avgDeviceBytes: avgNum(deviceTotalBytesList),
    consumption: snapshotConsumption(),
  };

  const report = { generatedAt: new Date().toISOString(), zeroCloudQuota: true, targetBatchId, totalStudents: TOTAL_STUDENTS, day1, day2 };
  fs.writeFileSync(path.resolve(process.cwd(), 'local-consumption-report.json'), JSON.stringify(report, null, 2), 'utf8');

  console.log('\n==============================================================');
  console.log(`📊 DAY 1 vs DAY 2 COMPARISON (${TOTAL_STUDENTS} DEVICES, SAME BATCH)`);
  console.log(`   Day 1 (${day1.elapsedSeconds}s): Firestore Reads=${day1.consumption.firestore.reads}, Writes=${day1.consumption.firestore.writes}, CF Worker=${day1.consumption.cloudflare.totalRequests}, AvgStorage=${(day1.avgDeviceBytes / 1024).toFixed(1)} KB`);
  console.log(`   Day 2 (${day2.elapsedSeconds}s): Firestore Reads=${day2.consumption.firestore.reads}, Writes=${day2.consumption.firestore.writes}, CF Worker=${day2.consumption.cloudflare.totalRequests}, AvgStorage=${(day2.avgDeviceBytes / 1024).toFixed(1)} KB`);
  console.log('==============================================================\n');
  process.exit(0);
}

async function run() {
  const targetBatchId = await resolveTargetBatchId();
  if (COMPARE_DAYS) {
    await runDayComparison(targetBatchId);
    return;
  }
  console.log(`\n🚀 Starting ${TOTAL_STUDENTS}-Device Production-Accurate Local Simulation (Zero Cloud Quota)`);
  console.log(`   Batch: ${targetBatchId} | Devices: ${TOTAL_STUDENTS} | Opens/Device: ${OPENS_PER_STUDENT} (${TOTAL_STUDENTS * OPENS_PER_STUDENT} opens) | Concurrency: ${CONCURRENCY}`);
  console.log(`   Per-Device Actions: ${VIDEOS_PER_DAY} videos, ${NOTES_PER_DAY} Drive PDFs, ${TESTS_PER_DAY} tests (15-20 Qs + leaderboard)\n`);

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
      await simulateStudent(idx, targetBatchId);
      if (idx % 250 === 0 || idx === TOTAL_STUDENTS) {
        console.log(`   ...completed ${idx}/${TOTAL_STUDENTS} virtual devices`);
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
        body: JSON.stringify({ sql: 'SELECT COUNT(*) AS span_count FROM spans' }),
      }
    );
    if (obsRes.ok) {
      const obsData = (await obsRes.json()) as any;
      wranglerSpansCount = Number(obsData?.result?.[0]?.span_count || obsData?.rows?.[0]?.span_count || 0);
    }
  } catch {}

  const sortedLat = [...latenciesMs].sort((a, b) => a - b);
  const sortedDevBytes = [...deviceTotalBytesList].sort((a, b) => a - b);
  const driveTotal = consumption.driveProxy.cacheHits + consumption.driveProxy.cacheMisses;
  const driveHitRatePct =
    driveTotal > 0 ? Number(((consumption.driveProxy.cacheHits / driveTotal) * 100).toFixed(1)) : 0;

  const report = {
    generatedAt: new Date().toISOString(),
    zeroCloudQuota: true,
    config: {
      targetBatchId,
      totalStudents: TOTAL_STUDENTS,
      opensPerStudent: OPENS_PER_STUDENT,
      totalAppOpens: TOTAL_STUDENTS * OPENS_PER_STUDENT,
      reloadOpens: RELOAD_OPENS,
      concurrency: CONCURRENCY,
      videosPerDay: VIDEOS_PER_DAY,
      notesPerDay: NOTES_PER_DAY,
      testsPerDay: TESTS_PER_DAY,
      elapsedSeconds: Number((elapsedMs / 1000).toFixed(2)),
    },
    consumption,
    deviceStorageBytes: {
      avgTotal: avgNum(deviceTotalBytesList),
      minTotal: sortedDevBytes[0] || 0,
      maxTotal: sortedDevBytes[sortedDevBytes.length - 1] || 0,
      p95Total: percentile(sortedDevBytes, 95),
      avgCatalog: avgNum(deviceCatalogBytesList),
      avgProgress: avgNum(deviceProgressBytesList),
      avgTests: avgNum(deviceTestCacheBytesList),
    },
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

  const htmlPath = path.resolve(process.cwd(), 'scripts', 'local-traffic-visualizer.html');
  fs.writeFileSync(htmlPath, buildVisualizerHtml(report), 'utf8');

  console.log('\n==============================================================');
  console.log('📊 PRODUCTION-ACCURATE 2,000-DEVICE REPORT (ZERO CLOUD QUOTA)');
  console.log(`   Elapsed: ${report.config.elapsedSeconds}s | Latency p50=${report.latencyMs.p50}ms, p95=${report.latencyMs.p95}ms, p99=${report.latencyMs.p99}ms`);
  console.log(`   🔐 Auth Emulator:      Tokens=${consumption.auth.emulatorTokensMinted}, Errors=${consumption.auth.authErrors}`);
  console.log(`   🔥 Firestore Emulator: Reads=${consumption.firestore.reads} (${report.perStudentDailyAverage.firestoreReads}/device), Writes=${consumption.firestore.writes} (${report.perStudentDailyAverage.firestoreWrites}/device), Errors=${consumption.firestore.errors}`);
  console.log(`   ☁️  Cloudflare Local:  Requests=${consumption.cloudflare.totalRequests} (${report.perStudentDailyAverage.cloudflareRequests}/device | Cold=${consumption.cloudflare.coldOpenRequests}, Warm=${consumption.cloudflare.warmOpenRequests}, Actions=${consumption.cloudflare.actionRequests}), Failed=${consumption.cloudflare.failedRequests}`);
  console.log(`   📱 Device Cache:       WarmHits=${consumption.deviceCache.warmOpenHits}, SkippedHeavyAPIs=${consumption.deviceCache.skippedHeavyCalls}, Saved=${(consumption.deviceCache.estimatedBytesSaved / (1024 * 1024)).toFixed(1)} MB | AvgStorage=${(report.deviceStorageBytes.avgTotal / 1024).toFixed(1)} KB/device`);
  console.log(`   📄 Drive PDF Proxy:    Requests=${consumption.driveProxy.totalPdfRequests}, ValidPDF=${consumption.driveProxy.validPdfResponses}, CacheHitRate=${driveHitRatePct}% (Hits=${consumption.driveProxy.cacheHits}, UpstreamMisses=${consumption.driveProxy.cacheMisses})`);
  console.log(`   📁 JSON Report:        ${reportPath}`);
  console.log(`   🌐 Visual Dashboard:   ${htmlPath}`);
  console.log('==============================================================\n');
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Simulation failed:', err);
  process.exit(1);
});
