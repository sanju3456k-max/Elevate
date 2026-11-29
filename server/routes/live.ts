import { Router, type Request, type Response, type NextFunction } from "express";
import type { Server as HttpServer } from "http";
import { WebSocketServer, type WebSocket } from "ws";
import crypto from "crypto";
import {
  isOriginAllowed,
  resolveUserRole,
  verifyFirebaseToken,
  type VerifiedFirebaseUser,
} from "../lib/firebaseAuth.js";

const OBFUSCATION_SALT = "EDUPULSE_SECURE_TOKEN_v1";
const LIVE_AES_KEY = crypto.createHash("sha256").update("EDUPULSE_LIVE_AES256_KEY_v2").digest();

function encryptLiveVideoPayload(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", LIVE_AES_KEY, iv);
  const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc_v2:${Buffer.concat([iv, enc, tag]).toString("base64")}`;
}

function decryptLiveVideoPayload(token: string): string {
  const trimmed = String(token || "").trim();
  if (!trimmed.startsWith("enc_v2:")) return trimmed;
  try {
    const buf = Buffer.from(trimmed.slice(7), "base64");
    if (buf.length <= 28) return "";
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(buf.length - 16);
    const enc = buf.subarray(12, buf.length - 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", LIVE_AES_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

function extractYouTubeId(urlOrId: string): string | null {
  if (!urlOrId) return null;
  const trimmed = String(urlOrId).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  const directIdWithParams = trimmed.match(/^([a-zA-Z0-9_-]{11})(?:[?&#].*)?$/);
  if (directIdWithParams && directIdWithParams[1]) return directIdWithParams[1];

  const regExp =
    /(?:youtube\.com\/(?:[^/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|live|shorts)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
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
  return Buffer.from(output, "binary").toString("base64");
}

function deobfuscateVideoKey(encryptedKey: string): string {
  const trimmed = String(encryptedKey || "").trim();
  if (!trimmed) return "";
  const direct = extractYouTubeId(trimmed);
  if (direct) return direct;
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("binary");
    let xorStr = "";
    for (let i = 0; i < decoded.length; i++) {
      const charCode = decoded.charCodeAt(i) ^ OBFUSCATION_SALT.charCodeAt(i % OBFUSCATION_SALT.length);
      xorStr += String.fromCharCode(charCode);
    }
    const id = extractYouTubeId(decodeURIComponent(xorStr));
    return id || extractYouTubeId(decoded) || "";
  } catch {
    return "";
  }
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
  source: "app" | "youtube";
}

interface LiveSessionRecord {
  id: string;
  title: string;
  description: string;
  instructorName: string;
  batchIds: string[];
  encryptedVideoId: string;
  rawVideoId?: string;
  thumbnailUrl: string;
  startedAt: string;
  isLive: boolean;
  ytChatSyncStatus: "synced" | "no_api_key" | "no_active_chat" | "error";
  autoSaveAsLecture?: boolean;
  targetChapterIds?: Record<string, string>;
  messages: LiveChatMessageRecord[];
  seenMessageIds: Set<string>;
  pinnedMessage?: LiveChatMessageRecord | null;
  isChatMuted?: boolean;
}

const activeLiveClasses = new Map<string, LiveSessionRecord>();
const roomClients = new Map<string, Set<WebSocket>>();

function addClientToRoom(roomId: string, ws: WebSocket) {
  let clients = roomClients.get(roomId);
  if (!clients) {
    clients = new Set();
    roomClients.set(roomId, clients);
  }
  clients.add(ws);
}

function removeClientFromAllRooms(ws: WebSocket) {
  for (const [roomId, clients] of roomClients.entries()) {
    clients.delete(ws);
    if (clients.size === 0) {
      roomClients.delete(roomId);
    }
  }
}

function broadcastToRoom(roomId: string, payload: unknown) {
  const clients = roomClients.get(roomId);
  if (!clients) return;
  const data = JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === 1) {
      client.send(data);
    }
  }
}

function sanitizeSessionForClient(session: LiveSessionRecord) {
  return {
    id: session.id,
    title: session.title,
    description: session.description,
    instructorName: session.instructorName,
    batchIds: session.batchIds,
    encryptedVideoId: session.encryptedVideoId,
    thumbnailUrl: session.thumbnailUrl,
    startedAt: session.startedAt,
    isLive: session.isLive,
    ytChatSyncStatus: session.ytChatSyncStatus,
    autoSaveAsLecture: session.autoSaveAsLecture,
    targetChapterIds: session.targetChapterIds,
  };
}

function appendChatMessage(session: LiveSessionRecord, msg: LiveChatMessageRecord): boolean {
  if (session.seenMessageIds.has(msg.id)) return false;
  session.seenMessageIds.add(msg.id);
  session.messages.push(msg);

  if (session.messages.length > 250) {
    const removed = session.messages.shift();
    if (removed) session.seenMessageIds.delete(removed.id);
  }

  broadcastToRoom(session.id, {
    type: "chat_message",
    message: msg,
  });
  return true;
}

const liveRouter = Router();

interface AuthedRequest extends Request {
  verifiedUser?: VerifiedFirebaseUser;
  verifiedRole?: "admin" | "student";
}

liveRouter.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Vary", "Origin");
  }
  res.header("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
  if (req.method === "OPTIONS") {
    if (origin && !isOriginAllowed(origin)) {
      return res.sendStatus(403);
    }
    return res.sendStatus(204);
  }
  next();
});

async function requireSignedInUser(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() || (typeof req.query.token === "string" ? req.query.token : "");
  if (!token) {
    return res.status(401).json({ error: "Authentication required." });
  }
  const user = await verifyFirebaseToken(token);
  if (!user) {
    return res.status(401).json({ error: "Invalid or expired authentication token." });
  }
  req.verifiedUser = user;
  req.verifiedRole = resolveUserRole(user);
  return next();
}

function requireAdminRole(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.verifiedRole !== "admin") {
    return res.status(403).json({ error: "Admin privileges required." });
  }
  return next();
}

liveRouter.get("/health", (_req, res) => {
  res.json({
    ok: true,
    activeLiveCount: activeLiveClasses.size,
  });
});

liveRouter.get("/thumb", async (req, res) => {
  const token = String(req.query.t || "").trim();
  if (!token) return res.status(400).json({ error: "Missing token." });
  const raw = token.startsWith("enc_v2:") ? decryptLiveVideoPayload(token) : deobfuscateVideoKey(token);
  const videoId = extractYouTubeId(raw);
  if (!videoId) return res.status(404).json({ error: "Invalid thumbnail token." });
  try {
    let ytImg: Response | null = null;
    for (const variant of ["hqdefault.jpg", "mqdefault.jpg", "hqdefault_live.jpg", "0.jpg"]) {
      const candidate = await fetch(`https://i.ytimg.com/vi/${videoId}/${variant}`);
      if (candidate.ok) {
        ytImg = candidate;
        break;
      }
    }
    if (!ytImg) return res.status(502).json({ error: "Upstream thumbnail unavailable." });
    res.setHeader("Content-Type", ytImg.headers.get("Content-Type") || "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=604800, immutable");
    return res.send(Buffer.from(await ytImg.arrayBuffer()));
  } catch {
    return res.status(502).json({ error: "Upstream thumbnail unavailable." });
  }
});

