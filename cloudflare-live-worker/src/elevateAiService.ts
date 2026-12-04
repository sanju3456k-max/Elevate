import { listEnrollmentsForAdmin, listMasterDirectives } from "./d1Service";
import {
  getBatchCurriculumFromD1,
  getBatchDirectoryFromD1,
  listBatchManifestSummariesFromD1,
  type BatchDirectoryEntry,
} from "./catalogD1Service";
import { CATALOG_KV_KEYS, getPublishedCatalogFromKv, kvGetJson } from "./kvCatalogService";
import { listRecentAppsScriptAudits } from "./appsScriptBridge";
import type { LiveDirectoryDO, LiveSessionRecord } from "./index";
import type { LeaderboardEntryRecord, TestLeaderboardDO } from "./leaderboardDo";

export interface ElevateAiWorkerEnv {
  ELEVATE_DB: D1Database;
  ELEVATE_CATALOG_KV?: KVNamespace;
  LIVE_DIRECTORY: DurableObjectNamespace<LiveDirectoryDO>;
  TEST_LEADERBOARD: DurableObjectNamespace<TestLeaderboardDO>;
  GEMINI_API_KEY?: string;
  APPS_SCRIPT_HMAC_SECRET?: string;
  APPS_SCRIPT_WEBHOOK_URL?: string;
}

export interface ElevateAiTelemetry {
  d1Reads: number;
  kvReads: number;
  doCalls: number;
  llmCalls: number;
  promptTokens: number;
  outputTokens: number;
  digestCacheHit: boolean;
  toolsExecuted: string[];
  modelUsed: string;
  latencyMs: number;
}

export interface ElevateAiBatchDigest {
  batchId: string;
  title: string;
  enrolledTotal: number;
  enrolledActive: number;
  testsCount: number;
  chaptersCount: number;
  videosCount: number;
  totalDurationMinutes: number;
  pdfNotesCount: number;
  tests: Array<{ id: string; canonicalId: string; title: string; questionsCount: number }>;
}

export interface ElevateAiWorkspaceDigest {
  workspaceId: string;
  generatedAt: string;
  batches: ElevateAiBatchDigest[];
  totalEnrolledStudents: number;
  totalPublishedCatalogTests: number;
  remedialSummary: {
    activeDirectives: number;
    unassignedDirectives: number;
  };
  liveSessionsActive: number;
  liveSessions: Array<{ id: string; title: string; batchIds: string[]; startedAt: string }>;
  appsScriptConfigured: boolean;
  recentBridgeAudits: Array<{ action: string; status: string; createdAt: string }>;
}

