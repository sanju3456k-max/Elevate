import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index";

export interface LeaderboardEntryRecord {
  userId: string;
  userName: string;
  userEmail?: string;
  userPhotoUrl?: string;
  score: number;
  totalPoints: number;
  percentage: number;
  timeSpentSeconds: number;
  attemptMode?: "online" | "offline" | "remedial" | string;
  completedAt: string;
  testTitle?: string;
  attemptNumber?: number;
  firstAttemptId?: string;
  isGuest?: boolean;
  batchId?: string;
  wrongQuestionIndices?: number[];
  unattemptedQuestionIndices?: number[];
  flaggedQuestionIndices?: number[];
  userAnswers?: Record<string, unknown>;
  questionsCount?: number;
}

export interface PublicLeaderboardEntry {
  userId: string;
  userName: string;
  userPhotoUrl?: string;
  score: number;
  totalPoints: number;
  percentage: number;
  timeSpentSeconds: number;
  attemptMode: string;
  completedAt: string;
  testTitle: string;
  attemptNumber: number;
  firstAttemptId?: string;
  isGuest?: boolean;
}

export interface PublicLeaderboardSummary {
  canonicalId: string;
  testTitle: string;
  entries: PublicLeaderboardEntry[];
  totalParticipants: number;
  updatedAt: string;
  revisionNumber?: number;
}

function safeParseJson<T>(raw: unknown): T | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeIndices(list: unknown): number[] | undefined {
  if (!Array.isArray(list)) return undefined;
  const clean = list
    .map((x) => Number(x))
    .filter((x) => Number.isInteger(x) && x >= 0 && x <= 2000)
    .slice(0, 500);
  return clean.length > 0 ? clean : undefined;
}

/**
 * Per-test SQLite Durable Object managing first-attempt leaderboards and admin cohort analytics.
 * Ensures atomic INSERT OR IGNORE first-attempt semantics and strips PII from public summaries.
 */