liveRouter.post("/start", requireSignedInUser, requireAdminRole, async (req: AuthedRequest, res) => {
  const { title, description, youtubeUrl, encryptedPayload, batchIds, instructorName, autoSaveAsLecture, targetChapterIds: rawTargets } = req.body || {};
  const targetChapterIds: Record<string, string> = {};
  if (rawTargets && typeof rawTargets === "object" && !Array.isArray(rawTargets)) {
    for (const [bId, chId] of Object.entries(rawTargets as Record<string, unknown>)) {
      if (typeof bId === "string" && typeof chId === "string" && chId.trim()) {
        targetChapterIds[bId] = chId.trim();
      }
    }
  }

  const rawInput = encryptedPayload ? decryptLiveVideoPayload(String(encryptedPayload)) : String(youtubeUrl || "");
  const videoId = extractYouTubeId(rawInput);
  if (!videoId) {
    return res.status(400).json({ error: "Invalid YouTube stream URL or Video ID." });
  }
  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: "Live class title is required." });
  }
  if (!Array.isArray(batchIds) || batchIds.length === 0) {
    return res.status(400).json({ error: "Select at least one target batch." });
  }

  const liveClassId = `live_${Date.now()}`;

  const session: LiveSessionRecord = {
    id: liveClassId,
    title: String(title).trim(),
    description: String(description || "Interactive Live Class Session").trim(),
    instructorName: String(instructorName || "Elevate Labs Faculty").trim(),
    batchIds,
    encryptedVideoId: encryptLiveVideoPayload(videoId),
    rawVideoId: videoId,
    thumbnailUrl: `/api/live/${encodeURIComponent(liveClassId)}/thumbnail`,
    startedAt: new Date().toISOString(),
    isLive: true,
    ytChatSyncStatus: "no_api_key",
    autoSaveAsLecture: autoSaveAsLecture !== false,
    targetChapterIds,
    messages: [],
    seenMessageIds: new Set(),
  };

  activeLiveClasses.set(liveClassId, session);

  appendChatMessage(session, {
    id: `sys_${Date.now()}`,
    liveClassId,
    senderName: session.instructorName,
    senderRole: "admin",
    message: `Live class "${session.title}" has started! Ask your doubts in the chat below.`,
    timestamp: new Date().toISOString(),
    source: "app",
  });

  const clientSession = sanitizeSessionForClient(session);
  broadcastToRoom("global", {
    type: "live_class_started",
    liveClass: clientSession,
  });

  return res.status(201).json({ liveClass: clientSession });
});