export interface ElevateAiTableSpec {
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface ElevateAiChartSpec {
  title: string;
  type: "bar" | "line";
  xKey: string;
  seriesKeys: string[];
  data: Array<Record<string, string | number>>;
}

export interface ElevateAiProposedAction {
  type:
    | "enroll_student"
    | "revoke_enrollment"
    | "dispatch_remedial"
    | "toggle_test_publish"
    | "reset_device_lock"
    | "push_to_sheets";
  title: string;
  description: string;
  params: Record<string, unknown>;
}

export interface ElevateAiStructuredAnswer {
  reply: string;
  tables: ElevateAiTableSpec[];
  charts: ElevateAiChartSpec[];
  proposedActions: ElevateAiProposedAction[];
  includeTableRefs?: string[];
}

const PRIMARY_WS_ALIASES = new Set(["primary", "ws_primary", "elevate", ""]);
const DIGEST_TTL_SECONDS = 600;
const DIGEST_KV_PREFIX = "elevate_ai:digest:";

function matchesWorkspace(rowWorkspace: string | undefined, targetWorkspace: string): boolean {
  const req = String(targetWorkspace || "primary").trim().toLowerCase();
  const row = String(rowWorkspace || "primary").trim().toLowerCase();
  if (req === "all" || req === "*") return true;
  if (PRIMARY_WS_ALIASES.has(req)) return PRIMARY_WS_ALIASES.has(row);
  return row === req;
}

export function getElevateAiDigestKvKey(workspaceId: string): string {
  const clean = String(workspaceId || "primary").trim() || "primary";
  return `${DIGEST_KV_PREFIX}${clean}`;
}

export async function invalidateElevateAiDigest(
  kv: KVNamespace | undefined,
  workspaceId?: string
): Promise<void> {
  if (!kv) return;
  try {
    const keys = new Set<string>([
      getElevateAiDigestKvKey("primary"),
      getElevateAiDigestKvKey("ws_primary"),
    ]);
    if (workspaceId) keys.add(getElevateAiDigestKvKey(workspaceId));
    await Promise.all(Array.from(keys).map((k) => kv.delete(k).catch(() => {})));
  } catch {
    // Non-fatal
  }
}

function summarizeD1All<T>(res: { results?: T[] } | null | undefined): T[] {
  return Array.isArray(res?.results) ? res.results : [];
}

/**
 * Builds (or reads from KV) a single compressed Workspace Digest so overview/status
 * questions cost 0 D1 reads when warm and only ~4 bounded queries when cold.
 */
export async function getOrBuildWorkspaceDigest(
  env: ElevateAiWorkerEnv,
  workspaceId: string,
  options: { fresh?: boolean } = {}
): Promise<{ digest: ElevateAiWorkspaceDigest; d1Reads: number; kvReads: number; doCalls: number; cacheHit: boolean }> {
  const cleanWs = String(workspaceId || "primary").trim() || "primary";
  const kvKey = getElevateAiDigestKvKey(cleanWs);
  let d1Reads = 0;
  let kvReads = 0;
  let doCalls = 0;

  if (!options.fresh && env.ELEVATE_CATALOG_KV) {
    kvReads += 1;
    try {
      const cached = await env.ELEVATE_CATALOG_KV.get<ElevateAiWorkspaceDigest>(kvKey, "json");
      if (cached && Array.isArray(cached.batches)) {
        return { digest: cached, d1Reads, kvReads, doCalls, cacheHit: true };
      }
    } catch {
      // Fall through to cold build
    }
  }

  // 1. Batch directory (1 query)
  d1Reads += 1;
  const directoryMap = await getBatchDirectoryFromD1(env.ELEVATE_DB as never).catch(
    () => ({} as Record<string, BatchDirectoryEntry>)
  );

  // 2. Enrollments aggregate (1 query)
  let enrAgg: Array<{
    batch_id: string;
    workspace_id?: string;
    batch_title?: string;
    total_count?: number;
    active_count?: number;
  }> = [];
  try {
    d1Reads += 1;
    const res = await env.ELEVATE_DB.prepare(
      `SELECT batch_id, workspace_id, MAX(batch_title) AS batch_title,
              COUNT(*) AS total_count,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_count
       FROM batch_enrollments
       GROUP BY batch_id, workspace_id
       LIMIT 200`
    ).all<{
      batch_id: string;
      workspace_id?: string;
      batch_title?: string;
      total_count?: number;
      active_count?: number;
    }>();
    enrAgg = summarizeD1All(res);
  } catch {
    enrAgg = [];
  }

  // 3. Batch catalog summaries (merges manifests, directory, enrollments, batch_tests, KV published)
  let publishedTestsCount = 0;
  let publishedTestsMap: Record<string, Record<string, unknown>> | null = null;
  if (env.ELEVATE_CATALOG_KV) {
    kvReads += 1;
    const pub = await getPublishedCatalogFromKv(env.ELEVATE_CATALOG_KV).catch(() => null);
    if (pub?.tests) {
      publishedTestsMap = pub.tests;
      publishedTestsCount = Array.isArray(pub.publishedIds)
        ? pub.publishedIds.length
        : Object.keys(pub.tests).length;
    }
  }

  d1Reads += 4; // listBatchManifestSummariesFromD1 queries up to ~4 catalog tables
  const catalogSummaries = await listBatchManifestSummariesFromD1(
    env.ELEVATE_DB as never,
    cleanWs,
    publishedTestsMap
  ).catch(() => []);

  // 4. Remedial aggregate count (1 query)
  let activeDirectives = 0;
  let unassignedDirectives = 0;
  try {
    d1Reads += 1;
    const remRes = await env.ELEVATE_DB.prepare(
      `SELECT workspace_id,
              COUNT(*) AS active_cnt,
              SUM(CASE WHEN is_unassigned = 1 THEN 1 ELSE 0 END) AS unassigned_cnt
       FROM remedial_directives
       WHERE is_deleted = 0 AND deleted_from_master = 0
       GROUP BY workspace_id
       LIMIT 50`
    ).all<{ workspace_id?: string; active_cnt?: number; unassigned_cnt?: number }>();
    for (const row of summarizeD1All(remRes)) {
      if (matchesWorkspace(row.workspace_id, cleanWs)) {
        activeDirectives += Number(row.active_cnt || 0);
        unassignedDirectives += Number(row.unassigned_cnt || 0);
      }
    }
  } catch {
    // Non-fatal
  }

  // 5. Apps Script audit status (1 tiny query)
  d1Reads += 1;
  const recentLogs = await listRecentAppsScriptAudits(env.ELEVATE_DB, 5).catch(() => []);

  // 6. Live sessions (1 DO call)
  let liveSessions: LiveSessionRecord[] = [];
  try {
    doCalls += 1;
    const dirId = env.LIVE_DIRECTORY.idFromName(cleanWs === "primary" ? "elevate" : cleanWs);
    const dirStub = env.LIVE_DIRECTORY.get(dirId);
    liveSessions = await dirStub.listActive("admin", []);
  } catch {
    liveSessions = [];
  }

  // 7. Lightweight batch content counts (chapters, videos, hours, PDFs — NO links/IDs)
  const contentStatsByBatch = new Map<
    string,
    { chaptersCount: number; videosCount: number; totalDurationMinutes: number; pdfNotesCount: number }
  >();
  try {
    d1Reads += 1;
    const currRes = await env.ELEVATE_DB.prepare(
      `SELECT batch_id, workspace_id, chapters_json, lectures_json
       FROM batch_curriculum
       LIMIT 200`
    ).all<{
      batch_id: string;
      workspace_id?: string;
      chapters_json?: string;
      lectures_json?: string;
    }>();
    for (const row of summarizeD1All(currRes)) {
      if (!row.batch_id || !matchesWorkspace(row.workspace_id, cleanWs)) continue;
      let chs: Array<Record<string, unknown>> = [];
      let lecs: Array<Record<string, unknown>> = [];
      try {
        chs = row.chapters_json ? JSON.parse(row.chapters_json) : [];
      } catch {}
      try {
        lecs = row.lectures_json ? JSON.parse(row.lectures_json) : [];
      } catch {}
      if (!Array.isArray(chs)) chs = [];
      if (!Array.isArray(lecs)) lecs = [];

      let totalMins = 0;
      let pdfCnt = 0;
      for (const c of chs) {
        if (Array.isArray(c?.pdfNotes)) pdfCnt += c.pdfNotes.length;
      }
      for (const l of lecs) {
        const mins =
          Number(l?.durationMinutes || 0) ||
          (typeof l?.durationSeconds === "number" ? Math.round(l.durationSeconds / 60) : 0);
        if (mins > 0) totalMins += mins;
        const lPdfs = Array.isArray(l?.pdfNotes) ? l.pdfNotes.length : Array.isArray(l?.notes) ? l.notes.length : 0;
        pdfCnt += lPdfs;
      }
      contentStatsByBatch.set(row.batch_id, {
        chaptersCount: chs.length,
        videosCount: lecs.length,
        totalDurationMinutes: totalMins,
        pdfNotesCount: pdfCnt,
      });
    }
  } catch {
    // Non-fatal
  }

  const enrollByBatch = new Map<string, { title: string; total: number; active: number }>();
  let totalEnrolledStudents = 0;
  for (const r of enrAgg) {
    if (!r.batch_id || !matchesWorkspace(r.workspace_id, cleanWs)) continue;
    const prev = enrollByBatch.get(r.batch_id) || { title: "", total: 0, active: 0 };
    const t = Number(r.total_count || 0);
    const a = Number(r.active_count || 0);
    const candidateTitle = String(r.batch_title || "").trim();
    const resolvedTitle =
      candidateTitle && candidateTitle !== "Batch" ? candidateTitle : prev.title || candidateTitle;
    enrollByBatch.set(r.batch_id, {
      title: resolvedTitle,
      total: prev.total + t,
      active: prev.active + a,
    });
    totalEnrolledStudents += a;
  }

  const batchMap = new Map<string, ElevateAiBatchDigest>();
  for (const s of catalogSummaries) {
    const dirTitle = directoryMap[s.batchId]?.title;
    const enr = enrollByBatch.get(s.batchId);
    const resolvedTitle =
      (dirTitle && dirTitle !== "Batch" ? dirTitle : "") ||
      (s.batchTitle && s.batchTitle !== "Batch" ? s.batchTitle : "") ||
      (enr?.title && enr.title !== "Batch" ? enr.title : "") ||
      s.batchId;

    const cStats = contentStatsByBatch.get(s.batchId);
    batchMap.set(s.batchId, {
      batchId: s.batchId,
      title: resolvedTitle,
      enrolledTotal: enr?.total || 0,
      enrolledActive: enr?.active || 0,
      testsCount: s.tests.length,
      chaptersCount: cStats?.chaptersCount || 0,
      videosCount: cStats?.videosCount || 0,
      totalDurationMinutes: cStats?.totalDurationMinutes || 0,
      pdfNotesCount: cStats?.pdfNotesCount || 0,
      tests: s.tests.slice(0, 150).map((t) => ({
        id: t.id,
        canonicalId: t.canonicalId,
        title: t.title,
        questionsCount: t.questionsCount,
      })),
    });
  }

  // Ensure enrolled-only or curriculum-only batches are represented
  for (const [bId, enr] of enrollByBatch.entries()) {
    if (!batchMap.has(bId)) {
      const dirTitle = directoryMap[bId]?.title;
      const cStats = contentStatsByBatch.get(bId);
      batchMap.set(bId, {
        batchId: bId,
        title:
          (dirTitle && dirTitle !== "Batch" ? dirTitle : "") ||
          (enr.title && enr.title !== "Batch" ? enr.title : "") ||
          bId,
        enrolledTotal: enr.total,
        enrolledActive: enr.active,
        testsCount: 0,
        chaptersCount: cStats?.chaptersCount || 0,
        videosCount: cStats?.videosCount || 0,
        totalDurationMinutes: cStats?.totalDurationMinutes || 0,
        pdfNotesCount: cStats?.pdfNotesCount || 0,
        tests: [],
      });
    }
  }
  for (const [bId, cStats] of contentStatsByBatch.entries()) {
    if (!batchMap.has(bId)) {
      const dirTitle = directoryMap[bId]?.title;
      batchMap.set(bId, {
        batchId: bId,
        title: (dirTitle && dirTitle !== "Batch" ? dirTitle : "") || bId,
        enrolledTotal: 0,
        enrolledActive: 0,
        testsCount: 0,
        chaptersCount: cStats.chaptersCount,
        videosCount: cStats.videosCount,
        totalDurationMinutes: cStats.totalDurationMinutes,
        pdfNotesCount: cStats.pdfNotesCount,
        tests: [],
      });
    }
  }

  const digest: ElevateAiWorkspaceDigest = {
    workspaceId: cleanWs,
    generatedAt: new Date().toISOString(),
    batches: Array.from(batchMap.values()),
    totalEnrolledStudents,
    totalPublishedCatalogTests: publishedTestsCount,
    remedialSummary: {
      activeDirectives,
      unassignedDirectives,
    },
    liveSessionsActive: liveSessions.filter((l) => l.isLive).length,
    liveSessions: liveSessions.slice(0, 10).map((l) => ({
      id: l.id,
      title: l.title,
      batchIds: Array.isArray(l.batchIds) ? l.batchIds : [],
      startedAt: l.startedAt,
    })),
    appsScriptConfigured: Boolean(env.APPS_SCRIPT_HMAC_SECRET && env.APPS_SCRIPT_WEBHOOK_URL),
    recentBridgeAudits: recentLogs.slice(0, 5).map((l) => ({
      action: l.action,
      status: l.status,
      createdAt: l.createdAt,
    })),
  };

  if (env.ELEVATE_CATALOG_KV) {
    try {
      await env.ELEVATE_CATALOG_KV.put(kvKey, JSON.stringify(digest), {
        expirationTtl: DIGEST_TTL_SECONDS,
      });
    } catch {
      await env.ELEVATE_CATALOG_KV.put(kvKey, JSON.stringify(digest)).catch(() => {});
    }
  }

  return { digest, d1Reads, kvReads, doCalls, cacheHit: false };
}

interface ToolExecutionContext {
  env: ElevateAiWorkerEnv;
  workspaceId: string;
  digest: ElevateAiWorkspaceDigest;
  preloadedCohorts?: Record<string, LeaderboardEntryRecord[]>;
  fetchedCohorts: Record<string, { testTitle: string; entries: LeaderboardEntryRecord[] }>;
  generatedTables: Record<string, ElevateAiTableSpec>;
  tableSeq: number;
  telemetry: ElevateAiTelemetry;
  budget: {
    toolCallsUsed: number;
    maxToolCalls: number;
    doStubsUsed: number;
    maxDoStubs: number;
  };
}

function registerGeneratedTable(ctx: ToolExecutionContext, spec: ElevateAiTableSpec): string {
  ctx.tableSeq += 1;
  const ref = `tbl_${ctx.tableSeq}`;
  ctx.generatedTables[ref] = spec;
  return ref;
}

export function buildMicroCatalogSeed(
  digest: ElevateAiWorkspaceDigest,
  clientContext?: Record<string, unknown>,
  preloadedCohortKeys: string[] = []
): Record<string, unknown> {
  const allTests: Array<{ id: string; bId: string; t: string; q: number }> = [];
  for (const b of digest.batches || []) {
    for (const t of b.tests || []) {
      allTests.push({
        id: t.canonicalId || t.id,
        bId: b.batchId,
        t: String(t.title || "").slice(0, 60),
        q: Number(t.questionsCount || 0),
      });
    }
  }

  return {
    ws: digest.workspaceId,
    totals: {
      batches: digest.batches.length,
      activeStudents: digest.totalEnrolledStudents,
      publishedTests: digest.totalPublishedCatalogTests,
      activeRemedials: digest.remedialSummary.activeDirectives,
      unassignedRemedials: digest.remedialSummary.unassignedDirectives,
      liveNow: digest.liveSessionsActive,
      appsScriptReady: digest.appsScriptConfigured,
    },
    // Ultra-compact pipe format reduces prompt size ~75% while surfacing batches + content counts
    batches: (digest.batches || [])
      .slice(0, 60)
      .map(
        (b) =>
          `${b.batchId}|${String(b.title || b.batchId).slice(0, 48)}|${b.enrolledActive}stu|${b.testsCount}t|${b.videosCount || 0}v|${((b.totalDurationMinutes || 0) / 60).toFixed(1)}h|${b.chaptersCount || 0}c|${b.pdfNotesCount || 0}p`
      ),
    tests:
      allTests.length <= 45
        ? allTests.map((x) => `${x.id}|${x.bId}|${x.t}|${x.q}q`)
        : `${allTests.length} total tests (call search_catalog to find test canonicalIds)`,
    preloadedCohorts: preloadedCohortKeys.slice(0, 20),
    liveSessions: (digest.liveSessions || []).slice(0, 5).map((l) => `${l.id}|${l.title}`),
    pendingDeviceResets: Number(clientContext?.pendingResetRequestsCount || 0),
  };
}

function summarizeCohortEntries(
  canonicalId: string,
  testTitle: string,
  entries: LeaderboardEntryRecord[],
  options: { minPct?: number; maxPct?: number; sortOrder?: "asc" | "desc" } = {}
) {
  let filtered = [...entries];
  if (typeof options.minPct === "number" && Number.isFinite(options.minPct)) {
    filtered = filtered.filter((e) => Number(e.percentage || 0) >= options.minPct!);
  }
  if (typeof options.maxPct === "number" && Number.isFinite(options.maxPct)) {
    filtered = filtered.filter((e) => Number(e.percentage || 0) <= options.maxPct!);
  }

  const count = filtered.length;
  if (count === 0) {
    return {
      summary: {
        canonicalId,
        testTitle,
        participantsTotal: entries.length,
        matchedParticipants: 0,
        avgPercentage: 0,
        avgScore: 0,
        passCount40: 0,
        toppers: [],
        lowestPerformers: [],
      },
      tableRows: [] as Array<Array<string | number>>,
    };
  }

  const sortedDesc = [...filtered].sort((a, b) => (b.percentage || 0) - (a.percentage || 0));
  const sortedForTable = options.sortOrder === "asc" ? [...sortedDesc].reverse() : sortedDesc;

  const totalPct = sortedDesc.reduce((s, e) => s + Number(e.percentage || 0), 0);
  const totalScore = sortedDesc.reduce((s, e) => s + Number(e.score || 0), 0);
  const passCount40 = sortedDesc.filter((e) => Number(e.percentage || 0) >= 40).length;
  const mid = Math.floor(count / 2);
  const medianPct =
    count % 2 === 1
      ? Number((sortedDesc[mid].percentage || 0).toFixed(1))
      : Number((((sortedDesc[mid - 1].percentage || 0) + (sortedDesc[mid].percentage || 0)) / 2).toFixed(1));

  const compactSample = (e: LeaderboardEntryRecord) => ({
    name: e.userName,
    email: e.userEmail || "",
    score: `${e.score}/${e.totalPoints}`,
    pct: Number((e.percentage || 0).toFixed(1)),
    timeSec: e.timeSpentSeconds,
  });

  const tableRows: Array<Array<string | number>> = sortedForTable.slice(0, 500).map((e, i) => [
    i + 1,
    e.userName || "Student",
    e.userEmail || "",
    e.batchId || "",
    e.score,
    e.totalPoints,
    Number((e.percentage || 0).toFixed(1)),
    e.timeSpentSeconds || 0,
    e.attemptMode || "online",
  ]);

  return {
    summary: {
      canonicalId,
      testTitle: testTitle || sortedDesc[0]?.testTitle || canonicalId,
      participantsTotal: entries.length,
      matchedParticipants: count,
      avgPercentage: Number((totalPct / count).toFixed(2)),
      medianPercentage: medianPct,
      maxPercentage: Number((sortedDesc[0]?.percentage || 0).toFixed(1)),
      minPercentage: Number((sortedDesc[count - 1]?.percentage || 0).toFixed(1)),
      avgScore: Number((totalScore / count).toFixed(2)),
      passCount40,
      passRatePct: Number(((passCount40 / count) * 100).toFixed(1)),
      top5: sortedDesc.slice(0, 5).map(compactSample),
      bottom5: sortedDesc.slice(-5).reverse().map(compactSample),
    },
    tableRows,
  };
}

async function executeBoundedTool(
  ctx: ToolExecutionContext,
  toolName: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (ctx.budget.toolCallsUsed >= ctx.budget.maxToolCalls) {
    return {
      error: `Tool call budget reached (${ctx.budget.maxToolCalls} calls max per prompt). Synthesize from gathered data.`,
    };
  }
  ctx.budget.toolCallsUsed += 1;
  ctx.telemetry.toolsExecuted.push(toolName);

  if (toolName === "search_catalog") {
    const q = String(args.query || "").trim().toLowerCase();
    const bFilter = String(args.batchId || "").trim();
    const cap = Math.min(60, Math.max(5, Number(args.limit || 30) || 30));

    const matchedBatches = (ctx.digest.batches || []).filter((b) => {
      if (bFilter && b.batchId !== bFilter) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.batchId.toLowerCase().includes(q) ||
        b.tests.some((t) => t.title.toLowerCase().includes(q) || t.canonicalId.toLowerCase().includes(q))
      );
    });

    const matchedTests: Array<{ batchId: string; batchTitle: string; canonicalId: string; title: string; qCount: number }> = [];
    for (const b of matchedBatches) {
      for (const t of b.tests) {
        if (
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.canonicalId.toLowerCase().includes(q) ||
          b.title.toLowerCase().includes(q)
        ) {
          matchedTests.push({
            batchId: b.batchId,
            batchTitle: b.title,
            canonicalId: t.canonicalId || t.id,
            title: t.title,
            qCount: t.questionsCount,
          });
        }
      }
    }

    return {
      batchesCount: matchedBatches.length,
      batches: matchedBatches.slice(0, cap).map((b) => `${b.batchId}|${b.title}|${b.enrolledActive}stu|${b.testsCount}t`),
      testsCount: matchedTests.length,
      tests: matchedTests.slice(0, cap).map((t) => `${t.canonicalId}|${t.batchId}|${t.title}|${t.qCount}q`),
    };
  }

