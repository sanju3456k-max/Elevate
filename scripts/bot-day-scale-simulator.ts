/**
 * 15-Hour Realistic Student Bot & Scale Extrapolation Simulator
 *
 * Runs against the Node-optimized Cloudflare Still Adapter (`scripts/lib/cfStillAdapter.ts`),
 * executing the REAL `cloudflare-live-worker/src/index.ts` bundle with `node:sqlite` D1, KV,
 * Durable Objects, Edge Cache, and synchronized `VirtualDate`.
 *
 * Behavior modeled per student over a 15-hour day (07:00 -> 22:00):
 * - 1 Enrolled batch containing 300 video lectures (20 chapters x 15 lectures)
 * - 10 App opens / resumes across 15 hours (switching Home, Batches, Test Library, Analytics, Remedial)
 * - 3 Tests attempted (manifest, test payload fetch, submit leaderboard, rank check)
 * - 3 Videos watched (ephemeral playback token, video metadata, lecture PDF access)
 * - Cohort size N (default 5) to measure Edge/KV cache amortization vs O(N) linear costs
 *   and extrapolate daily usage at N = 100, 500, 1,000, 5,000, 10,000 students.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCfStillAdapter, type StillAdapterHandle, type TelemetryCounters } from './lib/cfStillAdapter';

const REPO_ROOT = process.cwd();
const WORKER_DIR = path.join(REPO_ROOT, 'cloudflare-live-worker');

interface SimPolicySnapshot {
  bootstrapClientTtlMs: number;
  remedialClientTtlMs: number;
  enrollmentsClientTtlMs: number;
  manifestClientTtlMs: number;
  curriculumClientTtlMs: number;
  publishedClientTtlMs: number;
  testPayloadClientTtlMs: number;
  storefrontClientTtlMs: number;
  livePollIntervalMs: number;
  liveWsAlwaysConnectOnMount: boolean;
  batchVideosPageSize: number; // 0 = renders full opened folder without inner paging
  checkDualLeaderboardIds: boolean;
  swCachesThumbnails: boolean;
}

/**
 * Inspects actual frontend source files to extract active client policy parameters,
 * ensuring baseline vs post-optimization runs reflect real code changes.
 */
function readLiveClientPolicyFromSource(): SimPolicySnapshot {
  const apiClientSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'lib', 'cloudflareApiClient.ts'), 'utf8');
  const lmsContextSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'lms', 'LmsContext.tsx'), 'utf8');
  const batchViewSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'lms', 'batches', 'BatchDetailView.tsx'),
    'utf8'
  );
  const firebaseSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'lib', 'firebase.ts'), 'utf8');
  const swSrc = fs.existsSync(path.join(REPO_ROOT, 'public', 'sw.js'))
    ? fs.readFileSync(path.join(REPO_ROOT, 'public', 'sw.js'), 'utf8')
    : '';

  const bootstrapMatch = apiClientSrc.match(/BOOTSTRAP_TTL_MS\s*=\s*([^;]+);/);
  const remedialMatch = apiClientSrc.match(/REMEDIAL_CACHE_TTL_MS\s*=\s*([^;]+);/);
  const enrollmentsMatch = apiClientSrc.match(/ENROLLMENTS_CACHE_TTL_MS\s*=\s*([^;]+);/);
  const manifestMatch = apiClientSrc.match(/MANIFEST_CACHE_TTL_MS\s*=\s*([^;]+);/);
  const curriculumMatch = apiClientSrc.match(/CURRICULUM_CACHE_TTL_MS\s*=\s*([^;]+);/);
  const publishedMatch = apiClientSrc.match(/PUBLISHED_CACHE_TTL_MS\s*=\s*([^;]+);/);
  const testPayloadMatch = apiClientSrc.match(/TEST_PAYLOAD_CACHE_TTL_MS\s*=\s*([^;]+);/);
  const storefrontMatch = apiClientSrc.match(/STOREFRONT_CACHE_TTL_MS\s*=\s*([^;]+);/);
  const pollMatch = lmsContextSrc.match(/LIVE_POLL_INTERVAL_MS\s*=\s*([^;]+);/) || lmsContextSrc.match(/},\s*(\d+(?:_\d+)*)\);\s*\n\s*const wsSettleTimer/);
  const pageSizeMatch = batchViewSrc.match(/BATCH_LECTURE_PAGE_SIZE\s*=\s*(\d+)/);

  const evalMathExpr = (expr: string | undefined, fallback: number): number => {
    if (!expr) return fallback;
    const cleaned = expr.replace(/_/g, '').trim();
    if (!/^[\d\s*+\-/()]+$/.test(cleaned)) return fallback;
    try {
      const v = Number(Function(`"use strict"; return (${cleaned});`)());
      return Number.isFinite(v) && v > 0 ? v : fallback;
    } catch {
      return fallback;
    }
  };

  // Detect whether WS connects unconditionally on mount (even with 0 live classes)
  const wsGatedByLive =
    lmsContextSrc.includes('connectWsIfLiveActive') ||
    lmsContextSrc.includes('liveClasses.length > 0') && lmsContextSrc.includes('wsSettleTimer');

  // Detect whether firebase leaderboard still fires dual fetches on distinct rawSafeId
  const dualLb = firebaseSrc.includes('rawSafeId && rawSafeId !== canonicalId ? cfFetchLeaderboardSummary');

  return {
    bootstrapClientTtlMs: evalMathExpr(bootstrapMatch?.[1], 5 * 60 * 1000),
    remedialClientTtlMs: evalMathExpr(remedialMatch?.[1], 15 * 60 * 1000),
    enrollmentsClientTtlMs: evalMathExpr(enrollmentsMatch?.[1], 0),
    manifestClientTtlMs: evalMathExpr(manifestMatch?.[1], 0),
    curriculumClientTtlMs: evalMathExpr(curriculumMatch?.[1], 0),
    publishedClientTtlMs: evalMathExpr(publishedMatch?.[1], 0),
    testPayloadClientTtlMs: evalMathExpr(testPayloadMatch?.[1], 0),
    storefrontClientTtlMs: evalMathExpr(storefrontMatch?.[1], 0),
    livePollIntervalMs: evalMathExpr(pollMatch?.[1], 120_000),
    liveWsAlwaysConnectOnMount: !wsGatedByLive,
    batchVideosPageSize: pageSizeMatch ? Number(pageSizeMatch[1]) : 0,
    checkDualLeaderboardIds: dualLb,
    swCachesThumbnails: swSrc.includes('/api/live/thumb') && swSrc.includes('THUMB_CACHE_NAME'),
  };
}

