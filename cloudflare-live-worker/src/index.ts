import { DurableObject } from "cloudflare:workers";
import {
  buildCorsHeaders,
  extractBearerToken,
  isOriginAllowed,
  resolveUserRole,
  verifyFirebaseToken,
  type VerifiedFirebaseUser,
} from "./auth";
import { TestLeaderboardDO, type LeaderboardEntryRecord } from "./leaderboardDo";
import { isAuthorizedWorkspaceAdmin, setFirestoreEmulatorOrigin } from "./workspaceAuth";
import {
  parseServiceAccount,
  subscribeTokenToTopics,
  sendFcmTopicNotification,
} from "./pushService";
import {
  listMasterDirectives,
  listStudentDirectives,
  loadRemedialPoolSnapshotFromD1,
  filterRemedialPoolForStudent,
  upsertDirective,
  patchDirective,
  deleteDirective,
  purgeDirectives,
  upsertEnrollment,
  seedEnrollments,
  revokeEnrollment,
  getEnrollmentsForUser,
  listEnrollmentsForAdmin,
  type RemedialPoolSnapshot,
  type StoredDirectivePayload,
  type StoredEnrollmentRecord,
} from "./d1Service";
import {
  getBatchManifestFromD1,
  upsertBatchManifestToD1,
  getCatalogTestFromD1,
  upsertCatalogTestToD1,
  deleteCatalogTestFromD1,
  getStorefrontOverrideFromD1,
  upsertStorefrontOverrideToD1,
  getAnnouncementsFromD1,
  upsertAnnouncementsToD1,
  getAnnouncementManifestFromD1,
  upsertAnnouncementManifestToD1,
  getAnnouncementBucketFromD1,
  upsertAnnouncementBucketToD1,
  type AnnouncementBucketMeta,
  getPublicConfigFromD1,
  upsertPublicConfigToD1,
  getBatchCurriculumFromD1,
  hydrateBatchCurriculumFromFirestoreToD1,
  isBatchGuestPassAllowedInWorker,
  upsertBatchCurriculumToD1,
  upsertBatchDirectoryToD1,
  listBatchManifestSummariesFromD1,
} from "./catalogD1Service";
import {
  CATALOG_KV_KEYS,
  serveKvBackedJson,
  kvGetJson,
  kvPutJson,
  kvDeleteKey,
  getPublishedCatalogFromKv,
  upsertPublishedCatalogEntryToKv,
  seedPublishedCatalogToKv,
  deletePublishedCatalogEntryFromKv,
  getBatchManifestFromKv,
  putBatchManifestToKv,
  type KvStoredManifestRecord,
} from "./kvCatalogService";
import {
  claimD1BridgeNonce,
  encryptAndSignBridgePayload,
  listRecentAppsScriptAudits,
  recordAppsScriptAudit,
  verifyAndDecryptBridgeEnvelope,
} from "./appsScriptBridge";
import {
  getOrBuildWorkspaceDigest,
  invalidateElevateAiDigest,
  runElevateAiQuery,
} from "./elevateAiService";

export { TestLeaderboardDO };

export interface Env {
  LIVE_DIRECTORY: DurableObjectNamespace<LiveDirectoryDO>;
  LIVE_ROOM: DurableObjectNamespace<LiveRoomDO>;
  TEST_LEADERBOARD: DurableObjectNamespace<TestLeaderboardDO>;
  ELEVATE_DB: D1Database;
  ELEVATE_CATALOG_KV?: KVNamespace;
  FIREBASE_PROJECT_ID?: string;
  ALLOWED_ORIGINS?: string;
  ADMIN_EMAILS?: string;
  YOUTUBE_API_KEY?: string;
  APPS_SCRIPT_HMAC_SECRET?: string;
  APPS_SCRIPT_ENC_KEY?: string;
  APPS_SCRIPT_WEBHOOK_URL?: string;
  GEMINI_API_KEY?: string;
  ALLOW_EMULATOR_AUTH?: string;
  FIRESTORE_EMULATOR_ORIGIN?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  FIREBASE_WEB_VAPID_KEY?: string;
}

export interface LiveSessionRecord {
  id: string;
  instituteId: string;
  title: string;
  description: string;
  instructorName: string;
  batchIds: string[];
  encryptedVideoId: string;
  rawVideoId?: string;
  thumbnailUrl: string;
  startedAt: string;
  isLive: boolean;
  ytChatSyncStatus: "no_api_key";
  autoSaveAsLecture?: boolean;
  targetChapterIds?: Record<string, string>;
}

export interface LiveChatMessageRecord {
  id: string;
  clientMsgId?: string;
  liveClassId: string;
  senderId?: string;
  senderName: string;
  senderRole: "admin" | "student";
  isGuest?: boolean;
  message: string;
  timestamp: string;
  source: "app";
}

const OBFUSCATION_SALT = "EDUPULSE_SECURE_TOKEN_v1";
const LIVE_AES_KEY_SEED = "EDUPULSE_LIVE_AES256_KEY_v2";
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

let cachedAesKeyPromise: Promise<CryptoKey> | null = null;
function getLiveAesKey(): Promise<CryptoKey> {
  if (!cachedAesKeyPromise) {
    cachedAesKeyPromise = (async () => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(LIVE_AES_KEY_SEED));
      return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    })();
  }
  return cachedAesKeyPromise;
}

async function encryptLiveVideoPayload(plainText: string): Promise<string> {
  const key = await getLiveAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plainText)
  );
  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(iv.length + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, iv.length);
  let binary = "";
  for (let i = 0; i < combined.length; i++) {
    binary += String.fromCharCode(combined[i]);
  }
  return `enc_v2:${btoa(binary)}`;
}

async function decryptLiveVideoPayload(token: string): Promise<string> {
  const trimmed = String(token || "").trim();
  if (!trimmed.startsWith("enc_v2:")) return trimmed;
  try {
    const binary = atob(trimmed.slice(7));
    const combined = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      combined[i] = binary.charCodeAt(i);
    }
    if (combined.length <= 12) return "";
    const iv = combined.slice(0, 12);
    const ciphertext = combined.slice(12);
    const key = await getLiveAesKey();
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return new TextDecoder().decode(plainBuf);
  } catch {
    return "";
  }
}

function sanitizeSession(session: LiveSessionRecord): Omit<LiveSessionRecord, "rawVideoId"> {
  const { rawVideoId: _omit, ...publicSession } = session;
  if (publicSession.thumbnailUrl && publicSession.thumbnailUrl.includes("i.ytimg.com")) {
    publicSession.thumbnailUrl = `/api/live/${encodeURIComponent(publicSession.id)}/thumbnail?instituteId=${encodeURIComponent(publicSession.instituteId || "elevate")}`;
  }
  return publicSession;
}
const MAX_ROOM_MESSAGES = 200;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,X-YouTube-Api-Key",
};

function jsonResponse(body: unknown, status = 200, corsHeaders: Record<string, string> = CORS_HEADERS): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders,
    },
  });
}

async function serveEdgeCachedJson(
  cacheKeyUrl: string,
  maxAgeSeconds: number,
  corsHeaders: Record<string, string>,
  loader: () => Promise<unknown | null>
): Promise<Response> {
  const edgeCache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(cacheKeyUrl, { method: "GET" });
  const cached = await edgeCache.match(cacheKey);
  if (cached) {
    const hitHeaders = new Headers(cached.headers);
    Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
    return new Response(cached.body, { status: cached.status, headers: hitHeaders });
  }
  const data = await loader();
  if (data === null) {
    return jsonResponse({ error: "Not found" }, 404, corsHeaders);
  }
  const res = new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": `public, max-age=${maxAgeSeconds}`,
      ...corsHeaders,
    },
  });
  await edgeCache.put(cacheKey, res.clone());
  return res;
}