export class TestLeaderboardDO extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;

    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS leaderboard_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS leaderboard_entries (
          user_id TEXT PRIMARY KEY,
          user_name TEXT NOT NULL,
          user_email TEXT NOT NULL DEFAULT '',
          user_photo_url TEXT NOT NULL DEFAULT '',
          score REAL NOT NULL,
          total_points REAL NOT NULL,
          percentage REAL NOT NULL,
          time_spent_seconds INTEGER NOT NULL DEFAULT 0,
          attempt_mode TEXT NOT NULL DEFAULT 'online',
          completed_at TEXT NOT NULL,
          test_title TEXT NOT NULL DEFAULT '',
          attempt_number INTEGER NOT NULL DEFAULT 1,
          first_attempt_id TEXT,
          is_guest INTEGER NOT NULL DEFAULT 0,
          batch_id TEXT NOT NULL DEFAULT '',
          wrong_indices_json TEXT,
          unattempted_indices_json TEXT,
          flagged_indices_json TEXT,
          user_answers_json TEXT,
          questions_count INTEGER,
          created_at_ms INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
          ON leaderboard_entries (score DESC, time_spent_seconds ASC, completed_at ASC);
      `);
      const cols = this.sql.exec<{ name: string }>(`PRAGMA table_info(leaderboard_entries)`).toArray();
      if (!cols.some((c) => c.name === "user_photo_url")) {
        this.sql.exec(`ALTER TABLE leaderboard_entries ADD COLUMN user_photo_url TEXT NOT NULL DEFAULT '';`);
      }
    });
  }

  private getMeta(key: string): string {
    const row = this.sql
      .exec<{ value: string }>("SELECT value FROM leaderboard_meta WHERE key = ? LIMIT 1", key)
      .toArray()[0];
    return row?.value || "";
  }

  private setMeta(key: string, value: string): void {
    if (!value) return;
    this.sql.exec(
      "INSERT INTO leaderboard_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value
    );
  }

  private getTotalCount(): number {
    const row = this.sql
      .exec<{ total: number }>("SELECT COUNT(*) AS total FROM leaderboard_entries")
      .toArray()[0];
    return Number(row?.total || 0);
  }

  private normalizeEntry(input: LeaderboardEntryRecord): LeaderboardEntryRecord | null {
    const userId = String(input.userId || "").trim().slice(0, 160);
    if (!userId) return null;

    const totalPoints = clampNumber(input.totalPoints, 100, 1, 10000);
    const score = clampNumber(input.score, 0, -10000, 10000);
    const percentage = clampNumber(input.percentage, 0, -100, 100);
    const timeSpentSeconds = Math.round(clampNumber(input.timeSpentSeconds, 0, 0, 86400));
    const userName = String(input.userName || "Learner").trim().slice(0, 80) || "Learner";
    const userEmail = String(input.userEmail || "").trim().toLowerCase().slice(0, 254);
    const attemptMode = String(input.attemptMode || "online").trim().slice(0, 32) || "online";
    const completedAt = String(input.completedAt || new Date().toISOString()).trim().slice(0, 64);
    const testTitle = String(input.testTitle || "").trim().slice(0, 200);
    const firstAttemptId = input.firstAttemptId ? String(input.firstAttemptId).trim().slice(0, 128) : undefined;
    const isGuest = Boolean(input.isGuest || userId.startsWith("guest"));
    const batchId = String(input.batchId || "").trim().slice(0, 128);
    const wrongQuestionIndices = sanitizeIndices(input.wrongQuestionIndices);
    const unattemptedQuestionIndices = sanitizeIndices(input.unattemptedQuestionIndices);
    const flaggedQuestionIndices = sanitizeIndices(input.flaggedQuestionIndices);
    const questionsCount =
      typeof input.questionsCount === "number" && Number.isFinite(input.questionsCount)
        ? Math.max(0, Math.min(2000, Math.round(input.questionsCount)))
        : undefined;

    let userAnswers: Record<string, unknown> | undefined;
    if (input.userAnswers && typeof input.userAnswers === "object" && !Array.isArray(input.userAnswers)) {
      const serialized = JSON.stringify(input.userAnswers);
      if (serialized.length <= 64000) {
        userAnswers = input.userAnswers;
      }
    }

    return {
      userId,
      userName,
      userEmail,
      userPhotoUrl: String(input.userPhotoUrl || "").trim().slice(0, 512) || undefined,
      score,
      totalPoints,
      percentage,
      timeSpentSeconds,
      attemptMode,
      completedAt,
      testTitle,
      attemptNumber: 1,
      firstAttemptId,
      isGuest,
      batchId,
      wrongQuestionIndices,
      unattemptedQuestionIndices,
      flaggedQuestionIndices,
      userAnswers,
      questionsCount,
    };
  }

  private insertFirstAttempt(entry: LeaderboardEntryRecord): boolean {
    const nowMs = Date.now();
    const cleanPhoto = String(entry.userPhotoUrl || "").trim().slice(0, 512);
    const cursor = this.sql.exec(
      `INSERT OR IGNORE INTO leaderboard_entries (
        user_id, user_name, user_email, user_photo_url, score, total_points, percentage,
        time_spent_seconds, attempt_mode, completed_at, test_title,
        attempt_number, first_attempt_id, is_guest, batch_id,
        wrong_indices_json, unattempted_indices_json, flagged_indices_json,
        user_answers_json, questions_count, created_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.userId,
      entry.userName,
      entry.userEmail || "",
      cleanPhoto,
      entry.score,
      entry.totalPoints,
      entry.percentage,
      entry.timeSpentSeconds,
      entry.attemptMode || "online",
      entry.completedAt,
      entry.testTitle || "",
      entry.firstAttemptId || null,
      entry.isGuest ? 1 : 0,
      entry.batchId || "",
      entry.wrongQuestionIndices ? JSON.stringify(entry.wrongQuestionIndices) : null,
      entry.unattemptedQuestionIndices ? JSON.stringify(entry.unattemptedQuestionIndices) : null,
      entry.flaggedQuestionIndices ? JSON.stringify(entry.flaggedQuestionIndices) : null,
      entry.userAnswers ? JSON.stringify(entry.userAnswers) : null,
      entry.questionsCount ?? null,
      nowMs
    );

    if (entry.testTitle && !this.getMeta("testTitle")) {
      this.setMeta("testTitle", entry.testTitle);
    }

    if (cursor.rowsWritten > 0) {
      this.setMeta("updatedAt", new Date(nowMs).toISOString());
      return true;
    }

    // Backfill detailed question analytics if an existing entry lacked them (never mutating score/rank).
    if (
      entry.wrongQuestionIndices ||
      entry.unattemptedQuestionIndices ||
      entry.flaggedQuestionIndices ||
      entry.userAnswers
    ) {
      this.sql.exec(
        `UPDATE leaderboard_entries
         SET wrong_indices_json = COALESCE(wrong_indices_json, ?),
             unattempted_indices_json = COALESCE(unattempted_indices_json, ?),
             flagged_indices_json = COALESCE(flagged_indices_json, ?),
             user_answers_json = COALESCE(user_answers_json, ?),
             questions_count = COALESCE(questions_count, ?)
         WHERE user_id = ?`,
        entry.wrongQuestionIndices ? JSON.stringify(entry.wrongQuestionIndices) : null,
        entry.unattemptedQuestionIndices ? JSON.stringify(entry.unattemptedQuestionIndices) : null,
        entry.flaggedQuestionIndices ? JSON.stringify(entry.flaggedQuestionIndices) : null,
        entry.userAnswers ? JSON.stringify(entry.userAnswers) : null,
        entry.questionsCount ?? null,
        entry.userId
      );
    }
    return false;
  }

  async submitEntry(
    canonicalId: string,
    rawEntry: LeaderboardEntryRecord
  ): Promise<{ accepted: boolean; totalParticipants: number; updatedAt: string }> {
    const normalized = this.normalizeEntry(rawEntry);
    if (!normalized) {
      return {
        accepted: false,
        totalParticipants: this.getTotalCount(),
        updatedAt: this.getMeta("updatedAt") || new Date().toISOString(),
      };
    }

    if (canonicalId && !this.getMeta("canonicalId")) {
      this.setMeta("canonicalId", canonicalId);
    }

    const accepted = this.insertFirstAttempt(normalized);
    return {
      accepted,
      totalParticipants: this.getTotalCount(),
      updatedAt: this.getMeta("updatedAt") || new Date().toISOString(),
    };
  }

  async seedEntries(
    canonicalId: string,
    rawEntries: LeaderboardEntryRecord[]
  ): Promise<{ insertedCount: number; totalParticipants: number; updatedAt: string }> {
    if (canonicalId && !this.getMeta("canonicalId")) {
      this.setMeta("canonicalId", canonicalId);
    }
    let insertedCount = 0;
    for (const raw of rawEntries.slice(0, 2000)) {
      const normalized = this.normalizeEntry(raw);
      if (normalized && this.insertFirstAttempt(normalized)) {
        insertedCount++;
      }
    }
    return {
      insertedCount,
      totalParticipants: this.getTotalCount(),
      updatedAt: this.getMeta("updatedAt") || new Date().toISOString(),
    };
  }

  async getPublicSummary(
    canonicalId: string,
    limit = 100
  ): Promise<PublicLeaderboardSummary> {
    const safeLimit = Math.max(1, Math.min(250, Math.round(limit)));
    const rows = this.sql
      .exec<{
        user_id: string;
        user_name: string;
        score: number;
        total_points: number;
        percentage: number;
        time_spent_seconds: number;
        attempt_mode: string;
        completed_at: string;
        test_title: string;
        attempt_number: number;
        first_attempt_id: string | null;
        is_guest: number;
      }>(
        `SELECT user_id, user_name, user_photo_url, score, total_points, percentage,
                time_spent_seconds, attempt_mode, completed_at, test_title,
                attempt_number, first_attempt_id, is_guest
         FROM leaderboard_entries
         ORDER BY score DESC, time_spent_seconds ASC, completed_at ASC
         LIMIT ?`,
        safeLimit
      )
      .toArray();

    const entries: PublicLeaderboardEntry[] = rows.map((row: any) => ({
      userId: row.user_id,
      userName: row.user_name,
      userPhotoUrl: row.user_photo_url || undefined,
      score: row.score,
      totalPoints: row.total_points,
      percentage: row.percentage,
      timeSpentSeconds: row.time_spent_seconds,
      attemptMode: row.attempt_mode,
      completedAt: row.completed_at,
      testTitle: row.test_title,
      attemptNumber: row.attempt_number || 1,
      firstAttemptId: row.first_attempt_id || undefined,
      isGuest: row.is_guest === 1 ? true : undefined,
    }));

    return {
      canonicalId: this.getMeta("canonicalId") || canonicalId,
      testTitle: this.getMeta("testTitle") || entries[0]?.testTitle || "",
      entries,
      totalParticipants: this.getTotalCount(),
      updatedAt: this.getMeta("updatedAt") || new Date().toISOString(),
      revisionNumber: Number(this.getMeta("revisionNumber") || 1) || 1,
    };
  }

  async getAdminCohort(
    canonicalId: string,
    includeGuests = true,
    batchIdFilter?: string
  ): Promise<{
    canonicalId: string;
    testTitle: string;
    entries: LeaderboardEntryRecord[];
    totalParticipants: number;
    updatedAt: string;
  }> {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!includeGuests) {
      clauses.push("is_guest = 0 AND user_id NOT LIKE 'guest%'");
    }
    if (batchIdFilter) {
      clauses.push("batch_id = ?");
      params.push(batchIdFilter);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.sql
      .exec<{
        user_id: string;
        user_name: string;
        user_email: string;
        score: number;
        total_points: number;
        percentage: number;
        time_spent_seconds: number;
        attempt_mode: string;
        completed_at: string;
        test_title: string;
        attempt_number: number;
        first_attempt_id: string | null;
        is_guest: number;
        batch_id: string;
        wrong_indices_json: string | null;
        unattempted_indices_json: string | null;
        flagged_indices_json: string | null;
        user_answers_json: string | null;
        questions_count: number | null;
      }>(
        `SELECT * FROM leaderboard_entries ${whereSql}
         ORDER BY score DESC, time_spent_seconds ASC, completed_at ASC`,
        ...params
      )
      .toArray();

    const entries: LeaderboardEntryRecord[] = rows.map((row) => ({
      userId: row.user_id,
      userName: row.user_name,
      userEmail: row.user_email || "",
      score: row.score,
      totalPoints: row.total_points,
      percentage: row.percentage,
      timeSpentSeconds: row.time_spent_seconds,
      attemptMode: row.attempt_mode,
      completedAt: row.completed_at,
      testTitle: row.test_title,
      attemptNumber: row.attempt_number || 1,
      firstAttemptId: row.first_attempt_id || undefined,
      isGuest: row.is_guest === 1 ? true : undefined,
      batchId: row.batch_id || undefined,
      wrongQuestionIndices: safeParseJson<number[]>(row.wrong_indices_json),
      unattemptedQuestionIndices: safeParseJson<number[]>(row.unattempted_indices_json),
      flaggedQuestionIndices: safeParseJson<number[]>(row.flagged_indices_json),
      userAnswers: safeParseJson<Record<string, unknown>>(row.user_answers_json),
      questionsCount: typeof row.questions_count === "number" ? row.questions_count : undefined,
    }));

    return {
      canonicalId: this.getMeta("canonicalId") || canonicalId,
      testTitle: this.getMeta("testTitle") || entries[0]?.testTitle || "",
      entries,
      totalParticipants: entries.length,
      updatedAt: this.getMeta("updatedAt") || new Date().toISOString(),
    };
  }

  async purgeGuestEntries(): Promise<{ deletedCount: number; totalParticipants: number }> {
    const cursor = this.sql.exec(
      `DELETE FROM leaderboard_entries
       WHERE is_guest = 1
          OR user_id LIKE 'guest%'
          OR user_name LIKE '%(Guest)%'`
    );
    this.setMeta("updatedAt", new Date().toISOString());
    return {
      deletedCount: cursor.rowsWritten,
      totalParticipants: this.getTotalCount(),
    };
  }

  async deleteEntry(userId: string): Promise<{ deletedCount: number; totalParticipants: number }> {
    const cleanUid = String(userId || "").trim();
    if (!cleanUid) {
      return { deletedCount: 0, totalParticipants: this.getTotalCount() };
    }
    const cursor = this.sql.exec("DELETE FROM leaderboard_entries WHERE user_id = ?", cleanUid);
    if (cursor.rowsWritten > 0) {
      this.setMeta("updatedAt", new Date().toISOString());
    }
    return {
      deletedCount: cursor.rowsWritten,
      totalParticipants: this.getTotalCount(),
    };
  }

  async regradeEntries(
    questions: Array<{
      id?: string;
      correctAnswer?: number;
      correctAnswers?: number[];
      marks?: number;
      positiveMarks?: number;
      negativeMarks?: number;
      graceMode?: "none" | "all" | "attempted";
      graceMarks?: number;
      isDropped?: boolean;
    }>,
    revisionNumber = 1
  ): Promise<{ regradedCount: number; revisionNumber: number; totalParticipants: number }> {
    if (!Array.isArray(questions) || questions.length === 0) {
      return { regradedCount: 0, revisionNumber, totalParticipants: this.getTotalCount() };
    }

    const rows = this.sql
      .exec<{ user_id: string; user_answers_json: string | null }>(
        `SELECT user_id, user_answers_json FROM leaderboard_entries`
      )
      .toArray();

    let regradedCount = 0;
    for (const row of rows) {
      const userAnswers = safeParseJson<Record<string, unknown>>(row.user_answers_json) || {};
      let totalScore = 0;
      let totalPoints = 0;
      const wrongIndices: number[] = [];
      const unattemptedIndices: number[] = [];

      questions.forEach((q, idx) => {
        const qId = q.id || `q_${idx + 1}`;
        const posMarks =
          typeof q.marks === "number"
            ? Number(q.marks)
            : typeof q.positiveMarks === "number"
              ? Number(q.positiveMarks)
              : 4;
        const negMarks = typeof q.negativeMarks === "number" ? Number(q.negativeMarks) : 1;

        const rawAns = userAnswers[qId] ?? userAnswers[String(idx)];
        const ansStr = rawAns !== undefined && rawAns !== null ? String(rawAns).trim() : "";
        const isAttempted = ansStr !== "";

        const graceMode = q.isDropped ? "all" : q.graceMode || "none";
        const customGrace =
          typeof q.graceMarks === "number" && Number.isFinite(q.graceMarks) ? q.graceMarks : posMarks;

        totalPoints += posMarks;

        if (graceMode === "all" || (graceMode === "attempted" && isAttempted)) {
          totalScore += customGrace;
          return;
        }

        if (!isAttempted) {
          unattemptedIndices.push(idx);
          return;
        }

        const ansNum = Number(ansStr);
        const letterIdx = ["A", "B", "C", "D"].indexOf(ansStr.toUpperCase());
        const chosenIdx = Number.isFinite(ansNum) && ansStr !== "" ? ansNum : letterIdx;
        const validAnswers =
          Array.isArray(q.correctAnswers) && q.correctAnswers.length > 0
            ? q.correctAnswers
            : [Number(q.correctAnswer ?? 0)];
        const isRight = validAnswers.includes(chosenIdx) || String(q.correctAnswer) === ansStr;

        if (isRight) {
          totalScore += posMarks;
        } else {
          totalScore -= negMarks;
          wrongIndices.push(idx);
        }
      });

      const pct = totalPoints > 0 ? Math.max(0, Math.round((totalScore / totalPoints) * 100)) : 0;
      this.sql.exec(
        `UPDATE leaderboard_entries
         SET score = ?, total_points = ?, percentage = ?, wrong_indices_json = ?, unattempted_indices_json = ?
         WHERE user_id = ?`,
        totalScore,
        totalPoints,
        pct,
        wrongIndices.length > 0 ? JSON.stringify(wrongIndices) : null,
        unattemptedIndices.length > 0 ? JSON.stringify(unattemptedIndices) : null,
        row.user_id
      );
      regradedCount += 1;
    }

    const cleanRev = Math.max(1, Math.floor(Number(revisionNumber) || 1));
    this.setMeta("revisionNumber", String(cleanRev));
    this.setMeta("updatedAt", new Date().toISOString());

    return {
      regradedCount,
      revisionNumber: cleanRev,
      totalParticipants: this.getTotalCount(),
    };
  }

  /**
   * Wipe all entries and metadata from this Durable Object's SQLite store.
   */
  async clearAllEntries(): Promise<{ deletedCount: number; totalParticipants: number }> {
    const prevCount = this.getTotalCount();
    this.sql.exec(`DELETE FROM leaderboard_entries`);
    this.sql.exec(`DELETE FROM leaderboard_meta`);
    this.setMeta("updatedAt", new Date().toISOString());
    return {
      deletedCount: prevCount,
      totalParticipants: 0,
    };
  }
}