  if (toolName === "get_workspace_digest") {
    const res = await getOrBuildWorkspaceDigest(ctx.env, ctx.workspaceId, {
      fresh: Boolean(args.fresh),
    });
    ctx.telemetry.d1Reads += res.d1Reads;
    ctx.telemetry.kvReads += res.kvReads;
    ctx.telemetry.doCalls += res.doCalls;
    ctx.digest = res.digest;
    return { digest: buildMicroCatalogSeed(res.digest) };
  }

  if (toolName === "search_enrollments") {
    const batchId = typeof args.batchId === "string" ? args.batchId.trim() : undefined;
    const search = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
    const statusFilter = typeof args.status === "string" ? args.status.trim().toLowerCase() : "";
    const llmSampleCap = Math.min(20, Math.max(5, Number(args.limit || 12) || 12));

    ctx.telemetry.d1Reads += 1;
    let rows = await listEnrollmentsForAdmin(ctx.env.ELEVATE_DB, {
      batchId: batchId || undefined,
      workspaceId: ctx.workspaceId,
    });
    if (statusFilter) {
      rows = rows.filter((r) => String(r.status || "").toLowerCase() === statusFilter);
    }
    if (search) {
      rows = rows.filter(
        (r) =>
          (r.studentName || "").toLowerCase().includes(search) ||
          (r.studentEmail || "").toLowerCase().includes(search) ||
          (r.studentPhone || "").toLowerCase().includes(search)
      );
    }

    // Hydrate full sorted roster (up to 500 rows) server-side so LLM uses zero output tokens copying rows
    const tableRef =
      rows.length > 0
        ? registerGeneratedTable(ctx, {
            title: batchId ? `Students in ${batchId}` : "Matched Student Enrollments",
            columns: ["#", "Student Name", "Email", "Phone", "Batch", "Status", "Enrolled At"],
            rows: rows.slice(0, 500).map((r, i) => [
              i + 1,
              r.studentName || "Student",
              r.studentEmail || "",
              r.studentPhone || "",
              r.batchTitle || r.batchId,
              r.status || "active",
              String(r.enrolledAt || "").slice(0, 10),
            ]),
          })
        : null;

    return {
      totalMatched: rows.length,
      tableRef,
      rowCountInTable: Math.min(rows.length, 500),
      sample: rows.slice(0, llmSampleCap).map((r) => ({
        batchId: r.batchId,
        name: r.studentName,
        email: r.studentEmail,
        status: r.status,
      })),
    };
  }

