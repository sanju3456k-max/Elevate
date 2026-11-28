import { Router } from "express";
import type { Server as HttpServer } from "http";
import { WebSocketServer, type WebSocket } from "ws";

const OBFUSCATION_SALT = "EDUPULSE_SECURE_TOKEN_v1";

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

export interface LiveChatMessageRecord {
  id: string;
  liveClassId: string;
  senderName: string;
  senderRole: "admin" | "student";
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
  thumbnailUrl: string;
  startedAt: string;
  isLive: boolean;
  ytChatSyncStatus: "synced" | "no_api_key" | "no_active_chat" | "error";
  messages: LiveChatMessageRecord[];
  seenMessageIds: Set<string>;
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

liveRouter.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type,Authorization");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

liveRouter.get("/health", (_req, res) => {
  res.json({
    ok: true,
    activeLiveCount: activeLiveClasses.size,
  });
});

liveRouter.post("/start", async (req, res) => {
  const { title, description, youtubeUrl, batchIds, instructorName } = req.body || {};

  const videoId = extractYouTubeId(youtubeUrl);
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
    encryptedVideoId: obfuscateVideoKey(videoId),
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    startedAt: new Date().toISOString(),
    isLive: true,
    ytChatSyncStatus: "no_api_key",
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

liveRouter.post("/stop", (req, res) => {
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

liveRouter.get("/active", (req, res) => {
  const role = req.query.role === "admin" ? "admin" : "student";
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

liveRouter.get("/:id/chat", (req, res) => {
  const session = activeLiveClasses.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: "Live class not found or ended." });
  }
  res.json({
    messages: session.messages,
    ytChatSyncStatus: session.ytChatSyncStatus,
  });
});

liveRouter.post("/:id/chat", async (req, res) => {
  const session = activeLiveClasses.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: "Live class not found or ended." });
  }

  const { senderName, senderRole, message } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: "Message cannot be empty." });
  }

  const msgObj: LiveChatMessageRecord = {
    id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    liveClassId: session.id,
    senderName: String(senderName || "Student").trim(),
    senderRole: senderRole === "admin" ? "admin" : "student",
    message: String(message).trim().slice(0, 500),
    timestamp: new Date().toISOString(),
    source: "app",
  };

  appendChatMessage(session, msgObj);

  res.status(201).json({ message: msgObj });
});

export function attachLiveWebSocket(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws) => {
    addClientToRoom("global", ws);

    ws.on("message", async (raw) => {
      try {
        const data = JSON.parse(raw.toString());

        if (data.type === "subscribe" && data.liveClassId) {
          addClientToRoom(data.liveClassId, ws);
          const session = activeLiveClasses.get(data.liveClassId);
          if (session) {
            ws.send(
              JSON.stringify({
                type: "chat_history",
                messages: session.messages,
                ytChatSyncStatus: session.ytChatSyncStatus,
              })
            );
          }
        }

        if (data.type === "chat_message" && data.liveClassId && data.message) {
          const session = activeLiveClasses.get(data.liveClassId);
          if (!session) return;

          const msgObj: LiveChatMessageRecord = {
            id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            liveClassId: session.id,
            senderName: String(data.senderName || "Student").trim(),
            senderRole: data.senderRole === "admin" ? "admin" : "student",
            message: String(data.message).trim().slice(0, 500),
            timestamp: new Date().toISOString(),
            source: "app",
          };

          appendChatMessage(session, msgObj);
        }
      } catch {
        // ignore malformed packets
      }
    });

    ws.on("close", () => {
      removeClientFromAllRooms(ws);
    });
  });

  console.log("📡 Live WebSocket ready at /ws (In-App Real-Time Chat Mode)");
}

export default liveRouter;
