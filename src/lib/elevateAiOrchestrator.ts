import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import type { MathTest, TestAttempt } from '../types';
import type { Batch, BatchEnrollment, BatchTestCard, Chapter, Lecture } from '../lms/types';
import { db } from './firebase';
import { getActiveGeminiApiKey } from './geminiClientService';
import { secureStorage } from './secureStorage';
import {
  cfFetchElevateAiDigest,
  cfRunElevateAiQuery,
  isCloudflareApiConfigured,
  type ElevateAiDigestResponse,
  type ElevateAiQueryResponse,
} from './cloudflareApiClient';

export interface ElevateAiQuotaTelemetry {
  tierUsed: 'tier0_local' | 'tier1_digest' | 'tier2_worker_ai' | 'tier2_client_ai';
  d1Reads: number;
  kvReads: number;
  doCalls: number;
  firestoreReads: number;
  llmCalls: number;
  promptTokens: number;
  outputTokens: number;
  digestCacheHit: boolean;
  toolsExecuted: string[];
  modelUsed: string;
  latencyMs: number;
}

export interface ElevateAiTable {
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface ElevateAiChart {
  title: string;
  type: 'bar' | 'line';
  xKey: string;
  seriesKeys: string[];
  data: Array<Record<string, string | number>>;
}

export interface ElevateAiProposedAction {
  type:
    | 'enroll_student'
    | 'revoke_enrollment'
    | 'dispatch_remedial'
    | 'toggle_test_publish'
    | 'reset_device_lock'
    | 'push_to_sheets';
  title: string;
  description: string;
  params: Record<string, unknown>;
}

export interface ElevateAiLocalInput {
  workspaceId: string;
  workspaceName: string;
  batches: Batch[];
  batchTests: BatchTestCard[];
  tests: MathTest[];
  chapters?: Chapter[];
  lectures?: Lecture[];
  loadCurriculumForBatch?: (batchId: string) => Promise<void>;
  getEnrollmentsForBatch: (batchId: string) => BatchEnrollment[];
  cloudCohortAttemptsMap: Record<string, TestAttempt[]>;
  pendingResetRequests: Array<{ id?: string; uid?: string; userName?: string; userEmail?: string; reason?: string; status?: string }>;
  dispatchLedgerCount?: number;
}

export interface ElevateAiResponseEnvelope {
  ok: boolean;
  error?: string;
  reply: string;
  tables: ElevateAiTable[];
  charts: ElevateAiChart[];
  proposedActions: ElevateAiProposedAction[];
  digest?: ElevateAiDigestResponse['digest'];
  fetchedCohorts?: Record<string, { testTitle: string; entries: Array<Record<string, unknown>> }>;
  telemetry: ElevateAiQuotaTelemetry;
}

// Short-lived Firestore session cache (never subscribes via onSnapshot)
let cachedDeviceResets: { ts: number; rows: Array<Record<string, unknown>> } | null = null;

// Short-lived in-memory query dedup cache (0 API/DB tokens on repeated prompt within 60s)
const sessionQueryCache = new Map<string, { ts: number; envelope: ElevateAiResponseEnvelope }>();

// Track batches we already tried lazily hydrating once in this session so we never loop
const attemptedCurriculumHydrations = new Set<string>();

export function clearElevateAiSessionCache(): void {
  sessionQueryCache.clear();
  attemptedCurriculumHydrations.clear();
}

/**
 * Resolves table refinement follow-ups ("top 10", "below 40%", "sort ascending", "push to sheets")
 * right in browser memory with ZERO LLM/D1/DO cost.
 */
export function tryTransformLastTableLocally(
  prompt: string,
  lastTable?: ElevateAiTable
): ElevateAiResponseEnvelope | null {
  if (!lastTable || !Array.isArray(lastTable.rows) || lastTable.rows.length === 0) return null;
  const t0 = Date.now();
  const q = prompt.trim().toLowerCase();

  // Only match clear local transform directives that don't require new external data
  const topMatch = q.match(/\b(?:top|first)\s+(\d{1,3})\b/i);
  const bottomMatch = q.match(/\b(?:bottom|last|worst)\s+(\d{1,3})\b/i);
  const ltMatch = q.match(/(?:below|less than|<|under|kam)\s*(\d{1,3})\s*%?/i);
  const gtMatch = q.match(/(?:above|greater than|>|over|zyada|upar)\s*(\d{1,3})\s*%?/i);
  const sortDesc = /\b(highest|desc|descending|topper|upar se|zyada se)\b/i.test(q);
  const sortAsc = /\b(lowest|asc|ascending|neeche se|kam se)\b/i.test(q);
  const asksSheetsPush =
    /\b(send|push|export)\b.*\b(sheet|sheets|google sheet)\b/i.test(q) &&
    !/\b(compare|fetch|load|new|batch)\b/i.test(q);

  if (asksSheetsPush) {
    return {
      ok: true,
      reply: `Table **"${lastTable.title}"** (${lastTable.rows.length} rows) ko Google Sheets mein bhejne ke liye neeche **Confirm & Run** dabayein *(0 AI/DB tokens used)*.`,
      tables: [],
      charts: [],
      proposedActions: [
        {
          type: 'push_to_sheets',
          title: `Send "${lastTable.title}" to Google Sheets`,
          description: `Pushes ${lastTable.rows.length} rows (${lastTable.columns.join(', ')}) to your linked Google Sheet.`,
          params: {
            testTitle: lastTable.title,
            headers: lastTable.columns,
            rows: lastTable.rows,
          },
        },
      ],
      telemetry: {
        tierUsed: 'tier0_local',
        d1Reads: 0,
        kvReads: 0,
        doCalls: 0,
        firestoreReads: 0,
        llmCalls: 0,
        promptTokens: 0,
        outputTokens: 0,
        digestCacheHit: true,
        toolsExecuted: ['tier0_local_sheets_action'],
        modelUsed: 'none (local-instant)',
        latencyMs: Math.max(1, Date.now() - t0),
      },
    };
  }

  if (!topMatch && !bottomMatch && !ltMatch && !gtMatch && !sortDesc && !sortAsc) {
    return null;
  }

  // Locate primary numeric metric column (prefer % / Accuracy / Score / Students)
  let metricCol = lastTable.columns.findIndex((c) => /accuracy|%|pct|percent|score|students/i.test(c));
  if (metricCol < 0) {
    metricCol = lastTable.columns.findIndex((_, cIdx) =>
      lastTable.rows.some((r) => typeof r[cIdx] === 'number' || /^\d+(\.\d+)?$/.test(String(r[cIdx] ?? '')))
    );
  }
  if (metricCol < 0) return null;

  let rows = [...lastTable.rows];
  if (ltMatch) {
    const bound = Number(ltMatch[1]);
    rows = rows.filter((r) => Number(r[metricCol]) < bound);
  }
  if (gtMatch) {
    const bound = Number(gtMatch[1]);
    rows = rows.filter((r) => Number(r[metricCol]) > bound);
  }
  if (sortAsc || bottomMatch) {
    rows.sort((a, b) => Number(a[metricCol] || 0) - Number(b[metricCol] || 0));
  } else if (sortDesc || topMatch) {
    rows.sort((a, b) => Number(b[metricCol] || 0) - Number(a[metricCol] || 0));
  }
  if (topMatch) {
    rows = rows.slice(0, Math.max(1, Number(topMatch[1])));
  } else if (bottomMatch) {
    rows = rows.slice(0, Math.max(1, Number(bottomMatch[1])));
  }

  return {
    ok: true,
    reply: `Pichhli table **"${lastTable.title}"** ko filter/sort karke **${rows.length} rows** taiyaar kar diye hain *(0 AI/DB tokens used)*.`,
    tables: [
      {
        title: `${lastTable.title} (Filtered)`,
        columns: lastTable.columns,
        rows,
      },
    ],
    charts: [],
    proposedActions: [],
    telemetry: {
      tierUsed: 'tier0_local',
      d1Reads: 0,
      kvReads: 0,
      doCalls: 0,
      firestoreReads: 0,
      llmCalls: 0,
      promptTokens: 0,
      outputTokens: 0,
      digestCacheHit: true,
      toolsExecuted: ['tier0_local_table_transform'],
      modelUsed: 'none (local-instant)',
      latencyMs: Math.max(1, Date.now() - t0),
    },
  };
}

/**
 * Builds a tight < 6 KB summary of already-loaded client state so the Worker/AI
 * already knows batch IDs, test IDs, counts, and warm caches without extra queries.
 */
export function buildCompactWorkspaceContext(input: ElevateAiLocalInput): Record<string, unknown> {
  const loadedCohorts = Object.entries(input.cloudCohortAttemptsMap || {})
    .filter(([k]) => !k.endsWith('__guests'))
    .slice(0, 30)
    .map(([testId, list]) => {
      const n = list.length;
      const avgPct = n > 0 ? Number((list.reduce((s, a) => s + (a.percentage || 0), 0) / n).toFixed(1)) : 0;
      return { testId, participants: n, avgPercentage: avgPct };
    });

  return {
    workspaceId: input.workspaceId,
    workspaceName: input.workspaceName,
    batches: (input.batches || []).slice(0, 80).map((b) => ({
      id: b.id,
      title: b.title,
      published: Boolean(b.isPublished),
      guestAccess: Boolean(b.allowGuestAccess),
      enrolledCount: b.enrolledStudentsCount || input.getEnrollmentsForBatch(b.id).length || 0,
      testsCount: (input.batchTests || []).filter((t) => t.batchId === b.id).length,
    })),
    totalGlobalTests: (input.tests || []).length,
    batchTests: (input.batchTests || []).slice(0, 80).map((t) => ({
      id: t.testId || t.id,
      canonicalId: (t as { canonicalId?: string }).canonicalId || t.testId || t.id,
      batchId: t.batchId,
      title: t.title,
    })),
    loadedCohorts,
    pendingResetRequestsCount: (input.pendingResetRequests || []).length,
    remedialLedgerCount: input.dispatchLedgerCount || 0,
  };
}

function formatMinsAsHours(mins: number): string {
  if (!mins || mins <= 0) return '0m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * Redacts all video URLs/keys and PDF/Drive links while summarizing batch videos, chapters, hours, and notes.
 */
export function summarizeSafeLocalBatchContent(
  batchId: string,
  chapters: Chapter[] = [],
  lectures: Lecture[] = []
) {
  const bChapters = chapters.filter((c) => c.batchId === batchId);
  const bLectures = lectures
    .filter((l) => l.batchId === batchId)
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  const chMap = new Map(bChapters.map((c) => [c.id, c.title]));
  let totalMinutes = 0;
  let totalPdfs = 0;

  for (const ch of bChapters) {
    if (Array.isArray(ch.pdfNotes)) totalPdfs += ch.pdfNotes.length;
  }

  const sanitizedVideos = bLectures.map((l, idx) => {
    const mins =
      Number(l.durationMinutes || 0) ||
      (typeof l.durationSeconds === 'number' ? Math.round(l.durationSeconds / 60) : 0);
    if (mins > 0) totalMinutes += mins;
    const rawPdfs = Array.isArray(l.pdfNotes) ? l.pdfNotes : Array.isArray(l.notes) ? l.notes : [];
    totalPdfs += rawPdfs.length;
    const pdfTitles = rawPdfs
      .map((p) => String(p?.title || '').trim())
      .filter(Boolean);
    return {
      order: idx + 1,
      title: l.title || 'Untitled Video',
      chapterTitle: chMap.get(l.chapterId) || 'General',
      durationMinutes: Math.max(0, mins),
      sourceType: l.sourceLiveClassId ? 'Live Recording' : l.videoSourceType || 'video',
      pdfTitles,
      pdfCount: rawPdfs.length,
      isFreePreview: Boolean(l.isFreePreview),
      addedDate: String(l.createdAt || '').slice(0, 10) || '-',
    };
  });

  return {
    chaptersCount: bChapters.length,
    videosCount: sanitizedVideos.length,
    totalDurationMinutes: totalMinutes,
    totalHoursFormatted: `${(totalMinutes / 60).toFixed(1)} hrs (${formatMinsAsHours(totalMinutes)})`,
    pdfNotesCount: totalPdfs,
    sanitizedVideos,
  };
}

/**
 * Tier-0 Deterministic Resolver: handles common overview / batch content / local comparison queries
 * in < 2ms with ZERO Cloudflare D1/DO calls, ZERO Firebase reads, and ZERO AI tokens.
 */
export function tryResolveLocally(
  prompt: string,
  input: ElevateAiLocalInput,
  cachedDigest?: ElevateAiDigestResponse['digest']
): ElevateAiResponseEnvelope | null {
  const t0 = Date.now();
  const q = prompt.trim().toLowerCase();

  // Check if user asks about videos, lectures, hours, chapters, or PDF notes content
  const asksContent =
    /\b(video|videos|lecture|lectures|chapter|chapters|hours|hour|duration|pdf|notes|content|kitni video|kaun si video|kitne ghante)\b/i.test(
      q
    ) && !/\b(score|marks|percentile|rank|weak|remedial|enroll|revoke|device|lock)\b/i.test(q);

  if (asksContent && (input.batches.length > 0 || (cachedDigest?.batches?.length || 0) > 0)) {
    const chs = input.chapters || [];
    const lecs = input.lectures || [];

    // Check if prompt targets a specific batch by title or ID
    const targetBatch = input.batches.find(
      (b) =>
        (b.id && q.includes(b.id.toLowerCase())) ||
        (b.title && b.title.trim().length >= 3 && q.includes(b.title.trim().toLowerCase()))
    );

    if (targetBatch) {
      const localSummary = summarizeSafeLocalBatchContent(targetBatch.id, chs, lecs);
      const dMatch = cachedDigest?.batches?.find((d) => d.batchId === targetBatch.id);
      if (localSummary.videosCount > 0 || localSummary.chaptersCount > 0) {
        return {
          ok: true,
          reply: `**${targetBatch.title}** mein abhi **${localSummary.videosCount} videos** (**${localSummary.totalHoursFormatted}**), **${localSummary.chaptersCount} chapters/folders**, aur **${localSummary.pdfNotesCount} PDF notes** hain *(Links strictly redacted • 0 AI/DB cost)*.`,
          tables:
            localSummary.sanitizedVideos.length > 0
              ? [
                  {
                    title: `${targetBatch.title} — Videos & Content`,
                    columns: ['#', 'Video Title', 'Chapter / Folder', 'Duration', 'Type', 'PDF Notes', 'Free Preview', 'Added'],
                    rows: localSummary.sanitizedVideos.map((v) => [
                      v.order,
                      v.title,
                      v.chapterTitle,
                      formatMinsAsHours(v.durationMinutes),
                      v.sourceType,
                      v.pdfTitles.length > 0 ? v.pdfTitles.join(', ') : String(v.pdfCount),
                      v.isFreePreview ? 'Yes' : 'No',
                      v.addedDate,
                    ]),
                  },
                ]
              : [],
          charts: [],
          proposedActions: [],
          digest: cachedDigest,
          telemetry: {
            tierUsed: 'tier0_local',
            d1Reads: 0,
            kvReads: 0,
            doCalls: 0,
            firestoreReads: 0,
            llmCalls: 0,
            promptTokens: 0,
            outputTokens: 0,
            digestCacheHit: Boolean(cachedDigest),
            toolsExecuted: ['tier0_local_batch_content'],
            modelUsed: 'none (local-instant)',
            latencyMs: Math.max(1, Date.now() - t0),
          },
        };
      }
      // If digest knows there ARE videos in D1/KV that aren't in local memory yet, let Worker get_batch_content fetch them cleanly!
      if ((dMatch?.videosCount || 0) > 0) {
        return null;
      }
    }

    // All-batches video / hours summary when asking overview across workspace
    const asksWorkspaceContentSummary =
      /\b(all|sabhi|saare|kis batch|every batch|summary|overview|compare|hours|kitni)\b/i.test(q) &&
      !targetBatch &&
      !/\b(kaun si|list all videos|search|find|topic)\b/i.test(q);

    if (asksWorkspaceContentSummary) {
      const digestBatches = cachedDigest?.batches || [];
      const rows = (input.batches.length > 0 ? input.batches : digestBatches.map((d) => ({ id: d.batchId, title: d.title }))).map(
        (b) => {
          const localC = summarizeSafeLocalBatchContent(b.id, chs, lecs);
          const dMatch = digestBatches.find((d) => d.batchId === b.id);
          const videos = Math.max(localC.videosCount, dMatch?.videosCount || 0);
          const mins = Math.max(localC.totalDurationMinutes, dMatch?.totalDurationMinutes || 0);
          const chapters = Math.max(localC.chaptersCount, dMatch?.chaptersCount || 0);
          const pdfs = Math.max(localC.pdfNotesCount, dMatch?.pdfNotesCount || 0);
          return [b.title || b.id, videos, Number((mins / 60).toFixed(1)), chapters, pdfs];
        }
      );

      const totV = rows.reduce((s, r) => s + Number(r[1] || 0), 0);
      const totH = rows.reduce((s, r) => s + Number(r[2] || 0), 0);
      if (totV > 0) {
        return {
          ok: true,
          reply: `**${input.workspaceName}** mein kul **${totV} videos** (**${totH.toFixed(1)} hours**) **${rows.length} batches** mein available hain *(Links strictly redacted • 0 AI/DB cost)*. Kisi ek batch ka naam puchhkar aap uske saare video titles aur chapters bhi dekh sakte hain.`,
          tables: [
            {
              title: 'Batch Content Summary (Videos, Hours & Notes)',
              columns: ['Batch Name', 'Videos', 'Total Hours', 'Chapters', 'PDF Notes'],
              rows,
            },
          ],
          charts:
            rows.length <= 15
              ? [
                  {
                    title: 'Videos & Hours by Batch',
                    type: 'bar',
                    xKey: 'batch',
                    seriesKeys: ['videos', 'hours'],
                    data: rows.map((r) => ({
                      batch: String(r[0]).slice(0, 18),
                      videos: Number(r[1] || 0),
                      hours: Number(r[2] || 0),
                    })),
                  },
                ]
              : [],
          proposedActions: [],
          digest: cachedDigest,
          telemetry: {
            tierUsed: 'tier0_local',
            d1Reads: 0,
            kvReads: 0,
            doCalls: 0,
            firestoreReads: 0,
            llmCalls: 0,
            promptTokens: 0,
            outputTokens: 0,
            digestCacheHit: Boolean(cachedDigest),
            toolsExecuted: ['tier0_local_content_summary'],
            modelUsed: 'none (local-instant)',
            latencyMs: Math.max(1, Date.now() - t0),
          },
        };
      }
    }
  }

  // Only short-circuit clearly self-contained overview/batch-summary/device-lock prompts
  const asksOverview =
    /\b(all batches|list batches|batches?\s+list|sabhi batch(?:es)?|saare batch(?:es)?|batch(?:es)? summary|batch overview|workspace pulse|app status|kitne batch(?:es)?)\b/i.test(
      q
    ) && !/\b(compare|vs|score|marks|percentile|rank|weak|remedial|fail|absent|topper|sheet)\b/i.test(q);

  if (asksOverview && (input.batches.length > 0 || (cachedDigest?.batches?.length || 0) > 0)) {
    const digestBatches = cachedDigest?.batches || [];
    const batchRows =
      input.batches.length > 0
        ? input.batches.map((b) => {
            const dMatch = digestBatches.find((d) => d.batchId === b.id);
            const loadedRoster = input.getEnrollmentsForBatch(b.id).length;
            const enrolled = Math.max(b.enrolledStudentsCount || 0, loadedRoster, dMatch?.enrolledActive || 0);
            const tCount = Math.max(
              (input.batchTests || []).filter((t) => t.batchId === b.id).length,
              dMatch?.testsCount || 0
            );
            return [b.title || b.id, b.id, enrolled, tCount, b.isPublished ? 'Published' : 'Draft'];
          })
        : digestBatches.map((d) => [d.title || d.batchId, d.batchId, d.enrolledActive, d.testsCount, 'Synced']);

    const totalBatches = batchRows.length;
    const totalStudents = batchRows.reduce((s, r) => s + Number(r[2] || 0), 0);
    const totalTests = batchRows.reduce((s, r) => s + Number(r[3] || 0), 0);

    return {
      ok: true,
      reply: `**${input.workspaceName}** mein abhi **${totalBatches} batches**, **${totalStudents.toLocaleString()} students** (approx/active), aur **${totalTests} batch tests** hain. *(Resolved from local cache — 0 DB/AI cost)*`,
      tables: [
        {
          title: 'Workspace Batch Directory',
          columns: ['Batch Name', 'Batch ID', 'Students', 'Tests', 'Status'],
          rows: batchRows,
        },
      ],
      charts: batchRows.length > 0 && batchRows.length <= 15
        ? [
            {
              title: 'Students & Tests per Batch',
              type: 'bar',
              xKey: 'batch',
              seriesKeys: ['students', 'tests'],
              data: batchRows.map((r) => ({
                batch: String(r[0]).slice(0, 20),
                students: Number(r[2] || 0),
                tests: Number(r[3] || 0),
              })),
            },
          ]
        : [],
      proposedActions: [],
      digest: cachedDigest,
      telemetry: {
        tierUsed: 'tier0_local',
        d1Reads: 0,
        kvReads: 0,
        doCalls: 0,
        firestoreReads: 0,
        llmCalls: 0,
        promptTokens: 0,
        outputTokens: 0,
        digestCacheHit: Boolean(cachedDigest),
        toolsExecuted: ['tier0_local_batch_overview'],
        modelUsed: 'none (local-instant)',
        latencyMs: Math.max(1, Date.now() - t0),
      },
    };
  }

  const asksDeviceLocks =
    /\b(device lock|reset request|pending reset|device unlock)\b/i.test(q) &&
    !/\b(approve all|reset kare|unlock kardo|unlock karo)\b/i.test(q);

  if (asksDeviceLocks && Array.isArray(input.pendingResetRequests)) {
    const rows = input.pendingResetRequests.slice(0, 100).map((r) => [
      String(r.userName || 'Student'),
      String(r.userEmail || r.uid || r.id || ''),
      String(r.status || 'pending'),
      String(r.reason || '-').slice(0, 80),
    ]);
    return {
      ok: true,
      reply:
        rows.length === 0
          ? 'Abhi koi pending device unlock request nahi hai. *(0 DB/AI cost)*'
          : `Abhi **${rows.length}** pending device unlock request(s) hain. *(0 DB/AI cost)*`,
      tables:
        rows.length > 0
          ? [
              {
                title: 'Pending Device Reset Requests',
                columns: ['Student', 'Email / UID', 'Status', 'Reason'],
                rows,
              },
            ]
          : [],
      charts: [],
      proposedActions: [],
      digest: cachedDigest,
      telemetry: {
        tierUsed: 'tier0_local',
        d1Reads: 0,
        kvReads: 0,
        doCalls: 0,
        firestoreReads: 0,
        llmCalls: 0,
        promptTokens: 0,
        outputTokens: 0,
        digestCacheHit: Boolean(cachedDigest),
        toolsExecuted: ['tier0_local_device_resets'],
        modelUsed: 'none (local-instant)',
        latencyMs: Math.max(1, Date.now() - t0),
      },
    };
  }

  return null;
}

/**
 * Bounded Firestore reader ONLY for Firestore-exclusive admin requests (capped at <= 100 docs, 120s cache).
 */
export async function fetchBoundedDeviceResetFallback(): Promise<{
  rows: Array<Record<string, unknown>>;
  firestoreReads: number;
}> {
  if (cachedDeviceResets && Date.now() - cachedDeviceResets.ts < 120_000) {
    return { rows: cachedDeviceResets.rows, firestoreReads: 0 };
  }
  try {
    const qRef = query(
      collection(db, 'device_reset_requests'),
      where('status', '==', 'pending'),
      limit(100)
    );
    const snap = await getDocs(qRef);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
    cachedDeviceResets = { ts: Date.now(), rows };
    return { rows, firestoreReads: Math.max(1, snap.size) };
  } catch {
    return { rows: [], firestoreReads: 0 };
  }
}

export async function loadElevateAiDigest(
  workspaceId: string,
  fresh = false
): Promise<ElevateAiDigestResponse> {
  if (!isCloudflareApiConfigured()) {
    return { ok: false, error: 'Cloudflare Worker API URL is not configured.' };
  }
  return cfFetchElevateAiDigest(workspaceId, fresh);
}

/**
 * Executes a Master Console Elevate AI query through the 4-tier Zero-Waste funnel.
 */
export async function askElevateAi(params: {
  prompt: string;
  localInput: ElevateAiLocalInput;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  lastTable?: ElevateAiTable;
  cachedDigest?: ElevateAiDigestResponse['digest'];
  hasWorkerGeminiKey?: boolean;
  modelTier?: 'lite' | 'deep';
  freshDigest?: boolean;
  skipLocalShortcut?: boolean;
}): Promise<ElevateAiResponseEnvelope> {
  const { prompt, localInput, cachedDigest, freshDigest } = params;

  // Tier-0a: Follow-up table transforms ("top 10", "<40%", "sort asc", "send to sheets") -> 0 tokens
  if (!params.skipLocalShortcut && !freshDigest) {
    const transformHit = tryTransformLastTableLocally(prompt, params.lastTable);
    if (transformHit) return transformHit;

    const localHit = tryResolveLocally(prompt, localInput, cachedDigest);
    if (localHit) return localHit;

    // Tier-0b: 60s identical query cache -> 0 tokens
    const cacheKey = `${localInput.workspaceId}:${params.modelTier || 'lite'}:${prompt.trim().toLowerCase()}`;
    const cachedReply = sessionQueryCache.get(cacheKey);
    if (cachedReply && Date.now() - cachedReply.ts < 60_000) {
      return {
        ...cachedReply.envelope,
        telemetry: {
          ...cachedReply.envelope.telemetry,
          tierUsed: 'tier0_local',
          d1Reads: 0,
          kvReads: 0,
          doCalls: 0,
          firestoreReads: 0,
          llmCalls: 0,
          promptTokens: 0,
          outputTokens: 0,
          toolsExecuted: ['tier0_session_dedup_cache'],
          modelUsed: 'cached (0 tokens)',
          latencyMs: 1,
        },
      };
    }
  }

  let firestoreReads = 0;
  let extraDeviceRows: Array<Record<string, unknown>> | undefined;
  if (/\b(device|lock|reset|uid|security)\b/i.test(prompt) && localInput.pendingResetRequests.length === 0) {
    const fb = await fetchBoundedDeviceResetFallback();
    firestoreReads += fb.firestoreReads;
    if (fb.rows.length > 0) extraDeviceRows = fb.rows;
  }

  // Opportunistic bounded lazy curriculum sync (max 3 batches) if prompt asks about videos/content not yet in D1/memory
  let didHydrateCurriculum = false;
  if (
    localInput.loadCurriculumForBatch &&
    /\b(video|videos|lecture|lectures|chapter|chapters|hours|duration|pdf|notes|content)\b/i.test(prompt)
  ) {
    const qLowerCur = prompt.toLowerCase();
    const matched = localInput.batches.filter(
      (b) =>
        (b.id && qLowerCur.includes(b.id.toLowerCase())) ||
        (b.title && b.title.trim().length >= 3 && qLowerCur.includes(b.title.trim().toLowerCase()))
    );
    const candidates = (matched.length > 0 ? matched : localInput.batches).filter((b) => {
      if (attemptedCurriculumHydrations.has(b.id)) return false;
      const hasLocal = (localInput.lectures || []).some((l) => l.batchId === b.id);
      const dMatch = cachedDigest?.batches?.find((d) => d.batchId === b.id);
      return !hasLocal && (!dMatch || (dMatch.videosCount || 0) === 0);
    });
    const toLoad = candidates.slice(0, 3);
    if (toLoad.length > 0) {
      toLoad.forEach((b) => attemptedCurriculumHydrations.add(b.id));
      await Promise.all(toLoad.map((b) => localInput.loadCurriculumForBatch!(b.id).catch(() => {})));
      didHydrateCurriculum = true;
    }
  }

  // Send ONLY minimal client-exclusive context (avoid duplicating batches/tests from Worker KV digest)
  const clientContext: Record<string, unknown> = {
    pendingResetRequestsCount: (localInput.pendingResetRequests || []).length,
    remedialLedgerCount: localInput.dispatchLedgerCount || 0,
    ...(extraDeviceRows ? { firestorePendingDeviceResets: extraDeviceRows.slice(0, 25) } : {}),
  };

  // Pass ONLY cohorts directly relevant to the prompt (prevents prompt token explosion at scale)
  const qLower = prompt.toLowerCase();
  const preloadedCohorts: Record<string, Array<Record<string, unknown>>> = {};
  let attachedCohorts = 0;
  for (const [k, arr] of Object.entries(localInput.cloudCohortAttemptsMap || {})) {
    if (k.endsWith('__guests') || !Array.isArray(arr) || arr.length === 0) continue;
    const titleMatch = String(arr[0]?.testTitle || '').toLowerCase();
    const isRelevant = qLower.includes(k.toLowerCase()) || (titleMatch && qLower.includes(titleMatch));
    if (!isRelevant || attachedCohorts >= 2) continue;
    attachedCohorts += 1;
    preloadedCohorts[k] = arr.slice(0, 150).map((a) => ({
      userId: a.userId,
      userName: a.userName,
      userEmail: a.userEmail || '',
      batchId: (a as TestAttempt & { batchId?: string }).batchId || '',
      score: a.score,
      totalPoints: a.totalPoints,
      percentage: a.percentage,
      timeSpentSeconds: a.timeSpentSeconds,
      completedAt: a.completedAt,
      testTitle: a.testTitle,
      attemptMode: a.attemptMode,
    }));
  }

  if (isCloudflareApiConfigured()) {
    let customOverrideKey = '';
    try {
      customOverrideKey = (secureStorage.getItem('elevate_ai_override_gemini_key') || '').trim();
    } catch {}
    const clientGeminiKey =
      customOverrideKey || (!params.hasWorkerGeminiKey ? getActiveGeminiApiKey() || undefined : undefined);
    const workerRes: ElevateAiQueryResponse = await cfRunElevateAiQuery({
      workspaceId: localInput.workspaceId,
      prompt,
      history: params.history?.slice(-4),
      clientContext,
      preloadedCohorts,
      modelTier: params.modelTier || 'lite',
      clientGeminiKey,
      freshDigest: Boolean(freshDigest || didHydrateCurriculum),
    });

    const t = workerRes.telemetry;
    const envelope: ElevateAiResponseEnvelope = {
      ok: Boolean(workerRes.ok),
      error: workerRes.error,
      reply: workerRes.answer?.reply || workerRes.error || 'Unable to process query.',
      tables: workerRes.answer?.tables || [],
      charts: workerRes.answer?.charts || [],
      proposedActions: workerRes.answer?.proposedActions || [],
      digest: workerRes.digest,
      fetchedCohorts: workerRes.fetchedCohorts,
      telemetry: {
        tierUsed: t && t.llmCalls === 0 && t.d1Reads === 0 ? 'tier1_digest' : 'tier2_worker_ai',
        d1Reads: t?.d1Reads || 0,
        kvReads: t?.kvReads || 0,
        doCalls: t?.doCalls || 0,
        firestoreReads,
        llmCalls: t?.llmCalls || 0,
        promptTokens: t?.promptTokens || 0,
        outputTokens: t?.outputTokens || 0,
        digestCacheHit: Boolean(t?.digestCacheHit),
        toolsExecuted: t?.toolsExecuted || [],
        modelUsed: t?.modelUsed || (params.modelTier === 'deep' ? 'gemini-3.8-flash' : 'gemini-flash-lite-latest'),
        latencyMs: t?.latencyMs || 0,
      },
    };
    if (envelope.ok) {
      const cacheKey = `${localInput.workspaceId}:${params.modelTier || 'lite'}:${prompt.trim().toLowerCase()}`;
      sessionQueryCache.set(cacheKey, { ts: Date.now(), envelope });
    }
    return envelope;
  }

  return {
    ok: false,
    error: 'Cloudflare Worker endpoint is not configured in this build.',
    reply: 'Cloudflare Worker endpoint is not configured.',
    tables: [],
    charts: [],
    proposedActions: [],
    telemetry: {
      tierUsed: 'tier0_local',
      d1Reads: 0,
      kvReads: 0,
      doCalls: 0,
      firestoreReads,
      llmCalls: 0,
      promptTokens: 0,
      outputTokens: 0,
      digestCacheHit: false,
      toolsExecuted: [],
      modelUsed: 'none',
      latencyMs: 0,
    },
  };
}