  if (toolName === "get_test_cohort_stats") {
    const rawIds = Array.isArray(args.canonicalIds)
      ? args.canonicalIds
      : typeof args.canonicalId === "string"
        ? [args.canonicalId]
        : [];
    const ids = rawIds
      .map((x) => String(x || "").trim().slice(0, 180))
      .filter(Boolean)
      .slice(0, 4);
    if (ids.length === 0) {
      return { error: "Provide 1 to 4 canonicalIds (e.g. testId or testId__r2)." };
    }
    const batchId = typeof args.batchId === "string" ? args.batchId.trim() || undefined : undefined;
    const includeGuests = args.includeGuests !== false;
    const minPct = typeof args.minPct === "number" ? args.minPct : undefined;
    const maxPct = typeof args.maxPct === "number" ? args.maxPct : undefined;
    const sortOrder = args.sortOrder === "asc" ? "asc" : "desc";

    const summaries = [];
    for (const cId of ids) {
      let cohortTitle = "";
      let entries: LeaderboardEntryRecord[] = [];

      if (ctx.preloadedCohorts?.[cId] && !batchId) {
        entries = ctx.preloadedCohorts[cId];
      } else {
        if (ctx.budget.doStubsUsed >= ctx.budget.maxDoStubs) {
          summaries.push({ canonicalId: cId, error: "Per-query DO cap reached (4 tests max)." });
          continue;
        }
        ctx.budget.doStubsUsed += 1;
        ctx.telemetry.doCalls += 1;
        try {
          const stub = ctx.env.TEST_LEADERBOARD.get(ctx.env.TEST_LEADERBOARD.idFromName(cId));
          const cohort = await (stub as unknown as {
            getAdminCohort(
              canonicalId: string,
              includeGuests?: boolean,
              batchIdFilter?: string
            ): Promise<{ testTitle: string; entries: LeaderboardEntryRecord[] }>;
          }).getAdminCohort(cId, includeGuests, batchId);
          cohortTitle = cohort?.testTitle || "";
          entries = (cohort?.entries || []).map((e) => ({
            ...e,
            userAnswers: undefined,
          }));
          ctx.fetchedCohorts[cId] = { testTitle: cohortTitle, entries };
        } catch (err) {
          summaries.push({
            canonicalId: cId,
            error: err instanceof Error ? err.message : "Failed to load leaderboard DO",
          });
          continue;
        }
      }

      const analyzed = summarizeCohortEntries(cId, cohortTitle, entries, { minPct, maxPct, sortOrder });
      let tableRef: string | null = null;
      if (analyzed.tableRows.length > 0) {
        tableRef = registerGeneratedTable(ctx, {
          title: `${analyzed.summary.testTitle || cId} — Student Results`,
          columns: ["Rank", "Student", "Email", "Batch", "Score", "Total", "Accuracy %", "Time (s)", "Mode"],
          rows: analyzed.tableRows,
        });
      }
      summaries.push({
        ...analyzed.summary,
        tableRef,
        rowCountInTable: analyzed.tableRows.length,
      });
    }
    return { cohorts: summaries };
  }