liveRouter.get("/:liveClassId/thumbnail", async (req, res) => {
  const session = activeLiveClasses.get(req.params.liveClassId);
  if (!session?.rawVideoId) {
    return res.status(404).json({ error: "Thumbnail not found." });
  }
  try {
    const ytImg = await fetch(`https://i.ytimg.com/vi/${session.rawVideoId}/hqdefault.jpg`);
    if (!ytImg.ok) return res.status(502).json({ error: "Upstream thumbnail unavailable." });
    res.setHeader("Content-Type", ytImg.headers.get("Content-Type") || "image/jpeg");
    res.setHeader("Cache-Control", "public, max-age=3600");
    const buf = Buffer.from(await ytImg.arrayBuffer());
    return res.send(buf);
  } catch {
    return res.status(502).json({ error: "Upstream thumbnail unavailable." });
  }
});

liveRouter.post("/stop", requireSignedInUser, requireAdminRole, (req: AuthedRequest, res) => {
  const { liveClassId } = req.body || {};
  const session = activeLiveClasses.get(liveClassId);
  if (!session) {
    return res.status(404).json({ error: "Live class not found." });
  }

  session.messages = [];
  session.seenMessageIds.clear();
  activeLiveClasses.delete(liveClassId);

  broadcastToRoom(liveClassId, { type: "live_class_ended", liveClassId });
  broadcastToRoom("global", { type: "live_class_ended", liveClassId });

  return res.json({ ok: true, liveClassId });
});

liveRouter.get("/active", async (req: AuthedRequest, res) => {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() || (typeof req.query.token === "string" ? req.query.token : "");
  const verifiedUser = token ? await verifyFirebaseToken(token) : null;
  const role = verifiedUser && resolveUserRole(verifiedUser) === "admin" ? "admin" : "student";
  const batchIdsParam = typeof req.query.batchIds === "string" ? req.query.batchIds : "";
  const enrolledBatchIds = batchIdsParam ? batchIdsParam.split(",").filter(Boolean) : [];

  const list = [];
  for (const session of activeLiveClasses.values()) {
    if (!session.isLive) continue;
    const isAllowed =
      role === "admin" || session.batchIds.some((bid) => enrolledBatchIds.includes(bid));
    if (isAllowed) {
      list.push(sanitizeSessionForClient(session));
    }
  }

  res.json({ liveClasses: list });
});

liveRouter.get("/:id/chat", requireSignedInUser, (req, res) => {
  const session = activeLiveClasses.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: "Live class not found or ended." });
  }
  res.json({
    messages: session.messages,
    ytChatSyncStatus: session.ytChatSyncStatus,
    pinnedMessage: session.pinnedMessage || null,
    isChatMuted: Boolean(session.isChatMuted),
  });
});

liveRouter.post("/:id/chat", requireSignedInUser, async (req: AuthedRequest, res) => {
  const session = activeLiveClasses.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: "Live class not found or ended." });
  }

  const { senderName, clientMsgId, message } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: "Message cannot be empty." });
  }

  const user = req.verifiedUser!;
  const role = req.verifiedRole === "admin" ? "admin" : "student";
  const fallbackName = user.name || user.email?.split("@")[0] || "Student";
  const msgObj: LiveChatMessageRecord = {
    id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    clientMsgId: typeof clientMsgId === "string" ? clientMsgId : undefined,
    liveClassId: session.id,
    senderId: user.uid,
    senderName: String(senderName || fallbackName).trim().slice(0, 80),
    senderRole: role,
    isGuest: false,
    message: String(message).trim().slice(0, 500),
    timestamp: new Date().toISOString(),
    source: "app",
  };

  appendChatMessage(session, msgObj);

  res.status(201).json({ message: msgObj });
});