class SimBrowserSession {
  private httpCache = new Map<string, { data: any; expiresAtMs: number; bytes: number }>();
  private swThumbCache = new Map<string, { bytes: number }>();
  private localCache = new Map<string, { value: any; expiresAtMs: number }>();
  public openWsList: Array<{ close(): void; isOpen: boolean }> = [];
  public clientHttpCacheHits = 0;
  public clientSwThumbHits = 0;
  public clientLocalTtlHits = 0;

  constructor(
    public readonly studentIdx: number,
    public readonly uid: string,
    public readonly email: string,
    public readonly name: string,
    private readonly adapter: StillAdapterHandle,
    private readonly jwt: string,
    private readonly swCachesThumbs: boolean
  ) {}

  clearVolatileHttpCache() {
    this.httpCache.clear();
  }

  readLocalTtl<T>(key: string): T | null {
    const entry = this.localCache.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= this.adapter.getClockMs()) {
      this.localCache.delete(key);
      return null;
    }
    this.clientLocalTtlHits += 1;
    return entry.value as T;
  }

  writeLocalTtl(key: string, value: any, ttlMs: number) {
    if (ttlMs <= 0) return;
    this.localCache.set(key, { value, expiresAtMs: this.adapter.getClockMs() + ttlMs });
  }

  async fetchJson(urlPath: string, init: RequestInit = {}, auth = false) {
    const method = (init.method || 'GET').toUpperCase();
    const now = this.adapter.getClockMs();
    const cacheKey = `${method}:${urlPath}`;
    if (method === 'GET' && this.swCachesThumbs && urlPath.startsWith('/api/live/thumb')) {
      const swHit = this.swThumbCache.get(cacheKey);
      if (swHit) {
        this.clientSwThumbHits += 1;
        return { status: 200, json: null, bytes: swHit.bytes, fromBrowserCache: true };
      }
    }
    if (method === 'GET') {
      const cached = this.httpCache.get(cacheKey);
      if (cached && cached.expiresAtMs > now) {
        this.clientHttpCacheHits += 1;
        return { status: 200, json: cached.data, bytes: cached.bytes, fromBrowserCache: true };
      }
    }

    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
    if (auth) headers['Authorization'] = `Bearer ${this.jwt}`;

    const res = await this.adapter.fetch(urlPath, { ...init, method, headers });
    if (method === 'GET' && res.status === 200) {
      if (this.swCachesThumbs && urlPath.startsWith('/api/live/thumb')) {
        this.swThumbCache.set(cacheKey, { bytes: res.bytes });
      }
      const cc = res.headers.get('Cache-Control') || '';
      const maxAgeMatch = cc.match(/max-age=(\d+)/i);
      const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 0;
      if (maxAgeSec > 0 && !cc.includes('no-store')) {
        this.httpCache.set(cacheKey, {
          data: res.json,
          bytes: res.bytes,
          expiresAtMs: now + maxAgeSec * 1000,
        });
      }
    }
    return { status: res.status, json: res.json, bytes: res.bytes, fromBrowserCache: false };
  }

  async connectDirectoryWs() {
    const ws = await this.adapter.openWebSocket('/ws?instituteId=elevate');
    this.openWsList.push(ws);
    return ws;
  }

  closeAllWs() {
    while (this.openWsList.length > 0) {
      this.openWsList.pop()?.close();
    }
  }
}

function obfuscateVideoId(rawId: string): string {
  const salt = 'EDUPULSE_SECURE_TOKEN_v1';
  const encoded = encodeURIComponent(rawId);
  let out = '';
  for (let i = 0; i < encoded.length; i++) {
    out += String.fromCharCode(encoded.charCodeAt(i) ^ salt.charCodeAt(i % salt.length));
  }
  return Buffer.from(out, 'latin1').toString('base64');
}

function makeFakeYoutubeId(idx: number): string {
  const base = `v${String(idx).padStart(3, '0')}Elev8tM`;
  return base.slice(0, 11);
}