  if (toolName === "get_batch_content") {
    const reqBatchId = typeof args.batchId === "string" ? args.batchId.trim() : "";
    const search = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
    const sortBy = args.sortBy === "duration" || args.sortBy === "newest" ? args.sortBy : "order";

    const targetBatchIds = reqBatchId
      ? [reqBatchId]
      : (ctx.digest.batches || []).map((b) => b.batchId).slice(0, 20);

    const batchTitleLookup = new Map<string, string>(
      (ctx.digest.batches || []).map((b) => [b.batchId, b.title || b.batchId])
    );

    const formatDuration = (mins: number) => {
      if (!mins || mins <= 0) return "-";
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return h > 0 ? `${h}h ${m}m` : `${m}m`;
    };

    const extractNoteTitles = (notesArr: unknown): string[] => {
      if (!Array.isArray(notesArr)) return [];
      return notesArr
        .map((n) => String((n as { title?: string })?.title || "").trim())
        .filter(Boolean)
        .slice(0, 15);
    };

    const sanitizedVideos: Array<{
      id: string;
      title: string;
      batchId: string;
      batchTitle: string;
      chapterTitle: string;
      durationMinutes: number;
      videoSourceType: string;
      pdfNotesCount: number;
      pdfTitles: string[];
      facultyName: string;
      isFreePreview: boolean;
      isLiveRecording: boolean;
      createdAt: string;
      order: number;
    }> = [];

    const chapterSummaries: Array<{
      batchId: string;
      batchTitle: string;
      title: string;
      folderType: string;
      pdfTitles: string[];
    }> = [];

    let totalChapters = 0;
    let totalDurationMinutes = 0;
    let totalPdfNotes = 0;
    let freePreviewCount = 0;

    for (const bId of targetBatchIds) {
      let curriculum: { chapters?: Record<string, unknown>[]; lectures?: Record<string, unknown>[] } | null = null;
      if (ctx.env.ELEVATE_CATALOG_KV) {
        ctx.telemetry.kvReads += 1;
        curriculum = await kvGetJson<{ chapters?: Record<string, unknown>[]; lectures?: Record<string, unknown>[] }>(
          ctx.env.ELEVATE_CATALOG_KV,
          CATALOG_KV_KEYS.curriculum(bId, false)
        ).catch(() => null);
      }
      if (!curriculum) {
        ctx.telemetry.d1Reads += 1;
        curriculum = await getBatchCurriculumFromD1(ctx.env.ELEVATE_DB, bId, false).catch(() => null);
      }
      if (!curriculum) continue;

      const chs = Array.isArray(curriculum.chapters) ? curriculum.chapters : [];
      const lecs = Array.isArray(curriculum.lectures) ? curriculum.lectures : [];
      const bTitle = batchTitleLookup.get(bId) || bId;

      const chNameById = new Map<string, string>();
      for (const ch of chs) {
        const cid = String(ch?.id || "");
        const cTitle = String(ch?.title || "General").trim();
        if (cid) chNameById.set(cid, cTitle);
        const chPdfTitles = extractNoteTitles(ch?.pdfNotes);
        totalPdfNotes += Array.isArray(ch?.pdfNotes) ? ch.pdfNotes.length : 0;
        if (!search || cTitle.toLowerCase().includes(search) || chPdfTitles.some((t) => t.toLowerCase().includes(search))) {
          chapterSummaries.push({
            batchId: bId,
            batchTitle: bTitle,
            title: cTitle,
            folderType: String(ch?.folderType || "chapter"),
            pdfTitles: chPdfTitles,
          });
        }
      }
      totalChapters += chs.length;

      for (const rawL of lecs) {
        // Strictly redact encryptedVideoId, thumbnailUrl, video URLs, and pdfNotes URLs
        const title = String(rawL?.title || "Untitled Video").trim();
        const chTitle = chNameById.get(String(rawL?.chapterId || "")) || "General";
        const mins =
          Number(rawL?.durationMinutes || 0) ||
          (typeof rawL?.durationSeconds === "number" ? Math.round(rawL.durationSeconds / 60) : 0);
        const rawNotes = Array.isArray(rawL?.pdfNotes)
          ? rawL.pdfNotes
          : Array.isArray(rawL?.notes)
            ? rawL.notes
            : [];
        const pdfTitles = extractNoteTitles(rawNotes);
        const facObj = rawL?.faculty as { name?: string } | undefined;
        const facName = String(facObj?.name || "").trim();
        const isFree = Boolean(rawL?.isFreePreview);
        const isLiveRec = Boolean(rawL?.sourceLiveClassId);

        if (search) {
          const matchesSearch =
            title.toLowerCase().includes(search) ||
            chTitle.toLowerCase().includes(search) ||
            pdfTitles.some((pt) => pt.toLowerCase().includes(search));
          if (!matchesSearch) continue;
        }

        totalDurationMinutes += Math.max(0, mins);
        totalPdfNotes += rawNotes.length;
        if (isFree) freePreviewCount += 1;

        sanitizedVideos.push({
          id: String(rawL?.id || ""),
          title,
          batchId: bId,
          batchTitle: bTitle,
          chapterTitle: chTitle,
          durationMinutes: Math.max(0, mins),
          videoSourceType: String(rawL?.videoSourceType || "video"),
          pdfNotesCount: rawNotes.length,
          pdfTitles,
          facultyName: facName,
          isFreePreview: isFree,
          isLiveRecording: isLiveRec,
          createdAt: String(rawL?.createdAt || "").slice(0, 10),
          order: Number(rawL?.order || 0),
        });
      }
    }

    if (sortBy === "duration") {
      sanitizedVideos.sort((a, b) => b.durationMinutes - a.durationMinutes);
    } else if (sortBy === "newest") {
      sanitizedVideos.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } else {
      sanitizedVideos.sort((a, b) => a.order - b.order);
    }

    const tableRef =
      sanitizedVideos.length > 0
        ? registerGeneratedTable(ctx, {
            title: reqBatchId
              ? `${batchTitleLookup.get(reqBatchId) || reqBatchId} — Videos & Content`
              : "Batch Videos & Lectures Catalog",
            columns: [
              "#",
              "Video Title",
              "Batch",
              "Chapter / Folder",
              "Duration",
              "Type",
              "PDF Notes",
              "Free Preview",
              "Added",
            ],
            rows: sanitizedVideos.slice(0, 500).map((v, idx) => [
              idx + 1,
              v.title,
              v.batchTitle,
              v.chapterTitle,
              formatDuration(v.durationMinutes),
              v.isLiveRecording ? "Live Recording" : v.videoSourceType,
              v.pdfTitles.length > 0 ? v.pdfTitles.join(", ") : String(v.pdfNotesCount),
              v.isFreePreview ? "Yes" : "No",
              v.createdAt || "-",
            ]),
          })
        : null;

    return {
      totalBatchesScanned: targetBatchIds.length,
      totalChapters,
      totalVideos: sanitizedVideos.length,
      totalDurationMinutes,
      totalHoursFormatted: `${(totalDurationMinutes / 60).toFixed(1)} hrs (${formatDuration(totalDurationMinutes)})`,
      totalPdfNotes,
      freePreviewVideos: freePreviewCount,
      tableRef,
      rowCountInTable: Math.min(sanitizedVideos.length, 500),
      chaptersSample: chapterSummaries.slice(0, 30),
      videosSample: sanitizedVideos.slice(0, 15).map((v) => ({
        title: v.title,
        batch: v.batchTitle,
        chapter: v.chapterTitle,
        durationMin: v.durationMinutes,
        pdfs: v.pdfTitles,
      })),
    };
  }