function deleteSessionChatMessage(
  session: LiveSessionRecord,
  messageId: string,
  requesterId?: string,
  requesterRole?: string
): boolean {
  const idx = session.messages.findIndex((m) => m.id === messageId);
  if (idx === -1) return false;
  const target = session.messages[idx];
  const isAdmin = requesterRole === "admin";
  const isOwner = Boolean(requesterId && target.senderId && target.senderId === requesterId);
  if (!isAdmin && !isOwner) return false;

  session.messages.splice(idx, 1);
  session.seenMessageIds.delete(messageId);
  broadcastToRoom(session.id, {
    type: "chat_message_deleted",
    messageId,
  });
  return true;
}

liveRouter.delete("/:id/chat/:msgId", requireSignedInUser, (req: AuthedRequest, res) => {
  const session = activeLiveClasses.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: "Live class not found or ended." });
  }
  const requesterId = req.verifiedUser?.uid;
  const requesterRole = req.verifiedRole;

  const deleted = deleteSessionChatMessage(session, req.params.msgId, requesterId, requesterRole);
  if (!deleted) {
    return res.status(403).json({ error: "Message not found or permission denied." });
  }
  return res.json({ ok: true, messageId: req.params.msgId });
});

export function attachLiveWebSocket(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", async (ws, req) => {
    if (!isOriginAllowed(req.headers.origin)) {
      ws.close(1008, "Origin not allowed");
      return;
    }

    const parsedUrl = new URL(req.url || "/ws", "http://localhost");
    const token = parsedUrl.searchParams.get("token") || "";
    const liveClassIdParam = parsedUrl.searchParams.get("liveClassId");
    const verifiedUser = token ? await verifyFirebaseToken(token) : null;
    if (liveClassIdParam && !verifiedUser) {
      ws.close(1008, "Authentication required for live chat");
      return;
    }
    const verifiedRole = verifiedUser ? resolveUserRole(verifiedUser) : "student";
    const verifiedName = verifiedUser?.name || verifiedUser?.email?.split("@")[0] || "Student";

    addClientToRoom("global", ws);

    ws.on("message", async (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (!verifiedUser) return; // Unauthenticated sockets only receive global live start/end broadcasts

        if (data.type === "subscribe" && data.liveClassId) {
          addClientToRoom(data.liveClassId, ws);
          const session = activeLiveClasses.get(data.liveClassId);
          if (session) {
            ws.send(
              JSON.stringify({
                type: "chat_history",
                messages: session.messages,
                ytChatSyncStatus: session.ytChatSyncStatus,
                pinnedMessage: session.pinnedMessage || null,
                isChatMuted: Boolean(session.isChatMuted),
              })
            );
          }
        }

        if (data.type === "pin_message" && data.liveClassId && verifiedRole === "admin") {
          const session = activeLiveClasses.get(data.liveClassId);
          if (!session) return;
          session.pinnedMessage = data.message || null;
          broadcastToRoom(session.id, { type: "chat_pinned", message: session.pinnedMessage });
        }

        if (data.type === "unpin_message" && data.liveClassId && verifiedRole === "admin") {
          const session = activeLiveClasses.get(data.liveClassId);
          if (!session) return;
          session.pinnedMessage = null;
          broadcastToRoom(session.id, { type: "chat_unpinned" });
        }

        if (data.type === "set_chat_muted" && data.liveClassId && verifiedRole === "admin") {
          const session = activeLiveClasses.get(data.liveClassId);
          if (!session) return;
          session.isChatMuted = Boolean(data.muted);
          broadcastToRoom(session.id, { type: "chat_mute_state", muted: session.isChatMuted });
        }

        if (data.type === "chat_message" && data.liveClassId && data.message) {
          const session = activeLiveClasses.get(data.liveClassId);
          if (!session) return;
          if (session.isChatMuted && verifiedRole !== "admin") return;

          const msgObj: LiveChatMessageRecord = {
            id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            clientMsgId: typeof data.clientMsgId === "string" ? data.clientMsgId : undefined,
            liveClassId: session.id,
            senderId: verifiedUser.uid,
            senderName: String(data.senderName || verifiedName).trim().slice(0, 80),
            senderRole: verifiedRole,
            isGuest: false,
            message: String(data.message).trim().slice(0, 500),
            timestamp: new Date().toISOString(),
            source: "app",
          };

          appendChatMessage(session, msgObj);
        }

        if (data.type === "delete_chat_message" && data.liveClassId && data.messageId) {
          const session = activeLiveClasses.get(data.liveClassId);
          if (!session) return;
          deleteSessionChatMessage(
            session,
            String(data.messageId),
            verifiedUser.uid,
            verifiedRole
          );
        }
      } catch {
        // ignore malformed packets
      }
    });

    ws.on("close", () => {
      removeClientFromAllRooms(ws);
    });
  });

  console.log("📡 Live WebSocket ready at /ws (Authenticated In-App Real-Time Chat Mode)");
}

export default liveRouter;