interface CohortRunSummary {
  label: string;
  cohortSize: number;
  hoursSpan: number;
  batchVideos: number;
  policy: SimPolicySnapshot;
  payloadSizesKb: {
    curriculum300Kb: number;
    manifestKb: number;
    testPayloadKb: number;
  };
  telemetry: TelemetryCounters;
  clientCacheHits: {
    browserHttpHits: number;
    swThumbHits: number;
    localStorageTtlHits: number;
  };
  perStudentDay: {
    workerRequests: number;
    edgeHits: number;
    edgeHitRatioPct: number;
    kvOriginReads: number;
    d1Queries: number;
    d1RowsRead: number;
    d1RowsWritten: number;
    doInvocations: number;
    doWsUpgrades: number;
    externalSubrequests: number;
    responseMb: number;
  };
  sharedWarmVsLinear: {
    fixedWarmWorkerReqs: number;
    linearWorkerReqsPerStudent: number;
    fixedD1RowsRead: number;
    linearD1RowsReadPerStudent: number;
    linearKvReadsPerStudent: number;
    linearDoCallsPerStudent: number;
  };
}

async function seedRealisticDataset(adapter: StillAdapterHandle, cohortSize: number) {
  const adminJwt = adapter.createStudentJwt('admin_seed_1', 'admin@elevate.test', 'Seed Admin');
  const adminHeaders = { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' };

  // 1. Seed 300-video Batch Curriculum (20 Chapters x 15 Lectures)
  const CHAPTERS = 20;
  const LECTURES_PER_CH = 15;
  const chapters: any[] = [];
  const lectures: any[] = [];
  for (let c = 0; c < CHAPTERS; c++) {
    const chapterId = `ch_${c + 1}`;
    chapters.push({
      id: chapterId,
      title: `Chapter ${c + 1}: Advanced JEE Mathematics Module ${c + 1}`,
      order: c + 1,
      parentId: null,
    });
    for (let l = 0; l < LECTURES_PER_CH; l++) {
      const globalIdx = c * LECTURES_PER_CH + l + 1;
      const ytId = makeFakeYoutubeId(globalIdx);
      lectures.push({
        id: `lec_${globalIdx}`,
        chapterId,
        title: `L${l + 1} - Core Concept & PYQs #${globalIdx}`,
        description: `Complete derivations, solved JEE examples, and shortcuts for Lecture ${globalIdx}.`,
        encryptedVideoId: obfuscateVideoId(ytId),
        thumbnailUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
        duration: '54:20',
        durationSeconds: 3260,
        isFreePreview: l === 0,
        order: l + 1,
        notes: [
          {
            id: `note_${globalIdx}`,
            title: `Lecture ${globalIdx} Class PDF`,
            pdfUrl: `https://drive.google.com/file/d/mockDriveFile_${globalIdx}/view`,
          },
        ],
      });
    }
  }

  const currRes = await adapter.fetch('/api/admin/catalog/batches/batch_scale_300/curriculum', {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      workspaceId: 'primary',
      chapters,
      lectures,
      curriculumRevision: 1,
    }),
  });
  const curriculum300Kb = Number(
    (Buffer.byteLength(JSON.stringify({ chapters, lectures }), 'utf8') / 1024).toFixed(2)
  );
  if (currRes.status !== 200) {
    const t = adapter.getTelemetry();
    throw new Error(`Curriculum seed failed: ${currRes.status} | body=${currRes.text} | extFetch=${t.externalSubrequests} | clock=${adapter.getClockMs()} | jwtExp=${JSON.parse(Buffer.from(adminJwt.split('.')[1], 'base64url').toString()).exp}`);
  }

  // 2. Seed 5 Batch Tests (30 questions each) + Batch Manifest
  const testSummaries: any[] = [];
  let sampleTestKb = 0;
  for (let t = 1; t <= 5; t++) {
    const testId = `test_scale_${t}`;
    const questions = Array.from({ length: 30 }, (_, qIdx) => ({
      id: `q_${t}_${qIdx + 1}`,
      type: 'mcq',
      questionText: `If f(x) = x^${(qIdx % 4) + 2} + ${(t + qIdx) * 3}x + 7, find the value of f'(${qIdx % 5}) for Problem ${qIdx + 1}.`,
      options: ['12', '24', '36', '48'],
      correctOptionIndex: qIdx % 4,
      marks: 4,
      negativeMarks: 1,
      topic: ['Calculus', 'Vectors & 3D', 'Matrices & Determinants', 'Probability'][qIdx % 4],
    }));
    const fullTest = {
      id: testId,
      canonicalId: `canon_${testId}`,
      batchId: 'batch_scale_300',
      title: `Full Chapter Mock Test ${t} (30 Qs)`,
      topic: 'General Mathematics',
      durationMinutes: 45,
      totalPoints: 120,
      questions,
    };
    if (t === 1) {
      sampleTestKb = Number((Buffer.byteLength(JSON.stringify(fullTest), 'utf8') / 1024).toFixed(2));
    }
    const card = {
      id: testId,
      canonicalId: `canon_${testId}`,
      batchId: 'batch_scale_300',
      title: fullTest.title,
      topic: fullTest.topic,
      questionCount: 30,
      durationMinutes: 45,
      isPublished: true,
    };
    testSummaries.push(card);
    await adapter.fetch('/api/admin/catalog/tests', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ batchId: 'batch_scale_300', workspaceId: 'primary', test: fullTest, card }),
    });
  }

  await adapter.fetch('/api/catalog/batches/batch_scale_300/manifest', {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({ workspaceId: 'primary', tests: testSummaries, catalogRevision: 1 }),
  });
  const manifestKb = Number((Buffer.byteLength(JSON.stringify(testSummaries), 'utf8') / 1024).toFixed(2));

  // 3. Seed 120 Remedial Directives (realistic active workspace state)
  for (let r = 1; r <= 120; r++) {
    await adapter.fetch('/api/remedial', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        id: `rem_${r}`,
        workspaceId: 'primary',
        batchId: r <= 40 ? 'batch_scale_300' : `other_batch_${r % 4}`,
        isSharedDirective: true,
        title: `Remedial Practice Sheet #${r}`,
        testId: `test_scale_${(r % 5) + 1}`,
      }),
    });
  }

  // 4. Seed Public Bootstrap, Announcements, Storefront & Student Enrollments
  await adapter.fetch('/api/admin/announcements', {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      workspaceId: 'primary',
      list: [
        { id: 'ann_1', title: 'New 300-Lecture Vector & Calculus Sprint Live!', body: 'Attempt Test 1-3 daily.' },
      ],
      deletedIds: [],
    }),
  });
  await adapter.fetch('/api/admin/bootstrap/public', {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({
      workspaceId: 'primary',
      guestPolicy: { globalGuestAccessMode: 'preview', updatedAt: new Date().toISOString() },
      securityConfig: { dynamicWatermark: true },
      studentFeatureAccess: { leaderboardEnabled: true, remedialEnabled: true },
    }),
  });
  await adapter.fetch('/api/admin/storefront/elevate', {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({ appName: 'Elevate Math', apkVersion: '2.4.0', storePage: { tagline: 'JEE Pro' } }),
  });

  const enrollments = Array.from({ length: Math.max(10, cohortSize) }, (_, i) => ({
    id: `enr_stu_${i + 1}`,
    batchId: 'batch_scale_300',
    batchTitle: 'Elevate Pro 300-Video Batch',
    workspaceId: 'primary',
    userId: `stu_uid_${i + 1}`,
    studentName: `Student ${i + 1}`,
    studentEmail: `student${i + 1}@elevate.test`,
    status: 'active',
    enrolledAt: new Date().toISOString(),
  }));
  await adapter.fetch('/api/admin/enrollments/seed', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ workspaceId: 'primary', enrollments }),
  });

  await adapter.flushWaitUntil();
  return { curriculum300Kb, manifestKb, testPayloadKb: sampleTestKb };
}