  if (toolName === "query_remedial_status") {
    const batchIds = Array.isArray(args.batchIds)
      ? args.batchIds.map((b) => String(b || "").trim()).filter(Boolean)
      : undefined;
    ctx.telemetry.d1Reads += 2;
    const data = await listMasterDirectives(ctx.env.ELEVATE_DB, {
      workspaceId: ctx.workspaceId,
      batchIds,
    });
    const list = (data.directives || []).slice(0, 100).map((d) => ({
      id: d.id,
      title: String(d.customTitle || d.title || "Remedial Test"),
      batchId: d.batchId || d.sourceBatchId || "",
      studentId: d.studentId || "",
      studentEmail: d.studentEmail || "",
      isShared: Boolean(d.isSharedDirective),
      isUnassigned: Boolean(d.isUnassigned),
      updatedAt: d.updatedAt || "",
    }));
    return {
      totalDirectives: data.directives.length,
      unassignedCount: data.directives.filter((d) => d.isUnassigned).length,
      directives: list,
    };
  }

  if (toolName === "get_apps_script_status") {
    ctx.telemetry.d1Reads += 1;
    const recentLogs = await listRecentAppsScriptAudits(ctx.env.ELEVATE_DB, 10);
    return {
      configured: Boolean(ctx.env.APPS_SCRIPT_HMAC_SECRET && ctx.env.APPS_SCRIPT_WEBHOOK_URL),
      recentLogs,
    };
  }

  return { error: `Unknown tool: ${toolName}` };
}