function extractYouTubeId(urlOrId: string): string | null {
  if (!urlOrId) return null;
  const trimmed = String(urlOrId).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  const directIdWithParams = trimmed.match(/^([a-zA-Z0-9_-]{11})(?:[?&#].*)?$/);
  if (directIdWithParams && directIdWithParams[1]) return directIdWithParams[1];

  const regExp =
    /(?:youtube\.com\/(?:[^/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|live|shorts)\/|\S*?[?&]v=)|youtu\.be\/|i\.ytimg\.com\/vi\/)([a-zA-Z0-9_-]{11})/;
  const match = trimmed.match(regExp);
  return match && match[1] ? match[1] : null;
}

function obfuscateVideoKey(rawId: string): string {
  const encoded = encodeURIComponent(rawId);
  let output = "";
  for (let i = 0; i < encoded.length; i++) {
    const charCode = encoded.charCodeAt(i) ^ OBFUSCATION_SALT.charCodeAt(i % OBFUSCATION_SALT.length);
    output += String.fromCharCode(charCode);
  }
  const bytes = new Uint8Array(output.length);
  for (let i = 0; i < output.length; i++) {
    bytes[i] = output.charCodeAt(i) & 0xff;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function deobfuscateVideoKey(encryptedKey: string): string {
  const trimmed = String(encryptedKey || "").trim();
  if (!trimmed) return "";
  const direct = extractYouTubeId(trimmed);
  if (direct) return direct;
  try {
    const decoded = atob(trimmed);
    let xorStr = "";
    for (let i = 0; i < decoded.length; i++) {
      const charCode = decoded.charCodeAt(i) ^ OBFUSCATION_SALT.charCodeAt(i % OBFUSCATION_SALT.length);
      xorStr += String.fromCharCode(charCode);
    }
    const uriDecoded = decodeURIComponent(xorStr);
    const id = extractYouTubeId(uriDecoded);
    if (id) return id;
    const plain = extractYouTubeId(decoded);
    return plain || "";
  } catch {
    return "";
  }
}

function extractYouTubePlaylistId(input: string): string | null {
  const trimmed = String(input || "").trim();
  if (!trimmed) return null;
  if (/^(PL|UU|FL|RD|OL)[a-zA-Z0-9_-]{10,64}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/[?&]list=([a-zA-Z0-9_-]{10,64})/);
  return match && match[1] ? match[1] : null;
}

function parseIsoDurationSeconds(iso: string | undefined | null): number {
  if (!iso || typeof iso !== "string") return 0;
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!match) return 0;
  const h = Number(match[1] || 0);
  const m = Number(match[2] || 0);
  const s = Number(match[3] || 0);
  return h * 3600 + m * 60 + s;
}

interface YouTubeVideoDetailItem {
  videoId: string;
  title: string;
  channelTitle: string;
  channelId: string;
  durationSeconds: number;
  liveBroadcastContent: "live" | "upcoming" | "none";
  publishedAt: string;
  scheduledStartTime?: string;
  actualStartTime?: string;
}

async function fetchYouTubeVideoDetailsMap(
  videoIds: string[],
  apiKey: string
): Promise<Map<string, YouTubeVideoDetailItem>> {
  const map = new Map<string, YouTubeVideoDetailItem>();
  const cleanIds = Array.from(new Set(videoIds.filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)))).slice(0, 50);
  if (cleanIds.length === 0 || !apiKey) return map;
  const endpoint =
    `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,liveStreamingDetails` +
    `&id=${encodeURIComponent(cleanIds.join(","))}&key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint).catch(() => null);
  if (!res || !res.ok) return map;
  const data = (await res.json().catch(() => null)) as { items?: any[] } | null;
  for (const item of data?.items || []) {
    const vid = String(item?.id || "");
    if (!vid) continue;
    const snip = item?.snippet || {};
    const live = item?.liveStreamingDetails || {};
    const broadcastRaw = String(snip.liveBroadcastContent || "none").toLowerCase();
    const liveBroadcastContent: "live" | "upcoming" | "none" =
      broadcastRaw === "live" || broadcastRaw === "upcoming" ? broadcastRaw : "none";
    map.set(vid, {
      videoId: vid,
      title: String(snip.title || ""),
      channelTitle: String(snip.channelTitle || ""),
      channelId: String(snip.channelId || ""),
      durationSeconds: parseIsoDurationSeconds(item?.contentDetails?.duration),
      liveBroadcastContent,
      publishedAt: String(snip.publishedAt || ""),
      scheduledStartTime: live.scheduledStartTime ? String(live.scheduledStartTime) : undefined,
      actualStartTime: live.actualStartTime ? String(live.actualStartTime) : undefined,
    });
  }
  return map;
}

/**
 * Per-institute directory of active live classes + global live-start/end WebSocket listeners.
 */
export class LiveDirectoryDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.delete("sessions");
  }

  private async readSessions(): Promise<LiveSessionRecord[]> {
    const raw = (await this.ctx.storage.get<LiveSessionRecord[]>("sessions")) || [];
    const cutoff = Date.now() - SIX_HOURS_MS;
    return raw.filter((s) => Date.parse(s.startedAt) >= cutoff);
  }

  async addSession(session: LiveSessionRecord): Promise<void> {
    const list = await this.readSessions();
    const next = [session, ...list.filter((s) => s.id !== session.id)];
    await this.ctx.storage.put("sessions", next);
    await this.ctx.storage.setAlarm(Date.now() + SIX_HOURS_MS);
    this.broadcast({ type: "live_class_started", liveClass: sanitizeSession(session) });
  }

  async removeSession(liveClassId: string): Promise<boolean> {
    const list = await this.readSessions();
    const next = list.filter((s) => s.id !== liveClassId);
    if (next.length === list.length) return false;
    await this.ctx.storage.put("sessions", next);
    this.broadcast({ type: "live_class_ended", liveClassId });
    return true;
  }

  async listActive(role: string, enrolledBatchIds: string[]): Promise<LiveSessionRecord[]> {
    const list = await this.readSessions();
    return list.filter(
      (s) => s.isLive && (role === "admin" || s.batchIds.some((bid) => enrolledBatchIds.includes(bid)))
    );
  }

  private broadcast(payload: unknown): void {
    const msg = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {}
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    const url = new URL(request.url);
    if (url.pathname === "/add" && request.method === "POST") {
      const session = (await request.json()) as LiveSessionRecord;
      await this.addSession(session);
      return jsonResponse({ ok: true });
    }
    if (url.pathname === "/remove" && request.method === "POST") {
      const { liveClassId } = (await request.json()) as { liveClassId: string };
      const removed = await this.removeSession(liveClassId);
      return jsonResponse({ removed });
    }
    if (url.pathname === "/list" && request.method === "GET") {
      const role = url.searchParams.get("role") || "student";
      const batchIdsParam = url.searchParams.get("batchIds") || "";
      const enrolledBatchIds = batchIdsParam ? batchIdsParam.split(",").filter(Boolean) : [];
      const allSessions = await this.readSessions();
      const hasAnyActive = allSessions.some((s) => s.isLive);
      const filtered = allSessions.filter(
        (s) => s.isLive && (role === "admin" || s.batchIds.some((bid) => enrolledBatchIds.includes(bid)))
      );
      return jsonResponse({ liveClasses: filtered.map(sanitizeSession), hasAnyActive });
    }
    if (url.pathname === "/raw-video" && request.method === "GET") {
      const liveClassId = url.searchParams.get("liveClassId") || "";
      const list = await this.readSessions();
      const found = list.find((s) => s.id === liveClassId);
      const fallbackId = found?.thumbnailUrl ? extractYouTubeId(found.thumbnailUrl) : null;
      return jsonResponse({ rawVideoId: found?.rawVideoId || fallbackId || null });
    }
    return jsonResponse({ ok: true });
  }

  async webSocketMessage(_ws: WebSocket, _message: string | ArrayBuffer): Promise<void> {
    // Global directory sockets only receive broadcast notifications
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {}
  }
}

/**
 * Per-class chat room Durable Object with WebSocket Hibernation API.
 * Handles 3,000-4,000+ concurrent students per class with $0 outgoing broadcast fees.
 */
export class LiveRoomDO extends DurableObject<Env> {
  private senderRateWindow = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private isStudentRateLimited(senderId?: string, senderRole?: string): boolean {
    if (senderRole === "admin" || !senderId) return false;
    const now = Date.now();
    const windowMs = 10_000;
    const maxPerWindow = 5;
    const timestamps = (this.senderRateWindow.get(senderId) || []).filter((t) => now - t < windowMs);
    if (timestamps.length >= maxPerWindow) {
      this.senderRateWindow.set(senderId, timestamps);
      return true;
    }
    timestamps.push(now);
    this.senderRateWindow.set(senderId, timestamps);
    if (this.senderRateWindow.size > 1000) {
      for (const [k, v] of this.senderRateWindow.entries()) {
        if (v.length === 0 || now - v[v.length - 1] >= windowMs) {
          this.senderRateWindow.delete(k);
        }
      }
    }
    return false;
  }

  async alarm(): Promise<void> {
    await this.flushArchiveToD1(true);
    await this.ctx.storage.delete("messages");
    await this.ctx.storage.delete("archiveBuffer");
    await this.ctx.storage.delete("archiveState");
    await this.ctx.storage.delete("roomMeta");
    await this.ctx.storage.delete("pinnedMessage");
    await this.ctx.storage.delete("isChatMuted");
  }

  private async ensureRoomMeta(
    liveClassId?: string,
    instituteId?: string,
    startedAtMs?: number
  ): Promise<{ liveClassId: string; instituteId: string; startedAtMs: number }> {
    const existing = await this.ctx.storage.get<{
      liveClassId: string;
      instituteId: string;
      startedAtMs: number;
    }>("roomMeta");
    const resolved = {
      liveClassId: liveClassId || existing?.liveClassId || "",
      instituteId: instituteId || existing?.instituteId || "elevate",
      startedAtMs:
        typeof startedAtMs === "number" && Number.isFinite(startedAtMs)
          ? startedAtMs
          : existing?.startedAtMs || Date.now(),
    };
    if (!existing || (liveClassId && existing.liveClassId !== liveClassId) || (startedAtMs && !existing.startedAtMs)) {
      await this.ctx.storage.put("roomMeta", resolved);
    }
    return resolved;
  }

  private async flushArchiveToD1(
    isFinal: boolean,
    liveClassIdOverride?: string,
    instituteIdOverride?: string
  ): Promise<void> {
    if (!this.env.ELEVATE_DB) return;
    const meta = await this.ensureRoomMeta(liveClassIdOverride, instituteIdOverride);
    if (!meta.liveClassId) return;

    const buffer =
      (await this.ctx.storage.get<(LiveChatMessageRecord & { offsetSeconds?: number })[]>("archiveBuffer")) || [];
    const state =
      (await this.ctx.storage.get<{ nextChunkIndex: number; totalCount: number }>("archiveState")) || {
        nextChunkIndex: 0,
        totalCount: 0,
      };

    if (buffer.length === 0 && (!isFinal || state.totalCount === 0)) {
      return;
    }

    const now = Date.now();
    let nextChunkIndex = state.nextChunkIndex;
    let totalCount = state.totalCount;

    try {
      if (buffer.length > 0) {
        // Chunk in 500-message rows (~80-120 KB each) so D1 never hits SQLite row-size limits even at 20k+ messages
        const CHUNK_SIZE = 500;
        for (let i = 0; i < buffer.length; i += CHUNK_SIZE) {
          const slice = buffer.slice(i, i + CHUNK_SIZE);
          await this.env.ELEVATE_DB.prepare(
            `INSERT INTO live_chat_archive_chunks (live_class_id, chunk_index, messages_json)
             VALUES (?, ?, ?)
             ON CONFLICT(live_class_id, chunk_index) DO UPDATE SET messages_json = excluded.messages_json`
          )
            .bind(meta.liveClassId, nextChunkIndex, JSON.stringify(slice))
            .run();
          nextChunkIndex += 1;
          totalCount += slice.length;
        }
        await this.ctx.storage.put("archiveBuffer", []);
        await this.ctx.storage.put("archiveState", { nextChunkIndex, totalCount });
      }

      if (totalCount > 0) {
        await this.env.ELEVATE_DB.prepare(
          `INSERT INTO live_chat_archives (live_class_id, institute_id, started_at, ended_at, message_count, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(live_class_id) DO UPDATE SET
             ended_at = excluded.ended_at,
             message_count = excluded.message_count,
             updated_at = excluded.updated_at`
        )
          .bind(meta.liveClassId, meta.instituteId, meta.startedAtMs, isFinal ? now : 0, totalCount, now)
          .run();
      }
    } catch (err) {
      console.error("[LiveRoomDO] Failed to flush chat archive to D1:", err);
    }
  }

  async getMessages(): Promise<LiveChatMessageRecord[]> {
    return (await this.ctx.storage.get<LiveChatMessageRecord[]>("messages")) || [];
  }

  async getPinnedMessage(): Promise<LiveChatMessageRecord | null> {
    return (await this.ctx.storage.get<LiveChatMessageRecord | null>("pinnedMessage")) || null;
  }

  async getIsChatMuted(): Promise<boolean> {
    return Boolean(await this.ctx.storage.get<boolean>("isChatMuted"));
  }

  async appendMessage(msg: LiveChatMessageRecord): Promise<LiveChatMessageRecord> {
    const list = await this.getMessages();
    if (list.some((m) => m.id === msg.id)) return msg;

    const meta = await this.ensureRoomMeta(msg.liveClassId);
    const msgMs = Date.parse(msg.timestamp) || Date.now();
    const offsetSeconds = Math.max(0, Math.floor((msgMs - meta.startedAtMs) / 1000));
    const enrichedMsg: LiveChatMessageRecord & { offsetSeconds: number } = {
      ...msg,
      offsetSeconds,
    };

    const next = [...list, enrichedMsg].slice(-MAX_ROOM_MESSAGES);
    await this.ctx.storage.put("messages", next);
    await this.ctx.storage.setAlarm(Date.now() + SIX_HOURS_MS);
    this.broadcast({ type: "chat_message", message: enrichedMsg });

    if (!msg.id.startsWith("sys_")) {
      const archiveBuffer =
        (await this.ctx.storage.get<(LiveChatMessageRecord & { offsetSeconds: number })[]>("archiveBuffer")) || [];
      archiveBuffer.push(enrichedMsg);
      await this.ctx.storage.put("archiveBuffer", archiveBuffer);
      if (archiveBuffer.length >= 500) {
        await this.flushArchiveToD1(false);
      }
    }

    return enrichedMsg;
  }

  async deleteMessage(messageId: string, requesterId?: string, requesterRole?: string): Promise<boolean> {
    const list = await this.getMessages();
    const target = list.find((m) => m.id === messageId);
    if (!target) return false;
    const isAdmin = requesterRole === "admin";
    const isOwner = Boolean(requesterId && target.senderId && target.senderId === requesterId);
    if (!isAdmin && !isOwner) return false;

    const next = list.filter((m) => m.id !== messageId);
    await this.ctx.storage.put("messages", next);
    const archiveBuffer =
      (await this.ctx.storage.get<(LiveChatMessageRecord & { offsetSeconds?: number })[]>("archiveBuffer")) || [];
    if (archiveBuffer.some((m) => m.id === messageId)) {
      await this.ctx.storage.put(
        "archiveBuffer",
        archiveBuffer.filter((m) => m.id !== messageId)
      );
    }
    this.broadcast({ type: "chat_message_deleted", messageId });
    return true;
  }

  async endRoom(liveClassId: string, instituteId?: string): Promise<void> {
    await this.flushArchiveToD1(true, liveClassId, instituteId);
    this.broadcast({ type: "live_class_ended", liveClassId });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, "Live class ended");
      } catch {}
    }
    await this.ctx.storage.delete("messages");
    await this.ctx.storage.delete("archiveBuffer");
    await this.ctx.storage.delete("archiveState");
    await this.ctx.storage.delete("roomMeta");
    await this.ctx.storage.delete("pinnedMessage");
    await this.ctx.storage.delete("isChatMuted");
  }

  private broadcast(payload: unknown): void {
    const data = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(data);
      } catch {}
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      const verifiedUid = request.headers.get("x-verified-uid") || undefined;
      const verifiedName = request.headers.get("x-verified-name") || "Student";
      const verifiedRole = request.headers.get("x-verified-role") === "admin" ? "admin" : "student";
      server.serializeAttachment({
        lastSentMs: 0,
        uid: verifiedUid,
        name: verifiedName,
        role: verifiedRole,
      });
      const [history, pinnedMessage, isChatMuted] = await Promise.all([
        this.getMessages(),
        this.getPinnedMessage(),
        this.getIsChatMuted(),
      ]);
      try {
        server.send(JSON.stringify({ type: "chat_history", messages: history, pinnedMessage, isChatMuted }));
      } catch {}
      return new Response(null, { status: 101, webSocket: client });
    }
    const url = new URL(request.url);
    if (url.pathname === "/messages" && request.method === "GET") {
      const [messages, pinnedMessage, isChatMuted] = await Promise.all([
        this.getMessages(),
        this.getPinnedMessage(),
        this.getIsChatMuted(),
      ]);
      return jsonResponse({ messages, pinnedMessage, isChatMuted });
    }
    if (url.pathname === "/append" && request.method === "POST") {
      const msg = (await request.json()) as LiveChatMessageRecord;
      if (this.isStudentRateLimited(msg.senderId, msg.senderRole)) {
        return jsonResponse({ error: "Slow down! Too many messages sent." }, 429);
      }
      const saved = await this.appendMessage(msg);
      return jsonResponse({ message: saved }, 201);
    }
    if (url.pathname === "/delete" && request.method === "POST") {
      const { messageId, senderId, senderRole } = (await request.json()) as {
        messageId: string;
        senderId?: string;
        senderRole?: string;
      };
      const deleted = await this.deleteMessage(messageId, senderId, senderRole);
      return jsonResponse({ ok: deleted, messageId }, deleted ? 200 : 403);
    }
    if (url.pathname === "/init" && request.method === "POST") {
      const { liveClassId, instituteId, startedAtMs } = (await request.json()) as {
        liveClassId?: string;
        instituteId?: string;
        startedAtMs?: number;
      };
      await this.ensureRoomMeta(liveClassId, instituteId, startedAtMs);
      return jsonResponse({ ok: true });
    }
    if (url.pathname === "/end" && request.method === "POST") {
      const { liveClassId, instituteId } = (await request.json()) as {
        liveClassId: string;
        instituteId?: string;
      };
      await this.endRoom(liveClassId, instituteId);
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ ok: true });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    try {
      const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
      const data = JSON.parse(text);

      if (data?.type === "subscribe") {
        const [history, pinnedMessage, isChatMuted] = await Promise.all([
          this.getMessages(),
          this.getPinnedMessage(),
          this.getIsChatMuted(),
        ]);
        ws.send(JSON.stringify({ type: "chat_history", messages: history, pinnedMessage, isChatMuted }));
        return;
      }

      if (data?.type === "pin_message" && data?.liveClassId) {
        const att = (ws.deserializeAttachment() as { role?: "admin" | "student" } | null) || {};
        if (att.role !== "admin") return;
        const msg = (data.message as LiveChatMessageRecord | null) || null;
        await this.ctx.storage.put("pinnedMessage", msg);
        this.broadcast({ type: "chat_pinned", message: msg });
        return;
      }

      if (data?.type === "unpin_message" && data?.liveClassId) {
        const att = (ws.deserializeAttachment() as { role?: "admin" | "student" } | null) || {};
        if (att.role !== "admin") return;
        await this.ctx.storage.delete("pinnedMessage");
        this.broadcast({ type: "chat_unpinned" });
        return;
      }

      if (data?.type === "set_chat_muted" && data?.liveClassId) {
        const att = (ws.deserializeAttachment() as { role?: "admin" | "student" } | null) || {};
        if (att.role !== "admin") return;
        const muted = Boolean(data.muted);
        await this.ctx.storage.put("isChatMuted", muted);
        this.broadcast({ type: "chat_mute_state", muted });
        return;
      }

      if (data?.type === "chat_message" && data?.message && data?.liveClassId) {
        const att =
          (ws.deserializeAttachment() as {
            lastSentMs?: number;
            uid?: string;
            name?: string;
            role?: "admin" | "student";
          } | null) || {};
        if (!att.uid) return; // Reject unauthenticated sockets
        const senderRole: "admin" | "student" = att.role === "admin" ? "admin" : "student";
        if (senderRole !== "admin" && (await this.getIsChatMuted())) {
          return;
        }
        const now = Date.now();
        // Per-socket anti-flood throttle (900ms) + per-UID 10s sliding window for 4,000-student rooms
        if (att.lastSentMs && now - att.lastSentMs < 900 && senderRole !== "admin") {
          return;
        }
        if (this.isStudentRateLimited(att.uid, senderRole)) {
          return;
        }
        ws.serializeAttachment({ ...att, lastSentMs: now });

        const cleanMsg = String(data.message).trim().slice(0, 500);
        if (!cleanMsg) return;

        const msgObj: LiveChatMessageRecord = {
          id: `app_${now}_${Math.random().toString(36).slice(2, 7)}`,
          clientMsgId: typeof data.clientMsgId === "string" ? data.clientMsgId : undefined,
          liveClassId: String(data.liveClassId),
          senderId: att.uid,
          senderName: String(data.senderName || att.name || "Student").trim().slice(0, 80),
          senderRole,
          isGuest: false,
          message: cleanMsg,
          timestamp: new Date(now).toISOString(),
          source: "app",
        };
        await this.appendMessage(msgObj);
      }

      if (data?.type === "delete_chat_message" && data?.messageId && data?.liveClassId) {
        const att =
          (ws.deserializeAttachment() as {
            uid?: string;
            role?: "admin" | "student";
          } | null) || {};
        if (!att.uid) return;
        await this.deleteMessage(
          String(data.messageId),
          att.uid,
          att.role === "admin" ? "admin" : "student"
        );
      }
    } catch {}
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {}
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const corsHeaders = buildCorsHeaders(request, env.ALLOWED_ORIGINS);
    if (request.method === "OPTIONS") {
      if (!isOriginAllowed(request.headers.get("Origin"), env.ALLOWED_ORIGINS)) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    try {
    setFirestoreEmulatorOrigin(env.FIRESTORE_EMULATOR_ORIGIN);

    const url = new URL(request.url);
    const pathname = url.pathname;
    const instituteId = (url.searchParams.get("instituteId") || "elevate").trim() || "elevate";
    const projectId = env.FIREBASE_PROJECT_ID || "mock-math-test";

    // Local-emulator-only fallback when Windows workerd DO SQLite throws 'internal error'
    const fetchLiveDirectory = async (
      targetInst: string,
      doPath: string,
      init?: RequestInit
    ): Promise<Response> => {
      const dirStub = env.LIVE_DIRECTORY.get(env.LIVE_DIRECTORY.idFromName(targetInst));
      try {
        return await dirStub.fetch(`https://do${doPath}`, init);
      } catch (err) {
        if (env.ALLOW_EMULATOR_AUTH !== "true" || !env.ELEVATE_CATALOG_KV) {
          throw err;
        }
        const kvKey = `local_emu_live_dir:${targetInst}`;
        const nowCutoff = Date.now() - SIX_HOURS_MS;
        const stored = (await kvGetJson<LiveSessionRecord[]>(env.ELEVATE_CATALOG_KV, kvKey, 21600)) || [];
        const active = stored.filter((s) => Date.parse(s.startedAt) >= nowCutoff);

        if (doPath.startsWith("/add") && init?.body) {
          const session = JSON.parse(String(init.body)) as LiveSessionRecord;
          const next = [session, ...active.filter((s) => s.id !== session.id)];
          await env.ELEVATE_CATALOG_KV.put(kvKey, JSON.stringify(next), { expirationTtl: 21600 });
          return jsonResponse({ ok: true });
        }
        if (doPath.startsWith("/remove") && init?.body) {
          const { liveClassId } = JSON.parse(String(init.body)) as { liveClassId: string };
          const next = active.filter((s) => s.id !== liveClassId);
          const removed = next.length !== active.length;
          if (removed) {
            await env.ELEVATE_CATALOG_KV.put(kvKey, JSON.stringify(next), { expirationTtl: 21600 });
          }
          return jsonResponse({ removed });
        }
        if (doPath.startsWith("/raw-video")) {
          const parsedDoUrl = new URL(`https://do${doPath}`);
          const lid = parsedDoUrl.searchParams.get("liveClassId") || "";
          const found = active.find((s) => s.id === lid);
          return jsonResponse({ rawVideoId: found?.rawVideoId || null });
        }
        return jsonResponse({
          liveClasses: active.filter((s) => s.isLive).map(sanitizeSession),
          hasAnyActive: active.some((s) => s.isLive),
        });
      }
    };

    const authenticateRequest = async (): Promise<{
      user: VerifiedFirebaseUser;
      role: "admin" | "student";
      token: string;
    } | null> => {
      const token = extractBearerToken(request) || url.searchParams.get("token") || "";
      if (!token) return null;
      const user = await verifyFirebaseToken(token, projectId, env.ALLOW_EMULATOR_AUTH === "true");
      if (!user) return null;
      return { user, role: resolveUserRole(user, env.ADMIN_EMAILS), token };
    };

    // WebSocket Upgrade (/ws)
    // - Room chat (?liveClassId=...) is restricted to signed-in non-anonymous users
    // - Global directory (?instituteId=...) is read-only broadcast for live banners/notifications
    if (pathname === "/ws" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      if (!isOriginAllowed(request.headers.get("Origin"), env.ALLOWED_ORIGINS)) {
        return jsonResponse({ error: "Origin not allowed." }, 403, corsHeaders);
      }
      const liveClassId = url.searchParams.get("liveClassId");
      const auth = await authenticateRequest();

      if (liveClassId) {
        if (!auth) {
          return jsonResponse({ error: "Authentication required for live chat." }, 401, corsHeaders);
        }
        const headers = new Headers(request.headers);
        headers.set("x-verified-uid", auth.user.uid);
        headers.set("x-verified-name", auth.user.name || auth.user.email?.split("@")[0] || "Student");
        headers.set("x-verified-role", auth.role);
        const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${instituteId}:${liveClassId}`));
        return roomStub.fetch(new Request(request, { headers }));
      }

      const dirStub = env.LIVE_DIRECTORY.get(env.LIVE_DIRECTORY.idFromName(instituteId));
      return dirStub.fetch(request);
    }

    if (pathname === "/api/live/health" && request.method === "GET") {
      return jsonResponse({ ok: true, engine: "cloudflare-durable-objects" }, 200, corsHeaders);
    }

    // FCM Push Notification Config, Topic Subscription & Admin Broadcast
    if (pathname === "/api/push/web-config" && request.method === "GET") {
      const vapidKey = (env.FIREBASE_WEB_VAPID_KEY || "").trim() || null;
      return jsonResponse({ ok: true, vapidKey }, 200, corsHeaders);
    }

    if (pathname === "/api/push/subscribe" && request.method === "POST") {
      const sa = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      if (!sa) {
        return jsonResponse(
          { ok: false, skipped: true, reason: "FIREBASE_SERVICE_ACCOUNT_JSON not configured" },
          200,
          corsHeaders
        );
      }
      const body = (await request.json().catch(() => ({}))) as {
        token?: string;
        topics?: string[];
      };
      if (!body.token || !Array.isArray(body.topics) || body.topics.length === 0) {
        return jsonResponse({ error: "token and topics[] are required" }, 400, corsHeaders);
      }
      const subscribedTopics = await subscribeTokenToTopics(sa, body.token, body.topics);
      return jsonResponse({ ok: true, subscribedTopics }, 200, corsHeaders);
    }

    if (pathname === "/api/push/send" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin privileges required." }, 403, corsHeaders);
      }
      const sa = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      if (!sa) {
        return jsonResponse(
          { ok: false, skipped: true, reason: "FIREBASE_SERVICE_ACCOUNT_JSON not configured" },
          200,
          corsHeaders
        );
      }
      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        body?: string;
        action?: "send" | "retract";
        topic?: string;
        topics?: string[];
        data?: Record<string, string>;
      };
      const isRetract =
        body.action === "retract" || body.data?.action === "retract_notification";
      if (!isRetract && (!body.title || !body.body)) {
        return jsonResponse({ error: "title and body are required" }, 400, corsHeaders);
      }
      if (isRetract && !body.data?.tagId) {
        return jsonResponse({ error: "data.tagId is required for retract" }, 400, corsHeaders);
      }
      const sent = await sendFcmTopicNotification(sa, {
        title: body.title,
        body: body.body,
        action: isRetract ? "retract" : "send",
        topic: body.topic,
        topics: body.topics,
        data: body.data,
      });
      if (!sent.ok) {
        return jsonResponse(
          { error: "FCM send failed", details: sent.results[0]?.result },
          sent.results[0]?.status || 500,
          corsHeaders
        );
      }
      return jsonResponse(sent, 200, corsHeaders);
    }

async function fetchYouTubeThumbnail(videoId: string): Promise<Response | null> {
  const variants = ["hqdefault.jpg", "mqdefault.jpg", "hqdefault_live.jpg", "0.jpg"];
  for (const variant of variants) {
    try {
      const res = await fetch(`https://i.ytimg.com/vi/${videoId}/${variant}`);
      if (res.ok) return res;
    } catch {}
  }
  return null;
}

    // Stateless thumbnail proxy for recorded & live lectures (zero Durable Object usage + Edge Cached)
    if (pathname === "/api/live/thumb" && request.method === "GET") {
      const token = (url.searchParams.get("t") || "").trim();
      if (!token) return jsonResponse({ error: "Missing token." }, 400, corsHeaders);
      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(url.toString(), { method: "GET" });
      const cachedRes = await cache.match(cacheKey);
      if (cachedRes) {
        const hitHeaders = new Headers(cachedRes.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
        return new Response(cachedRes.body, { status: cachedRes.status, headers: hitHeaders });
      }
      const raw = token.startsWith("enc_v2:")
        ? await decryptLiveVideoPayload(token)
        : deobfuscateVideoKey(token);
      const videoId = extractYouTubeId(raw);
      if (!videoId) return jsonResponse({ error: "Invalid thumbnail token." }, 404, corsHeaders);
      const ytImg = await fetchYouTubeThumbnail(videoId);
      if (!ytImg) {
        return jsonResponse({ error: "Upstream thumbnail unavailable." }, 502, corsHeaders);
      }
      const edgeRes = new Response(ytImg.body, {
        status: 200,
        headers: {
          "Content-Type": ytImg.headers.get("Content-Type") || "image/jpeg",
          "Cache-Control": "public, max-age=604800, immutable",
          ...corsHeaders,
        },
      });
      await cache.put(cacheKey, edgeRes.clone());
      return edgeRes;
    }

    const lectureThumbMatch = pathname.match(/^\/api\/catalog\/batches\/([^/]+)\/lectures\/([^/]+)\/thumb$/);
    if (lectureThumbMatch && request.method === "GET") {
      const batchId = decodeURIComponent(lectureThumbMatch[1]).trim().slice(0, 128);
      const lectureId = decodeURIComponent(lectureThumbMatch[2]).trim().slice(0, 128);
      if (!batchId || !lectureId) return jsonResponse({ error: "Invalid lecture path." }, 400, corsHeaders);

      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(url.toString(), { method: "GET" });
      const cachedRes = await cache.match(cacheKey);
      if (cachedRes) {
        const hitHeaders = new Headers(cachedRes.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
        return new Response(cachedRes.body, { status: cachedRes.status, headers: hitHeaders });
      }

      let curr = await getBatchCurriculumFromD1(env.ELEVATE_DB, batchId, false);
      if (!curr) {
        curr = await hydrateBatchCurriculumFromFirestoreToD1({
          db: env.ELEVATE_DB,
          batchId,
          projectId,
          emulatorOrigin: env.FIRESTORE_EMULATOR_ORIGIN,
          serviceAccount: parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON),
          guestOnly: false,
        });
      }
      const lec = (curr?.lectures || []).find((item: any) => String(item?.id || "") === lectureId) as any;
      if (!lec) return jsonResponse({ error: "Lecture not found." }, 404, corsHeaders);

      const encId = String(lec.encryptedVideoId || "").trim();
      let videoId = "";
      if (encId) {
        const raw = encId.startsWith("enc_v2:")
          ? await decryptLiveVideoPayload(encId)
          : deobfuscateVideoKey(encId);
        videoId = extractYouTubeId(raw) || "";
      }
      if (!videoId) {
        videoId = extractYouTubeId(String(lec.thumbnailUrl || "")) || "";
      }
      if (!videoId) return jsonResponse({ error: "Thumbnail unavailable." }, 404, corsHeaders);

      const ytImg = await fetchYouTubeThumbnail(videoId);
      if (!ytImg) return jsonResponse({ error: "Upstream thumbnail unavailable." }, 502, corsHeaders);

      const edgeRes = new Response(ytImg.body, {
        status: 200,
        headers: {
          "Content-Type": ytImg.headers.get("Content-Type") || "image/jpeg",
          "Cache-Control": "public, max-age=604800, immutable",
          ...corsHeaders,
        },
      });
      await cache.put(cacheKey, edgeRes.clone());
      return edgeRes;
    }

    // Stateless YouTube metadata proxy (Edge Cached, offloads Vercel Serverless)
    if (pathname === "/api/video-metadata" && (request.method === "POST" || request.method === "GET")) {
      let rawInput = url.searchParams.get("id") || url.searchParams.get("token") || url.searchParams.get("url") || "";
      if (request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        rawInput = String(body.token || body.id || body.url || rawInput || "");
      }
      const raw = rawInput.trim().startsWith("enc_v2:")
        ? await decryptLiveVideoPayload(rawInput.trim())
        : deobfuscateVideoKey(rawInput.trim());
      const videoId = extractYouTubeId(raw) || extractYouTubeId(rawInput);
      if (!videoId) {
        return jsonResponse({ success: false, error: "Invalid video identifier." }, 400, corsHeaders);
      }
      const cache = (caches as unknown as { default: Cache }).default;
      const metaCacheKey = new Request(`https://edge-cache.internal/video-metadata/${videoId}`, { method: "GET" });
      const cachedMeta = await cache.match(metaCacheKey);
      if (cachedMeta) {
        const hitHeaders = new Headers(cachedMeta.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
        return new Response(cachedMeta.body, { status: 200, headers: hitHeaders });
      }
      try {
        const ytApiKey = (env.YOUTUBE_API_KEY || "").trim();
        let detail: YouTubeVideoDetailItem | undefined;
        if (ytApiKey) {
          const map = await fetchYouTubeVideoDetailsMap([videoId], ytApiKey).catch(() => new Map());
          detail = map.get(videoId);
        }
        const oembedRes = detail
          ? null
          : await fetch(
              `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`
            );
        if (!detail && (!oembedRes || !oembedRes.ok)) {
          return jsonResponse({ success: false, error: "Metadata unavailable." }, 502, corsHeaders);
        }
        const oembed = oembedRes ? ((await oembedRes.json()) as { title?: string; author_name?: string }) : {};
        const payload = {
          success: true,
          title: detail?.title || oembed.title || "",
          author: detail?.channelTitle || oembed.author_name || "",
          channelId: detail?.channelId || "",
          durationSeconds: detail?.durationSeconds || 0,
          liveBroadcastContent: detail?.liveBroadcastContent || "none",
          thumbnailUrl: `/api/live/thumb?t=${encodeURIComponent(obfuscateVideoKey(videoId))}`,
        };
        // Short TTL for active/upcoming live broadcasts so status flips cleanly when stream ends
        const cacheTtl = payload.liveBroadcastContent !== "none" ? 60 : 86400;
        const edgeMetaRes = new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${cacheTtl}`,
            ...corsHeaders,
          },
        });
        await cache.put(metaCacheKey, edgeMetaRes.clone());
        return edgeMetaRes;
      } catch {
        return jsonResponse({ success: false, error: "Metadata lookup failed." }, 502, corsHeaders);
      }
    }

    // Zero-OAuth Admin YouTube Unlisted Playlist Auto-Sync Proxy (requires YOUTUBE_API_KEY secret or Admin header)
    if (pathname === "/api/youtube/playlist" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      const rawPlaylist = url.searchParams.get("playlistId") || url.searchParams.get("url") || "";
      const playlistId = extractYouTubePlaylistId(rawPlaylist);
      if (!playlistId) {
        return jsonResponse({ error: "Valid YouTube playlist ID or URL is required." }, 400, corsHeaders);
      }

      const ytApiKey = (env.YOUTUBE_API_KEY || request.headers.get("X-YouTube-Api-Key") || "").trim();
      if (!ytApiKey) {
        return jsonResponse(
          {
            error: "YouTube API key not configured on server. Add YOUTUBE_API_KEY or supply a key in Studio Settings.",
            needsApiKey: true,
          },
          501,
          corsHeaders
        );
      }

      const refresh = url.searchParams.get("refresh") === "1";
      const pageToken = (url.searchParams.get("pageToken") || "").trim();
      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKeyUrl = `https://edge-cache.internal/yt-playlist/${encodeURIComponent(playlistId)}/${encodeURIComponent(pageToken || "p1")}`;
      const cacheKey = new Request(cacheKeyUrl, { method: "GET" });
      if (!refresh) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          const h = new Headers(hit.headers);
          Object.entries(corsHeaders).forEach(([k, v]) => h.set(k, v));
          return new Response(hit.body, { status: 200, headers: h });
        }
      }

      const plEndpoint =
        `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails` +
        `&playlistId=${encodeURIComponent(playlistId)}&maxResults=50` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "") +
        `&key=${encodeURIComponent(ytApiKey)}`;

      const plRes = await fetch(plEndpoint).catch(() => null);
      if (!plRes || !plRes.ok) {
        const errText = plRes ? await plRes.text().catch(() => "") : "";
        return jsonResponse(
          {
            error: "Could not read YouTube playlist. Ensure playlist privacy is Unlisted or Public.",
            upstreamStatus: plRes?.status || 502,
            details: errText.slice(0, 300),
          },
          plRes?.status === 404 ? 404 : 502,
          corsHeaders
        );
      }

      const plJson = (await plRes.json().catch(() => null)) as {
        nextPageToken?: string;
        items?: any[];
      } | null;

      const rawItems = Array.isArray(plJson?.items) ? plJson!.items : [];
      const videoIds = rawItems
        .map((it) => String(it?.contentDetails?.videoId || it?.snippet?.resourceId?.videoId || ""))
        .filter((vid) => /^[a-zA-Z0-9_-]{11}$/.test(vid));

      const detailsMap = await fetchYouTubeVideoDetailsMap(videoIds, ytApiKey).catch(() => new Map());

      const items = rawItems
        .map((it, idx) => {
          const snip = it?.snippet || {};
          const vid = String(it?.contentDetails?.videoId || snip?.resourceId?.videoId || "");
          if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return null;
          const title = String(snip?.title || "");
          if (title === "Private video" || title === "Deleted video") return null;
          const detail = detailsMap.get(vid);
          return {
            videoId: vid,
            position: typeof snip.position === "number" ? snip.position : idx,
            title: detail?.title || title || `Lecture ${idx + 1}`,
            channelTitle: detail?.channelTitle || String(snip.videoOwnerChannelTitle || snip.channelTitle || ""),
            channelId: detail?.channelId || String(snip.videoOwnerChannelId || ""),
            durationSeconds: detail?.durationSeconds || 0,
            liveBroadcastContent: detail?.liveBroadcastContent || "none",
            publishedAt: detail?.publishedAt || String(it?.contentDetails?.videoPublishedAt || snip.publishedAt || ""),
            scheduledStartTime: detail?.scheduledStartTime,
            thumbnailUrl: `/api/live/thumb?t=${encodeURIComponent(obfuscateVideoKey(vid))}`,
          };
        })
        .filter(Boolean);

      const responsePayload = {
        success: true,
        playlistId,
        nextPageToken: plJson?.nextPageToken || null,
        items,
      };
      const outRes = new Response(JSON.stringify(responsePayload), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=60",
          ...corsHeaders,
        },
      });
      await cache.put(cacheKey, outRes.clone());
      return outRes;
    }

    // Zero-OAuth Admin YouTube Channel Resolver (@handle or UC... -> channelId + uploadsPlaylistId)
    if (pathname === "/api/youtube/channel-lookup" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      const ytApiKey = (env.YOUTUBE_API_KEY || request.headers.get("X-YouTube-Api-Key") || "").trim();
      if (!ytApiKey) {
        return jsonResponse({ error: "YouTube API key not configured.", needsApiKey: true }, 501, corsHeaders);
      }

      const raw = (url.searchParams.get("query") || url.searchParams.get("q") || "").trim();
      if (!raw) return jsonResponse({ error: "Missing channel handle, URL, or ID." }, 400, corsHeaders);

      let param = "";
      const ucMatch = raw.match(/(UC[a-zA-Z0-9_-]{20,28})/);
      const handleMatch = raw.match(/@([a-zA-Z0-9_.-]{2,60})/);
      if (ucMatch?.[1]) {
        param = `id=${encodeURIComponent(ucMatch[1])}`;
      } else if (handleMatch?.[1]) {
        param = `forHandle=${encodeURIComponent(handleMatch[1])}`;
      } else {
        param = `forHandle=${encodeURIComponent(raw.replace(/^@/, ""))}`;
      }

      const chRes = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&${param}&key=${encodeURIComponent(ytApiKey)}`
      ).catch(() => null);
      if (!chRes || !chRes.ok) {
        return jsonResponse({ error: "Channel lookup failed." }, 502, corsHeaders);
      }
      const chData = (await chRes.json().catch(() => null)) as { items?: any[] } | null;
      const ch = chData?.items?.[0];
      if (!ch?.id) {
        return jsonResponse({ error: "Channel not found." }, 404, corsHeaders);
      }
      return jsonResponse(
        {
          success: true,
          channelId: String(ch.id),
          title: String(ch.snippet?.title || ""),
          customUrl: String(ch.snippet?.customUrl || ""),
          uploadsPlaylistId: String(ch.contentDetails?.relatedPlaylists?.uploads || ""),
        },
        200,
        corsHeaders
      );
    }

    // Stateless Google Drive PDF/document proxy (zero Durable Object usage)
    if (pathname === "/api/live/doc" && request.method === "GET") {
      const token = (url.searchParams.get("t") || "").trim();
      if (!token) return jsonResponse({ error: "Missing token." }, 400, corsHeaders);
      const fileId = (token.startsWith("enc_v2:") ? await decryptLiveVideoPayload(token) : token).trim();
      if (!/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
        return jsonResponse({ error: "Invalid document token." }, 404, corsHeaders);
      }
      const ucUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
      let docRes = await fetch(ucUrl, { redirect: "follow" });
      if (!docRes.ok) {
        return jsonResponse({ error: "Upstream document unavailable." }, 502, corsHeaders);
      }
      const ct = (docRes.headers.get("Content-Type") || "").toLowerCase();
      if (ct.includes("text/html")) {
        const htmlSnippet = await docRes.text();
        if (htmlSnippet.includes("download-form") || htmlSnippet.includes("confirm=")) {
          const actionMatch = htmlSnippet.match(/<form[^>]*id="download-form"[^>]*action="([^"]+)"/i);
          const baseAction = (actionMatch?.[1] || "https://drive.usercontent.google.com/download").replace(/&amp;/g, "&");
          const params = new URLSearchParams();
          const inputMatches = htmlSnippet.matchAll(/<input[^>]*type="hidden"[^>]*>/gi);
          for (const m of inputMatches) {
            const tag = m[0];
            const nameMatch = tag.match(/name="([^"]+)"/i);
            const valMatch = tag.match(/value="([^"]*)"/i);
            if (nameMatch?.[1]) params.set(nameMatch[1], valMatch?.[1] || "");
          }
          if (!params.has("id")) params.set("id", fileId);
          if (!params.has("export")) params.set("export", "download");
          if (!params.has("confirm")) params.set("confirm", "t");
          const confirmUrl = `${baseAction}${baseAction.includes("?") ? "&" : "?"}${params.toString()}`;
          docRes = await fetch(confirmUrl, { redirect: "follow" });
        } else {
          return jsonResponse({ error: "Document requires authentication or is not public." }, 403, corsHeaders);
        }
      }
      return new Response(docRes.body, {
        status: docRes.status,
        headers: {
          "Content-Type": docRes.headers.get("Content-Type") || "application/pdf",
          "Cache-Control": "public, max-age=86400",
          ...corsHeaders,
        },
      });
    }

    if (pathname === "/api/live/active" && request.method === "GET") {
      const auth = await authenticateRequest();
      const effectiveRole = auth?.role === "admin" ? "admin" : "student";
      const batchIdsParam = url.searchParams.get("batchIds") || "";
      const enrolledBatchIds = Array.from(
        new Set(batchIdsParam.split(",").map((s) => s.trim()).filter(Boolean))
      );
      const isFresh = url.searchParams.get("fresh") === "1";
      const liveFlagKey = CATALOG_KV_KEYS.liveHasActive(instituteId);
      const edgeCache = (caches as unknown as { default: Cache }).default;
      const studentCacheKey = `${url.origin}/api/live/active?instituteId=${encodeURIComponent(instituteId)}&scope=all_students`;

      const loadAllForInstitute = async (roleForDo: "admin" | "student"): Promise<{ liveClasses: LiveSessionRecord[]; hasAnyActive: boolean }> => {
        let currentKvFlag: string | null = null;
        if (roleForDo === "student" && env.ELEVATE_CATALOG_KV) {
          currentKvFlag = await kvGetJson<string>(env.ELEVATE_CATALOG_KV, liveFlagKey, 3600);
          // Zero-DO fast-path for students when KV confirms no live classes are running (unless bypassed with fresh=1)
          if (!isFresh && currentKvFlag === "0") {
            return { liveClasses: [], hasAnyActive: false };
          }
        }
        const doRes = await fetchLiveDirectory(instituteId, "/list?role=admin");
        const payload = doRes.ok
          ? ((await doRes.json()) as { liveClasses?: LiveSessionRecord[]; hasAnyActive?: boolean })
          : { liveClasses: [], hasAnyActive: false };
        const allList = Array.isArray(payload.liveClasses) ? payload.liveClasses : [];
        const hasAnyActive = typeof payload.hasAnyActive === "boolean" ? payload.hasAnyActive : allList.length > 0;
        const desiredFlag = hasAnyActive ? "1" : "0";
        if (roleForDo === "student" && env.ELEVATE_CATALOG_KV && currentKvFlag !== desiredFlag) {
          ctx.waitUntil(
            kvPutJson(env.ELEVATE_CATALOG_KV, liveFlagKey, desiredFlag).catch(() => false)
          );
        }
        return { liveClasses: allList, hasAnyActive };
      };

      if (effectiveRole === "student") {
        let allPayload: { liveClasses: LiveSessionRecord[] } | null = null;
        if (!isFresh) {
          const edgeHit = await edgeCache.match(new Request(studentCacheKey, { method: "GET" }));
          if (edgeHit) {
            allPayload = (await edgeHit.json().catch(() => null)) as { liveClasses: LiveSessionRecord[] } | null;
          }
        }
        if (!allPayload) {
          const loaded = await loadAllForInstitute("student");
          allPayload = { liveClasses: loaded.liveClasses };
          ctx.waitUntil(
            edgeCache.put(
              new Request(studentCacheKey, { method: "GET" }),
              new Response(JSON.stringify(allPayload), {
                status: 200,
                headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" },
              })
            ).catch(() => {})
          );
        }
        const enrolledSet = new Set(enrolledBatchIds);
        const filtered = (allPayload.liveClasses || []).filter(
          (s) => s.isLive && Array.isArray(s.batchIds) && s.batchIds.some((bid) => enrolledSet.has(bid))
        );
        return new Response(JSON.stringify({ liveClasses: filtered }), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store, no-cache, must-revalidate",
            ...corsHeaders,
          },
        });
      }

      const data = await loadAllForInstitute("admin");
      return new Response(JSON.stringify({ liveClasses: data.liveClasses }), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          ...corsHeaders,
        },
      });
    }

    if (pathname === "/api/live/start" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      if (auth.role !== "admin") {
        return jsonResponse({ error: "Admin privileges required to start live class." }, 403, corsHeaders);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const targetInstituteId =
        typeof body.instituteId === "string" && body.instituteId.trim()
          ? body.instituteId.trim()
          : instituteId;
      const rawInput = body.encryptedPayload
        ? await decryptLiveVideoPayload(String(body.encryptedPayload))
        : String(body.youtubeUrl || "");
      const videoId = extractYouTubeId(rawInput);
      if (!videoId) {
        return jsonResponse({ error: "Invalid YouTube stream URL or Video ID." }, 400, corsHeaders);
      }
      const title = String(body.title || "").trim();
      if (!title) {
        return jsonResponse({ error: "Live class title is required." }, 400, corsHeaders);
      }
      const batchIds = Array.isArray(body.batchIds) ? body.batchIds.map(String) : [];
      if (batchIds.length === 0) {
        return jsonResponse({ error: "Select at least one target batch." }, 400, corsHeaders);
      }

      const rawTargets = body.targetChapterIds;
      const targetChapterIds: Record<string, string> = {};
      if (rawTargets && typeof rawTargets === "object" && !Array.isArray(rawTargets)) {
        for (const [bId, chId] of Object.entries(rawTargets as Record<string, unknown>)) {
          if (typeof bId === "string" && typeof chId === "string" && chId.trim()) {
            targetChapterIds[bId] = chId.trim();
          }
        }
      }

      const liveClassId = `live_${Date.now()}`;
      const encryptedVideoId = await encryptLiveVideoPayload(videoId);
      const session: LiveSessionRecord = {
        id: liveClassId,
        instituteId: targetInstituteId,
        title,
        description: String(body.description || "Interactive Live Class Session").trim(),
        instructorName: String(body.instructorName || "Elevate Labs Faculty").trim(),
        batchIds,
        encryptedVideoId,
        rawVideoId: videoId,
        thumbnailUrl: `/api/live/${encodeURIComponent(liveClassId)}/thumbnail?instituteId=${encodeURIComponent(targetInstituteId)}`,
        startedAt: new Date().toISOString(),
        isLive: true,
        ytChatSyncStatus: "no_api_key",
        autoSaveAsLecture: body.autoSaveAsLecture !== false,
        targetChapterIds,
      };

      await fetchLiveDirectory(targetInstituteId, "/add", {
        method: "POST",
        body: JSON.stringify(session),
      });

      const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${targetInstituteId}:${liveClassId}`));
      try {
        await roomStub.fetch("https://do/init", {
          method: "POST",
          body: JSON.stringify({
            liveClassId,
            instituteId: targetInstituteId,
            startedAtMs: Date.parse(session.startedAt) || Date.now(),
          }),
        });
        await roomStub.fetch("https://do/append", {
          method: "POST",
          body: JSON.stringify({
            id: `sys_${Date.now()}`,
            liveClassId,
            senderName: session.instructorName,
            senderRole: "admin",
            message: `Live class "${session.title}" has started! Ask your doubts in the chat below.`,
            timestamp: new Date().toISOString(),
            source: "app",
          }),
        });
      } catch (err) {
        if (env.ALLOW_EMULATOR_AUTH !== "true") throw err;
      }

      const edgeCache = (caches as unknown as { default: Cache }).default;
      const cacheDeletes = ["", ...batchIds].map((bid) =>
        edgeCache.delete(
          new Request(
            `${url.origin}/api/live/active?instituteId=${encodeURIComponent(targetInstituteId)}&batchIds=${encodeURIComponent(bid)}`,
            { method: "GET" }
          )
        )
      );
      cacheDeletes.push(
        edgeCache.delete(
          new Request(
            `${url.origin}/api/live/active?instituteId=${encodeURIComponent(targetInstituteId)}&scope=all_students`,
            { method: "GET" }
          )
        )
      );
      await Promise.all([
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.liveHasActive(targetInstituteId), "1"),
        ...cacheDeletes,
      ]).catch(() => {});

      return jsonResponse({ liveClass: sanitizeSession(session) }, 201, corsHeaders);
    }

    const thumbMatch = pathname.match(/^\/api\/live\/([^/]+)\/thumbnail$/);
    if (thumbMatch && request.method === "GET") {
      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(url.toString(), { method: "GET" });
      const cachedRes = await cache.match(cacheKey);
      if (cachedRes) {
        const hitHeaders = new Headers(cachedRes.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
        return new Response(cachedRes.body, { status: cachedRes.status, headers: hitHeaders });
      }
      const liveClassId = decodeURIComponent(thumbMatch[1]);
      const dirStub = env.LIVE_DIRECTORY.get(env.LIVE_DIRECTORY.idFromName(instituteId));
      const rawRes = await dirStub.fetch(`https://do/raw-video?liveClassId=${encodeURIComponent(liveClassId)}`);
      const rawData = (await rawRes.json().catch(() => ({}))) as { rawVideoId?: string | null };
      if (!rawData.rawVideoId) {
        return jsonResponse({ error: "Thumbnail not found." }, 404, corsHeaders);
      }
      const ytImg = await fetchYouTubeThumbnail(rawData.rawVideoId);
      if (!ytImg) {
        return jsonResponse({ error: "Upstream thumbnail unavailable." }, 502, corsHeaders);
      }
      const edgeRes = new Response(ytImg.body, {
        status: 200,
        headers: {
          "Content-Type": ytImg.headers.get("Content-Type") || "image/jpeg",
          "Cache-Control": "public, max-age=3600",
          ...corsHeaders,
        },
      });
      await cache.put(cacheKey, edgeRes.clone());
      return edgeRes;
    }

    if (pathname === "/api/live/stop" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      if (auth.role !== "admin") {
        return jsonResponse({ error: "Admin privileges required to stop live class." }, 403, corsHeaders);
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const liveClassId = String(body.liveClassId || "");
      const targetInstituteId =
        typeof body.instituteId === "string" && body.instituteId.trim()
          ? body.instituteId.trim()
          : instituteId;
      if (!liveClassId) {
        return jsonResponse({ error: "liveClassId is required." }, 400, corsHeaders);
      }
      const remRes = await fetchLiveDirectory(targetInstituteId, "/remove", {
        method: "POST",
        body: JSON.stringify({ liveClassId }),
      });
      const remData = (await remRes.json()) as { removed?: boolean };
      if (!remData.removed) {
        return jsonResponse({ error: "Live class not found." }, 404, corsHeaders);
      }
      const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${targetInstituteId}:${liveClassId}`));
      try {
        await roomStub.fetch("https://do/end", {
          method: "POST",
          body: JSON.stringify({ liveClassId, instituteId: targetInstituteId }),
        });
      } catch (err) {
        if (env.ALLOW_EMULATOR_AUTH !== "true") throw err;
      }
      const remainingRes = await fetchLiveDirectory(targetInstituteId, "/list?role=admin");
      const remainingData = remainingRes.ok
        ? ((await remainingRes.json().catch(() => ({}))) as { liveClasses?: unknown[] })
        : {};
      const nextLiveFlag = Array.isArray(remainingData.liveClasses) && remainingData.liveClasses.length > 0 ? "1" : "0";
      const edgeCache = (caches as unknown as { default: Cache }).default;
      await Promise.all([
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.liveHasActive(targetInstituteId), nextLiveFlag),
        edgeCache.delete(
          new Request(
            `${url.origin}/api/live/active?instituteId=${encodeURIComponent(targetInstituteId)}&batchIds=`,
            { method: "GET" }
          )
        ),
        edgeCache.delete(
          new Request(
            `${url.origin}/api/live/active?instituteId=${encodeURIComponent(targetInstituteId)}&scope=all_students`,
            { method: "GET" }
          )
        ),
      ]).catch(() => {});
      return jsonResponse({ ok: true, liveClassId }, 200, corsHeaders);
    }

    if (pathname === "/api/live/chat-archive" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      if (auth.role !== "admin") {
        return jsonResponse({ error: "Admin privileges required to view archived live chat." }, 403, corsHeaders);
      }
      const liveClassId = (url.searchParams.get("liveClassId") || "").trim();
      if (!liveClassId) {
        return jsonResponse({ error: "liveClassId is required." }, 400, corsHeaders);
      }
      if (!env.ELEVATE_DB) {
        return jsonResponse({ liveClassId, startedAt: 0, endedAt: 0, messageCount: 0, messages: [] }, 200, corsHeaders);
      }

      const metaRow = await env.ELEVATE_DB.prepare(
        `SELECT live_class_id, institute_id, started_at, ended_at, message_count
         FROM live_chat_archives
         WHERE live_class_id = ?
         LIMIT 1`
      )
        .bind(liveClassId)
        .first<{
          live_class_id: string;
          institute_id: string;
          started_at: number;
          ended_at: number;
          message_count: number;
        }>();

      if (!metaRow) {
        return jsonResponse({ liveClassId, startedAt: 0, endedAt: 0, messageCount: 0, messages: [] }, 200, corsHeaders);
      }

      const chunksRes = await env.ELEVATE_DB.prepare(
        `SELECT messages_json
         FROM live_chat_archive_chunks
         WHERE live_class_id = ?
         ORDER BY chunk_index ASC`
      )
        .bind(liveClassId)
        .all<{ messages_json: string }>();

      const messages: Array<LiveChatMessageRecord & { offsetSeconds?: number }> = [];
      for (const row of chunksRes.results || []) {
        try {
          const parsed = JSON.parse(row.messages_json);
          if (Array.isArray(parsed)) {
            messages.push(...parsed);
          }
        } catch {}
      }

      return jsonResponse(
        {
          liveClassId: metaRow.live_class_id,
          startedAt: metaRow.started_at,
          endedAt: metaRow.ended_at,
          messageCount: messages.length || metaRow.message_count,
          messages,
        },
        200,
        corsHeaders
      );
    }

    const chatMatch = pathname.match(/^\/api\/live\/([^/]+)\/chat$/);
    if (chatMatch) {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required for live chat." }, 401, corsHeaders);
      }
      const liveClassId = decodeURIComponent(chatMatch[1]);
      const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${instituteId}:${liveClassId}`));

      if (request.method === "GET") {
        const doRes = await roomStub.fetch("https://do/messages");
        return jsonResponse(await doRes.json(), doRes.status, corsHeaders);
      }

      if (request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const targetInstituteId =
          typeof body.instituteId === "string" && body.instituteId.trim()
            ? body.instituteId.trim()
            : instituteId;
        const cleanMsg = String(body.message || "").trim().slice(0, 500);
        if (!cleanMsg) {
          return jsonResponse({ error: "Message cannot be empty." }, 400, corsHeaders);
        }
        const targetRoom =
          targetInstituteId === instituteId
            ? roomStub
            : env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${targetInstituteId}:${liveClassId}`));

        const fallbackName = auth.user.name || auth.user.email?.split("@")[0] || "Student";
        const doRes = await targetRoom.fetch("https://do/append", {
          method: "POST",
          body: JSON.stringify({
            id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            clientMsgId: typeof body.clientMsgId === "string" ? body.clientMsgId : undefined,
            liveClassId,
            senderId: auth.user.uid,
            senderName: String(body.senderName || fallbackName).trim().slice(0, 80),
            senderRole: auth.role,
            isGuest: false,
            message: cleanMsg,
            timestamp: new Date().toISOString(),
            source: "app",
          }),
        });
        return jsonResponse(await doRes.json(), doRes.status, corsHeaders);
      }
    }

    const deleteChatMatch = pathname.match(/^\/api\/live\/([^/]+)\/chat\/([^/]+)$/);
    if (deleteChatMatch && request.method === "DELETE") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const liveClassId = decodeURIComponent(deleteChatMatch[1]);
      const messageId = decodeURIComponent(deleteChatMatch[2]);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const targetInstituteId =
        typeof body.instituteId === "string" && body.instituteId.trim()
          ? body.instituteId.trim()
          : instituteId;
      const targetRoom = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${targetInstituteId}:${liveClassId}`));
      const doRes = await targetRoom.fetch("https://do/delete", {
        method: "POST",
        body: JSON.stringify({
          messageId,
          senderId: auth.user.uid,
          senderRole: auth.role,
        }),
      });
      return jsonResponse(await doRes.json(), doRes.status, corsHeaders);
    }

    // Leaderboard & Cohort Analytics (TestLeaderboardDO SQLite + Workers Cache)
    // Includes local emulator KV fallback when Miniflare3 SQLite DO throws on Windows.
    interface LocalLbState {
      canonicalId: string;
      testTitle: string;
      updatedAt: string;
      revisionNumber: number;
      entries: LeaderboardEntryRecord[];
    }
    const lbSort = (a: LeaderboardEntryRecord, b: LeaderboardEntryRecord) =>
      b.score - a.score ||
      a.timeSpentSeconds - b.timeSpentSeconds ||
      String(a.completedAt || "").localeCompare(String(b.completedAt || ""));

    const getLocalLbState = async (canonicalId: string): Promise<LocalLbState> => {
      const kvKey = `local_emu_lb:${canonicalId}`;
      const existing = await kvGetJson<LocalLbState>(env.ELEVATE_CATALOG_KV!, kvKey, 86400);
      return (
        existing || {
          canonicalId,
          testTitle: "",
          updatedAt: new Date().toISOString(),
          revisionNumber: 1,
          entries: [],
        }
      );
    };
    const saveLocalLbState = async (canonicalId: string, state: LocalLbState) => {
      await kvPutJson(env.ELEVATE_CATALOG_KV!, `local_emu_lb:${canonicalId}`, state, 86400);
    };
    const canUseLocalLbFallback = () => env.ALLOW_EMULATOR_AUTH === "true" && Boolean(env.ELEVATE_CATALOG_KV);

    const leaderboardMatch = pathname.match(/^\/api\/leaderboards\/([^/]+)$/);
    if (leaderboardMatch && request.method === "GET") {
      const canonicalId = decodeURIComponent(leaderboardMatch[1]).trim().slice(0, 180);
      if (!canonicalId) {
        return jsonResponse({ error: "Invalid testId." }, 400, corsHeaders);
      }
      const limitParam = Number(url.searchParams.get("limit") || "100");
      const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(250, Math.round(limitParam))) : 100;

      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=${limit}`, {
        method: "GET",
      });
      const cached = await cache.match(cacheKey);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        Object.entries(corsHeaders).forEach(([k, v]) => hitHeaders.set(k, v));
        return new Response(cached.body, { status: cached.status, headers: hitHeaders });
      }

      let summary: any;
      try {
        const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
        summary = await lbStub.getPublicSummary(canonicalId, limit);
      } catch (err) {
        if (!canUseLocalLbFallback()) throw err;
        const st = await getLocalLbState(canonicalId);
        const sorted = [...st.entries].sort(lbSort).slice(0, limit);
        summary = {
          canonicalId,
          testTitle: st.testTitle || sorted[0]?.testTitle || "",
          entries: sorted.map((e) => ({
            userId: e.userId,
            userName: e.userName,
            userPhotoUrl: e.userPhotoUrl,
            score: e.score,
            totalPoints: e.totalPoints,
            percentage: e.percentage,
            timeSpentSeconds: e.timeSpentSeconds,
            attemptMode: e.attemptMode || "online",
            completedAt: e.completedAt,
            testTitle: e.testTitle || "",
            attemptNumber: e.attemptNumber || 1,
            firstAttemptId: e.firstAttemptId,
            isGuest: e.isGuest,
          })),
          totalParticipants: st.entries.length,
          updatedAt: st.updatedAt,
          revisionNumber: st.revisionNumber || 1,
        };
      }
      const res = new Response(JSON.stringify(summary), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=20",
          ...corsHeaders,
        },
      });
      await cache.put(cacheKey, res.clone());
      return res;
    }

    const leaderboardSubmitMatch = pathname.match(/^\/api\/leaderboards\/([^/]+)\/submit$/);
    if (leaderboardSubmitMatch && request.method === "POST") {
      const canonicalId = decodeURIComponent(leaderboardSubmitMatch[1]).trim().slice(0, 180);
      if (!canonicalId) {
        return jsonResponse({ error: "Invalid testId." }, 400, corsHeaders);
      }
      if (!isOriginAllowed(request.headers.get("Origin"), env.ALLOWED_ORIGINS)) {
        return jsonResponse({ error: "Origin not allowed." }, 403, corsHeaders);
      }

      const auth = await authenticateRequest();
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== "object") {
        return jsonResponse({ error: "Invalid request payload." }, 400, corsHeaders);
      }

      const rawUserId = String(body.userId || "").trim();
      const isGuestPayload = Boolean(body.isGuest || rawUserId.startsWith("guest_"));
      let verifiedEntry: LeaderboardEntryRecord;

      if (auth) {
        verifiedEntry = {
          ...(body as unknown as LeaderboardEntryRecord),
          userId: auth.user.uid,
          userEmail: auth.user.email || "",
          userName: String(body.userName || auth.user.name || auth.user.email?.split("@")[0] || "Learner"),
          userPhotoUrl: String(body.userPhotoUrl || (auth.user as any).picture || "").trim() || undefined,
          isGuest: false,
        };
      } else if (isGuestPayload && /^guest_[a-zA-Z0-9_-]{3,80}$/.test(rawUserId)) {
        verifiedEntry = {
          ...(body as unknown as LeaderboardEntryRecord),
          userId: rawUserId,
          userEmail: "",
          userName: String(body.userName || "Guest Learner"),
          isGuest: true,
        };
      } else {
        return jsonResponse({ error: "Authentication required to submit leaderboard score." }, 401, corsHeaders);
      }

      let result: any;
      try {
        const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
        result = await lbStub.submitEntry(canonicalId, verifiedEntry);
      } catch (err) {
        if (!canUseLocalLbFallback()) throw err;
        const st = await getLocalLbState(canonicalId);
        const existingIdx = st.entries.findIndex((e) => e.userId === verifiedEntry.userId);
        let inserted = false;
        if (existingIdx === -1) {
          st.entries.push({ ...verifiedEntry, attemptNumber: 1 });
          inserted = true;
        } else if (verifiedEntry.userPhotoUrl && !st.entries[existingIdx].userPhotoUrl) {
          st.entries[existingIdx].userPhotoUrl = verifiedEntry.userPhotoUrl;
        }
        if (verifiedEntry.testTitle && !st.testTitle) st.testTitle = verifiedEntry.testTitle;
        st.updatedAt = new Date().toISOString();
        await saveLocalLbState(canonicalId, st);
        const sorted = [...st.entries].sort(lbSort);
        const rank = Math.max(1, sorted.findIndex((e) => e.userId === verifiedEntry.userId) + 1);
        result = { inserted, rank, totalParticipants: st.entries.length };
      }

      // Invalidate edge cache variants for this canonicalId
      const cache = (caches as unknown as { default: Cache }).default;
      await Promise.all([
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=100`, { method: "GET" })),
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=250`, { method: "GET" })),
      ]).catch(() => {});

      return jsonResponse({ ok: true, canonicalId, ...result }, 200, corsHeaders);
    }

    const regradeMatch = pathname.match(/^\/api\/leaderboards\/([^/]+)\/regrade$/);
    if (regradeMatch && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        revisionNumber?: number;
        questions?: Array<{
          id?: string;
          correctAnswer?: number;
          correctAnswers?: number[];
          marks?: number;
          positiveMarks?: number;
          negativeMarks?: number;
          graceMode?: "none" | "all" | "attempted";
          graceMarks?: number;
          isDropped?: boolean;
        }>;
      } | null;

      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin or workspace instructor authorization required." }, 403, corsHeaders);
      }

      const canonicalId = decodeURIComponent(regradeMatch[1]).trim().slice(0, 180);
      const questions = Array.isArray(body?.questions) ? body.questions : [];
      const revisionNumber = Number(body?.revisionNumber || 1) || 1;
      let result: any;
      try {
        const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
        result = await lbStub.regradeEntries(questions, revisionNumber);
      } catch (err) {
        if (!canUseLocalLbFallback()) throw err;
        const st = await getLocalLbState(canonicalId);
        let updatedCount = 0;
        const activeQs = questions.filter((q) => !q.isDropped);
        const totalPoints = activeQs.reduce((sum, q) => sum + Number(q.positiveMarks ?? q.marks ?? 4), 0) || 1;
        st.entries = st.entries.map((entry) => {
          const answers = entry.userAnswers || {};
          let score = 0;
          questions.forEach((q, idx) => {
            if (q.isDropped) return;
            const pos = Number(q.positiveMarks ?? q.marks ?? 4);
            const neg = Number(q.negativeMarks ?? 1);
            const ans = (answers as any)[q.id || String(idx)] ?? (answers as any)[String(idx)];
            const attempted = ans !== undefined && ans !== null && ans !== "";
            const gMarks = Number(q.graceMarks || 0);
            if (q.graceMode === "all" || (q.graceMode === "attempted" && attempted)) {
              score += gMarks > 0 ? gMarks : pos;
              return;
            }
            if (!attempted) return;
            const isCorrect = Array.isArray(q.correctAnswers)
              ? q.correctAnswers.includes(Number(ans))
              : Number(ans) === Number(q.correctAnswer);
            score += isCorrect ? pos : -neg;
          });
          updatedCount++;
          return {
            ...entry,
            score: Math.round(score * 100) / 100,
            totalPoints,
            percentage: Math.round((score / totalPoints) * 1000) / 10,
          };
        });
        st.revisionNumber = revisionNumber;
        st.updatedAt = new Date().toISOString();
        await saveLocalLbState(canonicalId, st);
        result = { updatedCount, revisionNumber };
      }

      const cache = (caches as unknown as { default: Cache }).default;
      await Promise.all([
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=100`, { method: "GET" })),
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=250`, { method: "GET" })),
      ]).catch(() => {});

      return jsonResponse({ ok: true, canonicalId, ...result }, 200, corsHeaders);
    }

    const adminCohortMatch = pathname.match(/^\/api\/admin\/cohort\/([^/]+)$/);
    if (adminCohortMatch && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const workspaceId = url.searchParams.get("workspaceId");
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin or workspace instructor authorization required." }, 403, corsHeaders);
      }

      const canonicalId = decodeURIComponent(adminCohortMatch[1]).trim().slice(0, 180);
      const includeGuests = url.searchParams.get("includeGuests") !== "false";
      const batchIdFilter = (url.searchParams.get("batchId") || "").trim() || undefined;
      let cohort: any;
      try {
        const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
        cohort = await lbStub.getAdminCohort(canonicalId, includeGuests, batchIdFilter);
      } catch (err) {
        if (!canUseLocalLbFallback()) throw err;
        const st = await getLocalLbState(canonicalId);
        const filtered = st.entries
          .filter((e) => (includeGuests ? true : !e.isGuest) && (!batchIdFilter || e.batchId === batchIdFilter))
          .sort(lbSort);
        cohort = {
          canonicalId,
          testTitle: st.testTitle || filtered[0]?.testTitle || "",
          entries: filtered,
          totalParticipants: filtered.length,
          updatedAt: st.updatedAt,
        };
      }
      return jsonResponse(cohort, 200, corsHeaders);
    }

    const adminSeedMatch = pathname.match(/^\/api\/admin\/leaderboard\/([^/]+)\/seed$/);
    if (adminSeedMatch && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const body = (await request.json().catch(() => null)) as { workspaceId?: string; entries?: LeaderboardEntryRecord[] } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const canonicalId = decodeURIComponent(adminSeedMatch[1]).trim().slice(0, 180);
      const entries = Array.isArray(body?.entries) ? body.entries : [];
      const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
      const result = await lbStub.seedEntries(canonicalId, entries);
      const cache = (caches as unknown as { default: Cache }).default;
      await Promise.all([
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=100`, { method: "GET" })),
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=250`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, canonicalId, ...result }, 200, corsHeaders);
    }

    const adminPurgeGuestsMatch = pathname.match(/^\/api\/admin\/leaderboard\/([^/]+)\/guests$/);
    if (adminPurgeGuestsMatch && request.method === "DELETE") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const canonicalId = decodeURIComponent(adminPurgeGuestsMatch[1]).trim().slice(0, 180);
      const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
      const result = await lbStub.purgeGuestEntries();
      const cache = (caches as unknown as { default: Cache }).default;
      await Promise.all([
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=100`, { method: "GET" })),
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=250`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, canonicalId, ...result }, 200, corsHeaders);
    }

    const adminClearLeaderboardMatch = pathname.match(/^\/api\/admin\/leaderboard\/([^/]+)$/);
    if (adminClearLeaderboardMatch && request.method === "DELETE") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const canonicalId = decodeURIComponent(adminClearLeaderboardMatch[1]).trim().slice(0, 180);
      const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
      const result = await lbStub.clearAllEntries();
      const cache = (caches as unknown as { default: Cache }).default;
      await Promise.all([
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=100`, { method: "GET" })),
        cache.delete(new Request(`${url.origin}/api/leaderboards/${encodeURIComponent(canonicalId)}?limit=250`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, canonicalId, ...result }, 200, corsHeaders);
    }

    // =========================================================================
    // Phase 2: Remedial Directives (Cloudflare D1 - Strongly Consistent SQL)
    // =========================================================================
    if (pathname === "/api/remedial/master" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const workspaceId = url.searchParams.get("workspaceId") || undefined;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const batchIdsRaw = url.searchParams.get("batchIds") || "";
      const batchIds = batchIdsRaw ? batchIdsRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const data = await listMasterDirectives(env.ELEVATE_DB, { workspaceId, batchIds });
      return jsonResponse(data, 200, corsHeaders);
    }

    if (pathname === "/api/remedial/student" && request.method === "GET") {
      const auth = await authenticateRequest();
      const batchIdsRaw = url.searchParams.get("batchIds") || "";
      const batchIds = batchIdsRaw ? batchIdsRaw.split(",").map((s) => s.trim()).filter(Boolean) : [];
      const studentId = auth?.user.uid || (url.searchParams.get("guestId") || "").trim();
      const studentEmail = auth?.user.email || "";

      let poolSnapshot = await kvGetJson<RemedialPoolSnapshot>(
        env.ELEVATE_CATALOG_KV,
        CATALOG_KV_KEYS.remedialPool,
        300
      );
      let cacheSource = "KV";
      if (!poolSnapshot) {
        cacheSource = "ORIGIN";
        poolSnapshot = await loadRemedialPoolSnapshotFromD1(env.ELEVATE_DB);
        ctx.waitUntil(
          kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.remedialPool, poolSnapshot).catch(() => false)
        );
      }
      const data = filterRemedialPoolForStudent(poolSnapshot, {
        batchIds,
        studentId,
        studentEmail,
      });
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "private, max-age=180",
          "X-Elevate-Cache": cacheSource,
          ...corsHeaders,
        },
      });
    }

    if (pathname === "/api/remedial" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const body = (await request.json().catch(() => null)) as StoredDirectivePayload | null;
      if (!body || !body.id) {
        return jsonResponse({ error: "Invalid directive payload." }, 400, corsHeaders);
      }
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const saved = await upsertDirective(env.ELEVATE_DB, body);
      ctx.waitUntil(kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.remedialPool).catch(() => {}));
      return jsonResponse({ ok: true, directive: saved }, 200, corsHeaders);
    }

    if (pathname === "/api/remedial/purge" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const body = (await request.json().catch(() => ({}))) as {
        batchId?: string;
        workspaceId?: string;
        scope?: "both" | "master_only";
      };
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const scope = body.scope === "master_only" ? "master_only" : "both";
      const res = await purgeDirectives(env.ELEVATE_DB, {
        batchId: body.batchId,
        workspaceId: body.workspaceId,
        scope,
      });
      ctx.waitUntil(kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.remedialPool).catch(() => {}));
      return jsonResponse({ ok: true, ...res }, 200, corsHeaders);
    }

    const remedialItemMatch = pathname.match(/^\/api\/remedial\/([^/]+)$/);
    if (remedialItemMatch && request.method === "PATCH") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const directiveId = decodeURIComponent(remedialItemMatch[1]).trim();
      const body = (await request.json().catch(() => ({}))) as {
        workspaceId?: string;
        isUnassigned?: boolean;
        deletedFromMaster?: boolean;
        unassignedAt?: string;
        directive?: StoredDirectivePayload;
      };
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      let patched = await patchDirective(env.ELEVATE_DB, directiveId, body);
      if (!patched.found && body.directive && body.directive.id === directiveId) {
        const upserted = await upsertDirective(env.ELEVATE_DB, {
          ...body.directive,
          ...(typeof body.isUnassigned === "boolean" ? { isUnassigned: body.isUnassigned } : {}),
          ...(typeof body.deletedFromMaster === "boolean" ? { deletedFromMaster: body.deletedFromMaster } : {}),
        });
        patched = { found: true, directive: upserted };
      }
      ctx.waitUntil(kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.remedialPool).catch(() => {}));
      return jsonResponse({ ok: true, found: patched.found, directive: patched.directive }, 200, corsHeaders);
    }

    if (remedialItemMatch && request.method === "DELETE") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const directiveId = decodeURIComponent(remedialItemMatch[1]).trim();
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const scope = url.searchParams.get("scope") === "master_only" ? "master_only" : "both";
      const res = await deleteDirective(env.ELEVATE_DB, directiveId, scope);
      ctx.waitUntil(kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.remedialPool).catch(() => {}));
      return jsonResponse(res, 200, corsHeaders);
    }

    // =========================================================================
    // Phase 2: Batch Enrollments & Rosters (Cloudflare D1)
    // =========================================================================
    if (pathname === "/api/enrollments/me" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const phone = (url.searchParams.get("phone") || "").trim();
      const result = await getEnrollmentsForUser(env.ELEVATE_DB, {
        email: auth.user.email || "",
        phone,
      });
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
          ...corsHeaders,
        },
      });
    }

    if (pathname === "/api/admin/enrollments" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const workspaceId = url.searchParams.get("workspaceId") || undefined;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const batchId = url.searchParams.get("batchId") || undefined;
      const enrollments = await listEnrollmentsForAdmin(env.ELEVATE_DB, { batchId, workspaceId });
      return jsonResponse({ enrollments }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/enrollments" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const body = (await request.json().catch(() => null)) as StoredEnrollmentRecord | null;
      if (!body || !body.id || !body.batchId) {
        return jsonResponse({ error: "Invalid enrollment record." }, 400, corsHeaders);
      }
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const enrollment = await upsertEnrollment(env.ELEVATE_DB, body);
      return jsonResponse({ ok: true, enrollment }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/enrollments/seed" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        enrollments?: StoredEnrollmentRecord[];
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const list = Array.isArray(body?.enrollments) ? body.enrollments : [];
      const res = await seedEnrollments(env.ELEVATE_DB, list);
      return jsonResponse({ ok: true, ...res }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/enrollments" && request.method === "DELETE") {
      const auth = await authenticateRequest();
      if (!auth) {
        return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      }
      const body = (await request.json().catch(() => ({}))) as {
        batchId?: string;
        contact?: string;
        workspaceId?: string;
      };
      const batchId = String(body.batchId || url.searchParams.get("batchId") || "").trim();
      const contact = String(body.contact || url.searchParams.get("contact") || "").trim();
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) {
        return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      }
      const res = await revokeEnrollment(env.ELEVATE_DB, batchId, contact);
      return jsonResponse({ ok: true, ...res }, 200, corsHeaders);
    }

    // =========================================================================
    // Phase 3 & 4: Catalogs, Bootstrap, Curriculum, Storefront & Announcements
    // =========================================================================
    // Phase 3 & 4: Question Catalogs, Manifests, Storefront & Announcements
    // 3-Tier Cache: L1 Workers Edge Cache -> L2 Workers KV (25 MiB/key, $0) -> L3 D1 Origin
    // =========================================================================
    const edgeCache = (caches as unknown as { default: Cache }).default;

    if (pathname === "/api/catalog/published" && request.method === "GET") {
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/catalog/published`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.publishedGlobal,
        edgeMaxAgeSeconds: 300,
        kvCacheTtlSeconds: 3600,
        corsHeaders,
        ctx,
        bypassCache: url.searchParams.get("fresh") === "1" || url.searchParams.has("_t"),
        kvReader: () => getPublishedCatalogFromKv(env.ELEVATE_CATALOG_KV),
        originLoader: async () =>
          (await getPublishedCatalogFromKv(env.ELEVATE_CATALOG_KV)) || {
            tests: {},
            publishedIds: [],
            updatedAt: "",
          },
      });
    }

    if (pathname === "/api/admin/catalog/published" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        test?: Record<string, unknown>;
      } | null;
      if (!body?.test || !body.test.id) {
        return jsonResponse({ error: "Invalid published test payload." }, 400, corsHeaders);
      }
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const testId = String(body.test.id).trim();
      const catalog = await upsertPublishedCatalogEntryToKv(env.ELEVATE_CATALOG_KV, {
        test: body.test,
      });
      await Promise.all([
        edgeCache.delete(new Request(`${url.origin}/api/catalog/published`, { method: "GET" })),
        edgeCache.delete(new Request(`${url.origin}/api/catalog/tests/${encodeURIComponent(testId)}`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, testId, totalPublished: catalog.publishedIds.length, updatedAt: catalog.updatedAt }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/catalog/published/seed" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        tests?: Record<string, unknown>[];
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const tests = Array.isArray(body?.tests) ? body!.tests : [];
      const catalog = await seedPublishedCatalogToKv(env.ELEVATE_CATALOG_KV, tests);
      await edgeCache.delete(new Request(`${url.origin}/api/catalog/published`, { method: "GET" })).catch(() => {});
      return jsonResponse({ ok: true, totalPublished: catalog.publishedIds.length, updatedAt: catalog.updatedAt }, 200, corsHeaders);
    }

    const adminPublishedDeleteMatch = pathname.match(/^\/api\/admin\/catalog\/published\/([^/]+)$/);
    if (adminPublishedDeleteMatch && request.method === "DELETE") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const testId = decodeURIComponent(adminPublishedDeleteMatch[1]).trim().slice(0, 180);
      const catalog = await deletePublishedCatalogEntryFromKv(env.ELEVATE_CATALOG_KV, testId);
      await edgeCache.delete(new Request(`${url.origin}/api/catalog/published`, { method: "GET" })).catch(() => {});
      return jsonResponse({ ok: true, testId, totalPublished: catalog.publishedIds.length }, 200, corsHeaders);
    }

    const batchManifestMatch = pathname.match(/^\/api\/catalog\/batches\/([^/]+)\/manifest$/);
    if (batchManifestMatch && request.method === "GET") {
      const batchId = decodeURIComponent(batchManifestMatch[1]).trim().slice(0, 128);
      if (!batchId) return jsonResponse({ error: "Invalid batchId." }, 400, corsHeaders);
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/manifest`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.manifest(batchId),
        edgeMaxAgeSeconds: 180,
        kvCacheTtlSeconds: 300,
        corsHeaders,
        ctx,
        bypassCache: url.searchParams.get("fresh") === "1" || url.searchParams.has("_t"),
        kvReader: () => getBatchManifestFromKv(env.ELEVATE_CATALOG_KV, batchId),
        kvWriter: (m) => putBatchManifestToKv(env.ELEVATE_CATALOG_KV, m as KvStoredManifestRecord),
        originLoader: () => getBatchManifestFromD1(env.ELEVATE_DB, batchId),
      });
    }

    if (batchManifestMatch && request.method === "PUT") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const batchId = decodeURIComponent(batchManifestMatch[1]).trim().slice(0, 128);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        tests?: Record<string, unknown>[];
        catalogRevision?: number;
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const manifest = await upsertBatchManifestToD1(env.ELEVATE_DB, {
        batchId,
        workspaceId: body?.workspaceId,
        tests: Array.isArray(body?.tests) ? body.tests : [],
        catalogRevision: body?.catalogRevision,
      });
      await Promise.all([
        putBatchManifestToKv(env.ELEVATE_CATALOG_KV, manifest),
        edgeCache.delete(new Request(`${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/manifest`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, manifest }, 200, corsHeaders);
    }

    const catalogTestMatch = pathname.match(/^\/api\/catalog\/tests\/([^/]+)$/);
    if (catalogTestMatch && request.method === "GET") {
      const testId = decodeURIComponent(catalogTestMatch[1]).trim().slice(0, 180);
      if (!testId) return jsonResponse({ error: "Invalid testId." }, 400, corsHeaders);
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/catalog/tests/${encodeURIComponent(testId)}`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.test(testId),
        edgeMaxAgeSeconds: 300,
        kvCacheTtlSeconds: 600,
        corsHeaders,
        ctx,
        bypassCache: url.searchParams.get("fresh") === "1" || url.searchParams.has("_t"),
        originLoader: () => getCatalogTestFromD1(env.ELEVATE_DB, testId),
      });
    }

    if (pathname === "/api/admin/catalog/tests" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        batchId?: string;
        workspaceId?: string;
        test?: Record<string, unknown>;
        card?: Record<string, unknown>;
      } | null;
      if (!body?.test || !body.test.id) {
        return jsonResponse({ error: "Invalid test payload." }, 400, corsHeaders);
      }
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const result = await upsertCatalogTestToD1(env.ELEVATE_DB, {
        batchId: body.batchId,
        workspaceId: body.workspaceId,
        test: body.test,
        card: body.card,
      });
      const invalidations: Promise<unknown>[] = [
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.test(result.testId), body.test),
        edgeCache.delete(new Request(`${url.origin}/api/catalog/tests/${encodeURIComponent(result.testId)}`, { method: "GET" })),
      ];
      const cleanBatchId = String(body.batchId || body.test.batchId || "").trim();
      if (cleanBatchId) {
        invalidations.push(
          kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.manifest(cleanBatchId)),
          edgeCache.delete(new Request(`${url.origin}/api/catalog/batches/${encodeURIComponent(cleanBatchId)}/manifest`, { method: "GET" }))
        );
      }
      await Promise.all(invalidations).catch(() => {});
      return jsonResponse({ ok: true, ...result }, 200, corsHeaders);
    }

    const adminCatalogDeleteMatch = pathname.match(/^\/api\/admin\/catalog\/tests\/([^/]+)$/);
    if (adminCatalogDeleteMatch && request.method === "DELETE") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const workspaceId = url.searchParams.get("workspaceId");
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const testId = decodeURIComponent(adminCatalogDeleteMatch[1]).trim().slice(0, 180);
      const batchId = (url.searchParams.get("batchId") || "").trim();
      const res = await deleteCatalogTestFromD1(env.ELEVATE_DB, testId, batchId);
      const invalidations: Promise<unknown>[] = [
        kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.test(testId)),
        edgeCache.delete(new Request(`${url.origin}/api/catalog/tests/${encodeURIComponent(testId)}`, { method: "GET" })),
      ];
      if (batchId) {
        invalidations.push(
          kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.manifest(batchId)),
          kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.curriculum(batchId, false)),
          kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.curriculum(batchId, true)),
          edgeCache.delete(new Request(`${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/manifest`, { method: "GET" })),
          edgeCache.delete(new Request(`${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=0`, { method: "GET" })),
          edgeCache.delete(new Request(`${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=1`, { method: "GET" }))
        );
      }
      await Promise.all(invalidations).catch(() => {});
      return jsonResponse(res, 200, corsHeaders);
    }

    const storefrontMatch = pathname.match(/^\/api\/storefront\/([^/]+)$/);
    if (storefrontMatch && request.method === "GET") {
      const instituteId = decodeURIComponent(storefrontMatch[1]).trim().slice(0, 128);
      if (!instituteId) return jsonResponse({ error: "Invalid instituteId." }, 400, corsHeaders);
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/storefront/${encodeURIComponent(instituteId)}`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.storefront(instituteId),
        edgeMaxAgeSeconds: 300,
        kvCacheTtlSeconds: 600,
        corsHeaders,
        ctx,
        originLoader: () => getStorefrontOverrideFromD1(env.ELEVATE_DB, instituteId),
      });
    }

    const adminStorefrontMatch = pathname.match(/^\/api\/admin\/storefront\/([^/]+)$/);
    if (adminStorefrontMatch && request.method === "PUT") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const instituteId = decodeURIComponent(adminStorefrontMatch[1]).trim().slice(0, 128);
      const body = (await request.json().catch(() => null)) as {
        appName?: string;
        apkVersion?: string;
        storePage?: Record<string, unknown>;
        updatedBy?: string;
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: instituteId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const saved = await upsertStorefrontOverrideToD1(env.ELEVATE_DB, {
        id: instituteId,
        appName: body?.appName,
        apkVersion: body?.apkVersion,
        storePage: body?.storePage,
        updatedBy: body?.updatedBy || auth.user.email || "",
      });
      await Promise.all([
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.storefront(instituteId), saved),
        edgeCache.delete(new Request(`${url.origin}/api/storefront/${encodeURIComponent(instituteId)}`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, override: saved }, 200, corsHeaders);
    }

    if (pathname === "/api/announcements" && request.method === "GET") {
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/announcements`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.announcements,
        edgeMaxAgeSeconds: 300,
        kvCacheTtlSeconds: 300,
        corsHeaders,
        ctx,
        originLoader: async () =>
          (await getAnnouncementsFromD1(env.ELEVATE_DB, "global")) || {
            list: [],
            deletedIds: [],
            updatedAt: "",
          },
      });
    }

    if (pathname === "/api/announcements/manifest" && request.method === "GET") {
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/announcements/manifest`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.announcementsManifest,
        edgeMaxAgeSeconds: 300,
        kvCacheTtlSeconds: 3600,
        corsHeaders,
        ctx,
        bypassCache: url.searchParams.get("fresh") === "1",
        originLoader: async () =>
          (await getAnnouncementManifestFromD1(env.ELEVATE_DB, "global")) || {
            scopeKey: "global",
            activeBucketId: "",
            buckets: [],
            deletedIds: [],
            updatedAt: "",
          },
      });
    }

    if (pathname.startsWith("/api/announcements/bucket/") && request.method === "GET") {
      const bucketId = decodeURIComponent(pathname.slice("/api/announcements/bucket/".length)).trim();
      if (!bucketId) return jsonResponse({ error: "bucketId is required." }, 400, corsHeaders);
      const versionParam = url.searchParams.get("v") || "";
      const cacheKeyUrl = versionParam
        ? `${url.origin}/api/announcements/bucket/${encodeURIComponent(bucketId)}?v=${encodeURIComponent(versionParam)}`
        : `${url.origin}/api/announcements/bucket/${encodeURIComponent(bucketId)}`;
      return serveKvBackedJson({
        cacheKeyUrl,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.announcementBucket(bucketId),
        edgeMaxAgeSeconds: 3600,
        kvCacheTtlSeconds: 86400,
        corsHeaders,
        ctx,
        bypassCache: url.searchParams.get("fresh") === "1",
        originLoader: async () =>
          (await getAnnouncementBucketFromD1(env.ELEVATE_DB, bucketId, "global")) || {
            id: bucketId,
            scopeKey: "global",
            items: [],
            count: 0,
            version: 1,
            sealed: false,
            minTs: 0,
            maxTs: 0,
            updatedAt: "",
          },
      });
    }

    if (pathname === "/api/bootstrap/public" && request.method === "GET") {
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/bootstrap/public`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.bootstrapPublic,
        edgeMaxAgeSeconds: 300,
        kvCacheTtlSeconds: 3600,
        corsHeaders,
        ctx,
        bypassCache: url.searchParams.get("fresh") === "1",
        originLoader: async () => {
          const [announcements, config, announcementsManifest] = await Promise.all([
            getAnnouncementsFromD1(env.ELEVATE_DB, "global"),
            getPublicConfigFromD1(env.ELEVATE_DB, "global"),
            getAnnouncementManifestFromD1(env.ELEVATE_DB, "global"),
          ]);
          const latestAnnouncementBucket = announcementsManifest?.activeBucketId
            ? await getAnnouncementBucketFromD1(env.ELEVATE_DB, announcementsManifest.activeBucketId, "global")
            : null;
          return {
            announcements: announcements || { list: [], deletedIds: [], updatedAt: "" },
            announcementsManifest: announcementsManifest || null,
            latestAnnouncementBucket: latestAnnouncementBucket || null,
            config: config || null,
            updatedAt:
              config?.updatedAt ||
              announcementsManifest?.updatedAt ||
              announcements?.updatedAt ||
              new Date().toISOString(),
          };
        },
      });
    }

    if (pathname === "/api/admin/bootstrap/public" && request.method === "PUT") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        guestPolicy?: { globalGuestAccessMode?: string; updatedAt?: string };
        securityConfig?: Record<string, unknown>;
        studentFeatureAccess?: Record<string, unknown>;
        catalogMetaUpdatedAt?: string;
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const saved = await upsertPublicConfigToD1(env.ELEVATE_DB, {
        scopeKey: "global",
        guestPolicy: body?.guestPolicy,
        securityConfig: body?.securityConfig,
        studentFeatureAccess: body?.studentFeatureAccess,
        catalogMetaUpdatedAt: body?.catalogMetaUpdatedAt,
      });
      await Promise.all([
        kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.bootstrapPublic),
        edgeCache.delete(new Request(`${url.origin}/api/bootstrap/public`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, config: saved }, 200, corsHeaders);
    }

    const batchCurriculumMatch = pathname.match(/^\/api\/catalog\/batches\/([^/]+)\/curriculum$/);
    if (batchCurriculumMatch && request.method === "GET") {
      const batchId = decodeURIComponent(batchCurriculumMatch[1]).trim().slice(0, 128);
      if (!batchId) return jsonResponse({ error: "Invalid batchId." }, 400, corsHeaders);
      const requestedGuestOnly = url.searchParams.get("guestOnly") === "1";
      let effectiveGuestOnly = requestedGuestOnly;
      if (!requestedGuestOnly) {
        let hasUnlockedAccess = false;
        const auth = await authenticateRequest();
        if (auth) {
          const isAdmin = await isAuthorizedWorkspaceAdmin({
            user: auth.user,
            role: auth.role,
            token: auth.token,
            projectId,
            db: env.ELEVATE_DB,
          });
          if (isAdmin) {
            hasUnlockedAccess = true;
          } else {
            const enr = await getEnrollmentsForUser(env.ELEVATE_DB, {
              email: auth.user.email || "",
              phone: "",
            });
            if ((enr.batchIds || []).includes(batchId)) {
              hasUnlockedAccess = true;
            }
          }
        }
        if (!hasUnlockedAccess) {
          hasUnlockedAccess = await isBatchGuestPassAllowedInWorker({
            db: env.ELEVATE_DB,
            batchId,
            projectId,
            emulatorOrigin: env.FIRESTORE_EMULATOR_ORIGIN,
            serviceAccount: parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON),
          });
        }
        if (!hasUnlockedAccess) {
          effectiveGuestOnly = true;
        }
      }
      return serveKvBackedJson({
        cacheKeyUrl: `${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=${effectiveGuestOnly ? "1" : "0"}`,
        kv: env.ELEVATE_CATALOG_KV,
        kvKey: CATALOG_KV_KEYS.curriculum(batchId, effectiveGuestOnly),
        edgeMaxAgeSeconds: 300,
        kvCacheTtlSeconds: 3600,
        corsHeaders,
        ctx,
        bypassCache: url.searchParams.get("fresh") === "1",
        originLoader: async () => {
          const fromD1 = await getBatchCurriculumFromD1(env.ELEVATE_DB, batchId, effectiveGuestOnly);
          if (fromD1) return fromD1;
          return hydrateBatchCurriculumFromFirestoreToD1({
            db: env.ELEVATE_DB,
            batchId,
            projectId,
            emulatorOrigin: env.FIRESTORE_EMULATOR_ORIGIN,
            serviceAccount: parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON),
            guestOnly: effectiveGuestOnly,
          });
        },
      });
    }

    const adminCurriculumMatch = pathname.match(/^\/api\/admin\/catalog\/batches\/([^/]+)\/curriculum$/);
    if (adminCurriculumMatch && request.method === "PUT") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const batchId = decodeURIComponent(adminCurriculumMatch[1]).trim().slice(0, 128);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        chapters?: Record<string, unknown>[];
        lectures?: Record<string, unknown>[];
        curriculumRevision?: number;
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const saved = await upsertBatchCurriculumToD1(env.ELEVATE_DB, {
        batchId,
        workspaceId: body?.workspaceId,
        chapters: Array.isArray(body?.chapters) ? body.chapters : [],
        lectures: Array.isArray(body?.lectures) ? body.lectures : [],
        curriculumRevision: body?.curriculumRevision,
      });
      await Promise.all([
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.curriculum(batchId, false), saved),
        kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.curriculum(batchId, true)),
        invalidateElevateAiDigest(env.ELEVATE_CATALOG_KV, body?.workspaceId || undefined),
        edgeCache.delete(new Request(`${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=0`, { method: "GET" })),
        edgeCache.delete(new Request(`${url.origin}/api/catalog/batches/${encodeURIComponent(batchId)}/curriculum?guestOnly=1`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, curriculum: saved }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/catalog/batches/directory" && request.method === "PUT") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        batches?: Array<{ id?: string; title?: string; workspaceId?: string }>;
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const entries = Array.isArray(body?.batches)
        ? body!.batches.map((b) => ({
            id: String(b?.id || "").trim(),
            title: String(b?.title || "").trim(),
            workspaceId: String(b?.workspaceId || body?.workspaceId || "primary").trim(),
          }))
        : [];
      const saved = await upsertBatchDirectoryToD1(env.ELEVATE_DB, entries);
      await invalidateElevateAiDigest(env.ELEVATE_CATALOG_KV, body?.workspaceId || undefined);
      return jsonResponse({ ok: true, ...saved }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/announcements" && request.method === "PUT") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        list?: Record<string, unknown>[];
        deletedIds?: string[];
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);
      const saved = await upsertAnnouncementsToD1(env.ELEVATE_DB, {
        scopeKey: "global",
        list: Array.isArray(body?.list) ? body.list : [],
        deletedIds: Array.isArray(body?.deletedIds) ? body.deletedIds : [],
      });
      await Promise.all([
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.announcements, saved),
        kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.bootstrapPublic),
        edgeCache.delete(new Request(`${url.origin}/api/announcements`, { method: "GET" })),
        edgeCache.delete(new Request(`${url.origin}/api/bootstrap/public`, { method: "GET" })),
      ]).catch(() => {});
      return jsonResponse({ ok: true, ...saved }, 200, corsHeaders);
    }

    if (pathname.startsWith("/api/admin/announcements/bucket/") && request.method === "PUT") {
      const bucketId = decodeURIComponent(pathname.slice("/api/admin/announcements/bucket/".length)).trim();
      if (!bucketId) return jsonResponse({ error: "bucketId is required." }, 400, corsHeaders);
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        items?: Record<string, unknown>[];
        version?: number;
        sealed?: boolean;
        minTs?: number;
        maxTs?: number;
        manifest?: {
          activeBucketId: string;
          buckets: AnnouncementBucketMeta[];
          deletedIds?: string[];
        };
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      const savedBucket = await upsertAnnouncementBucketToD1(env.ELEVATE_DB, {
        id: bucketId,
        scopeKey: "global",
        items: Array.isArray(body?.items) ? body.items : [],
        version: body?.version,
        sealed: body?.sealed,
        minTs: body?.minTs,
        maxTs: body?.maxTs,
      });

      const savedManifest = body?.manifest
        ? await upsertAnnouncementManifestToD1(env.ELEVATE_DB, {
            scopeKey: "global",
            activeBucketId: body.manifest.activeBucketId,
            buckets: body.manifest.buckets,
            deletedIds: body.manifest.deletedIds,
          })
        : null;

      await Promise.all([
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.announcementBucket(bucketId), savedBucket),
        savedManifest
          ? kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.announcementsManifest, savedManifest)
          : Promise.resolve(),
        kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.bootstrapPublic),
        edgeCache.delete(new Request(`${url.origin}/api/announcements/bucket/${encodeURIComponent(bucketId)}`, { method: "GET" })),
        edgeCache.delete(new Request(`${url.origin}/api/announcements/manifest`, { method: "GET" })),
        edgeCache.delete(new Request(`${url.origin}/api/bootstrap/public`, { method: "GET" })),
      ]).catch(() => {});

      return jsonResponse({ ok: true, bucket: savedBucket, manifest: savedManifest }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/announcements/manifest" && request.method === "PUT") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        activeBucketId?: string;
        buckets?: AnnouncementBucketMeta[];
        deletedIds?: string[];
      } | null;
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      const savedManifest = await upsertAnnouncementManifestToD1(env.ELEVATE_DB, {
        scopeKey: "global",
        activeBucketId: body?.activeBucketId || "bucket_0001",
        buckets: Array.isArray(body?.buckets) ? body.buckets : [],
        deletedIds: Array.isArray(body?.deletedIds) ? body.deletedIds : [],
      });

      await Promise.all([
        kvPutJson(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.announcementsManifest, savedManifest),
        kvDeleteKey(env.ELEVATE_CATALOG_KV, CATALOG_KV_KEYS.bootstrapPublic),
        edgeCache.delete(new Request(`${url.origin}/api/announcements/manifest`, { method: "GET" })),
        edgeCache.delete(new Request(`${url.origin}/api/bootstrap/public`, { method: "GET" })),
      ]).catch(() => {});

      return jsonResponse({ ok: true, manifest: savedManifest }, 200, corsHeaders);
    }

    if (pathname === "/api/apps-script/bridge" && request.method === "POST") {
      if (!env.APPS_SCRIPT_HMAC_SECRET) {
        return jsonResponse(
          { error: "Apps Script bridge secret is not configured on Worker." },
          503,
          corsHeaders
        );
      }
      const envelope = await request.json().catch(() => null);
      const verified = await verifyAndDecryptBridgeEnvelope<{
        action?: string;
        params?: Record<string, unknown>;
      }>(
        envelope,
        {
          hmacSecret: env.APPS_SCRIPT_HMAC_SECRET,
          encSecret: env.APPS_SCRIPT_ENC_KEY,
        },
        {
          claimNonce: (nonce, expiresAtMs) => claimD1BridgeNonce(env.ELEVATE_DB, nonce, expiresAtMs),
        }
      );

      if (!verified.ok) {
        await recordAppsScriptAudit(env.ELEVATE_DB, {
          direction: "inbound_gas",
          action: "verify",
          status: "rejected",
          detail: { reason: verified.reason },
        });
        return jsonResponse({ error: verified.reason }, verified.status, corsHeaders);
      }

      const action = String(verified.payload?.action || "").trim();
      const params = verified.payload?.params || {};
      let result: unknown = null;

      if (action === "ping") {
        result = {
          ok: true,
          bridgeVersion: "v1",
          serverTime: new Date().toISOString(),
        };
      } else if (action === "pull_enrollments") {
        const batchId = typeof params.batchId === "string" ? params.batchId.trim() : undefined;
        const workspaceId = typeof params.workspaceId === "string" ? params.workspaceId.trim() : undefined;
        const enrollments = await listEnrollmentsForAdmin(env.ELEVATE_DB, { batchId, workspaceId });
        result = { count: enrollments.length, enrollments };
      } else if (action === "pull_remedial_directives") {
        const workspaceId = typeof params.workspaceId === "string" ? params.workspaceId.trim() : undefined;
        const batchIds = Array.isArray(params.batchIds)
          ? params.batchIds.map((b) => String(b || "").trim()).filter(Boolean)
          : undefined;
        result = await listMasterDirectives(env.ELEVATE_DB, { workspaceId, batchIds });
      } else if (action === "pull_published_catalog") {
        const catalog = await getPublishedCatalogFromKv(env.ELEVATE_CATALOG_KV);
        result = catalog || { tests: [], updatedAt: "" };
      } else if (action === "pull_batch_catalogs") {
        const workspaceId = typeof params.workspaceId === "string" ? params.workspaceId.trim() : undefined;
        const catalog = await getPublishedCatalogFromKv(env.ELEVATE_CATALOG_KV).catch(() => null);
        const batches = await listBatchManifestSummariesFromD1(
          env.ELEVATE_DB,
          workspaceId,
          (catalog?.tests as Record<string, Record<string, unknown>> | undefined) || null
        );
        result = { count: batches.length, batches };
      } else if (action === "pull_leaderboard") {
        const canonicalId = String(params.canonicalId || "").trim().slice(0, 180);
        if (!canonicalId) {
          return jsonResponse({ error: "Missing canonicalId parameter." }, 400, corsHeaders);
        }
        const includeGuests = params.includeGuests !== false;
        const batchId = typeof params.batchId === "string" ? params.batchId.trim() || undefined : undefined;
        const lbStub = env.TEST_LEADERBOARD.get(env.TEST_LEADERBOARD.idFromName(canonicalId));
        result = await lbStub.getAdminCohort(canonicalId, includeGuests, batchId);
      } else {
        await recordAppsScriptAudit(env.ELEVATE_DB, {
          direction: "inbound_gas",
          action: action || "unknown",
          status: "rejected",
          detail: { reason: "Unsupported bridge action" },
        });
        return jsonResponse({ error: `Unsupported bridge action: ${action}` }, 400, corsHeaders);
      }

      await recordAppsScriptAudit(env.ELEVATE_DB, {
        direction: "inbound_gas",
        action,
        status: "ok",
        detail: { nonce: verified.nonce },
      });

      const responseEnvelope = await encryptAndSignBridgePayload(
        { ok: true, action, result },
        {
          hmacSecret: env.APPS_SCRIPT_HMAC_SECRET,
          encSecret: env.APPS_SCRIPT_ENC_KEY,
        }
      );
      return jsonResponse(responseEnvelope, 200, corsHeaders);
    }

    if (pathname === "/api/admin/apps-script/status" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      const recentLogs = await listRecentAppsScriptAudits(env.ELEVATE_DB, 15);
      return jsonResponse(
        {
          ok: true,
          hasSecret: Boolean(env.APPS_SCRIPT_HMAC_SECRET),
          hasWebhookUrl: Boolean(env.APPS_SCRIPT_WEBHOOK_URL),
          configured: Boolean(env.APPS_SCRIPT_HMAC_SECRET && env.APPS_SCRIPT_WEBHOOK_URL),
          recentLogs,
        },
        200,
        corsHeaders
      );
    }

    if (pathname === "/api/admin/apps-script/push" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        action?: string;
        workspaceId?: string;
        testId?: string;
        data?: unknown;
      } | null;

      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId: body?.workspaceId || url.searchParams.get("workspaceId"),
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      if (!env.APPS_SCRIPT_HMAC_SECRET || !env.APPS_SCRIPT_WEBHOOK_URL) {
        return jsonResponse(
          {
            error:
              "Apps Script bridge is not yet configured on Cloudflare Worker (set APPS_SCRIPT_HMAC_SECRET & APPS_SCRIPT_WEBHOOK_URL).",
            needsSetup: true,
          },
          400,
          corsHeaders
        );
      }

      const action = String(body?.action || "sync_test_report").trim() || "sync_test_report";
      const envelope = await encryptAndSignBridgePayload(
        {
          action,
          workspaceId: body?.workspaceId || "primary",
          testId: body?.testId || "",
          pushedBy: auth.user.email || auth.user.uid,
          pushedAt: new Date().toISOString(),
          data: body?.data ?? {},
        },
        {
          hmacSecret: env.APPS_SCRIPT_HMAC_SECRET,
          encSecret: env.APPS_SCRIPT_ENC_KEY,
        }
      );

      let gasRes: Response;
      try {
        gasRes = await fetch(env.APPS_SCRIPT_WEBHOOK_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(envelope),
          redirect: "follow",
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await recordAppsScriptAudit(env.ELEVATE_DB, {
          direction: "outbound_gas",
          action,
          actorEmail: auth.user.email,
          status: "error",
          detail: { error: msg },
        });
        return jsonResponse({ error: `Failed to reach Apps Script webhook: ${msg}` }, 502, corsHeaders);
      }

      const gasJson = (await gasRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!gasRes.ok) {
        await recordAppsScriptAudit(env.ELEVATE_DB, {
          direction: "outbound_gas",
          action,
          actorEmail: auth.user.email,
          status: "error",
          detail: { httpStatus: gasRes.status, response: gasJson },
        });
        return jsonResponse(
          {
            error:
              (gasJson?.error as string | undefined) ||
              `Apps Script returned HTTP ${gasRes.status}`,
          },
          502,
          corsHeaders
        );
      }

      let decryptedReceipt: Record<string, unknown> | null = gasJson;
      if (gasJson && gasJson.version === 1 && typeof gasJson.ciphertextB64 === "string") {
        const verifiedReply = await verifyAndDecryptBridgeEnvelope<Record<string, unknown>>(
          gasJson,
          {
            hmacSecret: env.APPS_SCRIPT_HMAC_SECRET,
            encSecret: env.APPS_SCRIPT_ENC_KEY,
          },
          {
            claimNonce: (nonce, exp) => claimD1BridgeNonce(env.ELEVATE_DB, nonce, exp),
          }
        );
        if (!verifiedReply.ok) {
          await recordAppsScriptAudit(env.ELEVATE_DB, {
            direction: "outbound_gas",
            action,
            actorEmail: auth.user.email,
            status: "rejected",
            detail: { reason: verifiedReply.reason },
          });
          return jsonResponse(
            { error: `Untrusted Apps Script response: ${verifiedReply.reason}` },
            502,
            corsHeaders
          );
        }
        decryptedReceipt = verifiedReply.payload;
      }

      if (decryptedReceipt && decryptedReceipt.ok === false) {
        await recordAppsScriptAudit(env.ELEVATE_DB, {
          direction: "outbound_gas",
          action,
          actorEmail: auth.user.email,
          status: "error",
          detail: { receipt: decryptedReceipt },
        });
        return jsonResponse(
          { error: String(decryptedReceipt.error || "Apps Script rejected the request.") },
          502,
          corsHeaders
        );
      }

      await recordAppsScriptAudit(env.ELEVATE_DB, {
        direction: "outbound_gas",
        action,
        actorEmail: auth.user.email,
        status: "ok",
        detail: { testId: body?.testId || null },
      });

      return jsonResponse({ ok: true, receipt: decryptedReceipt }, 200, corsHeaders);
    }

    if (pathname === "/api/admin/elevate-ai/digest" && request.method === "GET") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const workspaceId = url.searchParams.get("workspaceId") || "primary";
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      const fresh = url.searchParams.get("fresh") === "1" || url.searchParams.get("fresh") === "true";
      const res = await getOrBuildWorkspaceDigest(env, workspaceId, { fresh });
      return jsonResponse(
        {
          ok: true,
          digest: res.digest,
          hasWorkerGeminiKey: Boolean(env.GEMINI_API_KEY),
          telemetry: {
            d1Reads: res.d1Reads,
            kvReads: res.kvReads,
            doCalls: res.doCalls,
            digestCacheHit: res.cacheHit,
          },
        },
        200,
        corsHeaders
      );
    }

    if (pathname === "/api/admin/elevate-ai/query" && request.method === "POST") {
      const auth = await authenticateRequest();
      if (!auth) return jsonResponse({ error: "Authentication required." }, 401, corsHeaders);
      const body = (await request.json().catch(() => null)) as {
        workspaceId?: string;
        prompt?: string;
        history?: Array<{ role: "user" | "assistant"; text: string }>;
        clientContext?: Record<string, unknown>;
        preloadedCohorts?: Record<string, LeaderboardEntryRecord[]>;
        modelTier?: "lite" | "deep";
        clientGeminiKey?: string;
        freshDigest?: boolean;
      } | null;

      const workspaceId = String(body?.workspaceId || url.searchParams.get("workspaceId") || "primary").trim();
      const allowed = await isAuthorizedWorkspaceAdmin({
        user: auth.user,
        role: auth.role,
        token: auth.token,
        projectId,
        workspaceId,
        db: env.ELEVATE_DB,
      });
      if (!allowed) return jsonResponse({ error: "Admin authorization required." }, 403, corsHeaders);

      const prompt = String(body?.prompt || "").trim();
      if (!prompt) {
        return jsonResponse({ error: "Prompt is required." }, 400, corsHeaders);
      }

      const aiRes = await runElevateAiQuery(env, {
        workspaceId,
        prompt,
        history: Array.isArray(body?.history) ? body!.history : undefined,
        clientContext: body?.clientContext,
        preloadedCohorts: body?.preloadedCohorts,
        modelTier: body?.modelTier === "deep" ? "deep" : "lite",
        clientGeminiKey: body?.clientGeminiKey,
        freshDigest: Boolean(body?.freshDigest),
      });

      if (!aiRes.ok) {
        return jsonResponse(
          {
            ok: false,
            error: aiRes.error || "Elevate AI query failed.",
            digest: aiRes.digest,
            telemetry: aiRes.telemetry,
          },
          aiRes.status || 500,
          corsHeaders
        );
      }

      return jsonResponse(aiRes, 200, corsHeaders);
    }

    return jsonResponse({ error: "Not found" }, 404, corsHeaders);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      console.error("Worker error:", message);
      return jsonResponse({ error: message }, 500, corsHeaders);
    }
  },
};