/**
 * Simulates one realistic 15-hour student day (07:00 -> 22:00) via VirtualDate steps,
 * executing staggered sessions for `cohortSize` physical students.
 */
async function runCohortSimulation(
  cohortSize: number,
  label: string,
  options: { includeDay2?: boolean } = {}
): Promise<CohortRunSummary & { day2?: CohortRunSummary }> {
  const startDayMs = Date.UTC(2026, 11, 4, 1, 30, 0); // 07:00 IST Day 1
  const adapter = await createCfStillAdapter({
    workerDir: WORKER_DIR,
    initialTimeMs: startDayMs,
  });

  const policy = readLiveClientPolicyFromSource();
  const payloadSizesKb = await seedRealisticDataset(adapter, cohortSize);

  const sessions: SimBrowserSession[] = Array.from({ length: cohortSize }, (_, i) => {
    const uid = `stu_uid_${i + 1}`;
    const email = `student${i + 1}@elevate.test`;
    const name = `Student ${i + 1}`;
    const jwt = adapter.createStudentJwt(uid, email, name);
    return new SimBrowserSession(i, uid, email, name, adapter, jwt, policy.swCachesThumbnails);
  });

  const executeSingleDay = async (dayBaseMs: number, dayNum: 1 | 2, dayLabel: string): Promise<CohortRunSummary> => {
    adapter.resetTelemetry();
    const prevHttp = sessions.reduce((acc, s) => acc + s.clientHttpCacheHits, 0);
    const prevSw = sessions.reduce((acc, s) => acc + s.clientSwThumbHits, 0);
    const prevLocal = sessions.reduce((acc, s) => acc + s.clientLocalTtlHits, 0);

    // Day 1 explores chapters [0, 3, 7, 11, 15] & tests [1, 2, 3].
    // Day 2 revisits [0, 3, 7, 11] + opens 1 new unseen chapter [16], and takes tests [4, 5, 1].
    const openEvents: Array<{
      offsetMin: number;
      coldHttpCache: boolean;
      browseBatchChapters: number[];
      watchVideoIdx?: number;
      attemptTestNum?: number;
      checkAnalytics: boolean;
      backgroundPollWindowsMin: number;
    }> = [
      { offsetMin: 0, coldHttpCache: true, browseBatchChapters: [0], checkAnalytics: false, backgroundPollWindowsMin: 4 },
      { offsetMin: 55, coldHttpCache: false, browseBatchChapters: [0], watchVideoIdx: 3, checkAnalytics: false, backgroundPollWindowsMin: 12 },
      { offsetMin: 145, coldHttpCache: false, browseBatchChapters: [], attemptTestNum: dayNum === 1 ? 1 : 4, checkAnalytics: true, backgroundPollWindowsMin: 10 },
      { offsetMin: 260, coldHttpCache: false, browseBatchChapters: [3], watchVideoIdx: 47, checkAnalytics: false, backgroundPollWindowsMin: 8 },
      { offsetMin: 380, coldHttpCache: false, browseBatchChapters: [], checkAnalytics: true, backgroundPollWindowsMin: 4 },
      { offsetMin: 485, coldHttpCache: true, browseBatchChapters: [7], attemptTestNum: dayNum === 1 ? 2 : 5, checkAnalytics: true, backgroundPollWindowsMin: 12 },
      { offsetMin: 610, coldHttpCache: false, browseBatchChapters: [], checkAnalytics: false, backgroundPollWindowsMin: 4 },
      { offsetMin: 715, coldHttpCache: false, browseBatchChapters: [11], watchVideoIdx: 168, checkAnalytics: false, backgroundPollWindowsMin: 10 },
      { offsetMin: 810, coldHttpCache: false, browseBatchChapters: [], attemptTestNum: dayNum === 1 ? 3 : 1, checkAnalytics: true, backgroundPollWindowsMin: 10 },
      { offsetMin: 890, coldHttpCache: false, browseBatchChapters: [dayNum === 1 ? 15 : 16], checkAnalytics: true, backgroundPollWindowsMin: 6 },
    ];

    interface TimelineOp {
      atMs: number;
      studentIdx: number;
      event: (typeof openEvents)[number];
    }
    const timeline: TimelineOp[] = [];
    for (const ev of openEvents) {
      for (let s = 0; s < cohortSize; s++) {
        const staggerMs = s * 3 * 60_000;
        timeline.push({
          atMs: dayBaseMs + ev.offsetMin * 60_000 + staggerMs,
          studentIdx: s,
          event: ev,
        });
      }
    }
    timeline.sort((a, b) => a.atMs - b.atMs);

    for (const op of timeline) {
      adapter.setClockMs(op.atMs);
      const stu = sessions[op.studentIdx];
      const ev = op.event;

      if (ev.coldHttpCache) {
        stu.clearVolatileHttpCache();
      }

      if (!stu.readLocalTtl('bootstrap')) {
        const bs = await stu.fetchJson('/api/bootstrap/public', { method: 'GET' }, false);
        if (bs.status === 200) stu.writeLocalTtl('bootstrap', bs.json, policy.bootstrapClientTtlMs);
      }

      if (policy.enrollmentsClientTtlMs <= 0 || !stu.readLocalTtl('enrollments')) {
        const enr = await stu.fetchJson('/api/enrollments/me', { method: 'GET' }, true);
        if (enr.status === 200 && policy.enrollmentsClientTtlMs > 0) {
          stu.writeLocalTtl('enrollments', enr.json, policy.enrollmentsClientTtlMs);
        }
      }

      if (!stu.readLocalTtl('remedial')) {
        const rem = await stu.fetchJson('/api/remedial/student?batchIds=batch_scale_300', { method: 'GET' }, true);
        if (rem.status === 200) stu.writeLocalTtl('remedial', rem.json, policy.remedialClientTtlMs);
      }

      if (policy.storefrontClientTtlMs <= 0 || !stu.readLocalTtl('storefront')) {
        const sf = await stu.fetchJson('/api/storefront/elevate', { method: 'GET' }, false);
        if (sf.status === 200 && policy.storefrontClientTtlMs > 0) {
          stu.writeLocalTtl('storefront', sf.json, policy.storefrontClientTtlMs);
        }
      }

      await stu.fetchJson('/api/live/active?instituteId=elevate&role=student&batchIds=batch_scale_300', { method: 'GET' }, false);
      if (policy.liveWsAlwaysConnectOnMount) {
        await stu.connectDirectoryWs();
      }

      const pollEveryMin = Math.max(1, policy.livePollIntervalMs / 60_000);
      const pollCount = policy.liveWsAlwaysConnectOnMount
        ? Math.floor(ev.backgroundPollWindowsMin / (pollEveryMin * 2))
        : Math.floor(ev.backgroundPollWindowsMin / pollEveryMin);
      for (let p = 1; p <= pollCount; p++) {
        adapter.advanceClockMs(pollEveryMin * 60_000);
        await stu.fetchJson('/api/live/active?instituteId=elevate&role=student&batchIds=batch_scale_300', { method: 'GET' }, false);
      }

      if (ev.browseBatchChapters.length > 0) {
        if (policy.manifestClientTtlMs <= 0 || !stu.readLocalTtl('manifest_300')) {
          const mf = await stu.fetchJson('/api/catalog/batches/batch_scale_300/manifest', { method: 'GET' }, false);
          if (mf.status === 200 && policy.manifestClientTtlMs > 0) {
            stu.writeLocalTtl('manifest_300', mf.json, policy.manifestClientTtlMs);
          }
        }
        let currJson = policy.curriculumClientTtlMs > 0 ? stu.readLocalTtl<any>('curr_300') : null;
        if (!currJson) {
          const curr = await stu.fetchJson('/api/catalog/batches/batch_scale_300/curriculum?guestOnly=0', { method: 'GET' }, false);
          currJson = curr.json;
          if (curr.status === 200 && policy.curriculumClientTtlMs > 0) {
            stu.writeLocalTtl('curr_300', currJson, policy.curriculumClientTtlMs);
          }
        }
        const lectures: any[] = currJson?.lectures || [];

        for (const chIdx of ev.browseBatchChapters) {
          const chId = `ch_${chIdx + 1}`;
          const chapterLectures = lectures.filter((l) => l.chapterId === chId);
          const visibleCount =
            policy.batchVideosPageSize > 0
              ? Math.min(chapterLectures.length, policy.batchVideosPageSize)
              : chapterLectures.length;
          for (let k = 0; k < visibleCount; k++) {
            const lec = chapterLectures[k];
            if (lec?.encryptedVideoId) {
              await stu.fetchJson(`/api/live/thumb?t=${encodeURIComponent(lec.encryptedVideoId)}`, { method: 'GET' }, false);
            }
          }
        }
      }

      if (typeof ev.watchVideoIdx === 'number') {
        const ytId = makeFakeYoutubeId(ev.watchVideoIdx);
        const token = obfuscateVideoId(ytId);
        await stu.fetchJson('/api/video-metadata', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
      }

      if (typeof ev.attemptTestNum === 'number') {
        const testId = `test_scale_${ev.attemptTestNum}`;
        const canonicalId = `canon_${testId}`;
        if (policy.publishedClientTtlMs <= 0 || !stu.readLocalTtl('published_cat')) {
          const pub = await stu.fetchJson('/api/catalog/published', { method: 'GET' }, false);
          if (pub.status === 200 && policy.publishedClientTtlMs > 0) {
            stu.writeLocalTtl('published_cat', pub.json, policy.publishedClientTtlMs);
          }
        }
        if (policy.testPayloadClientTtlMs <= 0 || !stu.readLocalTtl(`test_${testId}`)) {
          const tp = await stu.fetchJson(`/api/catalog/tests/${testId}`, { method: 'GET' }, false);
          if (tp.status === 200 && policy.testPayloadClientTtlMs > 0) {
            stu.writeLocalTtl(`test_${testId}`, tp.json, policy.testPayloadClientTtlMs);
          }
        }
        adapter.advanceClockMs(18 * 60_000);
        await stu.fetchJson(
          `/api/leaderboards/${canonicalId}/submit`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userName: stu.name,
              score: 88 + ((op.studentIdx + ev.attemptTestNum + dayNum) % 28),
              totalPoints: 120,
              percentage: 78,
              timeSpentSeconds: 1080,
              attemptMode: 'online',
              completedAt: new Date(adapter.getClockMs()).toISOString(),
              testTitle: `Full Chapter Mock Test ${ev.attemptTestNum}`,
              batchId: 'batch_scale_300',
              questionsCount: 30,
            }),
          },
          true
        );
        await stu.fetchJson(`/api/leaderboards/${canonicalId}?limit=100`, { method: 'GET' }, false);
        if (policy.checkDualLeaderboardIds) {
          await stu.fetchJson(`/api/leaderboards/${testId}?limit=100`, { method: 'GET' }, false);
        }
      }

      if (ev.checkAnalytics) {
        await stu.fetchJson('/api/leaderboards/canon_test_scale_1?limit=100', { method: 'GET' }, false);
      }

      stu.closeAllWs();
    }

    await adapter.flushWaitUntil();
    const telemetry = adapter.getTelemetry();

    const browserHttpHits = sessions.reduce((acc, s) => acc + s.clientHttpCacheHits, 0) - prevHttp;
    const swThumbHits = sessions.reduce((acc, s) => acc + s.clientSwThumbHits, 0) - prevSw;
    const localStorageTtlHits = sessions.reduce((acc, s) => acc + s.clientLocalTtlHits, 0) - prevLocal;
    const totalCacheChecks = telemetry.edgeCacheHits + telemetry.edgeCacheMisses;
    const edgeHitRatioPct =
      totalCacheChecks > 0 ? Number(((telemetry.edgeCacheHits / totalCacheChecks) * 100).toFixed(1)) : 0;

    return {
      label: dayLabel,
      cohortSize,
      hoursSpan: 15,
      batchVideos: 300,
      policy,
      payloadSizesKb,
      telemetry,
      clientCacheHits: {
        browserHttpHits,
        swThumbHits,
        localStorageTtlHits,
      },
      perStudentDay: {
        workerRequests: Number((telemetry.workerRequests / cohortSize).toFixed(2)),
        edgeHits: Number((telemetry.edgeCacheHits / cohortSize).toFixed(2)),
        edgeHitRatioPct,
        kvOriginReads: Number((telemetry.kvOriginReads / cohortSize).toFixed(2)),
        d1Queries: Number((telemetry.d1Queries / cohortSize).toFixed(2)),
        d1RowsRead: Number((telemetry.d1RowsRead / cohortSize).toFixed(2)),
        d1RowsWritten: Number((telemetry.d1RowsWritten / cohortSize).toFixed(2)),
        doInvocations: Number((telemetry.doInvocations / cohortSize).toFixed(2)),
        doWsUpgrades: Number((telemetry.doWsUpgrades / cohortSize).toFixed(2)),
        externalSubrequests: Number((telemetry.externalSubrequests / cohortSize).toFixed(2)),
        responseMb: Number((telemetry.workerResponseBytes / cohortSize / (1024 * 1024)).toFixed(3)),
      },
      sharedWarmVsLinear: {
        fixedWarmWorkerReqs: 0,
        linearWorkerReqsPerStudent: Number((telemetry.workerRequests / cohortSize).toFixed(2)),
        fixedD1RowsRead: 0,
        linearD1RowsReadPerStudent: Number((telemetry.d1RowsRead / cohortSize).toFixed(2)),
        linearKvReadsPerStudent: Number((telemetry.kvOriginReads / cohortSize).toFixed(2)),
        linearDoCallsPerStudent: Number((telemetry.doInvocations / cohortSize).toFixed(2)),
      },
    };
  };

  const day1 = await executeSingleDay(startDayMs, 1, label);
  let day2: CohortRunSummary | undefined;
  if (options.includeDay2) {
    day2 = await executeSingleDay(startDayMs + 24 * 60 * 60_000, 2, `${label}_day2`);
  }
  adapter.close();
  return day2 ? { ...day1, day2 } : day1;
}