const GEMINI_TOOL_DECLARATIONS = [
  {
    name: "search_catalog",
    description:
      "Searches batches and tests by keyword or batchId without fetching heavy test bodies. Use this when CATALOG_INDEX says there are >45 tests or to find canonicalIds.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: { type: "STRING" },
        batchId: { type: "STRING" },
        limit: { type: "NUMBER" },
      },
    },
  },
  {
    name: "get_workspace_digest",
    description:
      "Refreshes workspace overview (batches, student counts, tests, remedial counts, live classes). Call fresh=true only if admin asks to refresh live data.",
    parameters: {
      type: "OBJECT",
      properties: {
        fresh: { type: "BOOLEAN" },
      },
    },
  },
  {
    name: "search_enrollments",
    description:
      "Searches enrolled students in D1 by batchId, student name/email/phone substring, or status ('active'/'revoked'). Automatically builds a full server tableRef.",
    parameters: {
      type: "OBJECT",
      properties: {
        batchId: { type: "STRING" },
        search: { type: "STRING" },
        status: { type: "STRING" },
        limit: { type: "NUMBER" },
      },
    },
  },
  {
    name: "get_test_cohort_stats",
    description:
      "Fetches student scores, averages, median, min/max, pass rate, and builds a full sorted/filtered tableRef for 1-4 tests by canonicalId.",
    parameters: {
      type: "OBJECT",
      properties: {
        canonicalIds: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Array of 1-4 test canonicalIds.",
        },
        batchId: { type: "STRING", description: "Optional batchId filter." },
        minPct: { type: "NUMBER", description: "Optional minimum percentage filter (0-100)." },
        maxPct: { type: "NUMBER", description: "Optional maximum percentage filter (0-100)." },
        sortOrder: { type: "STRING", description: "'desc' (toppers first) or 'asc' (lowest first)." },
        includeGuests: { type: "BOOLEAN" },
      },
      required: ["canonicalIds"],
    },
  },
  {
    name: "get_batch_content",
    description:
      "Lists sanitized batch curriculum metadata: chapters/folders, video titles, total hours/minutes, PDF note titles/counts (NEVER exposes raw video URLs or PDF URLs). Hydrates full tableRef automatically.",
    parameters: {
      type: "OBJECT",
      properties: {
        batchId: { type: "STRING", description: "Optional batchId; omit to scan workspace batches." },
        query: { type: "STRING", description: "Optional search keyword matching video, chapter, or PDF title." },
        sortBy: { type: "STRING", description: "'order' | 'duration' | 'newest'" },
      },
    },
  },
  {
    name: "query_remedial_status",
    description:
      "Lists active and unassigned adaptive remedial directives dispatched from Master Console.",
    parameters: {
      type: "OBJECT",
      properties: {
        batchIds: { type: "ARRAY", items: { type: "STRING" } },
      },
    },
  },
  {
    name: "get_apps_script_status",
    description: "Checks Google Apps Script webhook readiness and recent sync audit logs.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
];

function decodeJsonStringField(text: string, fieldName: string): string | null {
  const re = new RegExp(`"${fieldName}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`, "s");
  const m = text.match(re);
  if (!m) {
    // Handle truncated string value at end of output
    const openRe = new RegExp(`"${fieldName}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)$`, "s");
    const openM = text.match(openRe);
    if (!openM) return null;
    try {
      return JSON.parse(`"${openM[1].replace(/\\$/, "")}"`);
    } catch {
      return openM[1].replace(/\\n/g, "\n").replace(/\\"/g, '"');
    }
  }
  try {
    return JSON.parse(`"${m[1]}"`);
  } catch {
    return m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"');
  }
}

function hydrateTablesFromRefs(
  inlineTables: unknown,
  refs: unknown,
  generatedTables: Record<string, ElevateAiTableSpec>
): ElevateAiTableSpec[] {
  const result: ElevateAiTableSpec[] = [];
  const seenTitles = new Set<string>();

  const pushValid = (t: unknown) => {
    if (!t || typeof t !== "object") return;
    const rec = t as Partial<ElevateAiTableSpec>;
    if (!Array.isArray(rec.columns) || !Array.isArray(rec.rows)) return;
    const title = String(rec.title || "Report").trim();
    if (!seenTitles.has(title)) {
      seenTitles.add(title);
      result.push({
        title,
        columns: rec.columns.map((c) => String(c)),
        rows: rec.rows,
      });
    }
  };

  if (Array.isArray(refs)) {
    for (const r of refs) {
      const key = String(r || "").trim();
      if (key && generatedTables[key]) pushValid(generatedTables[key]);
    }
  }

  if (Array.isArray(inlineTables)) {
    for (const t of inlineTables) pushValid(t);
  }

  // Auto-attach generated server tables if AI summarized findings without listing refs/inline tables
  if (result.length === 0) {
    for (const tbl of Object.values(generatedTables)) {
      pushValid(tbl);
    }
  }

  return result;
}

export function extractStructuredAnswer(
  rawText: string,
  generatedTables: Record<string, ElevateAiTableSpec> = {}
): ElevateAiStructuredAnswer {
  const trimmed = String(rawText || "").trim();
  const candidates: string[] = [];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  candidates.push(trimmed);

  for (const rawCand of candidates) {
    const cleanedCand = rawCand.replace(/,\s*([}\]])/g, "$1");
    try {
      const parsed = JSON.parse(cleanedCand) as Partial<ElevateAiStructuredAnswer>;
      if (parsed && typeof parsed === "object" && typeof parsed.reply === "string") {
        return {
          reply: parsed.reply,
          tables: hydrateTablesFromRefs(parsed.tables, parsed.includeTableRefs, generatedTables),
          charts: Array.isArray(parsed.charts) ? parsed.charts : [],
          proposedActions: Array.isArray(parsed.proposedActions) ? parsed.proposedActions : [],
        };
      }
    } catch {
      // Try next candidate
    }
  }

  // Tolerant recovery: never expose raw JSON syntax if model truncated or wrapped output awkwardly
  if (trimmed.includes('"reply"') || trimmed.startsWith("{") || trimmed.startsWith("```json")) {
    const recoveredReply = decodeJsonStringField(trimmed, "reply");
    if (recoveredReply) {
      return {
        reply: recoveredReply,
        tables: hydrateTablesFromRefs([], [], generatedTables),
        charts: [],
        proposedActions: [],
      };
    }
  }

  return {
    reply: trimmed.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim() || "No response generated.",
    tables: hydrateTablesFromRefs([], [], generatedTables),
    charts: [],
    proposedActions: [],
  };
}