/**
 * Separates O(1) Edge/KV warm-up costs (measured at N=1 vs N=5 delta) from O(N) per-student
 * marginal cost so fleet projections at 100..10,000 students are physically accurate!
 */
function buildScaleProjection(single: CohortRunSummary, cohort: CohortRunSummary) {
  const dn = Math.max(1, cohort.cohortSize - single.cohortSize);
  const marginal = (cohortVal: number, singleVal: number) => Math.max(0, (cohortVal - singleVal) / dn);
  const baseFixed = (cohortVal: number, singleVal: number) => {
    const m = marginal(cohortVal, singleVal);
    return Math.max(0, singleVal - m);
  };

  const metrics = {
    workerRequests: {
      fixed: baseFixed(cohort.telemetry.workerRequests, single.telemetry.workerRequests),
      perStudent: marginal(cohort.telemetry.workerRequests, single.telemetry.workerRequests),
    },
    kvOriginReads: {
      fixed: baseFixed(cohort.telemetry.kvOriginReads, single.telemetry.kvOriginReads),
      perStudent: marginal(cohort.telemetry.kvOriginReads, single.telemetry.kvOriginReads),
    },
    d1Queries: {
      fixed: baseFixed(cohort.telemetry.d1Queries, single.telemetry.d1Queries),
      perStudent: marginal(cohort.telemetry.d1Queries, single.telemetry.d1Queries),
    },
    d1RowsRead: {
      fixed: baseFixed(cohort.telemetry.d1RowsRead, single.telemetry.d1RowsRead),
      perStudent: marginal(cohort.telemetry.d1RowsRead, single.telemetry.d1RowsRead),
    },
    doInvocations: {
      fixed: baseFixed(cohort.telemetry.doInvocations, single.telemetry.doInvocations),
      perStudent: marginal(cohort.telemetry.doInvocations, single.telemetry.doInvocations),
    },
    externalSubrequests: {
      fixed: baseFixed(cohort.telemetry.externalSubrequests, single.telemetry.externalSubrequests),
      perStudent: marginal(cohort.telemetry.externalSubrequests, single.telemetry.externalSubrequests),
    },
    egressMb: {
      fixed: baseFixed(
        cohort.telemetry.workerResponseBytes / (1024 * 1024),
        single.telemetry.workerResponseBytes / (1024 * 1024)
      ),
      perStudent: marginal(
        cohort.telemetry.workerResponseBytes / (1024 * 1024),
        single.telemetry.workerResponseBytes / (1024 * 1024)
      ),
    },
  };

  const scales = [100, 500, 1000, 5000, 10000];
  const projections = scales.map((n) => {
    const calc = (m: { fixed: number; perStudent: number }) => Math.round(m.fixed + m.perStudent * n);
    return {
      students: n,
      workerRequestsDay: calc(metrics.workerRequests),
      kvReadsDay: calc(metrics.kvOriginReads),
      d1QueriesDay: calc(metrics.d1Queries),
      d1RowsReadDay: calc(metrics.d1RowsRead),
      doInvocationsDay: calc(metrics.doInvocations),
      externalSubrequestsDay: calc(metrics.externalSubrequests),
      egressGbDay: Number(((metrics.egressMb.fixed + metrics.egressMb.perStudent * n) / 1024).toFixed(2)),
    };
  });

  // Free Plan daily ceilings:
  // Workers: 100,000 req/day
  // KV reads: 100,000/day
  // D1 rows read: 5,000,000/day
  // DO requests: 100,000/day
  const maxStudentsFree = {
    byWorkerRequests: metrics.workerRequests.perStudent > 0 ? Math.floor((100_000 - metrics.workerRequests.fixed) / metrics.workerRequests.perStudent) : Infinity,
    byKvReads: metrics.kvOriginReads.perStudent > 0 ? Math.floor((100_000 - metrics.kvOriginReads.fixed) / metrics.kvOriginReads.perStudent) : Infinity,
    byD1RowsRead: metrics.d1RowsRead.perStudent > 0 ? Math.floor((5_000_000 - metrics.d1RowsRead.fixed) / metrics.d1RowsRead.perStudent) : Infinity,
    byDoRequests: metrics.doInvocations.perStudent > 0 ? Math.floor((100_000 - metrics.doInvocations.fixed) / metrics.doInvocations.perStudent) : Infinity,
  };

  return { marginalModel: metrics, projections, maxStudentsFree };
}

async function main() {
  const args = process.argv.slice(2);
  const tagArg = args.find((a) => a.startsWith('--tag='))?.split('=')[1] || 'run';
  const cohortArg = Number(args.find((a) => a.startsWith('--cohort='))?.split('=')[1] || '5');
  const cohortSize = Number.isFinite(cohortArg) && cohortArg >= 2 ? cohortArg : 5;

  console.log(`\n========================================================================`);
  console.log(`  ELEVATE 15-HOUR STUDENT BOT & CLOUDFLARE SCALE BENCHMARK [${tagArg}]`);
  console.log(`  Batch: 300 videos (20 ch) | 3 tests | 3 videos | 10 opens / 15h`);
  console.log(`========================================================================`);

  const n1 = await runCohortSimulation(1, `${tagArg}_n1`, { includeDay2: true });
  const nCohort = await runCohortSimulation(cohortSize, `${tagArg}_n${cohortSize}`, { includeDay2: true });
  const projection = buildScaleProjection(n1, nCohort);
  const projectionDay2 = n1.day2 && nCohort.day2 ? buildScaleProjection(n1.day2, nCohort.day2) : null;

  console.log(`\n[Policy Active in Source]`);
  console.log(JSON.stringify(nCohort.policy, null, 2));

  console.log(`\n[300-Video Batch Payload Sizes]`);
  console.log(
    `  Curriculum (300 vids): ${nCohort.payloadSizesKb.curriculum300Kb} KB | Manifest: ${nCohort.payloadSizesKb.manifestKb} KB | Test (30 Qs): ${nCohort.payloadSizesKb.testPayloadKb} KB`
  );

  console.log(`\n[Measured Per-Student Marginal vs N=1 Cold Baseline]`);
  console.log(`  N=1 Cold Student Total  : ${n1.telemetry.workerRequests} Worker reqs | ${n1.telemetry.d1RowsRead} D1 rows read | ${n1.telemetry.kvOriginReads} KV reads | ${n1.telemetry.doInvocations} DO calls | ${(n1.telemetry.workerResponseBytes / 1024 / 1024).toFixed(2)} MB egress`);
  console.log(`  N=${cohortSize} Avg/Student        : ${nCohort.perStudentDay.workerRequests} Worker reqs | ${nCohort.perStudentDay.d1RowsRead} D1 rows read | ${nCohort.perStudentDay.kvOriginReads} KV reads | ${nCohort.perStudentDay.doInvocations} DO calls | Edge Hit ${nCohort.perStudentDay.edgeHitRatioPct}%`);
  console.log(
    `  Marginal O(N) / Student : ${projection.marginalModel.workerRequests.perStudent.toFixed(1)} reqs | ` +
      `${projection.marginalModel.d1RowsRead.perStudent.toFixed(1)} D1 rows read | ` +
      `${projection.marginalModel.kvOriginReads.perStudent.toFixed(2)} KV reads | ` +
      `${projection.marginalModel.doInvocations.perStudent.toFixed(1)} DO calls | ` +
      `${projection.marginalModel.egressMb.perStudent.toFixed(2)} MB egress`
  );

  console.log(`\n[Client Cache Savings Across Cohort (N=${cohortSize})]`);
  console.log(
    `  Day 1 -> Browser HTTP Hits: ${nCohort.clientCacheHits.browserHttpHits} | SW Thumb Hits: ${nCohort.clientCacheHits.swThumbHits} | localStorage TTL Hits: ${nCohort.clientCacheHits.localStorageTtlHits}`
  );
  if (nCohort.day2 && projectionDay2) {
    console.log(
      `  Day 2 -> ${nCohort.day2.perStudentDay.workerRequests} reqs/student | ${nCohort.day2.perStudentDay.d1RowsRead} D1 rows | ${nCohort.day2.perStudentDay.kvOriginReads} KV reads | ${nCohort.day2.perStudentDay.doInvocations} DO calls | SW Thumb Hits: ${nCohort.day2.clientCacheHits.swThumbHits} | localStorage TTL Hits: ${nCohort.day2.clientCacheHits.localStorageTtlHits}`
    );
  }

  console.log(`\n[Top Worker Endpoints (N=${cohortSize} Cohort Total)]`);
  const sortedEps = Object.entries(nCohort.telemetry.endpointBreakdown).sort(
    (a, b) => b[1].requests - a[1].requests
  );
  for (const [ep, st] of sortedEps) {
    console.log(
      `  ${ep.padEnd(44)} reqs=${String(st.requests).padStart(4)} | edgeHit=${String(st.edgeHits).padStart(3)} | kv=${String(st.kvOriginReads).padStart(3)} | d1=${String(st.d1Queries).padStart(3)} (rows:${st.d1RowsRead}) | DO=${String(st.doInvocations).padStart(3)} | ${(st.bytes / 1024).toFixed(1)} KB`
    );
  }

  console.log(`\n[Extrapolated Fleet Consumption / Day (Fixed O(1) + Marginal O(N))]`);
  console.log(`  Students | Worker Reqs | KV Reads | D1 Queries | D1 Rows Read | DO Calls | Egress GB`);
  for (const p of projection.projections) {
    console.log(
      `  ${String(p.students).padStart(8)} | ` +
        `${p.workerRequestsDay.toLocaleString().padStart(11)} | ` +
        `${p.kvReadsDay.toLocaleString().padStart(8)} | ` +
        `${p.d1QueriesDay.toLocaleString().padStart(10)} | ` +
        `${p.d1RowsReadDay.toLocaleString().padStart(12)} | ` +
        `${p.doInvocationsDay.toLocaleString().padStart(8)} | ` +
        `${String(p.egressGbDay).padStart(8)} GB`
    );
  }

  console.log(`\n[Max Daily Students Within Cloudflare FREE Plan Ceilings (100k req / 100k KV / 5M D1 rows / 100k DO)]`);
  console.log(
    `  Day 1 Cold Student -> Worker Reqs: ${projection.maxStudentsFree.byWorkerRequests} | DO: ${projection.maxStudentsFree.byDoRequests} | D1 Rows: ${projection.maxStudentsFree.byD1RowsRead} | KV: ${projection.maxStudentsFree.byKvReads}`
  );
  if (projectionDay2) {
    console.log(
      `  Day 2 Returning    -> Worker Reqs: ${projectionDay2.maxStudentsFree.byWorkerRequests} | DO: ${projectionDay2.maxStudentsFree.byDoRequests} | D1 Rows: ${projectionDay2.maxStudentsFree.byD1RowsRead} | KV: ${projectionDay2.maxStudentsFree.byKvReads}`
    );
  }

  const outDir = path.join(REPO_ROOT, '.sim-cache');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `scale-report-${tagArg}.json`);
  fs.writeFileSync(
    outFile,
    JSON.stringify({ generatedAt: new Date().toISOString(), tag: tagArg, n1, nCohort, projection, projectionDay2 }, null, 2)
  );
  console.log(`\n[Saved Report] ${outFile}\n`);
}

main().catch((err) => {
  console.error('Simulator failed:', err);
  process.exit(1);
});