export async function runElevateAiQuery(
  env: ElevateAiWorkerEnv,
  input: {
    workspaceId: string;
    prompt: string;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    clientContext?: Record<string, unknown>;
    preloadedCohorts?: Record<string, LeaderboardEntryRecord[]>;
    modelTier?: "lite" | "deep";
    clientGeminiKey?: string;
    freshDigest?: boolean;
  }
): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
  answer?: ElevateAiStructuredAnswer;
  digest?: ElevateAiWorkspaceDigest;
  fetchedCohorts?: Record<string, { testTitle: string; entries: LeaderboardEntryRecord[] }>;
  telemetry: ElevateAiTelemetry;
}> {
  const t0 = Date.now();
  const telemetry: ElevateAiTelemetry = {
    d1Reads: 0,
    kvReads: 0,
    doCalls: 0,
    llmCalls: 0,
    promptTokens: 0,
    outputTokens: 0,
    digestCacheHit: false,
    toolsExecuted: [],
    modelUsed: "",
    latencyMs: 0,
  };

  // UI-pasted override key (input.clientGeminiKey) takes priority over Worker secret so admins can rotate keys live
  const apiKey = String(input.clientGeminiKey || env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    telemetry.latencyMs = Date.now() - t0;
    return {
      ok: false,
      status: 400,
      error:
        "No Gemini API key configured. Set GEMINI_API_KEY on Worker (`wrangler secret put GEMINI_API_KEY`) or add your Gemini API key in Master Console.",
      telemetry,
    };
  }

  // Always warm Tier-1 digest first (0 D1 reads when KV warm)
  const digestRes = await getOrBuildWorkspaceDigest(env, input.workspaceId, {
    fresh: Boolean(input.freshDigest),
  });
  telemetry.d1Reads += digestRes.d1Reads;
  telemetry.kvReads += digestRes.kvReads;
  telemetry.doCalls += digestRes.doCalls;
  telemetry.digestCacheHit = digestRes.cacheHit;

  const toolCtx: ToolExecutionContext = {
    env,
    workspaceId: input.workspaceId,
    digest: digestRes.digest,
    preloadedCohorts: input.preloadedCohorts,
    fetchedCohorts: {},
    generatedTables: {},
    tableSeq: 0,
    telemetry,
    budget: {
      toolCallsUsed: 0,
      maxToolCalls: 4,
      doStubsUsed: 0,
      maxDoStubs: 4,
    },
  };

  const systemText = `You are Elevate AI, the Master Console intelligence & guidance assistant for workspace "${input.workspaceId}".
Reply in natural Hindi/Hinglish/English matching the admin's tone, concise & structured.
Efficiency, Security & Confirmation-Control Rules:
1. NEVER invent numbers, students, emails, scores, or video titles. Use ONLY facts from CATALOG_INDEX or tool outputs.
2. STRICT PRIVACY: NEVER output or guess raw video URLs, YouTube IDs, or PDF/Drive links — use only titles, counts, chapters, and duration hours/minutes from get_batch_content / CATALOG_INDEX.
3. Call tools ONLY when CATALOG_INDEX lacks the needed details. Note CATALOG_INDEX batch pipes have "batchId|title|students|tests|videos|hours|chapters|pdfs". Call get_batch_content when the admin asks for exact video titles, chapter names, or note titles.
4. TOKEN SAVER: When search_enrollments, get_test_cohort_stats, or get_batch_content returns a "tableRef" (e.g. "tbl_1"), DO NOT re-copy those rows into JSON "tables"! Put ["tbl_1"] in "includeTableRefs" — the server hydrates the full table automatically.
5. CONFIRMATION-GATED CONTROL: Never execute or claim a DB write already happened! If the admin wants an action (enroll/revoke student, dispatch remedial, publish toggle, device reset, push report to Google Sheets), describe what will happen and put it inside "proposedActions" so the admin confirms manually with 1 click on Confirm & Run.
6. Output ONLY one raw valid JSON object (no markdown fences outside JSON):
{
  "reply": "Executive summary in Markdown bullets",
  "includeTableRefs": ["tbl_1"],
  "tables": [{ "title": "...", "columns": ["Metric", "Batch A", "Batch B"], "rows": [["Avg %", 76.2, 62.5]] }],
  "charts": [{ "title": "...", "type": "bar", "xKey": "label", "seriesKeys": ["avgPct"], "data": [{"label":"Batch A","avgPct":76.2}] }],
  "proposedActions": [{ "type": "enroll_student|revoke_enrollment|dispatch_remedial|toggle_test_publish|reset_device_lock|push_to_sheets", "title": "...", "description": "...", "params": {} }]
}`;

  const compactSeedContext = JSON.stringify(
    buildMicroCatalogSeed(
      digestRes.digest,
      input.clientContext,
      Object.keys(input.preloadedCohorts || {})
    )
  );

  const priorTurns = (input.history || []).slice(-6).map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.text || "").slice(0, 1200) }],
  }));

  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [
    ...priorTurns,
    {
      role: "user",
      parts: [
        {
          text: `CONTEXT:\n${compactSeedContext}\n\nADMIN_REQUEST:\n${String(input.prompt || "").slice(0, 2000)}`,
        },
      ],
    },
  ];

  const candidateModels =
    input.modelTier === "deep"
      ? ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-flash-latest"]
      : ["gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-latest"];

  let selectedModel = candidateModels[0];
  let finalText = "";

  for (let loop = 0; loop < 4; loop++) {
    let apiData: Record<string, unknown> | null = null;
    let lastErr = "";

    const modelsToTry = loop === 0 ? candidateModels : [selectedModel];
    for (const modelId of modelsToTry) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemText }] },
              contents,
              tools: [{ functionDeclarations: GEMINI_TOOL_DECLARATIONS }],
              generationConfig: { temperature: 0.15, maxOutputTokens: 4096 },
            }),
          }
        );
        telemetry.llmCalls += 1;
        if (!res.ok) {
          lastErr = `HTTP ${res.status}: ${await res.text().catch(() => "")}`;
          continue;
        }
        apiData = (await res.json()) as Record<string, unknown>;
        selectedModel = modelId;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }

    if (!apiData) {
      telemetry.latencyMs = Date.now() - t0;
      const isInvalidKey = /API key not valid|UNAUTHENTICATED|HTTP 401|HTTP 403/i.test(lastErr);
      return {
        ok: false,
        status: isInvalidKey ? 401 : 502,
        error: isInvalidKey
          ? "Gemini API key rejected (HTTP 401). Please paste a valid Google AI Studio key (AIza...) in the Elevate AI Key bar or set GEMINI_API_KEY on the Cloudflare Worker."
          : `Gemini API failed (${lastErr.slice(0, 220)})`,
        digest: digestRes.digest,
        telemetry,
      };
    }

    telemetry.modelUsed = selectedModel;
    const usage = apiData.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
    if (usage) {
      telemetry.promptTokens += Number(usage.promptTokenCount || 0);
      telemetry.outputTokens += Number(usage.candidatesTokenCount || 0);
    }

    const candidates = Array.isArray(apiData.candidates) ? apiData.candidates : [];
    const content = (candidates[0] as { content?: { parts?: Array<Record<string, unknown>> } } | undefined)?.content;
    const parts = Array.isArray(content?.parts) ? content!.parts : [];
    const fnCalls = parts.filter((p) => p && typeof p === "object" && p.functionCall);

    if (fnCalls.length === 0) {
      finalText = parts
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .filter(Boolean)
        .join("\n");
      break;
    }

    // Append model tool call turn & execute bounded tools
    contents.push({ role: "model", parts });
    const responseParts: Array<Record<string, unknown>> = [];
    for (const part of fnCalls) {
      const fc = part.functionCall as { name?: string; args?: Record<string, unknown> };
      const toolName = String(fc?.name || "");
      const toolResult = await executeBoundedTool(toolCtx, toolName, fc?.args || {});
      responseParts.push({
        functionResponse: {
          name: toolName,
          response: toolResult,
        },
      });
    }
    contents.push({ role: "user", parts: responseParts });
  }

  telemetry.latencyMs = Date.now() - t0;
  return {
    ok: true,
    answer: extractStructuredAnswer(finalText, toolCtx.generatedTables),
    digest: digestRes.digest,
    fetchedCohorts: toolCtx.fetchedCohorts,
    telemetry,
  };
}
